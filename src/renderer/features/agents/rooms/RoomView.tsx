/**
 * A room: several agents the person talks to at once. The header stacks the
 * members' characters, each showing its state, so who is answering is seen
 * at a glance; every message says who wrote it; a notice about a member
 * points to that member's own conversation, where requests are answered.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Agent, AttentionItem, Room, RoomMessage } from '../../../../shared/agents';
import { ownWords } from '../../../../shared/own-words';
import { host } from '../../../lib/host';
import { useLanguage, useStrings } from '../../../lib/i18n';
import { Button } from '../../../ui/Button';
import { CopyButton } from '../../../ui/CopyButton';
import { EmptyState } from '../../../ui/EmptyState';
import { Icon } from '../../../ui/Icon';
import { IconButton } from '../../../ui/IconButton';
import {
  ChatDrop,
  Composer,
  type ComposerHandle,
  type ComposerMessage,
  type FileSearch,
} from '../../composer';
import { hostAttachSource } from '../../composer/host-attach';
import { useHeaderNames, useWhileVisible } from '../../shell';
import { Prose, ThreadStage, UserAttachments } from '../../thread';
import { formatReset } from '../../thread/format';
import { MicButton } from '../../voice/MicButton';
import { RecorderStrip } from '../../voice/RecorderStrip';
import { useDictation } from '../../voice/useDictation';
import { AgentFace } from '../AgentFace';
import { fail, markRead } from '../actions';
import { chiefStrings } from '../chief/strings';
import { agentPaint } from '../colors';
import { clock } from '../format';
import { readsAsPage } from '../page';
import { useRoomOnScreen } from '../services';
import { type AgentsState, agentOf, useAgents } from '../store';
import { addToTalk, loadOlderTalk, openAt, openTalk, type RoomTalk, useTeam } from '../team';
import { plainLine } from '../text';
import { EVERYONE_WORDS, everyoneWord, mentionsIn, partsOf } from './mentions';
import { openRoomDialog } from './RoomDialog';
import { MemberStack, membersOf } from './RoomRows';
import { waitingNotices } from './settled';

const NOTICE_WORDS = {
  paused: 'noticePaused',
  limited: 'noticeLimited',
  request: 'noticeRequest',
  failed: 'noticeFailed',
  stopped: 'noticeStopped',
} as const;

const openExternal = (url: string): void => {
  if (/^https?:/i.test(url)) window.open(url, '_blank', 'noopener,noreferrer');
};

/** The members answering in this room right now: each one's own conversation for it is at work. */
function answeringIn(room: Room, members: readonly Agent[], state: AgentsState): readonly Agent[] {
  return members.filter((agent) => {
    const status = state.statuses[agent.id];
    if (status?.state !== 'working') return false;
    const talk = (state.conversations[agent.id] ?? []).find(
      (entry) => entry.thread.id === status.threadId,
    );
    return talk?.roomId === room.id;
  });
}

function Stamp({ at }: { readonly at: number }) {
  const language = useLanguage();
  return (
    <time className="ab-time" dateTime={new Date(at).toISOString()}>
      {clock(at, language)}
    </time>
  );
}

/** What a message answers, in one quiet line above it. */
function Quote({
  message,
  state,
}: {
  readonly message: RoomMessage | undefined;
  readonly state: AgentsState;
}) {
  if (message === undefined) return null;
  // What the person said needs no name: a quote without one is theirs.
  const name =
    message.agentId === null ? null : (agentOf(state, message.agentId)?.name ?? message.name);
  // A picture sent alone is quoted by its name.
  const said =
    plainLine(message.text) ||
    (message.attachments ?? [])
      .map((attachment) => (attachment.kind === 'selection' ? attachment.path : attachment.name))
      .join(', ');
  return (
    <span className="rm-quote">
      <Icon name="reply" size={12} />
      {name !== null && <span className="rm-quote-name">{name}</span>}
      <span className="rm-quote-text">{said.slice(0, 160)}</span>
    </span>
  );
}

interface RowProps {
  readonly message: RoomMessage;
  readonly before: RoomMessage | undefined;
  readonly after: RoomMessage | undefined;
  readonly members: readonly Agent[];
  readonly state: AgentsState;
  readonly quoted: RoomMessage | undefined;
  /** The next message shows a quote of its own, which ends this run. */
  readonly afterQuotes: boolean;
  /** A notice about a request: whether that request still waits for the person. */
  readonly waits: boolean;
  readonly onReply: (message: RoomMessage) => void;
}

/** Two messages belong to one run: the same author, close in time, nothing between. */
const sameRun = (a: RoomMessage | undefined, b: RoomMessage): boolean =>
  a !== undefined &&
  a.kind === 'message' &&
  b.kind === 'message' &&
  a.agentId === b.agentId &&
  Math.abs(b.at - a.at) < 5 * 60_000;

function MessageRow({
  message,
  before,
  after,
  members,
  state,
  quoted,
  afterQuotes,
  waits,
  onReply,
}: RowProps) {
  const s = useStrings(chiefStrings);
  const language = useLanguage();
  const agent = agentOf(state, message.agentId);
  const name = agent?.name ?? message.name ?? s.someone;

  if (message.kind === 'notice') {
    // A request answered in the member's conversation asks nothing more here.
    const settled = message.code === 'request' && !waits;
    // Drawn from the notice's code (and, at a plan limit, when it resets), in the app's words and time.
    const words = settled
      ? s.noticeRequestSettled(name)
      : message.code === 'limited' && message.resetsAt !== null
        ? s.noticeLimitedUntil(name, formatReset(message.resetsAt, Date.now(), language))
        : message.code === null
          ? message.text
          : s[NOTICE_WORDS[message.code]](name);
    const { agentId, threadId, itemId } = message;
    return (
      <div
        className="ab-row ab-marker rm-notice"
        data-notice={message.code ?? ''}
        data-settled={settled ? '' : undefined}
      >
        <span className="ab-marker-text">{words}</span>
        {agentId !== null &&
          agent !== null &&
          !settled &&
          (message.code === 'request' || threadId !== null) && (
            <Button
              size={24}
              data-action="open-own"
              onClick={() => openAt(agentId, threadId, itemId)}
            >
              {s.openItsConversation}
            </Button>
          )}
      </div>
    );
  }

  const starts = !sameRun(before, message) || quoted !== undefined;
  const ends = after === undefined || !sameRun(message, after) || afterQuotes;
  const marks = { 'data-start': starts ? '' : undefined, 'data-end': ends ? '' : undefined };

  if (message.agentId === null) {
    // The names that open the message are for the tools: the tiles above say them.
    const words = ownWords(message.text, message.attachments);
    return (
      <div className="ab-row ab-person" data-message={message.id} {...marks}>
        {quoted !== undefined && <Quote message={quoted} state={state} />}
        <div className="th-user">
          {message.attachments !== undefined && message.attachments.length > 0 && (
            <UserAttachments attachments={message.attachments} />
          )}
          <div className="th-user-line">
            {words !== '' && (
              <div className="th-user-bubble">
                <div className="th-user-text">
                  {partsOf(words, members).map((part, index) =>
                    part.mention === null ? (
                      // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one text never reorder
                      <span key={index}>{part.text}</span>
                    ) : (
                      // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one text never reorder
                      <span key={index} className="rm-mention">
                        {part.text}
                      </span>
                    ),
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="ab-row ab-agent rm-said"
      data-long={readsAsPage(message.text) ? '' : undefined}
      data-message={message.id}
      data-author={message.agentId}
      style={agent === null ? undefined : agentPaint(agent.color)}
      {...marks}
    >
      <span className="ab-gutter">
        {starts && agent !== null && <AgentFace agent={agent} size={24} still />}
      </span>
      <div className="rm-said-body">
        {starts && <span className="rm-author">{name}</span>}
        {quoted !== undefined && <Quote message={quoted} state={state} />}
        <div className="ab-bubble">
          <Prose text={message.text} onOpenLink={openExternal} />
        </div>
      </div>
      <span className="ab-meta">
        <Stamp at={message.at} />
        <IconButton
          label={s.reply}
          icon="reply"
          size={24}
          data-action="reply"
          onClick={() => onReply(message)}
        />
        <CopyButton text={() => message.text} size={24} tooltipSide="top" />
      </span>
    </div>
  );
}

function Talk({
  room,
  talk,
  members,
  state,
  attention,
  sends,
  onReply,
}: {
  readonly room: Room;
  readonly talk: RoomTalk;
  readonly members: readonly Agent[];
  readonly state: AgentsState;
  readonly attention: readonly AttentionItem[];
  /** How many messages the person sent from the field: each one takes the view to the end. */
  readonly sends: number;
  readonly onReply: (message: RoomMessage) => void;
}) {
  const s = useStrings(chiefStrings);
  const scroller = useRef<HTMLDivElement>(null);
  const waiting = useMemo(
    () => waitingNotices(talk.messages, attention),
    [talk.messages, attention],
  );
  // The view follows what is said while the person reads the end of it.
  const follows = useRef(true);
  const count = talk.messages.length;
  const last = talk.messages[count - 1]?.id;
  const mine =
    talk.messages[count - 1]?.agentId === null && talk.messages[count - 1]?.kind === 'message';
  const sentBefore = useRef(sends);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new last message, or one on its way, is what moves the view
  useLayoutEffect(() => {
    const element = scroller.current;
    if (element === null) return;
    // What the person just said is always brought into view, from the press on Send: an answer can
    // come with it, and then it is not the last one.
    if (mine || sentBefore.current !== sends) follows.current = true;
    sentBefore.current = sends;
    if (follows.current) element.scrollTop = element.scrollHeight;
  }, [last, sends]);
  // A message keeps growing after it lands (code is colored, pictures load): stay at the end.
  useLayoutEffect(() => {
    const element = scroller.current;
    const column = element?.firstElementChild;
    if (element === null || column === null || column === undefined) return;
    const watch = new ResizeObserver(() => {
      if (follows.current) element.scrollTop = element.scrollHeight;
    });
    watch.observe(column);
    return () => watch.disconnect();
  }, []);
  const byId = useMemo(
    () => new Map(talk.messages.map((message) => [message.id, message])),
    [talk.messages],
  );
  /**
   * The message a reply quotes. An answer that stands right under what it
   * answers (alone, or among the other answers to it) quotes nothing: its
   * place already says it.
   */
  const quotedAt = (index: number): RoomMessage | undefined => {
    const message = talk.messages[index];
    if (message === undefined || message.replyTo === null) return undefined;
    for (let at = index - 1; at >= 0; at -= 1) {
      const above = talk.messages[at];
      if (above === undefined) break;
      if (above.id === message.replyTo) return undefined;
      if (above.replyTo !== message.replyTo) break;
    }
    return byId.get(message.replyTo);
  };
  return (
    // The thread's own root: what scrolls under the dock dissolves there, as in a conversation.
    <div className="th-root">
      <div
        ref={scroller}
        className="th-scroll rm-scroll"
        onScroll={(event) => {
          const element = event.currentTarget;
          follows.current = element.scrollHeight - element.scrollTop - element.clientHeight < 80;
        }}
      >
        <div className="th-col ag-thread rm-thread" data-room-thread={room.id}>
          {talk.hasOlder && (
            <div className="ab-row ab-marker">
              <Button size={24} loading={talk.loadingOlder} onClick={() => loadOlderTalk(room.id)}>
                {s.olderMessages}
              </Button>
            </div>
          )}
          {talk.messages.map((message, index) => (
            <MessageRow
              key={message.id}
              message={message}
              before={talk.messages[index - 1]}
              after={talk.messages[index + 1]}
              members={members}
              state={state}
              quoted={quotedAt(index)}
              afterQuotes={quotedAt(index + 1) !== undefined}
              waits={waiting.has(message.id)}
              onReply={onReply}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

export function RoomView({ room }: { readonly room: Room }) {
  const s = useStrings(chiefStrings);
  const language = useLanguage();
  const state = useAgents();
  const team = useTeam();
  const members = membersOf(room, state.agents);
  const talk = team.talks[room.id];
  const composer = useRef<ComposerHandle>(null);
  // The field row is the same wherever a message is written: a room's has the microphone too.
  const dictation = useDictation({ onText: (text) => composer.current?.insertText(text) });
  const [replyTo, setReplyTo] = useState<RoomMessage | null>(null);
  const [sends, setSends] = useState(0);
  useEffect(() => openTalk(room.id), [room.id]);
  useRoomOnScreen(room.id);

  // Seen where they arrive: with the room on screen in a focused window, each member's
  // conversation for it is read, so its answers wait for nobody and stay out of the counts.
  // One string, so the effect runs when the set changes and not on every render.
  const unseen = useMemo(() => {
    const own = new Set(
      (talk?.messages ?? []).flatMap((m) => (m.threadId === null ? [] : [m.threadId])),
    );
    return members
      .flatMap((agent) =>
        (state.conversations[agent.id] ?? []).flatMap((entry) =>
          entry.thread.unread && own.has(entry.thread.id) ? [entry.thread.id] : [],
        ),
      )
      .join(' ');
  }, [talk?.messages, members, state.conversations]);
  useWhileVisible('agents', () => {
    if (unseen === '') return;
    const mark = (): void => {
      if (!document.hasFocus()) return;
      for (const threadId of unseen.split(' ')) markRead(threadId);
    };
    mark();
    window.addEventListener('focus', mark);
    return () => window.removeEventListener('focus', mark);
  }, [unseen]);

  const hostAgent = members.find((agent) => agent.id === room.hostId) ?? members[0] ?? null;
  const answering = answeringIn(room, members, state);

  const search: FileSearch = useCallback(
    async (query) => {
      const asked = query.trim().toLowerCase();
      const everyone = everyoneWord(language);
      return [
        ...members
          .filter((agent) => agent.name.toLowerCase().includes(asked))
          .map((agent) => ({
            path: agent.name,
            name: agent.name,
            folder: false,
            // A menu row is a mark and a name: the role is in the roster, not here.
            lead: <AgentFace agent={agent} size={16} still hint={false} />,
          })),
        ...(everyone.includes(asked) || EVERYONE_WORDS.some((word) => word.includes(asked))
          ? [
              {
                path: everyone,
                name: s.everyone,
                folder: false,
                lead: <Icon name="users" />,
              },
            ]
          : []),
      ];
    },
    [members, s, language],
  );

  /** Stops every member that is answering here: each one's own conversation for the room. */
  const stop = async (): Promise<void> => {
    const threads = answering.flatMap((agent) => {
      const threadId = state.statuses[agent.id]?.threadId ?? null;
      return threadId === null ? [] : [threadId];
    });
    await Promise.all(
      threads.map((threadId) => host.call('sessions.interrupt', { threadId }).catch(fail)),
    );
  };

  const send = async (message: ComposerMessage): Promise<void> => {
    const text = message.text.trim();
    if (text === '' && message.attachments.length === 0) return;
    const answered = replyTo;
    setReplyTo(null);
    setSends((count) => count + 1);
    try {
      const { message: posted } = await host.call('agents.postToRoom', {
        roomId: room.id,
        text,
        mentions: [...mentionsIn(text, members)],
        replyTo: answered?.id ?? null,
        attachments: message.attachments,
      });
      addToTalk(posted);
    } catch (error) {
      fail(error);
      setReplyTo(answered);
      composer.current?.setDraft(message.draft);
    }
  };

  const reply = (message: RoomMessage): void => {
    setReplyTo(message);
    composer.current?.focus();
  };
  const replyName =
    replyTo === null
      ? ''
      : (agentOf(state, replyTo.agentId ?? '')?.name ?? replyTo.name ?? s.someone);
  const empty = talk?.phase === 'ready' && talk.messages.length === 0;
  // The room's name is written in this header, so the title bar's path does not write it again.
  useHeaderNames('agents');

  return (
    <div
      className="ag-room rm-room"
      data-room={room.id}
      data-busy={answering.length > 0 ? '' : undefined}
    >
      <header className="ag-head ui-glass" data-weight="bar">
        <MemberStack members={members} state={state} size={24} live />
        <div className="ag-head-who">
          <span className="ag-head-title">
            <span className="ag-head-name">{room.name}</span>
          </span>
          <span className="ag-head-role">{members.map((agent) => agent.name).join(', ')}</span>
        </div>
        <IconButton
          label={s.editRoomTitle}
          icon="sliders"
          data-control="edit-room"
          onClick={() => openRoomDialog(room)}
        />
      </header>
      {talk?.phase === 'error' ? (
        <EmptyState
          icon="circle-alert"
          title={s.roomUnread}
          action={
            <Button size={28} variant="outline" onClick={() => openTalk(room.id)}>
              {s.retry}
            </Button>
          }
        />
      ) : (
        <ThreadStage
          className="ag-stage"
          empty={empty}
          greeting={
            <span className="ag-hello">
              <MemberStack members={members} state={state} size={56} />
              <span className="sr-only">{room.name}</span>
              <span className="ag-hello-words">
                <span className="ag-hello-intro">
                  {hostAgent === null ? s.roomHasNoHost : s.roomHello(hostAgent.name)}
                </span>
                <span className="ag-hello-ask">{s.roomFirst}</span>
              </span>
            </span>
          }
          status={
            <>
              {answering.length > 0 && (
                <div className="ag-activity" role="status" data-state="working">
                  <span className="rm-answering">
                    {answering.slice(0, 3).map((agent) => (
                      <AgentFace
                        key={agent.id}
                        agent={agent}
                        status={state.statuses[agent.id]}
                        size={20}
                        hint={false}
                      />
                    ))}
                  </span>
                  <span className="ag-activity-words">
                    {answering.length === 1
                      ? s.answering(answering[0]?.name ?? '')
                      : s.answeringMany(answering.length)}
                  </span>
                </div>
              )}
              {replyTo !== null && (
                <div
                  className="rm-replying"
                  role="status"
                  data-chip="own"
                  data-replying={replyTo.id}
                >
                  <Icon name="reply" size={14} />
                  <span className="rm-replying-text">{s.replyingTo(replyName)}</span>
                  <IconButton
                    label={s.cancelReply}
                    icon="x"
                    size={24}
                    onClick={() => setReplyTo(null)}
                  />
                </div>
              )}
            </>
          }
          composer={
            <Composer
              ref={composer}
              presentation="pill"
              threadId={`room:${room.id}`}
              providers={state.providers}
              providerId={hostAgent?.providerId ?? null}
              controls={[]}
              onControlChange={() => undefined}
              files={search}
              attach={hostAttachSource}
              onSend={send}
              // While a member answers the field can stop it; a message still goes out at once.
              state={answering.length > 0 ? 'running' : 'idle'}
              sendsAtOnce
              onStop={stop}
              placeholder={s.messageRoom(room.name)}
              autoFocus
              microphone={<MicButton dictation={dictation} />}
              recording={dictation.active ? <RecorderStrip dictation={dictation} /> : undefined}
            />
          }
        >
          <ChatDrop composer={composer} />
          {talk?.phase === 'ready' && talk.messages.length > 0 && (
            <Talk
              room={room}
              talk={talk}
              members={members}
              state={state}
              attention={team.attention.items}
              sends={sends}
              onReply={reply}
            />
          )}
        </ThreadStage>
      )}
    </div>
  );
}
