/**
 * The bubbles presentation of a conversation: what the timeline draws for
 * each row when the thread belongs to an agent. The rows, their order, the
 * scrolling and the work rows are the timeline's; only the dress is ours.
 */
import { Fragment, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import type { Delegation } from '../../../shared/agents';
import type { FileEntry } from '../../../shared/files';
import { mediaKindOf } from '../../../shared/media';
import { type MediaRef, type MessageOrigin, requestStands } from '../../../shared/sessions';
import { host } from '../../lib/host';
import { useLanguage, useStrings } from '../../lib/i18n';
import { Button } from '../../ui/Button';
import { CopyButton } from '../../ui/CopyButton';
import { Icon } from '../../ui/Icon';
import { Input } from '../../ui/Input';
import { Face } from '../motif/face/Face';
import {
  FileCard as MediaFileCard,
  NoticeLine,
  RequestCard,
  type RequestItem,
  type TimelineRow,
  type TimelineRowInfo,
  TurnMedia,
  WorkRow,
} from '../thread';
import { useThread } from '../thread/context';
import { useItemText } from '../thread/live';
import { unshownMedia } from '../thread/media/derive';
import { fail, messageOf } from './actions';
import { AgentAside, RunFace, runMarks } from './aside';
import { LapsedCard } from './catalog/LapsedCard';
import { MadeCard } from './chief/MadeCard';
import {
  BriefingJumps,
  BriefingMark,
  CheckInCard,
  DelegationLine,
  isTeamNotice,
  ProposalCard,
  useDelegation,
} from './chief/Notices';
import { answeredByChief, chiefDraws, NewsLine, useAnsweredBy } from './chief/Peer';
import { failureWords } from './chief/refusal';
import { type ChiefStrings, chiefStrings } from './chief/strings';
import { agentColor } from './colors';
import { Folded } from './Folded';
import { clock, dayLabel, whenWords } from './format';
import { CodeWorkCard } from './goals/CodeWorkCard';
import { GoalCard } from './goals/GoalCard';
import { MessageLine } from './MessageLine';
import { useMemories } from './memory';
import { isSilent, placeRow, type RowPlace, TIME_GAP_MS } from './model';
import { readsAsPage } from './page';
import { DraftCard, NudgeCard } from './presence/Cards';
import { GreetingBody, MoodFace } from './presence/Greeting';
import { useGreetingOfTurn } from './presence/store';
import { useArrival } from './reading/arrival';
import { foldOf, NOTIFIED, REFUSED, turnStartOf } from './reading/fold';
import {
  EndedLine,
  FailureLine,
  KeepOrEndCard,
  NotifyLine,
  RefusedLine,
  ReminderLine,
  TriggerLine,
} from './reading/Lines';
import { AgentSteps, showsWork } from './reading/Steps';
import { readingStrings } from './reading/strings';
import { askVerdict } from './reading/words';
import { useRoom } from './room-context';
import { StartAgain } from './schedule/StartAgain';
import { focusDetails, useAgents } from './store';
import { type AgentsStrings, agentsStrings } from './strings';
import { shapeGlyph, type WatchShape } from './watches';

type Row<K extends TimelineRow['kind']> = Extract<TimelineRow, { kind: K }>;

/** What the timeline is handed as `renderRow`. One function for every conversation. */
export function renderBubbleRow(row: TimelineRow, info: TimelineRowInfo): ReactNode {
  return <BubbleRow row={row} info={info} />;
}

function Separator({
  at,
  kind,
  dayOnly = false,
}: {
  readonly at: number;
  readonly kind: 'day' | 'time';
  /** Above a line that says its own time: the day, once. */
  readonly dayOnly?: boolean;
}) {
  const s = useStrings(agentsStrings);
  const language = useLanguage();
  const time = clock(at, language);
  const label = dayLabel(at, Date.now(), language, s);
  // A day starts its line with a capital in every language ("Jueves", as "Hoy").
  const day = `${label.charAt(0).toLocaleUpperCase(language)}${label.slice(1)}`;
  return (
    <div className="ab-separator">
      <time dateTime={new Date(at).toISOString()}>
        {kind === 'day' ? (dayOnly ? day : `${day} · ${time}`) : time}
      </time>
    </div>
  );
}

function Stamp({ at }: { readonly at: number }) {
  const language = useLanguage();
  return (
    <time className="ab-time" dateTime={new Date(at).toISOString()}>
      {clock(at, language)}
    </time>
  );
}

/** When an answer was said, and Copy: shown with the pointer on it. */
function AnswerMeta({ item }: { readonly item: Row<'text'>['item'] }) {
  return (
    <span className="ab-meta">
      <Stamp at={item.at} />
      {!item.streaming && <CopyButton text={() => item.text} size={24} tooltipSide="top" />}
    </span>
  );
}

/** The end of a turn that went well: what it made stands there, under its last words. */
const endsHere = (row: TimelineRow | null): boolean =>
  row?.kind === 'footer' && row.item.turnId !== null && isSilent(row);

function AgentText({
  row,
  place,
  next,
  content,
}: {
  readonly row: Row<'text'>;
  readonly place: RowPlace;
  readonly next: TimelineRow | null;
  readonly content: ReactNode;
}) {
  // A message that is being written when it appears rises into place; one read from history is just there.
  const [arriving] = useState(row.item.streaming);
  // The chief speaking first: its face in the mood of the moment, and what it named one click away.
  const greeting = useGreetingOfTurn(row.item.turnId);
  // Its words as they stand now: a line is a bubble, a page is read as a page.
  const long = readsAsPage(useItemText(row.item)) && greeting === null;
  return (
    <div
      className="ab-row ab-agent"
      {...runMarks(place)}
      data-long={long ? '' : undefined}
      data-enter={arriving ? '' : undefined}
      data-greeting={greeting === null ? undefined : greeting.kind}
    >
      <span className="ab-gutter">
        {place.startsRun &&
          (greeting === null ? (
            <RunFace turnId={place.turnId} />
          ) : (
            <MoodFace greeting={greeting} />
          ))}
      </span>
      <div className="ab-bubble">
        {greeting === null ? content : <GreetingWords greeting={greeting} item={row.item} />}
      </div>
      {/* Under a page they are the last thing of its turn (`TurnEnd`): the room they keep would
          stand between the words and what the turn made. */}
      {!(long && endsHere(next)) && <AnswerMeta item={row.item} />}
    </div>
  );
}

/** The chief's first words, as they stand now: while they grow, they alone draw. */
function GreetingWords({
  greeting,
  item,
}: {
  readonly greeting: NonNullable<ReturnType<typeof useGreetingOfTurn>>;
  readonly item: Row<'text'>['item'];
}) {
  const words = useItemText(item);
  return <GreetingBody greeting={greeting} text={words} streaming={item.streaming} />;
}

/**
 * A turn's work in the conversation. The chief's thoughts before it speaks first are about the
 * facts it was handed, the app's own words: the greeting alone shows.
 */
function TurnWork({ row, place }: { readonly row: Row<'work'>; readonly place: RowPlace }) {
  const greeting = useGreetingOfTurn(row.nodes[0]?.item.turnId ?? null);
  if (greeting !== null) return null;
  return (
    <AgentWork
      place={place}
      content={<AgentSteps row={row} />}
      first={row.nodes[0]?.item ?? null}
    />
  );
}

function AgentWork({
  place,
  content,
  first,
}: {
  readonly place: RowPlace;
  readonly content: ReactNode;
  /** The group's first step: when it arrived while the room was open, the work rises into place. */
  readonly first: { readonly id: string; readonly seq: number } | null;
}) {
  const enter = useArrival(first);
  return (
    <div
      className="ab-row ab-agent ab-work"
      {...runMarks(place)}
      data-enter={enter ? '' : undefined}
    >
      <span className="ab-gutter">{place.startsRun && <RunFace turnId={place.turnId} />}</span>
      <div className="ab-work-body">{content}</div>
    </div>
  );
}

/** The person's words in a bubble of their own, when the message carried more than they said. */
function SaidBubble({ said }: { readonly said: string }) {
  return (
    <div className="th-user">
      <div className="th-user-line">
        <div className="th-user-bubble">
          <div className="th-user-text">{said}</div>
        </div>
      </div>
    </div>
  );
}

/**
 * What the person wrote. An answer to an earlier question, or a message to a
 * room, reached the agent with more around it: its origin keeps what the
 * person said, and that is all the bubble shows.
 */
function PersonMessage({
  row,
  place,
  content,
}: {
  readonly row: Row<'user'>;
  readonly place: RowPlace;
  readonly content: ReactNode;
}) {
  const s = useStrings(agentsStrings);
  const c = useStrings(chiefStrings);
  const { questions } = useAgents();
  const origin = row.item.origin ?? null;
  // Answered by the chief of staff: the question's card says so, once.
  if (answeredByChief(origin, questions)) return null;
  const said =
    origin?.kind === 'answer'
      ? (origin.said ?? questions[origin.questionId]?.answer ?? null)
      : origin?.kind === 'room'
        ? origin.said
        : null;
  return (
    <div className="ab-row ab-person" {...runMarks(place)}>
      {origin?.kind === 'answer' && origin.again !== true && (
        <span className="ab-caption">{s.answerMarker}</span>
      )}
      {origin?.kind === 'room' && <span className="ab-caption">{c.inRoom(origin.room)}</span>}
      {origin === null ? content : <SaidBubble said={said ?? ''} />}
    </div>
  );
}

/**
 * A turn a routine started: one line with its glyph, its name and the time (a reminder has a
 * glyph of its own). What the agent was told is behind it; quiet runs before it fold into it.
 */
function RoutineMarker({ row, place }: { readonly row: Row<'user'>; readonly place: RowPlace }) {
  const r = useStrings(readingStrings);
  const { isReminder } = useRoom();
  const enter = useArrival(row.item);
  const origin = row.item.origin;
  if (origin?.kind !== 'routine') return null;
  const reminder = isReminder?.(origin.routineId) === true;
  // A reminder that came due is news for the person: a bell line with its words, not a marker.
  if (reminder) {
    return (
      <ReminderLine
        item={row.item}
        text={origin.said ?? row.item.text}
        place={{ ...place, startsRun: true }}
      />
    );
  }
  return (
    <TriggerLine
      enter={enter}
      glyph={reminder ? 'calendar-clock' : 'alarm-clock'}
      name={origin.name}
      at={row.item.at}
      fold={foldOf(row.item)}
      said={origin.said ?? row.item.text}
      open={{ label: r.openRoutine, run: () => focusDetails('routines', origin.routineId) }}
      openKey={`trigger:${row.item.id}`}
      marker={reminder ? 'reminder' : 'routine'}
    />
  );
}

/**
 * The glyph of what a watch follows, as its row in the Watches section shows it. A wake written
 * before shapes were kept says only `on`: an app then was always mail.
 */
function wakeGlyph(origin: { readonly on?: string; readonly shape?: WatchShape }) {
  if (origin.shape !== undefined) return shapeGlyph(origin.shape);
  return shapeGlyph(origin.on === 'page' ? 'page' : origin.on === 'address' ? 'address' : 'mail');
}

/**
 * A turn a watch started: one line with what it follows and what was new (how many new items,
 * or that its value changed); behind it, what changed (before → after), then its instruction.
 */
function WatchMarker({ row }: { readonly row: Row<'user'> }) {
  const r = useStrings(readingStrings);
  const enter = useArrival(row.item);
  const origin = row.item.origin;
  if (origin?.kind !== 'watch') return null;
  const fold = foldOf(row.item);
  return (
    <TriggerLine
      enter={enter}
      glyph={wakeGlyph(origin)}
      name={origin.app}
      what={
        fold !== null
          ? null
          : origin.change === undefined || origin.change === null
            ? r.newCount(origin.count)
            : r.changed
      }
      at={row.item.at}
      fold={fold}
      change={origin.change ?? null}
      said={origin.said}
      open={{ label: r.openWatch, run: () => focusDetails('watches', origin.watchId) }}
      openKey={`trigger:${row.item.id}`}
      marker="watch"
    />
  );
}

/** What a message from another agent is, from its origin alone: the caption and the words. */
function peerWords(
  origin: PeerOrigin,
  delegation: Delegation | null,
  c: ChiefStrings,
  s: AgentsStrings,
): { readonly caption: string; readonly said: string | null; readonly prose: boolean } {
  if (origin.kind === 'room') {
    return {
      caption: c.mentionIn(origin.name ?? c.someone, origin.room),
      said: origin.said,
      prose: true,
    };
  }
  const about = origin.about ?? null;
  const said = origin.said ?? null;
  if (about?.kind === 'delegation') {
    switch (about.direction) {
      case 'task':
        return { caption: c.taskFrom(origin.name), said, prose: true };
      case 'answer':
        return { caption: c.answerFrom(origin.name), said, prose: true };
      default:
        return {
          caption: c.problemFrom(origin.name),
          said: delegation === null ? said : (failureWords(delegation, c) ?? said),
          prose: false,
        };
    }
  }
  if (about?.kind === 'message') {
    switch (about.direction) {
      case 'reply':
        return { caption: c.replyFrom(origin.name), said, prose: true };
      case 'failure':
        return { caption: c.noReplyFrom(origin.name), said, prose: false };
      default:
        return { caption: s.fromAgent(origin.name), said, prose: true };
    }
  }
  // A message with nothing about it is drawn as it came, whole.
  return { caption: s.fromAgent(origin.name), said, prose: true };
}

type PeerOrigin = Extract<MessageOrigin, { kind: 'agent' } | { kind: 'room' }>;

/** A message another agent sent this one: its character, its name, and what it said. */
function PeerMessage({ row, place }: { readonly row: Row<'user'>; readonly place: RowPlace }) {
  const s = useStrings(agentsStrings);
  const c = useStrings(chiefStrings);
  const { peer, agent } = useRoom();
  const origin = row.item.origin ?? null;
  const about = origin?.kind === 'agent' ? (origin.about ?? null) : null;
  const delegation = useDelegation(about?.kind === 'delegation' ? about.id : null);
  if (origin === null || (origin.kind !== 'agent' && origin.kind !== 'room')) return null;
  // The chief of staff's: what woke it is a line; a task's answer is in the task's card.
  const chief = chiefDraws(origin, delegation, agent);
  if (chief !== null) return chief === 'news' ? <NewsLine row={row} /> : null;
  const senderId = origin.agentId;
  const sender = senderId === null ? null : peer(senderId);
  const words = peerWords(origin, delegation, c, s);
  // A task: the marker above names who it is from and when; this is the task itself.
  const task = about?.kind === 'delegation' && about.direction === 'task';
  return (
    <div className="ab-row ab-agent ab-peer" {...runMarks(place)}>
      <span className="ab-gutter">
        {place.startsRun && sender !== null && !task && (
          <Face seed={sender.faceSeed} color={agentColor(sender.color)} size={24} still />
        )}
      </span>
      <div className="ab-peer-body">
        {place.startsRun && !task && <span className="ab-caption">{words.caption}</span>}
        {words.said !== null && words.said.trim() !== '' && (
          <div className={words.prose ? 'ab-bubble' : 'ab-bubble ab-plain'}>
            {/* What one agent sent another reads whole, as written; a long one folds. */}
            {words.prose ? <Folded text={words.said} /> : words.said}
          </div>
        )}
      </div>
      <span className="ab-meta">
        <Stamp at={row.item.at} />
      </span>
    </div>
  );
}

/** "Remembered: …", with the way back while the fact is still remembered. */
function MemoryNotice({ row, place }: { readonly row: Row<'notice'>; readonly place: RowPlace }) {
  const s = useStrings(agentsStrings);
  const { agent } = useRoom();
  const memories = useMemories(agent.id);
  const id = row.item.notice.subject?.id ?? '';
  const remembered = memories.list.some((memory) => memory.id === id);
  const [undoing, setUndoing] = useState(false);
  const undo = (): void => {
    setUndoing(true);
    host
      .call('agents.undoRemember', { id })
      .catch(fail)
      .finally(() => setUndoing(false));
  };
  return (
    <AgentAside place={place}>
      <div className="th-notice ab-note" role="note" data-memory={id}>
        <span className="th-row-lead">
          <Icon name="bookmark" size={14} />
        </span>
        <span className="th-notice-text">{row.item.notice.text}</span>
        {remembered && (
          <span className="th-notice-actions">
            <Button size={24} loading={undoing} data-action="undo-remember" onClick={undo}>
              {s.undo}
            </Button>
          </span>
        )}
      </div>
    </AgentAside>
  );
}

/** A question that outlived the call that asked it: answered here, it reaches the agent as a message. */
function QuestionNotice({
  row,
  place,
  content,
}: {
  readonly row: Row<'notice'>;
  readonly place: RowPlace;
  readonly content: ReactNode;
}) {
  const s = useStrings(agentsStrings);
  const { questions } = useAgents();
  const id = row.item.notice.subject?.id ?? '';
  const question = questions[id];
  // Answered by the chief for the person: the settled row says who.
  const answeredBy = useAnsweredBy(question);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  // How the words were sent, for the host's audit line: Enter in the field, or a press.
  const way = useRef<'press' | 'key'>('press');
  if (question?.kind === 'approval' && question.request != null) {
    // An approval that outlived its call: the same card, answered here; then one settled line.
    const request = { ...question.request, id };
    if (question.state === 'answered' || question.state === 'cancelled') {
      const settled: RequestItem = {
        id: row.item.id,
        seq: row.item.seq,
        turnId: row.item.turnId,
        at: row.item.at,
        kind: 'request',
        request: {
          ...request,
          state: question.state,
          answeredWith: question.state === 'answered' ? question.answer : null,
          note: question.note ?? null,
        },
      };
      return (
        <AgentAside place={place}>
          <SettledAsk item={settled} />
        </AgentAside>
      );
    }
    return (
      <AgentAside place={place}>
        <RequestCard
          request={request}
          keyboard={false}
          onAnswer={(answer, via) =>
            void host
              .call('agents.answerAsk', {
                id,
                choiceId: answer.choiceId ?? 'deny',
                note: answer.note ?? null,
                via,
              })
              .catch(fail)
          }
        />
      </AgentAside>
    );
  }
  if (question?.state === 'answered' && question.answer !== null) {
    // Answered late, it reads as a question answered in time: one settled line, one shape.
    const settled: RequestItem = {
      id: row.item.id,
      seq: row.item.seq,
      turnId: row.item.turnId,
      at: row.item.at,
      kind: 'request',
      request: {
        id,
        type: 'question',
        title: question.text,
        detail: null,
        questions: [{ id, prompt: question.text, options: [], multiple: false, allowText: true }],
        choices: [],
        state: 'answered',
        answeredWith: question.answer,
      },
    };
    return (
      <AgentAside place={place}>
        <SettledAsk item={settled} verdict={answeredBy} />
      </AgentAside>
    );
  }
  if (question === undefined || question.state !== 'open') {
    return <AgentAside place={place}>{content}</AgentAside>;
  }
  const answer = (value: string, via: 'press' | 'key'): void => {
    const given = value.trim();
    if (given === '' || busy) return;
    setBusy(true);
    host
      .call('agents.answerQuestion', { id, answer: given, via })
      .catch(fail)
      .finally(() => setBusy(false));
  };
  const free = question.allowText || question.options.length === 0;
  const dismiss = (
    <Button size={28} onClick={() => void host.call('agents.dismissQuestion', { id }).catch(fail)}>
      {s.questionDismiss}
    </Button>
  );
  return (
    <AgentAside place={place}>
      {/* One shape for "the agent asks you": the request card of every thread. */}
      <section className="th-request ab-question" data-question={id} aria-label={question.text}>
        <header className="th-request-head">
          <span className="th-request-mark">
            <Icon name="circle-help" size={14} />
          </span>
          <span>{question.text}</span>
        </header>
        {question.options.length > 0 && (
          <div className="ab-question-options">
            {question.options.map((option) => (
              <Button
                key={option}
                size={28}
                variant="outline"
                onClick={() => answer(option, 'press')}
              >
                {option}
              </Button>
            ))}
            {/* With no field to write in, Dismiss stands with the answers, not alone on a row. */}
            {!free && dismiss}
          </div>
        )}
        {free && (
          <form
            className="ab-question-form"
            onSubmit={(event) => {
              event.preventDefault();
              answer(text, way.current);
              way.current = 'press';
            }}
          >
            <Input
              size={28}
              value={text}
              placeholder={s.questionPlaceholder}
              aria-label={s.questionPlaceholder}
              onChange={(event) => setText(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') way.current = 'key';
              }}
            />
            <Button type="submit" size={28} variant="primary" loading={busy}>
              {s.questionSend}
            </Button>
            {dismiss}
          </form>
        )}
      </section>
    </AgentAside>
  );
}

/** A notice about a routine: the line as the engine wrote it, and the way to the routine. */
function RoutineNotice({
  row,
  place,
  content,
}: {
  readonly row: Row<'notice'>;
  readonly place: RowPlace;
  readonly content: ReactNode;
}) {
  const s = useStrings(agentsStrings);
  const id = row.item.notice.subject?.id ?? null;
  return (
    <AgentAside place={place}>
      <div className="ab-with-action">
        {content}
        <Button size={24} onClick={() => focusDetails('routines', id)}>
          {s.openRoutine}
        </Button>
      </div>
    </AgentAside>
  );
}

interface Made {
  readonly entry: FileEntry;
}

const samePlace = (path: string): string => path.replace(/\\/g, '/').toLowerCase();

/** One file the agent made or changed in its workspace: the thread's file card. */
function FileCard({ made }: { readonly made: Made }) {
  const s = useStrings(agentsStrings);
  const { entry } = made;
  const open = (): void => {
    void host.call('files.openDefault', { path: entry.path }).catch((error: unknown) => {
      fail(new Error(s.fileNotOpened(messageOf(error))));
    });
  };
  const reveal = (): void => {
    void host.call('files.reveal', { path: entry.path }).catch(fail);
  };
  return (
    <MediaFileCard
      path={entry.path}
      name={entry.name}
      bytes={entry.size}
      kind={mediaKindOf(entry.path)}
      onOpen={open}
      onReveal={reveal}
    />
  );
}

/**
 * What a finished turn made, as under an answer in Code: a picture or a clip its words do not
 * draw already, the clip where it plays, then the other files it left in its workspace.
 */
function TurnMade({ row }: { readonly row: Row<'footer'> }) {
  const { item, texts } = row;
  const media = item.summary.media ?? [];
  const said = useMemo(() => texts.map((text) => text.text), [texts]);
  const made = useMemo(() => unshownMedia(media, said), [media, said]);
  if (item.turnId === null) return null;
  return (
    <>
      {made.length > 0 && (
        <div className="ab-row ab-made">
          <TurnMedia media={made} />
        </div>
      )}
      <TurnFiles turnId={item.turnId} media={media} said={said} />
    </>
  );
}

/**
 * The end of a turn that went well: the jumps of a briefing, what the turn made, and after a page
 * the time and Copy of its words, under everything the answer brought.
 */
function TurnEnd({
  row,
  turnId,
  previous,
}: {
  readonly row: Row<'footer'>;
  readonly turnId: string;
  readonly previous: TimelineRow | null;
}) {
  const answer = previous?.kind === 'text' ? previous.item : null;
  const greeting = useGreetingOfTurn(answer?.turnId ?? null);
  if (answer === null || greeting !== null || !readsAsPage(answer.text)) {
    return (
      <>
        <BriefingJumps turnId={turnId} />
        <TurnMade row={row} />
      </>
    );
  }
  return (
    <div className="ab-page-end">
      <BriefingJumps turnId={turnId} />
      <TurnMade row={row} />
      <AnswerMeta item={answer} />
    </div>
  );
}

/** The files a finished turn left in the agent's workspace, less what was drawn already. */
function TurnFiles({
  turnId,
  media,
  said,
}: {
  readonly turnId: string;
  /** What the turn made that is drawn above or in its words. */
  readonly media: readonly MediaRef[];
  readonly said: readonly string[];
}) {
  const { agent, filesOf } = useRoom();
  // biome-ignore lint/correctness/useExhaustiveDependencies: a finished turn's files do not change
  const paths = useMemo(() => filesOf(turnId), [turnId]);
  const [made, setMade] = useState<readonly Made[]>([]);
  const { workspace } = agent;
  useEffect(() => {
    if (paths.length === 0) return;
    let live = true;
    const root = `${samePlace(workspace).replace(/\/+$/, '')}/`;
    void Promise.all(
      paths.map(async (path): Promise<Made | null> => {
        try {
          const found = await host.call('files.resolve', { base: workspace, path });
          if (found === null || found.entry.kind !== 'file') return null;
          if (!samePlace(found.entry.path).startsWith(root)) return null;
          return { entry: found.entry };
        } catch {
          // The workspace is not readable from here (yet): there is no card to draw.
          return null;
        }
      }),
    ).then((all) => {
      if (live) setMade(all.filter((entry) => entry !== null));
    });
    return () => {
      live = false;
    };
  }, [paths, workspace]);
  const drawn = new Set(media.map((ref) => samePlace(ref.path)));
  const left = made.filter(({ entry }) => {
    if (drawn.has(samePlace(entry.path))) return false;
    const kind = mediaKindOf(entry.path);
    if (kind === null) return true;
    const ref = {
      path: entry.path,
      name: entry.name,
      kind,
      bytes: entry.size,
      origin: 'made' as const,
    };
    return unshownMedia([ref], said).length > 0;
  });
  if (left.length === 0) return null;
  return (
    <div className="ab-row ab-made">
      <div className="ab-files">
        {left.map((entry) => (
          <FileCard key={entry.entry.path} made={entry} />
        ))}
      </div>
    </div>
  );
}

/**
 * The message the app itself sends when an agent is created (origin
 * `greeting`). It is not the person's, so it is no bubble: one quiet line
 * says the agent starts here, and when (no separator above says it again).
 */
function HelloMarker({ at }: { readonly at: number }) {
  const s = useStrings(agentsStrings);
  const language = useLanguage();
  const { agent } = useRoom();
  const now = Date.now();
  // A moment that stays true: today's is its time, never "3 min ago" frozen on the line.
  const moment =
    new Date(at).toDateString() === new Date(now).toDateString()
      ? s.whenToday(clock(at, language))
      : whenWords(at, now, language, s);
  return (
    <div className="ab-row ab-marker">
      <span className="ab-marker-note">
        {s.createdMarker(agent.name)} · <time dateTime={new Date(at).toISOString()}>{moment}</time>
      </span>
    </div>
  );
}

type NoticeItem = Row<'notice'>['item'];

const asRow = (item: NoticeItem): Row<'notice'> => ({
  kind: 'notice',
  key: `notice:${item.id}`,
  item,
});

/** A line of the agent's own that reads as one: a notification it sent, the end of a routine. */
export function isOwnLine(item: NoticeItem): boolean {
  const kind = item.notice.subject?.kind;
  return kind === NOTIFIED || kind === REFUSED || (item.notice.life ?? null) !== null;
}

/** The end of a routine or a watch, or the question whether it is still wanted. */
function LifeNotice({
  item,
  place,
  explained,
}: {
  readonly item: NoticeItem;
  readonly place: RowPlace;
  readonly explained: boolean;
}) {
  const { notice } = item;
  const life = notice.life;
  const id = notice.subject?.id ?? null;
  if (life === undefined || life === null) return null;
  // Its Start again: the same control wherever an end is shown, asking for a new end in place.
  const start =
    id === null
      ? null
      : (narrow: boolean) => (
          <StartAgain kind={life.kind} id={id} name={life.name} narrow={narrow} />
        );
  const glyph = life.kind === 'watch' ? shapeGlyph(life.shape ?? null) : 'alarm-clock';
  if (notice.code === 'stillWanted' && id !== null) {
    return (
      <KeepOrEndCard
        start={start}
        item={item}
        kind={life.kind}
        glyph={glyph}
        id={id}
        name={life.name}
        reason={life.reason}
        answer={life.answer ?? null}
        explained={explained}
        place={place}
      />
    );
  }
  // The mark that started its turn says the minute already: the line does not say it again.
  const startedAt = turnStartOf(item);
  const timed =
    startedAt === null || Math.floor(startedAt / 60_000) !== Math.floor(item.at / 60_000);
  return (
    <EndedLine
      item={item}
      kind={life.kind}
      name={life.name}
      reason={life.reason}
      glyph={glyph}
      at={item.at}
      place={place}
      start={start}
      timed={timed}
    />
  );
}

/** A notice with a subject is something the agent or the team did: it has its own drawing. */
function noticeBody(
  item: NoticeItem,
  place: RowPlace,
  content: ReactNode,
  previous: TimelineRow | null = null,
): ReactNode {
  if ((item.notice.life ?? null) !== null) {
    // The agent's words right above, in the same turn, say why: the card only asks.
    // (Right above: its last words, or the quiet end of the turn they closed.)
    const explained =
      item.turnId !== null &&
      ((previous?.kind === 'text' && previous.item.turnId === item.turnId) ||
        (previous?.kind === 'footer' &&
          previous.item.turnId === item.turnId &&
          previous.texts.length > 0));
    // Right under the words that explain it, it is one more piece of their run: one face.
    const joined = explained ? { ...place, startsRun: false, separator: null } : place;
    return <LifeNotice item={item} place={joined} explained={explained} />;
  }
  switch (item.notice.subject?.kind) {
    case NOTIFIED:
      return <NotifyLine item={item} place={place} />;
    case REFUSED:
      return <RefusedLine item={item} place={place} />;
    case 'memory':
      return <MemoryNotice row={asRow(item)} place={place} />;
    case 'question':
      return <QuestionNotice row={asRow(item)} place={place} content={content} />;
    case 'routine':
      return <RoutineNotice row={asRow(item)} place={place} content={content} />;
    case 'delegation':
      return <DelegationLine item={item} fallback={content} place={place} />;
    case 'message':
      return <MessageLine item={item} fallback={content} />;
    case 'briefing':
      return <BriefingMark item={item} fallback={content} />;
    case 'proposal':
      return (
        <AgentAside place={place}>
          <ProposalCard item={item} fallback={content} />
        </AgentAside>
      );
    case 'checkIn':
      return (
        <AgentAside place={place}>
          <CheckInCard item={item} fallback={content} />
        </AgentAside>
      );
    case 'agentMade':
      return (
        <AgentAside place={place}>
          <MadeCard item={item} fallback={content} />
        </AgentAside>
      );
    case 'goal':
      return (
        <AgentAside place={place}>
          <GoalCard item={item} fallback={content} />
        </AgentAside>
      );
    case 'codeWork':
      return (
        <AgentAside place={place}>
          <CodeWorkCard item={item} fallback={content} />
        </AgentAside>
      );
    case 'draft':
      return (
        <AgentAside place={place}>
          <DraftCard item={item} fallback={content} />
        </AgentAside>
      );
    case 'app':
      return (
        <AgentAside place={place}>
          <LapsedCard item={item} fallback={content} />
        </AgentAside>
      );
    case 'nudge':
      return (
        <AgentAside place={place}>
          <NudgeCard item={item} fallback={content} />
        </AgentAside>
      );
    default:
      if (place.author === 'agent') return <AgentAside place={place}>{content}</AgentAside>;
      return <div className="ab-row ab-inset">{content}</div>;
  }
}

function body(
  row: TimelineRow,
  place: RowPlace,
  info: TimelineRowInfo,
  /** Settings shows what a tool thinks. */
  thoughts: boolean,
): ReactNode {
  const { content } = info;
  switch (row.kind) {
    case 'user':
      switch (row.item.origin?.kind) {
        // The request for a briefing is the engine's, with the facts it gathered: its mark says it.
        case 'briefing':
          return null;
        case 'greeting':
          return <HelloMarker at={row.item.at} />;
        // The app asking the chief to greet: the greeting itself is all that shows.
        case 'presence':
          return null;
        // The app waking the chief to read its plan, or an agent with what Code made: the plan
        // and the work's own card say it, and the agent's words follow.
        case 'goal':
        case 'code':
          return null;
        case 'routine':
          return <RoutineMarker row={row} place={place} />;
        case 'watch':
          return <WatchMarker row={row} />;
        default:
          if (place.author === 'peer') return <PeerMessage row={row} place={place} />;
          return <PersonMessage row={row} place={place} content={content} />;
      }
    case 'text':
      return <AgentText row={row} place={place} next={info.next} content={content} />;
    case 'work':
      // A turn's work reads as one line of what was done; nothing at all when no step says anything.
      if (!showsWork(row, thoughts)) return null;
      return <TurnWork row={row} place={place} />;
    case 'notice':
      return noticeBody(row.item, place, content, info.previous);
    case 'notices':
      // Notices that came together fold into one line, unless one of them has a drawing of its own.
      if (!row.items.some((item) => isTeamNotice(item) || isOwnLine(item))) {
        return <div className="ab-row ab-inset">{content}</div>;
      }
      return row.items.map((item, index) => {
        // One that came long after the one before it is a moment of its own: under its own
        // time, in a run of its own (an answered "Kept" never reads as the answer of a card
        // about another routine right above it).
        const before = row.items[index - 1];
        const apart = before !== undefined && item.at - before.at > TIME_GAP_MS;
        const at =
          index === 0
            ? place
            : apart
              ? {
                  ...place,
                  startsRun: true,
                  separator: 'time' as const,
                  at: item.at,
                  turnId: item.turnId,
                }
              : { ...place, startsRun: false, separator: null };
        return (
          <Fragment key={item.id}>
            {apart && <Separator at={item.at} kind="time" />}
            {noticeBody(item, at, <NoticeLine item={item} />, index === 0 ? info.previous : null)}
          </Fragment>
        );
      });
    case 'request':
      // Settled, it is one line in the words it has among the steps: "Allowed once · Open …?".
      if (!requestStands(row.item.request)) {
        return (
          <AgentAside place={place}>
            <SettledAsk item={row.item} />
          </AgentAside>
        );
      }
      return <AgentAside place={place}>{content}</AgentAside>;
    case 'footer':
      if (isSilent(row)) {
        if (row.item.turnId === null) return null;
        return <TurnEnd row={row} turnId={row.item.turnId} previous={info.previous} />;
      }
      return (
        <div className="ab-row ab-inset">
          <FailureLine
            summary={row.item.summary}
            turnId={row.item.turnId}
            reason={row.reason}
            latest={info.latest}
            stepSaid={endsInFailedStep(info.previous)}
          />
        </div>
      );
    case 'working':
      // The activity line under the conversation says it, with the agent's character.
      return null;
    default:
      return <div className="ab-row ab-inset">{content}</div>;
  }
}

/**
 * A settled ask on a line of its own, in the words it has among the steps; `verdict` names how
 * it ended when the row has more to say than its choice ("Answered by Vera").
 */
function SettledAsk({
  item,
  verdict: given = null,
}: {
  readonly item: RequestItem;
  readonly verdict?: string | null;
}) {
  const r = useStrings(readingStrings);
  const verdict = given ?? askVerdict(item.request, r);
  return (
    <WorkRow node={{ item, children: [] }} titled {...(verdict === undefined ? {} : { verdict })} />
  );
}

/** Whether the row before a turn's end is its work, ending in a step that failed (and says so). */
function endsInFailedStep(previous: TimelineRow | null): boolean {
  if (previous?.kind !== 'work') return false;
  const last = previous.nodes.at(-1)?.item;
  return last?.kind === 'tool' && last.tool.status === 'failed';
}

/** A line that says its own time: what started a turn, the end of a routine or a watch. */
/** The line that says an agent starts here: it says its own moment, whole. */
const isHello = (row: TimelineRow): boolean =>
  row.kind === 'user' && row.item.origin?.kind === 'greeting';

const isMarker = (row: TimelineRow): boolean =>
  (row.kind === 'user' &&
    (row.item.origin?.kind === 'routine' || row.item.origin?.kind === 'watch')) ||
  (row.kind === 'notice' && row.item.notice.code === 'ended' && row.item.notice.life != null);

function BubbleRow({ row, info }: { readonly row: TimelineRow; readonly info: TimelineRowInfo }) {
  const place = placeRow(row, info.previous, info.next);
  const { showReasoning } = useThread();
  // A line that says its own time is not under a separator that says it again: the day, once.
  const marker = isMarker(row);
  return (
    <>
      {place.separator !== null &&
        place.at !== null &&
        !isHello(row) &&
        !(marker && place.separator === 'time') && (
          <Separator at={place.at} kind={place.separator} dayOnly={marker} />
        )}
      {body(row, place, info, showReasoning)}
    </>
  );
}
