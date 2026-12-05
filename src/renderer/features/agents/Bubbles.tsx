/**
 * The bubbles presentation of a conversation: what the timeline draws for
 * each row when the thread belongs to an agent. The rows, their order, the
 * scrolling and the work rows are the timeline's; only the dress is ours.
 */
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import type { FileEntry } from '../../../shared/files';
import { isRunnablePath } from '../../../shared/files';
import { host } from '../../lib/host';
import { useLanguage, useStrings } from '../../lib/i18n';
import { Button } from '../../ui/Button';
import { CopyButton } from '../../ui/CopyButton';
import { Icon } from '../../ui/Icon';
import { IconButton } from '../../ui/IconButton';
import { Input } from '../../ui/Input';
import { MiddleTruncate } from '../../ui/Row';
import { Face } from '../motif/face/Face';
import { ImageViewer, type TimelineRow, type TimelineRowInfo } from '../thread';
import { AgentFace } from './AgentFace';
import { fail, messageOf } from './actions';
import { agentColor } from './colors';
import { clock, dayLabel, sizeWords } from './format';
import { useMemories } from './memory';
import { isSilent, placeRow, type RowPlace } from './model';
import { useRoom } from './room-context';
import { focusDetails, useAgents } from './store';
import { agentsStrings } from './strings';
import { isHello } from './text';

type Row<K extends TimelineRow['kind']> = Extract<TimelineRow, { kind: K }>;

/** What the timeline is handed as `renderRow`. One function for every conversation. */
export function renderBubbleRow(row: TimelineRow, info: TimelineRowInfo): ReactNode {
  return <BubbleRow row={row} info={info} />;
}

function Separator({ at, kind }: { readonly at: number; readonly kind: 'day' | 'time' }) {
  const s = useStrings(agentsStrings);
  const language = useLanguage();
  const time = clock(at, language);
  return (
    <div className="ab-separator">
      <time dateTime={new Date(at).toISOString()}>
        {kind === 'day' ? `${dayLabel(at, Date.now(), language, s)} · ${time}` : time}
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

const runMarks = (place: RowPlace) => ({
  'data-start': place.startsRun ? '' : undefined,
  'data-end': place.endsRun ? '' : undefined,
});

function AgentText({
  row,
  place,
  content,
}: {
  readonly row: Row<'text'>;
  readonly place: RowPlace;
  readonly content: ReactNode;
}) {
  const { agent } = useRoom();
  // A message that is being written when it appears rises into place; one read from history is just there.
  const [arriving] = useState(row.item.streaming);
  return (
    <div className="ab-row ab-agent" {...runMarks(place)} data-enter={arriving ? '' : undefined}>
      <span className="ab-gutter">
        {place.startsRun && <AgentFace agent={agent} size={24} light={false} />}
      </span>
      <div className="ab-bubble">{content}</div>
      <span className="ab-meta">
        <Stamp at={row.item.at} />
        {!row.item.streaming && (
          <CopyButton text={() => row.item.text} size={24} tooltipSide="top" />
        )}
      </span>
    </div>
  );
}

/** Something of the agent's that is no bubble (a notice, a request): in line with its words, under its face. */
function AgentAside({
  place,
  children,
}: {
  readonly place: RowPlace;
  readonly children: ReactNode;
}) {
  const { agent } = useRoom();
  return (
    <div className="ab-row ab-agent ab-aside" {...runMarks(place)}>
      <span className="ab-gutter">
        {place.startsRun && <AgentFace agent={agent} size={24} light={false} />}
      </span>
      <div className="ab-aside-body">{children}</div>
    </div>
  );
}

function AgentWork({ place, content }: { readonly place: RowPlace; readonly content: ReactNode }) {
  const { agent } = useRoom();
  return (
    <div className="ab-row ab-agent ab-work" {...runMarks(place)}>
      <span className="ab-gutter">
        {place.startsRun && <AgentFace agent={agent} size={24} light={false} />}
      </span>
      <div className="ab-work-body">{content}</div>
    </div>
  );
}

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
  const { questions } = useAgents();
  const origin = row.item.origin;
  const answer = origin?.kind === 'answer';
  // An answer to an earlier question reaches the agent wrapped in a sentence; the person said only the answer.
  const said = origin?.kind === 'answer' ? (questions[origin.questionId]?.answer ?? null) : null;
  return (
    <div className="ab-row ab-person" {...runMarks(place)}>
      {answer && <span className="ab-caption">{s.answerMarker}</span>}
      {said === null ? (
        content
      ) : (
        <div className="th-user">
          <div className="th-user-line">
            <div className="th-user-bubble" title={row.item.text}>
              <div className="th-user-text">{said}</div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** A turn a routine started: a marker in the middle, and what the agent was told. */
function RoutineMarker({ row }: { readonly row: Row<'user'> }) {
  const s = useStrings(agentsStrings);
  const origin = row.item.origin;
  if (origin?.kind !== 'routine') return null;
  return (
    <div className="ab-row ab-marker">
      <button
        type="button"
        className="ab-marker-chip"
        onClick={() => focusDetails('routines', origin.routineId)}
      >
        <Icon name="alarm-clock" size={12} />
        <span>{s.routineMarker(origin.name)}</span>
        <Stamp at={row.item.at} />
      </button>
      <p className="ab-marker-text">{row.item.text}</p>
    </div>
  );
}

/** A message another agent sent this one: its face, its name, its words. */
function PeerMessage({ row, place }: { readonly row: Row<'user'>; readonly place: RowPlace }) {
  const s = useStrings(agentsStrings);
  const { peer } = useRoom();
  const origin = row.item.origin;
  if (origin?.kind !== 'agent') return null;
  const sender = peer(origin.agentId);
  return (
    <div className="ab-row ab-agent ab-peer" {...runMarks(place)}>
      <span className="ab-gutter">
        {place.startsRun && sender !== null && (
          <Face seed={sender.faceSeed} color={agentColor(sender.color)} size={24} />
        )}
      </span>
      <div className="ab-peer-body">
        {place.startsRun && <span className="ab-caption">{s.fromAgent(origin.name)}</span>}
        <div className="ab-bubble ab-plain">{row.item.text}</div>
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
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  if (question === undefined || question.state !== 'open') {
    return <AgentAside place={place}>{content}</AgentAside>;
  }
  const answer = (value: string): void => {
    const given = value.trim();
    if (given === '' || busy) return;
    setBusy(true);
    host
      .call('agents.answerQuestion', { id, answer: given })
      .catch(fail)
      .finally(() => setBusy(false));
  };
  const free = question.allowText || question.options.length === 0;
  return (
    <AgentAside place={place}>
      <div className="ab-question" data-question={id}>
        <p className="ab-question-text">{question.text}</p>
        {question.options.length > 0 && (
          <div className="ab-question-options">
            {question.options.map((option) => (
              <Button key={option} size={28} variant="outline" onClick={() => answer(option)}>
                {option}
              </Button>
            ))}
          </div>
        )}
        <form
          className="ab-question-form"
          onSubmit={(event) => {
            event.preventDefault();
            answer(text);
          }}
        >
          {free && (
            <Input
              size={28}
              value={text}
              placeholder={s.questionPlaceholder}
              aria-label={s.questionPlaceholder}
              onChange={(event) => setText(event.currentTarget.value)}
            />
          )}
          {free && (
            <Button type="submit" size={28} variant="primary" loading={busy}>
              {s.questionSend}
            </Button>
          )}
          <Button
            size={28}
            onClick={() => void host.call('agents.dismissQuestion', { id }).catch(fail)}
          >
            {s.questionDismiss}
          </Button>
        </form>
      </div>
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

const PICTURE = /\.(?:png|jpe?g|gif|webp|bmp)$/i;

interface Made {
  readonly entry: FileEntry;
  readonly picture: string | null;
}

const samePlace = (path: string): string => path.replace(/\\/g, '/').toLowerCase();

/** One file the agent made or changed in its workspace: a picture inline, anything else as a card. */
function FileCard({ made }: { readonly made: Made }) {
  const s = useStrings(agentsStrings);
  const language = useLanguage();
  const [viewing, setViewing] = useState(false);
  const { entry, picture } = made;
  const open = (): void => {
    void host.call('files.openDefault', { path: entry.path }).catch((error: unknown) => {
      fail(new Error(s.fileNotOpened(messageOf(error))));
    });
  };
  const reveal = (): void => {
    void host.call('files.reveal', { path: entry.path }).catch(fail);
  };
  return (
    <div className="ab-file" data-file={entry.name}>
      {picture !== null ? (
        <button type="button" className="ab-file-picture" onClick={() => setViewing(true)}>
          <img src={picture} alt={entry.name} decoding="async" />
        </button>
      ) : (
        <span className="ab-file-glyph">
          <Icon name="file-text" />
        </span>
      )}
      <span className="ab-file-text">
        <MiddleTruncate text={entry.name} keep={10} />
        <span className="ab-file-size">{sizeWords(entry.size, language)}</span>
      </span>
      <span className="ab-file-tools">
        {!isRunnablePath(entry.path) && (
          <IconButton
            label={s.fileOpen}
            icon="external-link"
            size={24}
            tooltipSide="top"
            onClick={open}
          />
        )}
        <IconButton
          label={s.fileReveal}
          icon="folder-open"
          size={24}
          tooltipSide="top"
          onClick={reveal}
        />
      </span>
      {viewing && picture !== null && (
        <ImageViewer open={viewing} onOpenChange={setViewing} src={picture} name={entry.name} />
      )}
    </div>
  );
}

/** The files a finished turn left in the agent's workspace. Nothing when it left none. */
function TurnFiles({ turnId }: { readonly turnId: string }) {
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
          let picture: string | null = null;
          if (PICTURE.test(found.entry.name)) {
            picture = await host
              .call('files.readImage', { path: found.entry.path })
              .then((image) => image.dataUrl)
              .catch(() => null);
          }
          return { entry: found.entry, picture };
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
  if (made.length === 0) return null;
  return (
    <div className="ab-row ab-inset">
      <div className="ab-files">
        {made.map((entry) => (
          <FileCard key={entry.entry.path} made={entry} />
        ))}
      </div>
    </div>
  );
}

/**
 * The message the app itself sends when an agent is created. It is not the
 * person's, so it is no bubble: one quiet line says the agent starts here, and
 * what it was told is in the line's tooltip.
 */
function HelloMarker({ row }: { readonly row: Row<'user'> }) {
  const s = useStrings(agentsStrings);
  const { agent } = useRoom();
  return (
    <div className="ab-row ab-marker">
      <span className="ab-marker-note" title={row.item.text}>
        {s.createdMarker(agent.name)}
      </span>
    </div>
  );
}

function body(row: TimelineRow, place: RowPlace, content: ReactNode): ReactNode {
  switch (row.kind) {
    case 'user':
      if (place.author === 'routine') return <RoutineMarker row={row} />;
      if (place.author === 'peer') return <PeerMessage row={row} place={place} />;
      if (isHello(row.item.text)) return <HelloMarker row={row} />;
      return <PersonMessage row={row} place={place} content={content} />;
    case 'text':
      return <AgentText row={row} place={place} content={content} />;
    case 'work':
      return <AgentWork place={place} content={content} />;
    case 'notice': {
      const kind = row.item.notice.subject?.kind;
      if (kind === 'memory') return <MemoryNotice row={row} place={place} />;
      if (kind === 'question') return <QuestionNotice row={row} place={place} content={content} />;
      if (kind === 'routine') return <RoutineNotice row={row} place={place} content={content} />;
      if (place.author === 'agent') return <AgentAside place={place}>{content}</AgentAside>;
      return <div className="ab-row ab-inset">{content}</div>;
    }
    case 'request':
      return <AgentAside place={place}>{content}</AgentAside>;
    case 'footer':
      if (isSilent(row)) {
        return row.item.turnId === null ? null : <TurnFiles turnId={row.item.turnId} />;
      }
      return <div className="ab-row ab-inset">{content}</div>;
    case 'working':
      // The activity line under the conversation says it, with the agent's face.
      return null;
    default:
      return <div className="ab-row ab-inset">{content}</div>;
  }
}

function BubbleRow({ row, info }: { readonly row: TimelineRow; readonly info: TimelineRowInfo }) {
  const place = placeRow(row, info.previous, info.next);
  return (
    <>
      {place.separator !== null && place.at !== null && (
        <Separator at={place.at} kind={place.separator} />
      )}
      {body(row, place, info.content)}
    </>
  );
}
