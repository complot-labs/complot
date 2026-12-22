/**
 * An agent's room: its header, its conversation in bubbles, the line that says
 * what it is doing, and the composer.
 */
import {
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { Agent, AgentConversation, AgentStatus } from '../../../shared/agents';
import type { BrowserTab } from '../../../shared/browser';
import type {
  Item,
  QueuedMessage,
  RequestAnswer,
  Thread,
  ToolCall,
} from '../../../shared/sessions';
import { host } from '../../lib/host';
import { useLanguage, useStrings } from '../../lib/i18n';
import { Badge } from '../../ui/Badge';
import { Button } from '../../ui/Button';
import { ChevronControl } from '../../ui/ChevronControl';
import { confirm } from '../../ui/ConfirmDialog';
import { EmptyState } from '../../ui/EmptyState';
import { Icon } from '../../ui/Icon';
import { IconButton } from '../../ui/IconButton';
import { Menu, MenuItem, MenuSeparator } from '../../ui/Menu';
import {
  ChatDrop,
  Composer,
  type ComposerHandle,
  type ComposerMessage,
  type FileHit,
  type ProviderPick,
  type RowLevel,
} from '../composer';
import { hostAttachSource } from '../composer/host-attach';
import { editableMessage, rewriteQueued } from '../composer/host-queue';
import { ContinuingLine } from '../limits';
import { Face } from '../motif/face/Face';
import { Shimmer } from '../motif/indicator/Shimmer';
import { isPanelOpen, PanelToggle, shell, useHeaderNames, useWhileVisible } from '../shell';
import { useHoldFirstPicture } from '../shell/first-picture';
import {
  type FileRef,
  StatusLine,
  type ThreadActions,
  ThreadStage,
  type ThreadSuggestion,
} from '../thread';
import { MicButton } from '../voice/MicButton';
import { RecorderStrip } from '../voice/RecorderStrip';
import { useDictation } from '../voice/useDictation';
import { AgentFace } from './AgentFace';
import { AgentMenuItems } from './AgentMenu';
import { fail, markRead, sendToAgent, setPaused, updateAgent } from './actions';
import { useStepNow, workingWords } from './activity';
import { roomAgain, tryAgain } from './again';
import { useApps } from './apps';
import { renderBubbleRow } from './Bubbles';
import { asksFor } from './catalog/asks/families';
import { askStrings } from './catalog/asks/strings';
import { serviceOf, titleOf } from './catalog/parts';
import { useJump } from './chief/jump';
import { LeadMark } from './chief/mark';
import { chiefStrings } from './chief/strings';
import { agentColor, agentPaint } from './colors';
import { loadControls, useControls } from './controls';
import { useRoomConversation } from './conversation';
import { conversationDrafts } from './drafts';
import { GoalChips } from './goals/GoalChips';
import { withoutReadings } from './goals/model';
import { roomState } from './header-state';
import { arrivalWords, helloOf, isArrival } from './make/hello';
import { kindOf, LOOKS } from './make/kinds';
import { firstAsks } from './make/propose';
import { makeStrings } from './make/strings';
import { faceStateOf, folderLeaf, withoutMovedQuestions } from './model';
import { nameOf as pageName } from './panel/pages';
import {
  askOfQuestions,
  foldQuietRuns,
  withAsides,
  withOwnLines,
  withoutActTwice,
} from './reading/fold';
import { appStepOf } from './reading/words';
import {
  answeredMessages,
  FacesContext,
  type FacesNow,
  failedTurns,
  ReportedContext,
  type Room,
  RoomContext,
  reportedFailures,
} from './room-context';
import { useRoutines } from './routines';
import { AgentTimeline, useAgentOnScreen } from './services';
import { siteName } from './sites';
import { openStage } from './stage/stage';
import { chooseThread, focusDetails, shownConversation, useAgents } from './store';
import { type AgentsStrings, agentsStrings } from './strings';
import { ToolControls } from './ToolControls';
import { agentTabsNow, useAgentTab, useAgentTabsKept, useHolding } from './tabs';
import { openAt, useTeam } from './team';
import {
  callSaid,
  callWords,
  outcomeIsDrawn,
  refusedCredential,
  siteOf,
  withoutAskedStep,
  withoutLapsedPage,
  withoutRunningPageSteps,
  withoutSaidTwice,
  withoutStandingRequest,
} from './tool-words';

// ------------------------------------------------------------------ header

function conversationName(entry: AgentConversation, s: AgentsStrings): string {
  if (entry.main) return s.conversationMain;
  const title = entry.thread.title.trim();
  if (entry.routineId !== null) return title === '' ? s.routines : s.conversationRoutine(title);
  return entry.thread.titleSource === 'placeholder' || title === '' ? s.conversationSide : title;
}

function ConversationSwitcher({
  agent,
  shown,
  named,
}: {
  readonly agent: Agent;
  readonly shown: AgentConversation | null;
  /** The header has room to name a conversation that is not the main one. */
  readonly named: boolean;
}) {
  const s = useStrings(agentsStrings);
  const c = useStrings(chiefStrings);
  const state = useAgents();
  const { rooms } = useTeam();
  /** A conversation the agent holds for a room is named after the room. */
  const nameOf = (entry: AgentConversation): string => {
    const room = entry.roomId == null ? undefined : rooms.find((one) => one.id === entry.roomId);
    return room === undefined ? conversationName(entry, s) : c.inRoom(room.name);
  };
  const list = state.conversations[agent.id] ?? [];
  const ordered = [...list].sort(
    (a, b) => Number(b.main) - Number(a.main) || b.thread.updatedAt - a.thread.updatedAt,
  );

  const start = (main: boolean): void => {
    host
      .call('agents.newConversation', { agentId: agent.id, title: null, main })
      .then((made) => chooseThread(agent.id, made.main ? null : made.thread.id))
      .catch(fail);
  };
  const newMain = (): void => {
    void confirm({
      title: s.newMainTitle(agent.name),
      body: s.newMainBody,
      confirmLabel: s.newMainConfirm,
    }).then((yes) => {
      if (yes) start(true);
    });
  };
  const archive = (): void => {
    if (shown === null || shown.main) return;
    host
      .call('agents.archiveConversation', { threadId: shown.thread.id, archived: true })
      .then(() => chooseThread(agent.id, null))
      .catch(fail);
  };

  return (
    <Menu
      side="bottom"
      align="end"
      trigger={
        <ChevronControl
          icon="messages-square"
          aria-label={s.conversations}
          data-control="conversations"
          {...(shown === null || shown.main || !named ? {} : { label: nameOf(shown) })}
        />
      }
    >
      {ordered.map((entry) => (
        <MenuItem
          key={entry.thread.id}
          icon={
            entry.main
              ? 'message-square'
              : entry.roomId != null
                ? 'users'
                : entry.routineId === null
                  ? 'messages-square'
                  : 'alarm-clock'
          }
          current={shown?.thread.id === entry.thread.id}
          onSelect={() => chooseThread(agent.id, entry.main ? null : entry.thread.id)}
        >
          {nameOf(entry)}
        </MenuItem>
      ))}
      {ordered.length > 0 && <MenuSeparator />}
      {!agent.paused && (
        <MenuItem icon="message-square-plus" onSelect={() => start(false)}>
          {s.newSide}
        </MenuItem>
      )}
      {!agent.paused && agent.mainThreadId !== null && (
        <MenuItem icon="rotate-ccw" onSelect={newMain}>
          {s.newMain}
        </MenuItem>
      )}
      {shown !== null && !shown.main && shown.thread.archivedAt === null && (
        <MenuItem icon="archive" onSelect={archive}>
          {s.archiveConversation}
        </MenuItem>
      )}
    </Menu>
  );
}

/**
 * What gives way as the header narrows, in this order: the role (a line that helps, not one
 * that tells things apart; the style sheet drops it whole when it has no room for a few
 * words), then the name of a side conversation (its menu still says which), then the words
 * of the controls, then the tool's control itself (the details panel holds the same one) when
 * the name and its state would not be whole without its room. The agent's name is the last
 * thing to be cut.
 */
const NAMED_FROM = 600;
/** Under this width the character alone says the state: the words beside the name step out. */
const STATE_FROM = 420;
/** Under this width the brief is its glyph. */
const BRIEF_FROM = 720;

function levelFor(width: number): RowLevel {
  if (width >= 680) return 0;
  if (width >= 540) return 1;
  return 3;
}

/**
 * The head of an agent's room, over the conversation and its side panel alike, as a thread's is
 * in Code: whose room it is on the left, what it runs on and what can be done on the right.
 */
function RoomHeader({
  agent,
  status,
  shown,
  busy,
}: {
  readonly agent: Agent;
  readonly status: AgentStatus | undefined;
  readonly shown: AgentConversation | null;
  readonly busy: boolean;
}) {
  const s = useStrings(agentsStrings);
  const c = useStrings(chiefStrings);
  const language = useLanguage();
  // The agent's name is written in this header, so the title bar's path does not write it again.
  useHeaderNames('agents');
  const { providers } = useAgents();
  const { briefings } = useTeam();
  const writing = Object.values(briefings).some((briefing) => briefing.state === 'writing');
  const [asking, setAsking] = useState(false);
  const briefNow = (): void => {
    setAsking(true);
    host
      .call('agents.briefNow')
      .catch(fail)
      .finally(() => setAsking(false));
  };
  const head = useRef<HTMLElement>(null);
  const who = useRef<HTMLDivElement>(null);
  const model = useRef<HTMLSpanElement>(null);
  const [width, setWidth] = useState(0);
  // The tool's control steps out to the details panel when the name and its state need its room.
  const [modelOut, setModelOut] = useState(false);
  const modelRoom = useRef(0);
  const provider = providers.find((entry) => entry.id === agent.providerId) ?? null;
  const reading = useControls(provider?.id ?? null, agent.controls, provider?.state === 'ready');

  useLayoutEffect(() => {
    const element = head.current;
    if (element === null) return;
    setWidth(element.clientWidth);
    const observer = new ResizeObserver(() => setWidth(element.clientWidth));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Another tool's model: the agent moves there at once and the same conversation goes on; the
  // new tool hears it whole with the next message.
  const moveTool = (pick: ProviderPick): void => {
    void (async () => {
      const controls = await loadControls(pick.providerId).catch(() => []);
      const model = controls.find((control) => control.role === 'model');
      await updateAgent(agent.id, {
        providerId: pick.providerId,
        controls: model === undefined ? {} : { [model.id]: pick.modelId },
      });
    })();
  };

  // Beside its name, only what the conversation on screen does not show: what it does or asks in
  // another one (a press goes there), or the plan's limit.
  const state = roomState(status, shown?.thread.id ?? null, s, language);
  const stateShown = state !== null && width >= STATE_FROM;

  // Whether the name and its state are whole in what the controls leave them: each part's own
  // width (they clip, so their scroll width is what they need), against the line's room.
  // biome-ignore lint/correctness/useExhaustiveDependencies: new words or a new name are measured again
  useLayoutEffect(() => {
    const box = who.current;
    if (box === null) return;
    const measure = (): void => {
      const line = box.querySelector<HTMLElement>('.ag-head-title');
      const name = line?.querySelector<HTMLElement>('.ag-head-name');
      if (line === undefined || line === null || name === null || name === undefined) return;
      const badge = line.querySelector<HTMLElement>('.ag-head-state .ui-badge');
      const gap = Number.parseFloat(getComputedStyle(line).columnGap) || 0;
      const need = name.scrollWidth + (badge === null ? 0 : gap + badge.scrollWidth);
      const room = box.clientWidth;
      setModelOut((out) => {
        if (!out) {
          if (need <= room + 0.5 || model.current === null) return false;
          const headGap =
            head.current === null
              ? 0
              : Number.parseFloat(getComputedStyle(head.current).columnGap) || 0;
          modelRoom.current = model.current.offsetWidth + headGap;
          return true;
        }
        return need > room - modelRoom.current + 0.5;
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    const line = box.querySelector('.ag-head-title');
    if (line !== null) observer.observe(line);
    return () => observer.disconnect();
  }, [stateShown, state?.words, agent.name]);

  return (
    <header ref={head} className="ag-head ui-glass" data-weight="bar">
      <AgentFace agent={agent} status={status} size={24} hint="state" />
      <div ref={who} className="ag-head-who">
        {/* The name and its state stay on the one line shown; the role gives way first. */}
        <span className="ag-head-title">
          <span className="ag-head-name">
            {agent.name}
            {agent.primary && <LeadMark label={c.chiefOfStaff} />}
          </span>
          {stateShown && (
            <span className="ag-head-state" role="status" data-state={status?.state}>
              {state.threadId === null ? (
                <Badge tone={state.tone}>{state.words}</Badge>
              ) : (
                <button
                  type="button"
                  className="ag-head-go"
                  data-action="go-to-state"
                  onClick={() => openAt(agent.id, state.threadId, null)}
                >
                  <Badge tone={state.tone}>{state.words}</Badge>
                </button>
              )}
            </span>
          )}
        </span>
        {agent.role !== '' && <span className="ag-head-role">{agent.role}</span>}
      </div>

      {agent.primary &&
        !agent.paused &&
        (width >= BRIEF_FROM ? (
          <Button
            size={28}
            icon="calendar-clock"
            loading={asking || writing}
            data-action="brief-now"
            onClick={briefNow}
          >
            {c.briefNow}
          </Button>
        ) : (
          <IconButton
            label={c.briefNow}
            icon="calendar-clock"
            disabled={asking || writing}
            data-action="brief-now"
            onClick={briefNow}
          />
        ))}
      {provider !== null && reading.controls !== null && !modelOut && (
        <span ref={model} className="ag-head-model" data-control="model">
          <ToolControls
            scopeKey={`agent:${agent.id}`}
            providers={providers}
            provider={provider}
            controls={reading.controls}
            busy={busy}
            started={agent.mainThreadId !== null}
            level={levelFor(width)}
            onControlChange={(id, value) =>
              void updateAgent(agent.id, { controls: { [id]: value } })
            }
            onHandOff={moveTool}
          />
        </span>
      )}
      <ConversationSwitcher agent={agent} shown={shown} named={width >= NAMED_FROM} />
      <Menu
        side="bottom"
        align="end"
        trigger={<IconButton label={s.moreActions} icon="ellipsis" data-control="agent-menu" />}
      >
        <AgentMenuItems agent={agent} />
      </Menu>
      <PanelToggle />
    </header>
  );
}

// ----------------------------------------------------------- activity line

const APPEAR_MS = 750;
const LEAVE_MS = 500;

/** True once `active` has held for 750 ms, and for 500 ms after it ends. */
function useLingering(active: boolean): boolean {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setShown(active), active ? APPEAR_MS : LEAVE_MS);
    return () => clearTimeout(timer);
  }, [active]);
  return shown;
}

/** The newest card that waits, in this conversation. */
function cardIn(anchor: HTMLElement | null): HTMLElement | null {
  const cards = anchor
    ?.closest('.th-stage')
    ?.querySelectorAll<HTMLElement>('.th-scroll .th-request');
  return cards?.[cards.length - 1] ?? null;
}

/** Where what waits for the person is, when it is out of sight: `none` has no card here. */
type Away = 'above' | 'below' | 'none';

/**
 * Whether what waits for the person is out of sight, and on which side. With the card on screen
 * the card says it, and nothing else does (`null`).
 */
function useCardAway(
  anchor: RefObject<HTMLElement | null>,
  waiting: boolean,
  items: readonly Item[],
): Away | null {
  const [away, setAway] = useState<Away | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the card is looked for again when the list changes
  useEffect(() => {
    if (!waiting) {
      setAway(null);
      return;
    }
    const card = cardIn(anchor.current);
    const root = card?.closest('.th-scroll') ?? null;
    if (card === null || root === null) {
      setAway('none');
      return;
    }
    // Under the header or the dock is out of sight too.
    const observer = new IntersectionObserver(
      (entries) => {
        const seen = entries.at(-1);
        if (seen === undefined) return;
        const top = seen.rootBounds?.top ?? 0;
        setAway(seen.isIntersecting ? null : seen.boundingClientRect.top < top ? 'above' : 'below');
      },
      { root, rootMargin: '-64px 0px -120px 0px' },
    );
    observer.observe(card);
    return () => observer.disconnect();
  }, [anchor, waiting, items]);
  return waiting ? away : null;
}

export function ActivityLine({
  agent,
  status,
  working,
  held,
  waiting = false,
  go,
}: {
  readonly agent: Agent;
  readonly status: AgentStatus | undefined;
  readonly working: boolean;
  readonly held: boolean;
  /** It waits for the person and its card is out of sight: the line says what it waits for. */
  readonly waiting?: boolean;
  /** Brings that card back: the line is then a button, with an arrow to where the card is. */
  readonly go?: { readonly to: 'above' | 'below'; readonly run: () => void } | undefined;
}) {
  const s = useStrings(agentsStrings);
  const step = useStepNow(agent.id);
  const shown = useLingering(working || held || waiting);
  const words = held
    ? s.actHeld
    : waiting
      ? status?.state === 'waiting' && status.waitingFor === 'review'
        ? s.asksReview
        : s.asksAnswer
      : status === undefined || status.state !== 'working'
        ? s.actWorking
        : workingWords(status, s, step);
  // The words of the last moment stay while the line leaves.
  const last = useRef(words);
  if (working || held || waiting) last.current = words;
  if (!shown) return null;
  const state = held ? 'held' : waiting ? 'waiting' : 'working';
  if (state === 'waiting' && go !== undefined) {
    return (
      <button type="button" className="ag-activity" data-state="waiting" onClick={go.run}>
        <Icon name={go.to === 'above' ? 'arrow-up' : 'arrow-down'} size={14} />
        <span className="ag-activity-words">{last.current}</span>
      </button>
    );
  }
  return (
    <div className="ag-activity" role="status" data-state={state}>
      <Face
        seed={agent.faceSeed}
        color={agentColor(agent.color)}
        size={20}
        state={
          held || waiting
            ? 'waiting'
            : status?.state === 'working'
              ? faceStateOf(status)
              : 'working'
        }
      />
      <span key={last.current} className="ag-activity-words">
        {state === 'working' && status?.activityKind === 'thinking' ? (
          <Shimmer>{last.current}</Shimmer>
        ) : (
          last.current
        )}
      </span>
    </div>
  );
}

// ------------------------------------------------------------ take-over card

/**
 * The page is one press away and says itself when it opens, so its card needs no picture of it:
 * the site it is on, the agent's own sentence, and what to do.
 */
function TakeOverCard({ agent, tab }: { readonly agent: Agent; readonly tab: BrowserTab }) {
  const s = useStrings(agentsStrings);
  const apps = useApps();
  // A sign-in wall: the person signs in themselves, on the agent's computer.
  const signIn = tab.signIn === true;
  const site = siteName(tab.url, apps.apps);
  const name = pageName(tab) ?? s.emptyPage;
  const title = signIn ? s.signInTitle(agent.name, site) : s.takeOverTitle(agent.name);
  const [busy, setBusy] = useState(false);
  // Taken, the page fills the room: the real page, in the person's hands.
  const take = (): void => {
    setBusy(true);
    host
      .call('browser.takeOver', { tabId: tab.id })
      .then(() => openStage(agent.id, tab.id))
      .catch(fail)
      .finally(() => setBusy(false));
  };
  return (
    <section
      className="ag-takeover"
      aria-label={title}
      data-tab={tab.id}
      data-sign-in={signIn ? '' : undefined}
    >
      <span className="ag-takeover-icon">
        {tab.favicon !== null ? (
          <img src={tab.favicon} alt="" width={16} height={16} draggable={false} />
        ) : (
          <Icon name="globe" size={16} />
        )}
      </span>
      <div className="ag-takeover-text">
        <h2 className="ag-takeover-title">
          <span className="ag-takeover-name">{name}</span>
          {/* A page names itself; where it really is, is the address's to say. */}
          {site !== name && <span className="ag-takeover-site">{site}</span>}
        </h2>
        <p className="ag-takeover-why">{tab.request?.reason ?? title}</p>
        {tab.request?.lapsed === true && <p className="th-request-closed">{s.closedMeanwhile}</p>}
      </div>
      <div className="ag-takeover-actions">
        <Button
          size={28}
          onClick={() => void host.call('browser.dismissRequest', { tabId: tab.id }).catch(fail)}
        >
          {s.notNow}
        </Button>
        <Button
          variant="primary"
          size={28}
          icon="hand"
          loading={busy}
          data-action="take-over"
          onClick={take}
        >
          {s.takeOver}
        </Button>
      </div>
    </section>
  );
}

// ------------------------------------------------------------- the first minute

/** An agent made this long ago is new: its hello has yet to come or has just come. */
const NEW_MS = 60_000;
/** How long an empty room of a new agent waits for its hello to begin. */
const HELLO_WAIT_MS = 1500;

/**
 * Before the first message the room is the agent: its character, what it said on arriving with
 * its question the largest words on the screen, and the field right under it. The room its words
 * take is kept from the start, so nothing moves when they come.
 */
function Arrival({
  agent,
  status,
  words,
  greets,
}: {
  readonly agent: Agent;
  readonly status: AgentStatus | undefined;
  /** What it said; `null`: nothing is written here yet. */
  readonly words: string | null;
  /** Its hello is on its way. */
  readonly greets: boolean;
}) {
  const s = useStrings(agentsStrings);
  // An agent made a moment ago is about to say hello: its place is kept for that. One nobody
  // asks (brought from a file, a copy, a new conversation) has the question asked for it.
  const [asked, setAsked] = useState(() => Date.now() - agent.createdAt >= NEW_MS);
  useEffect(() => {
    if (asked || greets || words !== null) return;
    const timer = setTimeout(() => setAsked(true), HELLO_WAIT_MS);
    return () => clearTimeout(timer);
  }, [asked, greets, words]);
  const hello = helloOf(words ?? '');
  const ask = words === null ? (asked && !greets ? s.whatFirst(agent.name) : '') : hello.ask;
  return (
    <span className="ag-hello">
      <AgentFace agent={agent} status={status} size={96} hint={false} />
      <span className="sr-only">{agent.name}</span>
      <span
        className="ag-hello-words"
        data-waits={ask === '' && hello.intro === '' ? '' : undefined}
      >
        {hello.intro !== '' && <span className="ag-hello-intro">{hello.intro}</span>}
        {ask !== '' && <span className="ag-hello-ask">{ask}</span>}
      </span>
    </span>
  );
}

// ------------------------------------------------------------- conversation

/**
 * Three things to hand over first, each sent as it reads: from a folder or an app it was given,
 * then from the kind of work its job speaks of. Read in plain code (`make/kinds.ts`).
 */
function useFirstAsks(agent: Agent): readonly ThreadSuggestion[] {
  const m = useStrings(makeStrings);
  const words = useStrings(askStrings);
  const language = useLanguage();
  const { apps } = useApps();
  return useMemo(() => {
    // Its job and what it was told first; the rule after that speaks of how, not of what.
    const told = agent.instructions.split('\n\n')[0] ?? '';
    const kind = agent.primary ? 'chief' : kindOf(`${agent.role} ${told}`);
    const folder = agent.folders[0];
    const app = agent.tools.apps
      ? apps.find((entry) =>
          entry.grants.some((grant) => grant.kind === 'agent' && grant.agentId === agent.id),
        )
      : undefined;
    // What the app's own page offers to ask with it, first of all: one wording for one request.
    const withApp =
      app === undefined ? undefined : asksFor(serviceOf(app), titleOf(app), words).asks[0];
    const icon = LOOKS[kind].icon;
    const asks: ThreadSuggestion[] = [
      ...(withApp === undefined ? [] : [{ id: 'app', text: withApp, icon: 'plug' as const }]),
      ...(folder === undefined
        ? []
        : [{ id: 'folder', text: m.askFolder(folderLeaf(folder.path)), icon: 'folder' as const }]),
      ...firstAsks(kind, language).map((text, index) => ({ id: `${kind}${index}`, text, icon })),
    ];
    return asks.slice(0, 3);
  }, [agent, apps, language, m, words]);
}

/** The paths a turn's edits named, as the tool wrote them. */
function editedPaths(items: readonly Item[], turnId: string): readonly string[] {
  const paths = new Set<string>();
  for (const item of items) {
    if (item.kind !== 'tool' || item.turnId !== turnId) continue;
    const detail = item.tool.detail;
    if (detail?.type === 'edit') paths.add(detail.path);
  }
  return [...paths];
}

const openExternal = (url: string): void => {
  if (/^https?:\/\//i.test(url)) window.open(url, '_blank', 'noopener,noreferrer');
};

/**
 * The conversation with an agent and the field at its foot. The room draws it
 * under its header; the agent's computer, large, draws the same one beside the
 * page (`beside`).
 */
export function AgentConversationView({
  agent,
  status,
  thread,
  draftKey: key,
  beside,
}: {
  readonly agent: Agent;
  readonly status: AgentStatus | undefined;
  readonly thread: Thread | null;
  /** Names the conversation for the draft: the main one keeps its name when its thread is created. */
  readonly draftKey: string;
  /**
   * Drawn in the agent's computer, large: the page shown beside it, or `null` while the page is
   * not on screen with it. A request to take over the page beside it is said under that page,
   * where it is taken; any other is a card here.
   */
  readonly beside?: string | null;
}) {
  const s = useStrings(agentsStrings);
  const c = useStrings(chiefStrings);
  const language = useLanguage();
  const state = useAgents();
  // The list changes when an item comes or ends; an answer that grows draws its own row alone.
  const conversation = useRoomConversation(thread?.id ?? null);
  // On the way in, the window shows the room with its conversation, never empty first.
  useHoldFirstPicture(conversation.phase === 'loading');
  // Its pages change on every action while it works: the conversation reads only what it draws.
  useAgentTabsKept(agent.id);
  const held = useHolding(agent.id);
  const composer = useRef<ComposerHandle>(null);
  const dictation = useDictation({ onText: (text) => composer.current?.insertText(text) });
  const provider = state.providers.find((entry) => entry.id === agent.providerId) ?? null;
  const reading = useControls(provider?.id ?? null, agent.controls, provider?.state === 'ready');
  const threadId = thread?.id ?? null;
  const threadState = thread?.state ?? 'idle';
  const running = threadState === 'running';

  // Seen: the conversation on screen in a focused window is not unread.
  const unread = thread?.unread === true;
  useWhileVisible('agents', () => {
    if (threadId === null || !unread) return;
    const mark = (): void => {
      if (document.hasFocus()) markRead(threadId);
    };
    mark();
    window.addEventListener('focus', mark);
    return () => window.removeEventListener('focus', mark);
  }, [threadId, unread]);

  const items = conversation.items;
  const itemsRef = useRef(items);
  itemsRef.current = items;
  useJump(agent.id, threadId, items);
  // A step done with one of the app's own tools reads in plain words; its identifier stays in its detail.
  // A call whose outcome stands right under it (a task not taken, a question still open)
  // does not also end its row with "Failed".
  const { delegations } = useTeam();
  const questions = state.questions;
  // A request to take over a page that stands: its card in the dock.
  const takeOverTab = useAgentTab(
    agent.id,
    status?.waitingFor === 'takeOver' ? (status.tabId ?? null) : null,
  );
  const asked = takeOverTab !== null && !takeOverTab.held ? takeOverTab : null;
  const standing = asked !== null;
  const lapsedPage = asked?.request?.lapsed === true;
  // A running step on a page is said by the pill under the page beside it, and it does not
  // count while the person holds a page (the turn waits on them).
  const pageInSight = beside != null || held;
  // A question that outlived its request is drawn once, as its card.
  // And a call that left its own line or card under itself is drawn once too, as that; a
  // request to take over that stands is its card, not also the step still asking above it.
  // What a stop holds is said once, by the line over the composer with the control that
  // sends it: the notice the turn left is not said again in the conversation. And a running
  // step on a page in sight is said by the pill under the page.
  // Then, on what is left, it reads as the agent's own: what it told the person as lines of
  // their own, quiet runs of a routine folded into one block, empty thoughts gone, the short
  // words it said between its steps kept among them (only its last words in a turn are its
  // answer). Said-elsewhere goes first, so a fold's count and the live line count only what
  // this conversation draws.
  const turnLive = threadState === 'running' || threadState === 'waiting';
  const routines = useRoutines(agent.id);
  // A reminder (a routine that runs once) is said by its mark: words that repeat it fold.
  const reminders = useMemo(
    () =>
      new Set(
        routines.list
          .filter((routine) => routine.schedule.kind === 'once')
          .map((routine) => routine.id),
      ),
    [routines.list],
  );
  const shownItems = useMemo(() => {
    const drawn = withoutAskedStep(
      withoutStandingRequest(
        withoutLapsedPage(
          withoutSaidTwice(withoutMovedQuestions(withoutReadings(items), questions, threadId)),
          lapsedPage,
        ),
        standing,
      ),
    ).filter((item) => item.kind !== 'notice' || item.notice.code !== 'queueHeld');
    // The page an allowed ask opened, right under it, is said by the ask.
    const once = withoutActTwice(drawn, askOfQuestions(questions));
    const elsewhere = pageInSight ? withoutRunningPageSteps(once) : once;
    return foldQuietRuns(
      withAsides(withOwnLines(elsewhere, { isReminder: (id) => reminders.has(id) }), turnLive),
    ).items;
  }, [items, questions, threadId, standing, lapsedPage, pageInSight, turnLive, reminders]);
  const toolWords = useCallback(
    (tool: ToolCall) => {
      const named = callWords(tool, s);
      if (named === null) {
        // A connected app's action reads as the app's name and a plain verb, in the screen's language.
        // Failed, its words say so ("Mail: could not read messages"): no Failed beside them.
        const step = appStepOf(tool, language);
        if (step === null) return null;
        return tool.status === 'failed'
          ? { name: step, target: null, result: null }
          : { name: step, target: null };
      }
      // Stopped from typing a password: said as that, never as the agent's failure.
      if (refusedCredential(tool)) {
        return { name: s.didRefuseCredential, target: null, said: [], result: null };
      }
      // Opened, it says in words what was sent and what came back.
      const words = { ...named, said: callSaid(tool, s) };
      return outcomeIsDrawn(tool, threadId, delegations, questions)
        ? { ...words, result: null }
        : words;
    },
    [s, language, threadId, delegations, questions],
  );
  // The tasks whose failure, and the messages whose reply, came back as a message: the set
  // changes only when one more does.
  const reportedKey = [...reportedFailures(items), ...answeredMessages(items)].join(' ');
  const reported = useMemo(
    () => new Set(reportedKey === '' ? [] : reportedKey.split(' ')),
    [reportedKey],
  );
  const agentsRef = useRef(state.agents);
  agentsRef.current = state.agents;
  // A site's icon as the agent's browser has it, and which routines run once: read when a row
  // is drawn, so neither makes every row draw again when a tab or a routine changes.
  const routinesRef = useRef(routines.list);
  routinesRef.current = routines.list;
  // What was there when the room opened is just there; what arrives after rises into place.
  const [liveFrom, setLiveFrom] = useState<number | null>(null);
  const loaded = conversation.phase === 'ready';
  useEffect(() => {
    if (loaded && liveFrom === null) setLiveFrom(itemsRef.current.at(-1)?.seq ?? 0);
  }, [loaded, liveFrom]);
  // The face of the run under way follows the agent; a failed turn's face is worried.
  const liveTurn = turnLive
    ? (items.findLast((item) => item.turnId !== null)?.turnId ?? null)
    : null;
  const liveFace =
    status?.state === 'working' || status?.state === 'waiting' ? faceStateOf(status) : 'working';
  const failedKey = failedTurns(items);
  const faces = useMemo<FacesNow>(
    () => ({
      liveTurn,
      live: liveFace,
      failed: new Set(failedKey === '' ? [] : failedKey.split(' ')),
    }),
    [liveTurn, liveFace, failedKey],
  );
  const room = useMemo<Room>(
    () => ({
      agent,
      peer: (id) => agentsRef.current.find((entry) => entry.id === id) ?? null,
      filesOf: (turnId) => editedPaths(itemsRef.current, turnId),
      iconOf: (site) =>
        agentTabsNow(agent.id).find((tab) => tab.favicon !== null && siteOf(tab.url) === site)
          ?.favicon ?? null,
      isReminder: (id) =>
        routinesRef.current.find((routine) => routine.id === id)?.schedule.kind === 'once',
      liveFrom: liveFrom ?? Number.MAX_SAFE_INTEGER,
    }),
    [agent, liveFrom],
  );

  const send = useCallback(
    async (message: ComposerMessage) => {
      // An edit of a message that waits rewrites it there; one that went out meanwhile is past
      // rewriting, and the words go as a message of their own.
      if (message.replaces !== undefined && threadId !== null) {
        if (await rewriteQueued(threadId, message.replaces, message)) return;
      }
      await sendToAgent(agent.id, threadId, message.text, message.whenBusy, message.attachments);
    },
    [agent.id, threadId],
  );
  const say = (text: string): void => {
    void sendToAgent(agent.id, threadId, text).catch(fail);
  };
  const stop = useCallback(() => {
    if (threadId === null) return;
    return host.call('sessions.interrupt', { threadId }).catch(fail);
  }, [threadId]);

  // A turn that stopped offers to send the person's message again, as a thread in Code does;
  // one a routine started runs the routine again.
  const retryTurn = useMemo(() => roomAgain(items)?.turnId ?? null, [items]);
  const onRetry = useCallback(
    (turnId: string) => {
      const again = roomAgain(itemsRef.current);
      if (again === null || again.turnId !== turnId) return;
      void tryAgain(agent.id, threadId, again).catch(fail);
    },
    [agent.id, threadId],
  );

  const onAnswer = useCallback(
    (requestId: string, answer: RequestAnswer, via: 'press' | 'key') => {
      if (threadId === null) return;
      void host.call('sessions.answer', { threadId, requestId, answer, via }).catch(fail);
    },
    [threadId],
  );
  const onSettleLapsed = useCallback<NonNullable<ThreadActions['onSettleLapsed']>>(
    (requestId, act, answer, via) => {
      if (threadId === null) return;
      host.call('sessions.settleLapsed', { threadId, requestId, act, answer, via }).catch(fail);
    },
    [threadId],
  );
  // From an ask card, one step to where the person sets how much this agent may do unasked.
  const onOpenLevel = useCallback(() => {
    focusDetails('permission');
    if (!isPanelOpen()) shell.togglePanel();
  }, []);
  const loadOutput = useCallback(
    (itemId: string) => {
      if (threadId === null) return Promise.resolve(null);
      return host
        .call('sessions.toolOutput', { threadId, itemId })
        .then((result) => result?.text ?? null)
        .catch(() => null);
    },
    [threadId],
  );
  const { workspace } = agent;
  const onOpenFile = useCallback(
    (file: FileRef) => {
      void host
        .call('files.resolve', { base: workspace, path: file.path })
        .then((found) => {
          if (found === null) return;
          return host.call('files.reveal', { path: found.entry.path });
        })
        .catch(fail);
    },
    [workspace],
  );

  // `@`: files of the workspace by their relative path, files of a granted folder by their full path.
  const folders = agent.folders;
  const searchFiles = useCallback(
    async (query: string, signal: AbortSignal): Promise<readonly FileHit[]> => {
      const roots = [workspace, ...folders.map((folder) => folder.path)];
      const found = await Promise.all(
        roots.map((root, index) =>
          host
            .call('files.search', { root, query, limit: 20, token: `agents-mention-${index}` })
            .then((result) =>
              result.results.map((hit) => ({
                score: hit.score,
                hit: {
                  path: index === 0 ? hit.path : `${root.replace(/[\\/]+$/, '')}/${hit.path}`,
                  name: hit.path.split('/').pop() ?? hit.path,
                  folder: false,
                } satisfies FileHit,
              })),
            )
            // A folder that cannot be read from here offers nothing.
            .catch(() => []),
        ),
      );
      if (signal.aborted) return [];
      return found
        .flat()
        .sort((a, b) => b.score - a.score)
        .slice(0, 30)
        .map((entry) => entry.hit);
    },
    [workspace, folders],
  );

  const suggestions = useFirstAsks(agent);

  const working = running || (status?.state === 'working' && status.threadId === threadId);
  // A step that runs says in the conversation what the agent does: the line under it does not
  // say it again.
  const stepRunning = items.some((item) => item.kind === 'tool' && item.tool.status === 'running');
  const askedHere = asked !== null && beside != null && asked.id === beside;
  const queued = thread?.queued ?? [];
  const queueLine = queued.length > 0 && threadId !== null;
  // Nothing said yet, or only its arrival: the room is the agent and what to hand it.
  // It is so from the first frame: a new agent has no conversation yet, then one that is being
  // read, then its hello, and the screen is the same through all three.
  const first = beside === undefined && !queueLine && (items.length === 0 || isArrival(items));
  const arriving = useRef(Date.now() - agent.createdAt < NEW_MS || thread?.preview === null);
  if (conversation.phase === 'ready') arriving.current = first;
  const empty = conversation.phase === 'ready' ? first : arriving.current;
  const waits =
    !working &&
    asked === null &&
    !queueLine &&
    status?.state === 'waiting' &&
    status.waitingFor !== 'takeOver' &&
    (status.threadId === null || status.threadId === threadId);
  const anchor = useRef<HTMLSpanElement>(null);
  const cardAway = useCardAway(anchor, waits, shownItems);

  if (conversation.phase === 'error') {
    return (
      <EmptyState
        icon="circle-alert"
        title={s.conversationFailed}
        line={conversation.error}
        action={
          <Button size={28} variant="outline" onClick={conversation.retry}>
            {s.retry}
          </Button>
        }
      />
    );
  }

  return (
    <RoomContext.Provider value={room}>
      <FacesContext.Provider value={faces}>
        <ReportedContext.Provider value={reported}>
          <ThreadStage
            className="ag-stage"
            empty={empty}
            greeting={
              <Arrival
                agent={agent}
                status={status}
                words={items.length === 0 ? null : arrivalWords(items)}
                greets={running || conversation.phase !== 'ready'}
              />
            }
            suggestions={agent.paused ? [] : suggestions}
            onSuggestion={(suggestion) => say(suggestion.text)}
            status={
              <>
                {/* The request is said here; the page's card in the Browser tab only marks it. */}
                {asked !== null && !askedHere && <TakeOverCard agent={agent} tab={asked} />}
                {/* One line above the field at a time. While it asks the person to take over, the
                  card above says what it waits for; while messages wait, their line says it
                  ("Sends when … finishes", "3 messages held · Send"); otherwise this one says
                  what it does, that the person holds its page, or what it waits for. */}
                <ActivityLine
                  agent={agent}
                  status={status}
                  working={working && asked === null && !queueLine && !stepRunning}
                  // Beside the page, its pill says the person holds it: the column does not.
                  held={held && beside == null && !queueLine}
                  waiting={cardAway !== null}
                  go={
                    cardAway === 'above' || cardAway === 'below'
                      ? {
                          to: cardAway,
                          run: () => cardIn(anchor.current)?.scrollIntoView({ block: 'center' }),
                        }
                      : undefined
                  }
                />
                {threadId !== null && <ContinuingLine threadId={threadId} />}
                <GoalChips threadId={threadId} />
                {queueLine && threadId !== null && (
                  <StatusLine
                    state="idle"
                    queued={queued}
                    waitsFor={agent.name}
                    held={!working && threadState !== 'waiting' && !agent.paused}
                    // In the field below, which a paused agent or a tool not ready takes away.
                    {...(agent.paused || provider?.state !== 'ready'
                      ? {}
                      : {
                          onEditQueued: (message: QueuedMessage) =>
                            composer.current?.edit(editableMessage(threadId, message), message.id),
                        })}
                    onRemoveQueued={(id) =>
                      void host
                        .call('sessions.editQueued', { threadId, queuedId: id, text: null })
                        .catch(fail)
                    }
                    {...(agent.paused
                      ? {}
                      : {
                          onSendQueuedNow: (id: string) =>
                            void host
                              .call('sessions.sendQueued', { threadId, queuedId: id })
                              .catch(fail),
                        })}
                  />
                )}
              </>
            }
            composer={
              agent.paused ? (
                <div className="ag-paused ui-glass" role="status">
                  {/* Paused, it sleeps: its face says so here as everywhere else. */}
                  <Face
                    seed={agent.faceSeed}
                    color={agentColor(agent.color)}
                    size={20}
                    state="asleep"
                  />
                  <span>{s.pausedLine(agent.name)}</span>
                  <Button
                    size={28}
                    variant="outline"
                    icon="play"
                    data-action="resume"
                    onClick={() => void setPaused(agent, false)}
                  >
                    {s.resume}
                  </Button>
                </div>
              ) : (
                <Composer
                  ref={composer}
                  presentation="pill"
                  threadId={key}
                  providers={state.providers}
                  providerId={thread?.providerId ?? agent.providerId}
                  controls={reading.controls ?? []}
                  onControlChange={(id, value) =>
                    void updateAgent(agent.id, { controls: { [id]: value } })
                  }
                  // While it introduces itself there is nothing of the person's to stop.
                  state={empty ? 'idle' : threadState}
                  started={threadId !== null}
                  files={searchFiles}
                  attach={hostAttachSource}
                  initialDraft={conversationDrafts.get(key)}
                  onDraftChange={(draft, id) => {
                    if (draft === null) conversationDrafts.delete(id);
                    else conversationDrafts.set(id, draft);
                  }}
                  onSend={send}
                  // Its turn waits while the person holds a page: there is nothing to stop.
                  {...(held ? {} : { onStop: stop })}
                  microphone={<MicButton dictation={dictation} />}
                  recording={dictation.active ? <RecorderStrip dictation={dictation} /> : undefined}
                  placeholder={agent.primary ? c.handTo(agent.name) : s.messageTo(agent.name)}
                  autoFocus
                />
              )
            }
          >
            {/* Files dropped anywhere on the conversation go to its field, as in a Code thread. */}
            <ChatDrop composer={composer} />
            <span ref={anchor} hidden />
            {conversation.phase === 'ready' && threadId !== null && !empty && (
              <AgentTimeline
                className="ag-thread"
                threadId={threadId}
                items={shownItems}
                liveTexts={conversation.liveTexts}
                cwd={agent.workspace}
                running={running || conversation.sending}
                activity={null}
                hasOlder={conversation.hasOlder}
                loadingOlder={conversation.loadingOlder}
                onLoadOlder={conversation.loadOlder}
                renderRow={renderBubbleRow}
                toolWords={toolWords}
                onOpenLink={openExternal}
                onOpenFile={onOpenFile}
                onAnswer={onAnswer}
                onSettleLapsed={onSettleLapsed}
                onOpenLevel={onOpenLevel}
                {...(retryTurn !== null && !agent.paused ? { onRetry } : {})}
                loadOutput={loadOutput}
              />
            )}
          </ThreadStage>
        </ReportedContext.Provider>
      </FacesContext.Provider>
    </RoomContext.Provider>
  );
}

/**
 * One agent on the whole card: who it is, what was said, what it is doing now. Its head spans the
 * card; the conversation and its side panel (`frame`) stand under it, as in Code.
 */
export function AgentRoom({
  agent,
  frame,
}: {
  readonly agent: Agent;
  /** Puts the conversation beside its side panel. */
  readonly frame: (conversation: ReactNode) => ReactNode;
}) {
  const state = useAgents();
  const status = state.statuses[agent.id];
  const shown = shownConversation(state, agent);
  const thread = shown?.thread ?? null;
  const busy = thread?.state === 'running' || thread?.state === 'waiting';
  const key = `${agent.id}:${shown === null || shown.main ? 'main' : shown.thread.id}`;
  useAgentOnScreen(agent.id);
  return (
    <div
      className="ag-room"
      data-agent={agent.id}
      data-busy={busy ? '' : undefined}
      style={agentPaint(agent.color)}
    >
      <RoomHeader agent={agent} status={status} shown={shown} busy={busy} />
      {frame(
        <AgentConversationView
          key={key}
          draftKey={key}
          agent={agent}
          status={status}
          thread={thread}
        />,
      )}
    </div>
  );
}
