import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Logger } from '../../../node/log';
import { clip, namedByMessage } from '../../../shared/first-line';
import { isNameless } from '../../../shared/own-words';
import { panelToolOf } from '../../../shared/panel/words';
import { plainLine } from '../../../shared/plain';
import { RpcError } from '../../../shared/rpc/errors';
import type {
  Attachment,
  DrawnIds,
  EarlierSession,
  GenerateRequest,
  GenerateResult,
  Item,
  LapsedAsk,
  MessageOrigin,
  Notice,
  PersonRequest,
  ProviderId,
  ProviderLimits,
  ProviderStatus,
  QueuedMessage,
  RequestAnswer,
  SessionControl,
  SessionsDomain,
  Thread,
  ToolCall,
  TurnSummary,
} from '../../../shared/sessions';
import { isModeValue, takesLateAnswer } from '../../../shared/sessions';
import type { SettingKey, SettingValue } from '../../../shared/settings';
import { letThrough } from '../../kernel/first-start';
import { limitsStrings } from '../../limits/strings';
import { buildTranscript } from '../../limits/transcript';
import type {
  DriverEvent,
  DriverRequest,
  DriverSession,
  HomeAccount,
  ToolServerRef,
  TurnInput,
} from '../driver';
import { cleanEarlier } from '../earlier';
import { probeFile } from '../media/probe';
import {
  absoluteIn,
  MEDIA_PER_TURN,
  madeByCalls,
  mergeMedia,
  pathKey,
  resolveToolMedia,
} from '../media/resolve';
import type { MediaStore } from '../media/store';
import type { SessionStrings } from '../strings';
import { ANSWER_AUDIT, type AnswerAudit, answeredByOf, answerShape } from './audit';
import { CommandBook } from './commands';
import { ItemLog, realTimers, type Timers } from './items';
import {
  againNote,
  answeredNote,
  answerWords,
  asLapsed,
  asPassed,
  lapsedAsk,
  lapses,
  passedNote,
  type RequestItem,
} from './lapsed';
import { LIMITS_FOCUS_MS, type LimitsBook } from './limits';
import { saysSessionLost } from './lost';
import { type Ended, turnPreview } from './preview';
import { errorText, type ProviderRegistry, withTimeout } from './providers';
import type {
  AnswerParams,
  AskAnswer,
  BackgroundSource,
  BeforeMessage,
  CarryContext,
  CarrySource,
  CreateThreadInput,
  ForkListener,
  LapsedCarrier,
  LimitsRoute,
  LimitsSink,
  MessageBefore,
  RequestScreen,
  ScreenedCall,
  SendGuard,
  SendRefusal,
  SessionContribution,
  SessionContributor,
  SessionsEvent,
  TurnNote,
  TurnOutcome,
} from './service';
import type { SessionStore, ThreadRecord } from './store';
import { saysSignedOut, type TurnWait } from './turn-waits';
import type { Writer } from './writer';

type Methods = SessionsDomain['methods'];
type Params<M extends keyof Methods> = Methods[M]['params'];
type Result<M extends keyof Methods> = Methods[M]['result'];

export interface EngineOptions {
  readonly store: SessionStore;
  readonly providers: ProviderRegistry;
  readonly limits: LimitsBook;
  readonly writer: Writer;
  readonly setting: <K extends SettingKey>(key: K) => SettingValue<K>;
  readonly busy: { hold(label: string): () => void };
  readonly log: Logger;
  /** Where long tool outputs are kept, one folder per thread. */
  readonly outputsDir: string;
  /** Where pictures that arrive as bytes are kept; without it they are not shown. */
  readonly media?: MediaStore;
  readonly strings: () => SessionStrings;
  /** Publishes an event to the renderer (RPC). In-process listeners are the engine's own. */
  readonly publish: (event: SessionsEvent) => void;
  /** How long an interrupted turn may take to confirm before the engine closes it. */
  readonly stopTimeoutMs?: number;
  /** The computer's memory now, in bytes; without it, it is never short (tests). */
  readonly memory?: () => { readonly free: number; readonly total: number };
  readonly timers?: Timers;
  readonly now?: () => number;
}

interface PendingRequest {
  readonly itemId: string;
  /** The driver's id of the call the request is about, if it said. */
  readonly toolId: string | null;
  /** The tool asked (its own approval or question), or a domain of the app did (`ask`). */
  readonly source: 'tool' | 'app';
  /** An app's ask is resolved with how its answer arrived (`AskAnswer`), a tool's without. */
  readonly resolve: (answer: RequestAnswer) => void;
  readonly reject: (error: unknown) => void;
}

interface ActiveTurn {
  readonly id: string;
  readonly startedAt: number;
  model: string | null;
  release: (() => void) | null;
  readonly texts: Map<string, string>;
  readonly reasonings: Map<string, { itemId: string; startedAt: number }>;
  readonly tools: Map<string, string>;
  planItemId: string | null;
  readonly requests: Map<string, PendingRequest>;
  /** Driver ids of the calls whose request the person declined or dismissed. */
  readonly declined: Set<string>;
  interrupting: boolean;
  stopTimer: unknown;
  ended: boolean;
  lastText: string;
  /** The routines and watches this turn ended, as their lines say it (`Notice.life`). */
  readonly ends: Ended[];
  readonly waiters: ((outcome: TurnOutcome) => void)[];
  /** What was handed to the tool, kept so a lost session can be replaced and the message sent. */
  delivered: TurnInput | null;
  /** A new session replaced a lost one in this turn: never twice (see `#renewLost`). */
  renewed: boolean;
  /** This turn's new session heard the conversation so far, after a move (`moveThread`). */
  carried: boolean;
  /** A routine, a watch or a briefing started it: nobody is about to write the next message. */
  readonly fired: boolean;
  /**
   * An agent's own hello, asked for by the app: the lists do not show it as what the agent said
   * last, because nobody has handed it anything yet.
   */
  readonly hello: boolean;
  /** What the domains did and say before this turn's message; null until they were asked. */
  before: readonly MessageBefore[] | null;
  /**
   * What the tool hears first of what it asked before the app closed (`lapsed.ts`): that this
   * message answers it, or that it got no answer. Kept with the turn, like `before`.
   */
  lapsedNote: string | null;
  /** The tool said in this turn that its plan is at its limit, and when that resets if it said. */
  limit: { readonly resetsAt: number | null } | null;
}

interface Runtime {
  readonly threadId: string;
  readonly log: ItemLog;
  session: DriverSession | null;
  opening: Promise<DriverSession> | null;
  /** Bumped on every open and close; events from an older process are dropped. */
  generation: number;
  turn: ActiveTurn | null;
  idleTimer: unknown;
  /** When its session was last left with nothing to do, and until when a message of the person's may still find it open. */
  idleSince: number;
  keepUntil: number;
  /** Its last turn ended with a call still open (a sub-agent, a command): it may go on. */
  leftOpen: boolean;
  restartAfterTurn: boolean;
  /** Send now on a tool that cannot take a message mid-turn: this one goes first when it stops. */
  sendNow: string | null;
  /** What a turn had to tell the tool of a lapsed request and never reached it: the next one does. */
  lapsedNote: string | null;
  /** Requests the tool closed itself, unanswered: it hears so with the next message. */
  untold: string[];
  /** The tool's conversation the current session was opened to resume (or fork); null for a new one. */
  resumed: string | null;
  /** A move to another tool asked for while a turn ran: it applies when the turn ends. */
  pendingMove: { providerId: ProviderId; controls: Record<string, string> } | null;
}

type Listener = { readonly fn: (event: SessionsEvent) => void; readonly threadId?: string };

const STOP_TIMEOUT_MS = 5_000;
/** How long a request screen may look before the person is asked as usual. */
const SCREEN_MS = 8_000;
/** An added account's usage, read by starting the tool in its home, answers within this. */
const ACCOUNT_LIMITS_TIMEOUT_MS = 25_000;
const CLOSE_TIMEOUT_MS = 2_000;
/**
 * A tool that is only waiting holds some hundreds of megabytes. These many of the last ones used
 * stay open for a next message; the setting (`sessions.idleCloseMinutes`) is how long at most.
 */
const IDLE_KEPT = 3;
/** After a routine's or a watch's turn nobody is about to write. */
const IDLE_FIRED_MS = 60_000;
/** While the computer is short of memory, a tool waits no longer than this, the last one used a little more. */
const IDLE_SHORT_MS = 30_000;
const IDLE_SHORT_LAST_MS = 2 * 60_000;
const MEMORY_LOOK_MS = 30_000;
/** Short: less than this free, or less than this share of it all. */
const MEMORY_SHORT = 1024 ** 3;
const MEMORY_SHORT_SHARE = 0.08;
/** One with something still going on in the background is looked at again after this long. */
const BACKGROUND_LOOK_MS = 60_000;
/** Where a moved thread's work stands (`addCarrySource`) is read within this, or left out. */
const CARRY_SOURCE_TIMEOUT_MS = 5_000;
const PREVIEW_LENGTH = 160;

/** Nothing of the turn came from the tool yet: no text, no reasoning, no tool call. */
function quietSoFar(turn: ActiveTurn): boolean {
  return turn.texts.size === 0 && turn.reasonings.size === 0 && turn.tools.size === 0;
}

function abortError(): Error {
  return new DOMException('The turn was interrupted', 'AbortError');
}

/** A message a routine, a watch or a briefing sent on its schedule (not the person's, not an agent's reply). */
function isFire(origin: MessageOrigin | null | undefined): boolean {
  return origin?.kind === 'routine' || origin?.kind === 'watch' || origin?.kind === 'briefing';
}

/** A task an agent handed to another one, on its way to it (not its answer coming back). */
function isTask(origin: MessageOrigin | null | undefined): boolean {
  if (origin?.kind !== 'agent') return false;
  return origin.about?.kind === 'delegation' && origin.about.direction === 'task';
}

/**
 * A message whose turn nobody watches: the app's own fires, a greeting, and what
 * another agent sends or wakes in a room. The person's own messages and their
 * delivered answers are watched. A driver may end such a turn when its tool falls silent.
 */
export function isUnattended(origin: MessageOrigin | null | undefined): boolean {
  switch (origin?.kind) {
    case 'routine':
    case 'watch':
    case 'briefing':
    case 'greeting':
    case 'presence':
    case 'agent':
    case 'goal':
    case 'code':
      return true;
    case 'room':
      return origin.agentId !== null;
    default:
      return false;
  }
}

/** Waits for `work`, at most `ms`; the timer is cleared either way. */
async function atMost(work: Promise<unknown>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      work.catch(() => undefined),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The session engine: threads, turns, items, requests, the queue and the
 * lifecycle of every tool process. Drivers speak `DriverEvent`; this turns
 * them into stored items and batched renderer updates.
 */
export class SessionEngine {
  readonly #o: EngineOptions;
  readonly #store: SessionStore;
  readonly #timers: Timers;
  readonly #now: () => number;
  readonly #runtimes = new Map<string, Runtime>();
  readonly #listeners = new Set<Listener>();
  readonly #contributors = new Set<SessionContributor>();
  readonly #turnNotes = new Set<TurnNote>();
  readonly #carrySources = new Set<CarrySource>();
  readonly #befores = new Set<BeforeMessage>();
  readonly #carriers = new Set<LapsedCarrier>();
  readonly #guards = new Set<SendGuard>();
  readonly #screens = new Set<RequestScreen>();
  readonly #limitsRoutes = new Set<LimitsRoute>();
  readonly #forkListeners = new Set<ForkListener>();
  readonly #backgrounds = new Set<BackgroundSource>();
  /** Looks at the computer's memory while some session waits. */
  #memoryTimer: unknown = null;
  /** False from `waitForWindow` until every tool was looked at: that look reads their usage too. */
  #looked = true;
  readonly #queuedWaiters = new Map<string, ((outcome: TurnOutcome) => void)[]>();
  /** Session parts given at creation, for this host run only. */
  readonly #extras = new Map<string, SessionContribution>();
  /** The tools' own commands, per thread and per tool. */
  readonly #commands: CommandBook;
  /** Set when `stop` begins: nothing new starts afterwards. */
  #stopping = false;
  /** Set once `stop` has ended the turns: no event leaves the engine afterwards. */
  #silent = false;
  #stopped: Promise<void> | null = null;

  constructor(options: EngineOptions) {
    this.#o = options;
    this.#store = options.store;
    this.#timers = options.timers ?? realTimers;
    this.#now = options.now ?? Date.now;
    this.#commands = new CommandBook(options.store);
  }

  // ------------------------------------------------------------ lifecycle

  /**
   * Closes turns a previous host left running: they end as interrupted, with a notice. What one
   * was asking the person lapses instead: it waits for them still, and nothing runs.
   */
  recover(): number {
    const strings = this.#o.strings();
    let count = 0;
    for (const thread of this.#store.listBusyThreads()) {
      const log = this.#makeLog(thread.id);
      let asked: LapsedAsk | null = null;
      for (const turn of this.#store.runningTurns(thread.id)) {
        const items = this.#store.itemsOfTurn(thread.id, turn.id);
        // What waited for an answer that never came did not run.
        const unasked = new Set(
          items.flatMap((item) =>
            item.kind === 'request' && lapses(item.request) ? [item.request.callItemId] : [],
          ),
        );
        for (const item of items) {
          if ((item.kind === 'text' || item.kind === 'reasoning') && item.streaming) {
            log.replace({ ...item, streaming: false });
          } else if (item.kind === 'request' && lapses(item.request)) {
            log.replace(asLapsed(item));
            asked ??= lapsedAsk(item);
          } else if (item.kind === 'request' && item.request.state === 'pending') {
            log.replace({ ...item, request: { ...item.request, state: 'cancelled' } });
          } else if (item.kind === 'tool' && item.tool.status === 'running') {
            const status = unasked.has(item.id) ? 'denied' : 'failed';
            log.replace({ ...item, tool: { ...item.tool, status, endedAt: this.#now() } });
          }
        }
        // The card that still waits says what happened: the turn did not just stop.
        if (asked?.turnId !== turn.id) {
          log.add({
            kind: 'notice',
            turnId: turn.id,
            notice: {
              level: 'warn',
              code: 'interrupted',
              text: strings.hostRestarted,
              resetsAt: null,
              action: null,
            },
          });
        }
        // Messages queued behind it wait for the person; a routine's fire goes (its run ended).
        const waiting = this.#dropFires(thread.id);
        const summary = summarize(items, 'interrupted', turn.startedAt, this.#now(), turn.model);
        log.add({ kind: 'turnEnd', turnId: turn.id, summary });
        if (waiting > 0) {
          log.add({
            kind: 'notice',
            turnId: turn.id,
            notice: {
              level: 'info',
              code: 'queueHeld',
              text: strings.queueHeld(waiting),
              resetsAt: null,
              action: null,
            },
          });
        }
        this.#store.endTurn(turn.id, 'interrupted', turn.model, this.#now());
        count++;
      }
      if (asked !== null) this.#leave(thread, asked);
      log.close();
      thread.state = 'idle';
      thread.pendingRequestId = null;
      thread.updatedAt = this.#now();
      this.#store.saveThread(thread);
    }
    // A routine's fire that waited behind what lapsed ended with the app, as behind a turn.
    for (const id of this.#store.lapsedThreads()) this.#dropFires(id);
    if (count > 0) this.#o.log.info('interrupted turns closed after restart', { count });
    return count;
  }

  /** The window is on its way: no tool is started to be looked at until `start`. */
  waitForWindow(): void {
    this.#looked = false;
    this.#o.providers.waitForStart();
  }

  /**
   * The window shows its first picture: every tool is looked at, and its plan usage read, two
   * tools at a time, the one of the conversation on screen first. Until then each is as it was
   * last known.
   */
  start(): void {
    if (this.#stopping) return;
    void this.#o.providers
      .firstLook(this.#openTool(), (id) =>
        this.#stopping ? Promise.resolve() : this.#o.limits.refresh(id),
      )
      .finally(() => {
        this.#looked = true;
      });
  }

  /** The tool of the conversation the window opened on, as far as the host can tell. */
  #openTool(): ProviderId | null {
    if (this.#o.setting('workspace.section') === 'code') {
      const open = this.#store.getThread(this.#o.setting('code.lastThread'));
      if (open !== undefined) return open.providerId;
    }
    const agents = this.#o.setting('workspace.section') === 'agents';
    // Listed newest first.
    const last = this.#store
      .listThreads(null, false)
      .find((thread) => (thread.scope.kind === 'agent') === agents);
    return last?.providerId ?? null;
  }

  /**
   * Ends running turns, closes every tool process and disposes the drivers,
   * at once and bounded in time. Idempotent. Afterwards the engine starts
   * nothing (no probe, no limits read, no session, no timer) and emits nothing.
   */
  stop(): Promise<void> {
    this.#stopped ??= this.#stop();
    return this.#stopped;
  }

  async #stop(): Promise<void> {
    this.#stopping = true;
    this.#o.limits.stop();
    if (this.#memoryTimer !== null) this.#timers.clearTimeout(this.#memoryTimer);
    this.#memoryTimer = null;
    const strings = this.#o.strings();
    const closing: Promise<void>[] = [];
    for (const runtime of this.#runtimes.values()) {
      this.#clearIdle(runtime);
      if (runtime.turn !== null && !runtime.turn.ended) {
        const asked = this.#lapse(runtime, runtime.turn);
        if (asked === null) {
          this.#addNotice(runtime, runtime.turn, 'info', 'interrupted', strings.interrupted);
        }
        this.#endTurn(runtime, 'interrupted', null, null, asked);
      }
      runtime.log.close();
      const session = runtime.session;
      runtime.session = null;
      runtime.generation++;
      if (session !== null) closing.push(this.#closeSession(session));
    }
    // Callers waiting on a queued message hear that it will not run in this host.
    for (const queuedId of [...this.#queuedWaiters.keys()]) this.#resolveQueued(queuedId, null);
    this.#silent = true;
    // Sessions close while the drivers stop what they started. The drivers
    // resolve once their processes are gone (with their own error-path
    // limit); a session's close is waited for at most CLOSE_TIMEOUT_MS.
    await Promise.all([
      atMost(Promise.all(closing), CLOSE_TIMEOUT_MS),
      this.#o.providers.dispose(),
    ]);
    this.#runtimes.clear();
  }

  // ------------------------------------------------------------ providers

  async providers(): Promise<readonly ProviderStatus[]> {
    return this.#o.providers.ready();
  }

  /** What is known of every tool now, without waiting for any of them. */
  knownProviders(): readonly ProviderStatus[] {
    return this.#o.providers.statuses();
  }

  /** Where a tool's program is, from the disk alone; null when it is not found or not known. */
  programPath(id: ProviderId): string | null {
    return this.#o.providers.driver(id)?.where?.() ?? null;
  }

  refreshProviders(): Promise<readonly ProviderStatus[]> {
    if (this.#stopping) return Promise.resolve(this.#o.providers.statuses());
    const probing = this.#o.providers.probe();
    void probing.then(() => (this.#stopping ? undefined : this.#o.limits.refresh()));
    return probing;
  }

  /**
   * The tools' reasons (signed out, no plan usage) are written in the language
   * of the moment the tool was asked: asked again, and the notes sent anew.
   */
  async languageChanged(): Promise<void> {
    if (this.#stopping) return;
    await this.#o.providers.probe();
    if (this.#stopping) return;
    this.#emit({ type: 'limitsChanged', limits: this.#o.limits.snapshot() });
  }

  /**
   * Quiets a tool for its update: nothing of it starts (a session waits to open, its controls
   * wait, it is not probed, plan usage and one-shot writing leave it alone), its idle sessions
   * close and its driver closes what it keeps open. A running turn is not touched: the caller
   * waits for the tool's turns first. Resolves, once those processes are gone (each close
   * bounded), with what wakes the tool: it is asked again (its version, models and abilities,
   * the driver having forgotten what it read), then what waited for it goes on.
   */
  async quiet(providerId: ProviderId): Promise<() => Promise<void>> {
    const wake = this.#o.providers.quiet(providerId);
    const closing: Promise<void>[] = [];
    for (const runtime of this.#runtimes.values()) {
      if (runtime.turn !== null || runtime.opening !== null || runtime.session === null) continue;
      if (this.#store.getThread(runtime.threadId)?.providerId !== providerId) continue;
      this.#clearIdle(runtime);
      const session = runtime.session;
      runtime.session = null;
      runtime.generation++;
      closing.push(this.#closeSession(session));
    }
    const driver = this.#o.providers.driver(providerId);
    const releasing =
      driver?.release === undefined
        ? Promise.resolve()
        : driver.release().catch((error: unknown) => {
            this.#o.log.warn('driver release failed', {
              provider: providerId,
              error: errorText(error),
            });
          });
    await atMost(Promise.all([...closing, releasing]), CLOSE_TIMEOUT_MS);
    this.#o.log.info('tool quiet for its update', {
      provider: providerId,
      closed: closing.length,
    });
    let woken: Promise<void> | null = null;
    return () => {
      woken ??= (async () => {
        try {
          if (this.#stopping) return;
          await driver?.release?.().catch(() => undefined);
          await this.#o.providers.probeOne(providerId);
        } finally {
          wake();
        }
        if (!this.#stopping) void this.#o.limits.refresh();
      })();
      return woken;
    };
  }

  windowFocused(): void {
    // The first look reads everything by itself.
    if (this.#stopping || !this.#looked) return;
    void this.#o.providers.lookAfterAbsence();
    // A usage read can start a tool (Claude Code, Grok): focus asks only what the slow timer would.
    this.#o.limits.refreshIfOlder(LIMITS_FOCUS_MS);
  }

  /** Asks one tool, or every tool, for its usage again when the last ask is older than `maxAgeMs`. */
  refreshLimits(providerId: string | null, maxAgeMs: number): void {
    if (this.#stopping || !this.#looked) return;
    this.#o.limits.refreshIfOlder(maxAgeMs, providerId);
  }

  async controls(params: Params<'controls'>): Promise<readonly SessionControl[]> {
    this.#requireProvider(params.providerId);
    return this.#o.providers.controls(params.providerId, params.values);
  }

  /** What new threads of a provider start with: the values used last. */
  defaults(params: Params<'defaults'>): Readonly<Record<string, string>> {
    this.#requireProvider(params.providerId);
    return this.#store.providerDefaults(params.providerId);
  }

  /** Sets them from Settings. Values the tool does not offer are refused; unrestricted ones are not kept. */
  async setDefaults(params: Params<'setDefaults'>): Promise<Readonly<Record<string, string>>> {
    this.#requireProvider(params.providerId);
    const { values, list } = await this.#resolveControls(params.providerId, params.controls, {
      remembered: this.#store.providerDefaults(params.providerId),
      strict: true,
    });
    if (list.length > 0) this.#remember(params.providerId, values, list);
    return this.#store.providerDefaults(params.providerId);
  }

  /** The tool's own commands for a thread, or for one not started yet (see `CommandBook`). */
  commands(params: Params<'commands'>): Result<'commands'> {
    return this.#commands.of(params.providerId, params.threadId);
  }

  /** The tool's own earlier sessions in a folder, less the ones a thread already holds. */
  async earlierSessions(params: Params<'earlierSessions'>): Promise<Result<'earlierSessions'>> {
    this.#requireProvider(params.providerId);
    const driver = this.#o.providers.driver(params.providerId);
    const status = this.#o.providers.status(params.providerId);
    if (driver?.earlierSessions === undefined || status?.listsSessions !== true) return [];
    if (!this.#o.providers.can(params.providerId, 'resume')) return [];
    await this.#passed(params.providerId);
    const found = await driver.earlierSessions(params.cwd);
    const held = new Set(this.heldConversations(params.providerId));
    for (const holder of this.#conversationHolders) {
      for (const id of holder(params.providerId)) held.add(id);
    }
    return cleanEarlier(found, held);
  }

  /** Who else holds conversations (`SessionsService.addConversationHolder`). */
  readonly #conversationHolders = new Set<(providerId: ProviderId) => Iterable<string>>();

  addConversationHolder(holder: (providerId: ProviderId) => Iterable<string>): () => void {
    this.#conversationHolders.add(holder);
    return () => this.#conversationHolders.delete(holder);
  }

  heldConversations(providerId: ProviderId): ReadonlySet<string> {
    const held = new Set<string>();
    for (const archived of [false, true]) {
      for (const record of this.#store.listThreads(null, archived)) {
        if (record.providerId !== providerId) continue;
        if (record.providerSessionId !== null) held.add(record.providerSessionId);
        if (record.forkOf !== null) held.add(record.forkOf);
      }
    }
    return held;
  }

  async toolSessions(providerId: ProviderId, cwd: string): Promise<readonly EarlierSession[]> {
    const driver = this.#o.providers.driver(providerId);
    const status = this.#o.providers.status(providerId);
    if (driver?.earlierSessions === undefined || status?.listsSessions !== true) return [];
    await this.#passed(providerId);
    return cleanEarlier(await driver.earlierSessions(cwd), new Set());
  }

  /** Some tools are started to say it: the system lets their program through first. */
  async #passed(providerId: ProviderId): Promise<void> {
    const path = this.programPath(providerId);
    if (path !== null) await letThrough(path);
  }

  conversationOf(threadId: string): string | null {
    const record = this.#store.getThread(threadId);
    return record === undefined || record.forkOf !== null ? null : record.providerSessionId;
  }

  async letGo(threadId: string): Promise<boolean> {
    const runtime = this.#runtimes.get(threadId);
    if (this.#store.listQueue(threadId).length > 0) return false;
    if (runtime === undefined) return true;
    if (runtime.turn !== null) return false;
    this.#clearIdle(runtime);
    const session = runtime.session;
    runtime.session = null;
    runtime.generation++;
    if (session !== null) await this.#closeSession(session);
    return true;
  }

  isReady(providerId: ProviderId): boolean {
    return this.#o.providers.status(providerId)?.state === 'ready';
  }

  /** The account in use for a tool is another than its own, and signed in (or no longer). */
  setSignedInElsewhere(providerId: ProviderId, signedIn: boolean): void {
    this.#o.providers.signedInElsewhere(providerId, signedIn);
  }

  /** Who is signed in to the tool with its home moved by `env`; `null` when it cannot say. */
  async readAccount(
    providerId: ProviderId,
    env: Readonly<Record<string, string>>,
  ): Promise<HomeAccount | null> {
    const driver = this.#o.providers.driver(providerId);
    if (driver?.homeAccount === undefined) return null;
    await this.#o.providers.whenAwake(providerId);
    return driver.homeAccount(env);
  }

  /** Plan usage of the account in the home `env` moves the tool to; `null` when it cannot say. */
  async readAccountLimits(
    providerId: ProviderId,
    env: Readonly<Record<string, string>>,
  ): Promise<ProviderLimits | null> {
    const driver = this.#o.providers.driver(providerId);
    if (driver?.homeLimits === undefined) return null;
    await this.#o.providers.whenAwake(providerId);
    return withTimeout(driver.homeLimits(env), ACCOUNT_LIMITS_TIMEOUT_MS);
  }

  addForkListener(listener: ForkListener): () => void {
    this.#forkListeners.add(listener);
    return () => this.#forkListeners.delete(listener);
  }

  addLimitsRoute(route: LimitsRoute): () => void {
    this.#limitsRoutes.add(route);
    return () => this.#limitsRoutes.delete(route);
  }

  /** Where a thread's usage goes: an added account's sink, or `null` for the tool's own. */
  #limitsSink(threadId: string, providerId: ProviderId): LimitsSink | null {
    for (const route of this.#limitsRoutes) {
      const sink = route(threadId, providerId);
      if (sink !== null) return sink;
    }
    return null;
  }

  // -------------------------------------------------------------- threads

  threads(params: Params<'threads'>): readonly Thread[] {
    return this.#store
      .listThreads(params.scope, params.archived)
      .map((record) => this.#toThread(record));
  }

  thread(params: Params<'thread'>): Thread | null {
    const record = this.#store.getThread(params.id);
    return record === undefined ? null : this.#toThread(record);
  }

  async createThread(params: CreateThreadInput): Promise<Thread> {
    this.#requireProvider(params.providerId);
    const controls = await this.#resolveControls(params.providerId, params.controls, {
      remembered: this.#store.providerDefaults(params.providerId),
      strict: true,
    });
    const now = this.#now();
    const named = params.title !== null && params.title.trim() !== '';
    const { first } = params;
    const record: ThreadRecord = {
      id: crypto.randomUUID(),
      scope: params.scope,
      title: named
        ? clip(params.title ?? '', 200)
        : first === undefined
          ? ''
          : namedByMessage(first.text, first.attachments, this.#language()),
      titleSource: named ? 'person' : 'placeholder',
      providerId: params.providerId,
      controls: controls.values,
      cwd: params.cwd,
      instructions: params.instructions,
      // An earlier session of the tool, continued: its first message resumes it.
      providerSessionId: params.providerSessionId ?? null,
      forkOf: null,
      state: 'idle',
      pendingRequestId: null,
      lapsed: null,
      unread: false,
      preview: null,
      context: null,
      createdAt: now,
      updatedAt: now,
      archivedAt: null,
    };
    this.#store.insertThread(record);
    this.#remember(params.providerId, controls.values, controls.list);
    if (params.extras !== undefined && params.extras !== null) {
      this.#extras.set(record.id, params.extras);
    }
    const thread = this.#toThread(record);
    if (params.quiet !== true) this.#emit({ type: 'threadChanged', thread });
    return thread;
  }

  announce(threadId: string): void {
    this.#emitThread(threadId);
  }

  #language(): 'en' | 'es' {
    return this.#o.setting('general.language') === 'es' ? 'es' : 'en';
  }

  async updateThread(params: Params<'updateThread'>): Promise<Thread> {
    const current = this.#requireThread(params.id);
    let controls = current.controls;
    if (params.controls !== null) {
      // What this change asks for has to be on the tool's lists. What the thread already held
      // may leave them with the change (another model, without the mode that was on): it then
      // falls to the tool's own value for it.
      const resolved = await this.#resolveControls(
        current.providerId,
        { ...current.controls, ...params.controls },
        { remembered: {}, strict: true, asked: params.controls },
      );
      controls = resolved.values;
      await this.#applyControls(current, controls);
      this.#remember(current.providerId, controls, resolved.list);
      await this.#noteModesDropped(current, resolved);
    }
    const record = this.#requireThread(params.id);
    if (params.title !== null) {
      const title = params.title.trim();
      record.title = title === '' ? record.title : clip(title, 200);
      record.titleSource = title === '' ? record.titleSource : 'person';
    }
    record.controls = controls;
    if (params.cwd !== null && params.cwd !== record.cwd) {
      record.cwd = params.cwd;
      this.#restartSession(params.id);
    }
    if (params.archived !== null) {
      record.archivedAt = params.archived ? (record.archivedAt ?? this.#now()) : null;
    }
    if (params.unread !== null) record.unread = params.unread;
    record.updatedAt = this.#now();
    this.#store.saveThread(record);
    const thread = this.#toThread(record);
    this.#emit({ type: 'threadChanged', thread });
    return thread;
  }

  /**
   * The thread goes on with another tool, or another model of its own, in place: the same
   * thread, every item kept, and one quiet line saying on what from here. Another tool: its next
   * message opens a new session that hears the conversation so far first (`sessions_carry`); a
   * turn that runs finishes where it began and the move applies to the next message. Its own
   * tool: the controls change as `updateThread` changes them and the tool's session goes on.
   */
  async moveThread(params: {
    readonly id: string;
    readonly providerId: ProviderId;
    readonly controls: Readonly<Record<string, string>>;
  }): Promise<Thread> {
    const current = this.#requireThread(params.id);
    this.#requireProvider(params.providerId);
    const runtime = this.#runtimes.get(params.id);
    const running = runtime?.turn != null && !runtime.turn.ended;
    if (params.providerId === current.providerId) {
      const before = current.controls;
      const thread = await this.updateThread({
        id: params.id,
        title: null,
        controls: params.controls,
        cwd: null,
        archived: null,
        unread: null,
      });
      const resolved = await this.#resolveControls(thread.providerId, thread.controls, {
        remembered: {},
        strict: false,
      });
      const model = resolved.list.find((control) => control.role === 'model');
      if (model !== undefined && before[model.id] !== thread.controls[model.id]) {
        this.#noteMoved(params.id, thread.providerId, resolved, running);
      }
      return thread;
    }
    const resolved = await this.#resolveControls(params.providerId, params.controls, {
      remembered: this.#store.providerDefaults(params.providerId),
      strict: false,
    });
    if (runtime !== undefined && running) {
      runtime.pendingMove = { providerId: params.providerId, controls: resolved.values };
    } else {
      const record = this.#requireThread(params.id);
      this.#move(record, params.providerId, resolved.values);
      this.#store.saveThread(record);
      this.#emitThread(params.id, record);
    }
    this.#noteMoved(params.id, params.providerId, resolved, running);
    return this.#toThread(this.#requireThread(params.id));
  }

  /**
   * "Now on <tool> · <model>", in the names the tool gives itself and its model. A thread with
   * nothing in it yet gets no line (there is nothing to tell apart), and a change made right
   * after another, with nothing between, rewrites that line instead of adding a second.
   */
  #noteMoved(
    threadId: string,
    providerId: ProviderId,
    resolved: { values: Record<string, string>; list: readonly SessionControl[] },
    next: boolean,
  ): void {
    this.#runtimes.get(threadId)?.log.write();
    const last = this.#store.readItems(threadId, null, 1).items.at(-1);
    if (last === undefined) return;
    const tool = this.#o.providers.status(providerId)?.name ?? providerId;
    const control = resolved.list.find((entry) => entry.role === 'model');
    const value = control === undefined ? undefined : resolved.values[control.id];
    const model = control?.options.find((option) => option.id === value)?.label ?? null;
    const what = model === null ? tool : `${tool} · ${model}`;
    const strings = this.#o.strings();
    const replace = last.kind === 'notice' && last.notice.code === 'continuedOn' ? last.id : null;
    this.note(
      threadId,
      {
        level: 'info',
        code: 'continuedOn',
        text: next ? strings.nextOn(what) : strings.nowOn(what),
        resetsAt: null,
      },
      replace,
    );
  }

  /**
   * A mode of a control (`ControlOption.mode`) that was on and that the thread's controls no
   * longer offer, after a change of model: the control went to its level, and one line says so,
   * in the tool's word for the mode and its name for the model. A mode the person turned off is
   * still offered, and gets no line; neither does a thread with nothing in it yet.
   */
  async #noteModesDropped(
    before: ThreadRecord,
    after: { values: Record<string, string>; list: readonly SessionControl[] },
  ): Promise<void> {
    const changed = after.list.filter((control) => {
      const was = before.controls[control.id];
      return (
        was !== undefined &&
        was !== after.values[control.id] &&
        !control.options.some((option) => option.id === was)
      );
    });
    if (changed.length === 0) return;
    this.#runtimes.get(before.id)?.log.write();
    if (this.#store.readItems(before.id, null, 1).items.length === 0) return;
    // The lists the thread had before the change name the mode.
    const earlier = await this.#resolveControls(before.providerId, before.controls, {
      remembered: {},
      strict: false,
    });
    const picked = after.list.find((control) => control.role === 'model');
    const model =
      picked?.options.find((option) => option.id === after.values[picked.id])?.label ?? null;
    for (const control of changed) {
      const was = before.controls[control.id];
      const mode = earlier.list
        .find((entry) => entry.id === control.id)
        ?.options.find((option) => option.mode === true && option.id === was);
      if (mode === undefined) continue;
      const tool = this.#o.providers.status(before.providerId)?.name ?? before.providerId;
      this.note(before.id, {
        level: 'info',
        code: 'modeDropped',
        text: this.#o.strings().modeDropped(mode.label, model ?? tool),
        resetsAt: null,
      });
    }
  }

  /** The record now runs on another tool; its next new session hears what was said. */
  #move(record: ThreadRecord, providerId: ProviderId, controls: Record<string, string>): void {
    this.#store.setCarry(record.id, record.providerId);
    record.providerId = providerId;
    record.controls = controls;
    record.providerSessionId = null;
    record.forkOf = null;
    record.updatedAt = this.#now();
    this.#commands.forget(record.id);
    this.#restartSession(record.id);
  }

  async removeThread(params: Params<'removeThread'>): Promise<void> {
    const record = this.#store.getThread(params.id);
    if (record === undefined) return;
    const runtime = this.#runtimes.get(params.id);
    if (runtime !== undefined) {
      this.#clearIdle(runtime);
      if (runtime.turn !== null && !runtime.turn.ended) {
        this.#endTurn(runtime, 'interrupted', null, null);
      }
      runtime.log.close();
      const session = runtime.session;
      runtime.session = null;
      runtime.generation++;
      this.#runtimes.delete(params.id);
      if (session !== null) void this.#closeSession(session);
    }
    for (const queued of this.#store.listQueue(params.id)) this.#resolveQueued(queued.id, null);
    this.#extras.delete(params.id);
    this.#commands.forget(params.id);
    this.#store.deleteThread(params.id);
    ItemLog.removeOutputs(join(this.#o.outputsDir, params.id));
    try {
      this.#o.media?.removeThread(params.id);
    } catch (error) {
      this.#o.log.warn('the pictures of a removed thread were not removed', { error });
    }
    this.#emit({ type: 'threadRemoved', threadId: params.id });
  }

  async forkThread(params: Params<'forkThread'>): Promise<Thread> {
    const source = this.#requireThread(params.id);
    const provider = this.#o.providers.status(source.providerId);
    const branchFrom = source.providerSessionId ?? source.forkOf;
    if (branchFrom !== null && !this.#o.providers.can(source.providerId, 'fork')) {
      throw new RpcError(
        'sessions.unsupported',
        this.#o.strings().forkUnsupported(provider?.name ?? source.providerId),
      );
    }
    this.#runtimes.get(source.id)?.log.write();
    const now = this.#now();
    const record: ThreadRecord = {
      ...source,
      id: crypto.randomUUID(),
      ...this.#forkTitle(source),
      providerSessionId: null,
      forkOf: branchFrom,
      state: 'idle',
      pendingRequestId: null,
      lapsed: null,
      unread: false,
      createdAt: now,
      updatedAt: now,
      archivedAt: null,
    };
    const sourceOutputs = join(this.#o.outputsDir, source.id);
    const targetOutputs = join(this.#o.outputsDir, record.id);
    const media = this.#o.media;
    let moveMedia = (item: Item): Item => item;
    if (media !== undefined) {
      try {
        media.copyThread(source.id, record.id);
        const from = media.dirOf(source.id);
        const to = media.dirOf(record.id);
        moveMedia = (item) => movedMedia(item, from, to);
      } catch (error) {
        this.#o.log.warn('the pictures of a thread were not copied to its fork', { error });
      }
    }
    this.#store.transaction(() => {
      this.#store.insertThread(record);
      for (const item of this.#store.allItems(source.id)) {
        const copy = moveMedia(forkedItem(item));
        this.#store.insertItem(record.id, copy);
        const output = join(sourceOutputs, `${item.id}.txt`);
        if (existsSync(output)) {
          mkdirSync(targetOutputs, { recursive: true });
          copyFileSync(output, join(targetOutputs, `${copy.id}.txt`));
        }
      }
    });
    const thread = this.#toThread(record);
    // Before it is announced: whoever keeps something per conversation has it for the fork first.
    for (const listener of this.#forkListeners) {
      try {
        listener(thread, source.id, branchFrom !== null);
      } catch (error) {
        this.#o.log.warn('a fork listener failed', { error });
      }
    }
    this.#emit({ type: 'threadChanged', thread });
    return thread;
  }

  /**
   * What a fork is called until it has a title of its own: "Fork of “<source>”".
   * It stays a placeholder: its first message names it, as a new thread's
   * does, and the title written after its first turn reads that message, not
   * the copied ones. A fork of a fork that has not sent anything yet keeps
   * that name rather than nesting it.
   */
  #forkTitle(source: ThreadRecord): Pick<ThreadRecord, 'title' | 'titleSource'> {
    const unsent = source.titleSource === 'placeholder' && !this.#store.hasOtherTurn(source.id, '');
    const title =
      unsent && source.title !== '' ? source.title : this.#o.strings().forkTitle(source.title);
    return { title: clip(title, 200), titleSource: 'placeholder' };
  }

  items(params: Params<'items'>): Result<'items'> {
    this.#requireThread(params.threadId);
    const log = this.#runtimes.get(params.threadId)?.log;
    // What the page holds is published first: a reader that follows the changes
    // applies only those that arrive after its page, and none of them twice.
    log?.emit();
    log?.write();
    return this.#store.readItems(params.threadId, params.beforeSeq, params.limit);
  }

  /** See `SessionStore.itemsLike`. */
  itemsLike(threadId: string, patterns: readonly string[], limit: number): readonly Item[] {
    this.#runtimes.get(threadId)?.log.write();
    return this.#store.itemsLike(threadId, patterns, limit);
  }

  toolOutput(params: Params<'toolOutput'>): Result<'toolOutput'> {
    this.#requireThread(params.threadId);
    this.#runtimes.get(params.threadId)?.log.write();
    const file = join(this.#o.outputsDir, params.threadId, `${params.itemId}.txt`);
    if (!/^[\w-]{1,80}$/.test(params.itemId) || !existsSync(file)) return null;
    return { text: readFileSync(file, 'utf8') };
  }

  // ---------------------------------------------------------------- turns

  async send(
    params: Params<'send'> & { readonly origin?: MessageOrigin | null; readonly id?: string },
  ): Promise<Result<'send'>> {
    return this.#send(params, null, params.origin ?? null);
  }

  sendAndWait(params: {
    readonly threadId: string;
    readonly text: string;
    readonly attachments?: readonly Attachment[];
    readonly origin?: MessageOrigin | null;
  }): Promise<TurnOutcome> {
    return new Promise<TurnOutcome>((resolve, reject) => {
      this.#send(
        {
          threadId: params.threadId,
          text: params.text,
          attachments: params.attachments ?? [],
          whenBusy: 'queue',
        },
        resolve,
        params.origin ?? null,
      ).catch(reject);
    });
  }

  async sendQueued(params: Params<'sendQueued'>): Promise<Result<'sendQueued'>> {
    this.#requireRunning();
    const record = this.#requireThread(params.threadId);
    this.#checkGuards(record);
    const queued = this.#store.listQueue(record.id).find((q) => q.id === params.queuedId);
    if (queued === undefined) {
      throw new RpcError('sessions.not_found', this.#o.strings().queuedMissing);
    }
    const runtime = this.#runtime(record.id);
    const origin = queued.origin ?? null;
    if (runtime.turn === null) {
      this.#store.removeQueued(record.id, queued.id);
      const waiters = this.#takeQueuedWaiters(queued.id);
      const turnId = this.#startTurn(runtime, record.id, queued, waiters, origin);
      return { turnId, queuedId: null };
    }
    // The tool waits for the person: the message is the answer, in words. An answer carries
    // words alone, so a message with files or pictures stops the turn instead and goes next, whole.
    const whole = runtime.turn.requests.size > 0 && queued.attachments.length > 0;
    if (!whole && this.#answerWith(runtime, queued.text)) {
      const turn = runtime.turn;
      this.#store.removeQueued(record.id, queued.id);
      this.#resolveQueuedIntoTurn(queued.id, turn);
      this.#emitThread(record.id);
      return { turnId: turn?.id ?? null, queuedId: null };
    }
    const joined = runtime.turn;
    if (!whole && (await this.#steer(runtime, record, queued, origin))) {
      this.#store.removeQueued(record.id, queued.id);
      this.#resolveQueuedIntoTurn(queued.id, runtime.turn);
      this.#emitThread(record.id);
      return { turnId: runtime.turn?.id ?? null, queuedId: null };
    }
    if (runtime.turn !== joined) {
      // That turn ended meanwhile: the queue sent this one already, or it is sent now.
      const waits = this.#store.listQueue(record.id).some((q) => q.id === queued.id);
      if (waits) return this.sendQueued(params);
      return { turnId: this.#runtimes.get(record.id)?.turn?.id ?? null, queuedId: null };
    }
    // The tool cannot take it mid-turn: stop at its next safe point and send this one first.
    this.#store.moveQueuedFirst(record.id, queued.id);
    runtime.sendNow = queued.id;
    this.#emitThread(record.id);
    await this.interrupt({ threadId: record.id });
    return { turnId: null, queuedId: queued.id };
  }

  /**
   * Answers the request the running turn waits on with the person's words:
   * a question's typed answer, or an approval's decline with their reason
   * ("say what to do instead"). `false` when nothing waits or it takes no words.
   */
  #answerWith(runtime: Runtime, text: string): boolean {
    const turn = runtime.turn;
    if (turn === null || turn.ended || turn.interrupting) return false;
    const first = turn.requests.keys().next();
    if (first.done) return false;
    const item = runtime.log.get(turn.requests.get(first.value)?.itemId ?? '');
    if (item?.kind !== 'request') return false;
    const request = item.request;
    const words = text.trim();
    if (words === '') return false;
    const open = request.questions.find((q) => q.allowText && q.secret !== true);
    const deny = request.choices.find((c) => c.role === 'deny');
    let answer: RequestAnswer | null = null;
    if (open !== undefined && request.questions.length === 1) {
      answer = { choiceId: null, text: null, picks: {}, texts: { [open.id]: words } };
    } else if (request.questions.length === 0 && deny !== undefined) {
      answer = { choiceId: deny.id, text: null, picks: {}, note: words };
    }
    if (answer === null) return false;
    this.answer({ threadId: runtime.threadId, requestId: request.id, answer, via: 'sendNow' });
    return true;
  }

  async interrupt(params: Params<'interrupt'>): Promise<void> {
    this.#requireThread(params.threadId);
    const runtime = this.#runtimes.get(params.threadId);
    const turn = runtime?.turn;
    if (runtime === undefined || turn === null || turn === undefined || turn.ended) return;
    if (turn.interrupting) return;
    turn.interrupting = true;
    this.#cancelRequests(runtime, turn);
    const session = runtime.session;
    if (session === null) {
      // Still opening: nothing reached the tool yet.
      this.#addNotice(runtime, turn, 'info', 'interrupted', this.#o.strings().interrupted);
      this.#endTurn(runtime, 'interrupted', null, null);
      return;
    }
    turn.stopTimer = this.#timers.setTimeout(() => {
      if (turn.ended) return;
      this.#o.log.warn('stop not confirmed; closing the turn', { thread: runtime.threadId });
      this.#addNotice(runtime, turn, 'warn', 'interrupted', this.#o.strings().stopTimedOut);
      this.#endTurn(runtime, 'interrupted', null, null);
      this.#restartSession(runtime.threadId);
    }, this.#o.stopTimeoutMs ?? STOP_TIMEOUT_MS);
    try {
      await session.interrupt();
    } catch (error) {
      this.#o.log.warn('interrupt failed', { thread: runtime.threadId, error: errorText(error) });
    }
  }

  /**
   * The person asks again for a tool's one-time setup they left for later: the tool's session
   * offers it before the next message (`DriverSession.offerSetupAgain`), opening one first when
   * none is open, as a message would. Nothing is sent and nothing is set up here.
   */
  async offerSetup(params: Params<'offerSetup'>): Promise<boolean> {
    this.#requireThread(params.threadId);
    if (this.#stopping) return false;
    const runtime = this.#runtime(params.threadId);
    try {
      const session = await this.#ensureSession(runtime);
      return (await session.offerSetupAgain?.()) ?? false;
    } finally {
      if (runtime.turn === null) this.#scheduleIdle(runtime);
    }
  }

  answer(params: AnswerParams): void {
    const runtime = this.#runtimes.get(params.threadId);
    const pending = runtime?.turn?.requests.get(params.requestId);
    if (runtime === undefined || runtime.turn === null || pending === undefined) {
      throw new RpcError('sessions.not_found', this.#o.strings().requestMissing);
    }
    const item = runtime.log.get(pending.itemId);
    if (item === undefined || item.kind !== 'request') {
      throw new RpcError('sessions.not_found', this.#o.strings().requestMissing);
    }
    const request = item.request;
    const { answer, choice } = this.#checkAnswer(request, params.answer);
    runtime.turn.requests.delete(params.requestId);
    // A decline or a dismissal: the call it was about is the person's refusal.
    if (pending.toolId !== null && (choice?.role === 'deny' || choice?.dismisses === true)) {
      runtime.turn.declined.add(pending.toolId);
    }
    const note = answer.note?.trim() ?? '';
    runtime.log.replace({
      ...item,
      request: {
        ...request,
        state: 'answered',
        answeredWith: describeAnswer(request, answer),
        // A decline's reason is part of how it ended: the settled line says it.
        ...(note === '' ? {} : { note }),
      },
    });
    runtime.log.emit();
    this.#syncWaiting(runtime);
    const via = params.via ?? 'interface';
    this.#audit({
      thread: runtime.threadId,
      request: request.id,
      kind: request.type,
      ...answerShape(answer),
      via,
      by: answeredByOf(via),
    });
    // A domain that asked records who answered from how it arrived; a tool gets the answer alone.
    const asked: AskAnswer = { ...answer, via };
    pending.resolve(pending.source === 'app' ? asked : answer);
  }

  #audit(line: AnswerAudit): void {
    this.#o.log.info(ANSWER_AUDIT, { ...line });
  }

  /** An answer as the request takes it: its own choices, options and questions, or an error. */
  #checkAnswer(
    request: PersonRequest,
    given: RequestAnswer,
  ): { answer: RequestAnswer; choice: PersonRequest['choices'][number] | null } {
    const choice =
      given.choiceId === null ? null : request.choices.find((c) => c.id === given.choiceId);
    if (choice === undefined) {
      throw new RpcError('invalid_params', this.#o.strings().invalidChoice);
    }
    // A reason travels only with a decline.
    const answer: RequestAnswer =
      choice?.role === 'deny' || given.note === undefined ? given : { ...given, note: null };
    for (const questionId of Object.keys(answer.texts ?? {})) {
      const question = request.questions.find((q) => q.id === questionId);
      if (question === undefined) throw new RpcError('invalid_params', 'Unknown question');
      if (!question.allowText) {
        throw new RpcError('invalid_params', 'This question takes no typed answer');
      }
    }
    for (const [questionId, picks] of Object.entries(answer.picks)) {
      const question = request.questions.find((q) => q.id === questionId);
      if (question === undefined) throw new RpcError('invalid_params', 'Unknown question');
      if (!question.multiple && picks.length > 1) {
        throw new RpcError('invalid_params', 'This question takes one answer');
      }
      if (picks.some((pick) => !question.options.some((option) => option.id === pick))) {
        throw new RpcError('invalid_params', this.#o.strings().invalidChoice);
      }
    }
    return { answer, choice };
  }

  // ------------------------------------------ what was asked when the app closed

  /**
   * The person acts on a request that lapsed when the app closed (`lapsed.ts`). The request itself
   * is never answered: the tool that made it is gone. A question's answer, or the wish to be asked
   * again, starts the next turn of the conversation, from this press only; an approval's choices
   * are never taken here, so an old card allows nothing.
   */
  async settleLapsed(params: Params<'settleLapsed'>): Promise<Result<'settleLapsed'>> {
    this.#requireRunning();
    const record = this.#requireThread(params.threadId);
    const standing = this.#lapsedItems(record);
    const item = standing.find((entry) => entry.request.id === params.requestId);
    if (item === undefined) {
      throw new RpcError('sessions.not_found', this.#o.strings().requestMissing);
    }
    const others = standing.filter((entry) => entry !== item);
    if (params.act === 'dismiss') {
      this.#replaceItems(record.id, [asPassed(item)]);
      const next = others[0];
      if (next !== undefined) this.#leave(record, lapsedAsk(next));
      else {
        record.lapsed = null;
        record.preview = this.#o.strings().interrupted;
        // As after a stop: the person's queued messages wait for them, and a routine's fire goes.
        this.#dropFires(record.id);
      }
      this.#store.saveThread(record);
      this.#emitThread(record.id, record);
      return { turnId: null, queuedId: null };
    }

    const { request } = item;
    let words: string = this.#o.strings().askAgain;
    let settled = asPassed(item);
    let note = againNote(standing.map((entry) => entry.request));
    if (params.act === 'answer') {
      if (!takesLateAnswer(request) || params.answer === null || params.answer.choiceId !== null) {
        throw new RpcError('invalid_params', this.#o.strings().onlyAsk);
      }
      const { answer } = this.#checkAnswer(request, params.answer);
      words = answerWords(request, answer);
      if (words === '') throw new RpcError('invalid_params', 'An answer says something');
      settled = {
        ...item,
        request: {
          ...request,
          state: 'answered',
          answeredWith: describeAnswer(request, answer),
        },
      };
      note = answeredNote(
        request,
        others.map((entry) => entry.request),
      );
      this.#checkGuards(record);
      const via = params.via ?? 'interface';
      this.#audit({
        thread: record.id,
        request: request.id,
        kind: request.type,
        ...answerShape(answer),
        via,
        by: answeredByOf(via),
      });
    } else this.#checkGuards(record);
    this.#replaceItems(record.id, [settled, ...others.map(asPassed)]);
    record.lapsed = null;
    this.#store.saveThread(record);

    const origin: MessageOrigin = {
      kind: 'answer',
      questionId: request.id,
      said: words,
      ...(params.act === 'askAgain' ? { again: true } : {}),
    };
    for (const carrier of this.#carriers) {
      if (carrier(record.id, { text: `${note}\n\n${words}`, origin })) {
        return { turnId: null, queuedId: null };
      }
    }
    // Nothing runs in a thread something lapsed in: others' messages wait behind it (`#send`).
    const turnId = this.#startTurn(
      this.#runtime(record.id),
      record.id,
      { text: words, attachments: [] },
      [],
      origin,
      note,
    );
    return { turnId, queuedId: null };
  }

  /** The requests that lapsed together when the app closed and still wait for the person. */
  #lapsedItems(record: ThreadRecord): RequestItem[] {
    if (record.lapsed === null) return [];
    this.#runtimes.get(record.id)?.log.write();
    return this.#store
      .itemsOfTurn(record.id, record.lapsed.turnId)
      .filter(
        (item): item is RequestItem => item.kind === 'request' && item.request.state === 'lapsed',
      );
  }

  /** Rewrites items of a thread, in its live log or (nothing runs there) a short-lived one. */
  #replaceItems(threadId: string, items: readonly Item[]): void {
    const runtime = this.#runtimes.get(threadId);
    const log = runtime?.log ?? this.#makeLog(threadId);
    for (const item of items) log.replace(item);
    log.write();
    log.emit();
    if (runtime === undefined) log.close();
  }

  /** The app closes: what the turn asks the person lapses. The first of it, or null when nothing did. */
  #lapse(runtime: Runtime, turn: ActiveTurn): LapsedAsk | null {
    let asked: LapsedAsk | null = null;
    for (const [id, pending] of [...turn.requests]) {
      const item = runtime.log.get(pending.itemId);
      if (item?.kind !== 'request' || !lapses(item.request)) continue;
      runtime.log.replace(asLapsed(item));
      asked ??= lapsedAsk(item);
      // The step it asks about waited for an answer that never came: it did not run.
      const call = runtime.log.get(item.request.callItemId ?? '');
      if (call?.kind === 'tool' && call.tool.status === 'running') {
        const tool: ToolCall = { ...call.tool, status: 'denied', endedAt: this.#now() };
        runtime.log.replace({ ...call, tool });
      }
      turn.requests.delete(id);
      pending.reject(abortError());
    }
    return asked;
  }

  /** Keeps with the thread what it was asking when the app closed: the lists say that. */
  #leave(record: ThreadRecord, asked: LapsedAsk): void {
    record.lapsed = asked;
    record.preview = clip(asked.title, PREVIEW_LENGTH);
  }

  /** What lapsed waits no more, and the tool hears that it got no answer: that line, or null. */
  #passLapsed(runtime: Runtime, record: ThreadRecord): string | null {
    const standing = this.#lapsedItems(record);
    record.lapsed = null;
    if (standing.length === 0) return null;
    for (const item of standing) runtime.log.replace(asPassed(item));
    return passedNote(standing.map((item) => item.request));
  }

  editQueued(params: Params<'editQueued'>): void {
    this.#requireThread(params.threadId);
    const done =
      params.text === null
        ? this.#store.removeQueued(params.threadId, params.queuedId)
        : this.#store.updateQueued(
            params.threadId,
            params.queuedId,
            params.text,
            params.attachments ?? null,
          );
    if (!done) throw new RpcError('sessions.not_found', this.#o.strings().queuedMissing);
    if (params.text === null) this.#resolveQueued(params.queuedId, params.threadId);
    this.#emitThread(params.threadId);
  }

  // ------------------------------------------------------------ the rest

  limits(): readonly ProviderLimits[] {
    return this.#o.limits.snapshot();
  }

  async generate(request: GenerateRequest): Promise<GenerateResult> {
    this.#requireRunning();
    return this.#o.writer.generate(request);
  }

  addContributor(contributor: SessionContributor): () => void {
    this.#contributors.add(contributor);
    return () => this.#contributors.delete(contributor);
  }

  addTurnNote(note: TurnNote): () => void {
    this.#turnNotes.add(note);
    return () => this.#turnNotes.delete(note);
  }

  /** What the thread's owner adds behind a message; nothing behind a command, which it would become part of. */
  #noted(threadId: string, text: string): string {
    if (this.#turnNotes.size === 0 || /^\s*\/\S/.test(text)) return text;
    const thread = this.#toThread(this.#requireThread(threadId));
    const notes = [...this.#turnNotes]
      .map((note) => note(thread))
      .filter((note): note is string => note !== null && note !== '');
    return [text, ...notes].join('\n\n');
  }

  addCarrySource(source: CarrySource): () => void {
    this.#carrySources.add(source);
    return () => this.#carrySources.delete(source);
  }

  addLapsedCarrier(carrier: LapsedCarrier): () => void {
    this.#carriers.add(carrier);
    return () => this.#carriers.delete(carrier);
  }

  addBeforeMessage(before: BeforeMessage): () => void {
    this.#befores.add(before);
    return () => this.#befores.delete(before);
  }

  addSendGuard(guard: SendGuard): () => void {
    this.#guards.add(guard);
    return () => this.#guards.delete(guard);
  }

  addRequestScreen(screen: RequestScreen): () => void {
    this.#screens.add(screen);
    return () => this.#screens.delete(screen);
  }

  /**
   * The first screen's line for a call the person is about to be asked about: the call acts on
   * nothing. `null` (ask as usual) when no screen says so in time, or a screen fails.
   */
  async #screened(call: ScreenedCall): Promise<string | null> {
    for (const screen of this.#screens) {
      let timer: unknown = null;
      try {
        const line = await Promise.race([
          Promise.resolve(screen(call)),
          new Promise<null>((resolve) => {
            timer = this.#timers.setTimeout(() => resolve(null), SCREEN_MS);
          }),
        ]);
        if (line !== null) return line;
      } catch (error) {
        this.#o.log.warn('request screen failed', {
          thread: call.threadId,
          error: errorText(error),
        });
      } finally {
        if (timer !== null) this.#timers.clearTimeout(timer);
      }
    }
    return null;
  }

  /** The first guard's refusal for this thread, or null. A failing guard refuses nothing. */
  #refusal(record: ThreadRecord): SendRefusal | null {
    if (this.#guards.size === 0) return null;
    const thread = this.#toThread(record);
    for (const guard of this.#guards) {
      try {
        const refusal = guard(thread);
        if (refusal !== null) return refusal;
      } catch (error) {
        this.#o.log.warn('send guard failed', { thread: record.id, error: errorText(error) });
      }
    }
    return null;
  }

  #checkGuards(record: ThreadRecord): void {
    const refusal = this.#refusal(record);
    if (refusal !== null) throw new RpcError(refusal.code, refusal.message);
  }

  /** Asks the person inside a thread's running turn (a tool server's approval). */
  ask(threadId: string, request: PersonRequest, signal: AbortSignal): Promise<AskAnswer> {
    const runtime = this.#runtimes.get(threadId);
    if (runtime === undefined || this.#stopping) return Promise.reject(abortError());
    // An app's ask is always resolved with how its answer arrived (`answer`).
    return this.#onRequest(runtime, request, signal, 'app') as Promise<AskAnswer>;
  }

  subscribe(fn: (event: SessionsEvent) => void, filter?: { threadId?: string }): () => void {
    const listener: Listener = { fn, threadId: filter?.threadId };
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /**
   * Adds a notice to a thread (inside its running turn when there is one), or
   * rewrites the notice `replace` names. Returns the item id.
   */
  note(threadId: string, notice: Notice, replace: string | null = null): string {
    this.#requireThread(threadId);
    const runtime = this.#runtimes.get(threadId);
    // An idle thread gets a short-lived log: nothing stays in memory for it.
    const log = runtime?.log ?? this.#makeLog(threadId);
    try {
      if (replace !== null) {
        const item = log.get(replace);
        if (item?.kind === 'notice') {
          log.replace({ ...item, notice });
          return item.id;
        }
      }
      const turn = runtime?.turn !== null && runtime?.turn?.ended === false ? runtime.turn : null;
      // The end of a routine is what the list shows for its turn (`turnPreview`), or alone.
      if (notice.code === 'ended' && notice.life != null && replace === null) {
        if (turn !== null) {
          turn.ends.push({ name: notice.life.name, reason: notice.life.reason, text: notice.text });
        } else {
          // Ended with no turn (its end date came): the list shows the line the room draws last.
          const record = this.#store.getThread(threadId);
          if (record !== undefined) {
            record.preview = clip(notice.text, PREVIEW_LENGTH);
            this.#store.saveThread(record);
            this.#emitThread(threadId, record);
          }
        }
      }
      return log.add({ kind: 'notice', turnId: turn?.id ?? null, notice }).id;
    } finally {
      if (runtime === undefined) log.close();
      else if (runtime.turn === null) log.settle();
      else log.emit();
    }
  }

  /** Gives a user message the origin it was stored without; its text stays. */
  setOrigin(threadId: string, itemId: string, origin: MessageOrigin): boolean {
    this.#requireThread(threadId);
    const runtime = this.#runtimes.get(threadId);
    const log = runtime?.log ?? this.#makeLog(threadId);
    try {
      const item = log.get(itemId);
      if (item?.kind !== 'user') return false;
      log.replace({ ...item, origin });
      return true;
    } finally {
      if (runtime === undefined) log.close();
      else if (runtime.turn === null) log.settle();
      else log.emit();
    }
  }

  /** Closes the tool's process now, or after the running turn; the next send resumes. */
  restartSession(threadId: string): void {
    this.#restartSession(threadId);
  }

  /** Publishes provider and limit changes that come from outside the engine. */
  notify(event: SessionsEvent): void {
    this.#emit(event);
  }

  // ============================================================ internals

  async #send(
    params: Params<'send'> & { readonly id?: string },
    waiter: ((outcome: TurnOutcome) => void) | null,
    origin: MessageOrigin | null = null,
  ): Promise<Result<'send'>> {
    this.#requireRunning();
    const record = this.#requireThread(params.threadId);
    this.#checkGuards(record);
    const runtime = this.#runtime(record.id);
    const input: TurnInput = { text: params.text, attachments: params.attachments };
    // A turn is under one id for good: one that is taken is not the window's to give again.
    const drawn =
      params.drawn === undefined || this.#store.hasTurn(params.drawn.turnId)
        ? undefined
        : params.drawn;
    if (runtime.turn !== null) {
      const mode =
        params.whenBusy === 'auto' ? this.#o.setting('sessions.whenBusy') : params.whenBusy;
      if (mode === 'steer' && (await this.#steer(runtime, record, input, origin, drawn))) {
        const turn = runtime.turn;
        if (turn !== null && waiter !== null) turn.waiters.push(waiter);
        return { turnId: turn?.id ?? null, queuedId: null };
      }
    }
    // Asked again: the turn may have ended while the message was on its way into it, and a
    // message queued behind no turn would wait for ever. It starts the next one. What nobody
    // watches (a routine, another agent) waits behind what the person was asked before the app
    // closed, as it does behind a request that is open: only they start that thread's next turn.
    if (runtime.turn !== null || (record.lapsed !== null && isUnattended(origin))) {
      const queued: QueuedMessage = {
        id: params.id ?? crypto.randomUUID(),
        text: params.text,
        attachments: params.attachments,
        ...(origin === null ? {} : { origin }),
      };
      this.#store.enqueue(record.id, queued, this.#now());
      // A routine's fire waits behind everything else: the person's messages go first.
      const order = this.#store.listQueue(record.id);
      this.#store.orderQueue(record.id, [
        ...order.filter((q) => !isFire(q.origin)).map((q) => q.id),
        ...order.filter((q) => isFire(q.origin)).map((q) => q.id),
      ]);
      if (waiter !== null) this.#queuedWaiters.set(queued.id, [waiter]);
      // Written by the person after they pressed Stop: what comes next, not one more that waits.
      else if (origin === null && runtime.turn?.interrupting === true) {
        runtime.sendNow ??= queued.id;
      }
      this.#emitThread(record.id);
      return { turnId: null, queuedId: queued.id };
    }
    // Read again after that wait: a thread removed meanwhile takes no message.
    this.#requireRunning();
    this.#requireThread(record.id);
    const turnId = this.#startTurn(
      runtime,
      record.id,
      input,
      waiter === null ? [] : [waiter],
      origin,
      null,
      drawn,
    );
    return { turnId, queuedId: null };
  }

  /** Adds a message to the running turn when the tool can. */
  async #steer(
    runtime: Runtime,
    record: ThreadRecord,
    input: TurnInput,
    origin: MessageOrigin | null = null,
    drawn?: DrawnIds,
  ): Promise<boolean> {
    const turn = runtime.turn;
    const session = runtime.session;
    if (turn === null || turn.ended || turn.interrupting || session === null) return false;
    if (session.steer === undefined || !this.#o.providers.can(record.providerId, 'steer')) {
      return false;
    }
    try {
      await session.steer({ text: input.text, attachments: input.attachments });
    } catch (error) {
      this.#o.log.warn('steer failed; queueing instead', {
        thread: record.id,
        error: errorText(error),
      });
      return false;
    }
    if (turn.ended) return false;
    runtime.log.add(
      {
        kind: 'user',
        turnId: turn.id,
        text: input.text,
        attachments: input.attachments,
        ...(origin === null ? {} : { origin }),
      },
      drawn?.itemId,
    );
    return true;
  }

  #startTurn(
    runtime: Runtime,
    threadId: string,
    input: TurnInput,
    waiters: ((outcome: TurnOutcome) => void)[],
    origin: MessageOrigin | null = null,
    lapsedNote: string | null = null,
    drawn?: DrawnIds,
  ): string {
    this.#clearIdle(runtime);
    const now = this.#now();
    const turn: ActiveTurn = {
      id: drawn?.turnId ?? crypto.randomUUID(),
      startedAt: now,
      model: null,
      release: null,
      texts: new Map(),
      reasonings: new Map(),
      tools: new Map(),
      planItemId: null,
      requests: new Map(),
      declined: new Set(),
      interrupting: false,
      stopTimer: null,
      ended: false,
      lastText: '',
      ends: [],
      waiters,
      delivered: null,
      renewed: false,
      carried: false,
      fired: isFire(origin),
      hello: origin?.kind === 'greeting',
      before: null,
      lapsedNote: lapsedNote ?? runtime.lapsedNote,
      limit: null,
    };
    runtime.turn = turn;
    runtime.lapsedNote = null;
    this.#store.insertTurn({
      id: turn.id,
      threadId,
      status: 'running',
      model: null,
      startedAt: now,
      endedAt: null,
    });
    runtime.log.add(
      {
        kind: 'user',
        turnId: turn.id,
        text: input.text,
        attachments: input.attachments,
        ...(origin === null ? {} : { origin }),
      },
      drawn?.itemId,
    );
    runtime.log.emit();
    turn.release = this.#o.busy.hold(`session:${threadId}`);
    const record = this.#requireThread(threadId);
    record.state = 'running';
    record.pendingRequestId = null;
    // The person writes something else than what waited since the app closed: it waits no more.
    if (record.lapsed !== null) {
      const passed = this.#passLapsed(runtime, record);
      turn.lapsedNote ??= passed;
    }
    record.updatedAt = now;
    // The first message names a thread until its title is written; a fork's first one too. One of
    // pictures alone gives it a stand-in, which the first words that follow replace.
    if (
      record.titleSource === 'placeholder' &&
      (record.title === '' ||
        isNameless(record.title) ||
        !this.#store.hasOtherTurn(threadId, turn.id))
    ) {
      record.title = namedByMessage(input.text, input.attachments, this.#language());
    }
    this.#store.saveThread(record);
    this.#emitThread(threadId, record);
    void this.#deliver(
      runtime,
      turn,
      isUnattended(origin) ? { ...input, unattended: true } : input,
    );
    return turn.id;
  }

  async #deliver(runtime: Runtime, turn: ActiveTurn, input: TurnInput): Promise<void> {
    const strings = this.#o.strings();
    turn.delivered = input;
    let session: DriverSession;
    try {
      if (turn.before === null && this.#befores.size > 0) {
        turn.before = await this.#askBefore(runtime);
        if (turn.ended) return;
      }
      session = await this.#ensureSession(runtime);
    } catch (error) {
      if (turn.ended) return;
      if (this.#renewLost(runtime, turn, errorText(error))) return;
      this.#o.log.warn('session did not open', {
        thread: runtime.threadId,
        error: errorText(error),
      });
      runtime.lapsedNote = turn.lapsedNote;
      this.#addNotice(runtime, turn, 'error', 'openFailed', strings.openFailed(errorText(error)));
      this.#endTurn(runtime, 'failed', null, errorText(error));
      return;
    }
    if (turn.ended) return;
    // A moved thread's first message waits for where its work stands (the carry sources).
    const carrying = this.#carried(runtime, turn, input);
    const told = carrying instanceof Promise ? await carrying : carrying;
    if (turn.ended) return;
    if (turn.interrupting) {
      this.#addNotice(runtime, turn, 'info', 'interrupted', strings.interrupted);
      this.#endTurn(runtime, 'interrupted', null, null);
      return;
    }
    // What the tool closed unanswered since its last message, it hears before this one.
    const untold = runtime.untold.splice(0);
    const before = turn.before ?? [];
    const notes = [
      ...(turn.lapsedNote === null ? [] : [turn.lapsedNote]),
      ...(untold.length === 0 ? [] : [untoldNote(untold)]),
      ...before.flatMap((entry) => (entry.note === null ? [] : [entry.note])),
    ];
    try {
      // What the domains say with it stands before the words; what only moves (the time), behind.
      const text = [...notes, this.#noted(runtime.threadId, told.text)].join('\n\n');
      await session.send({ ...told, text });
      for (const entry of before) entry.taken?.();
    } catch (error) {
      runtime.untold.unshift(...untold);
      runtime.lapsedNote = turn.lapsedNote;
      if (turn.ended) return;
      this.#o.log.warn('send failed', { thread: runtime.threadId, error: errorText(error) });
      this.#addNotice(runtime, turn, 'error', 'sendFailed', strings.sendFailed(errorText(error)));
      this.#endTurn(runtime, 'failed', null, errorText(error));
    }
  }

  /**
   * What the domains have to do and to say before this thread's tool takes a message
   * (`addBeforeMessage`). A folder made again closes the tool that was open in the one before.
   */
  async #askBefore(runtime: Runtime): Promise<readonly MessageBefore[]> {
    const thread = this.#toThread(this.#requireThread(runtime.threadId));
    const found: MessageBefore[] = [];
    for (const before of [...this.#befores]) {
      const entry = await before(thread);
      if (entry !== null) found.push(entry);
    }
    if (found.some((entry) => entry.folderMade) && runtime.session !== null) {
      const session = runtime.session;
      runtime.session = null;
      runtime.generation++;
      void this.#closeSession(session);
    }
    return found;
  }

  #ensureSession(runtime: Runtime): Promise<DriverSession> {
    if (runtime.session !== null) return Promise.resolve(runtime.session);
    if (runtime.opening !== null) return runtime.opening;
    const generation = ++runtime.generation;
    runtime.resumed = null;
    const opening = (async () => {
      const record = this.#requireThread(runtime.threadId);
      const driver = this.#o.providers.driver(record.providerId);
      if (driver === undefined) {
        throw new Error(this.#o.strings().providerUnknown(record.providerId));
      }
      // A tool that is updating opens once its update ended, on the new version.
      await this.#o.providers.whenAwake(record.providerId);
      await this.#o.providers.forUse(record.providerId);
      const path = driver.where?.() ?? null;
      if (path !== null) await letThrough(path);
      if (runtime.generation !== generation || this.#stopping) {
        throw new Error('The session was closed while it opened');
      }
      const status = this.#o.providers.status(record.providerId);
      if (status !== undefined && status.state !== 'ready') {
        throw new Error(
          this.#o.strings().providerNotReady(status.name, status.reason ?? status.state),
        );
      }
      const extras = await this.#collectExtras(runtime, record);
      if (runtime.generation !== generation || this.#stopping) {
        throw new Error('The session was closed while it opened');
      }
      const resume = record.forkOf ?? record.providerSessionId;
      runtime.resumed = resume;
      const session = await driver.open({
        cwd: record.cwd,
        env: extras.env,
        controls: record.controls,
        resume,
        fork: record.forkOf !== null,
        instructions: extras.instructions,
        toolServers: extras.toolServers,
        additionalDirectories: extras.additionalDirectories,
        ...(extras.withoutPersonSetup && status?.capabilities.includes('ownSetup') === true
          ? { withoutPersonSetup: true }
          : {}),
        onEvent: (event) => {
          if (runtime.generation !== generation && event.type !== 'session') return;
          this.#onEvent(runtime, event);
        },
        onRequest: (request, signal) => this.#onRequest(runtime, request, signal, 'tool'),
      });
      if (runtime.generation !== generation || this.#stopping) {
        void this.#closeSession(session);
        throw new Error('The session was closed while it opened');
      }
      runtime.session = session;
      // A session of the tool the thread moved to, resumed: it heard the conversation already.
      if (resume !== null) this.#store.clearCarry(runtime.threadId);
      this.#o.log.info('session opened', {
        thread: runtime.threadId,
        provider: record.providerId,
        resumed: resume !== null,
      });
      return session;
    })().finally(() => {
      if (runtime.opening === opening) runtime.opening = null;
    });
    runtime.opening = opening;
    return opening;
  }

  async #collectExtras(
    runtime: Runtime,
    record: ThreadRecord,
  ): Promise<{
    instructions: string | null;
    toolServers: ToolServerRef[];
    env: Record<string, string>;
    additionalDirectories: string[];
    withoutPersonSetup: boolean;
  }> {
    const thread = this.#toThread(record);
    const parts: SessionContribution[] = [];
    const extras = this.#extras.get(runtime.threadId);
    if (extras !== undefined) parts.push(extras);
    for (const contributor of this.#contributors) {
      try {
        const part = await contributor(thread);
        if (part !== null) parts.push(part);
      } catch (error) {
        this.#o.log.warn('session contributor failed', {
          thread: record.id,
          error: errorText(error),
        });
      }
    }
    const instructions = [record.instructions, ...parts.map((part) => part.instructions)]
      .filter((text): text is string => typeof text === 'string' && text.trim() !== '')
      .join('\n\n');
    return {
      instructions: instructions === '' ? null : instructions,
      toolServers: parts.flatMap((part) => part.toolServers ?? []),
      env: Object.assign({}, ...parts.map((part) => part.env ?? {})) as Record<string, string>,
      additionalDirectories: [
        ...new Set(parts.flatMap((part) => part.additionalDirectories ?? [])),
      ],
      withoutPersonSetup: parts.some((part) => part.withoutPersonSetup === true),
    };
  }

  #onEvent(runtime: Runtime, event: DriverEvent): void {
    try {
      this.#handleEvent(runtime, event);
    } catch (error) {
      this.#o.log.error('driver event failed', {
        thread: runtime.threadId,
        event: event.type,
        error,
      });
    }
  }

  #handleEvent(runtime: Runtime, event: DriverEvent): void {
    const turn = runtime.turn !== null && !runtime.turn.ended ? runtime.turn : null;
    switch (event.type) {
      case 'session': {
        const record = this.#store.getThread(runtime.threadId);
        if (record === undefined) return;
        if (record.providerSessionId === event.providerSessionId && record.forkOf === null) {
          return;
        }
        record.providerSessionId = event.providerSessionId;
        record.forkOf = null;
        this.#store.saveThread(record);
        return;
      }
      case 'turnStarted':
        if (turn !== null && event.model !== null) turn.model = event.model;
        return;
      case 'text': {
        if (turn === null) return;
        const itemId = turn.texts.get(event.id);
        if (itemId === undefined) {
          const item = runtime.log.add({
            kind: 'text',
            turnId: turn.id,
            text: event.delta,
            streaming: true,
          });
          turn.texts.set(event.id, item.id);
        } else {
          runtime.log.append(itemId, event.delta);
        }
        return;
      }
      case 'textDone': {
        if (turn === null) return;
        const itemId = turn.texts.get(event.id);
        if (itemId === undefined) {
          const item = runtime.log.add({
            kind: 'text',
            turnId: turn.id,
            text: event.text,
            streaming: false,
          });
          turn.texts.set(event.id, item.id);
        } else {
          const item = runtime.log.get(itemId);
          if (item?.kind === 'text') {
            runtime.log.replace({ ...item, text: event.text, streaming: false });
          }
        }
        if (event.text.trim() !== '') turn.lastText = event.text;
        runtime.log.write();
        return;
      }
      case 'reasoning': {
        if (turn === null) return;
        const known = turn.reasonings.get(event.id);
        if (known === undefined) {
          const item = runtime.log.add({
            kind: 'reasoning',
            turnId: turn.id,
            text: event.delta,
            streaming: true,
            durationMs: null,
          });
          turn.reasonings.set(event.id, { itemId: item.id, startedAt: this.#now() });
        } else {
          runtime.log.append(known.itemId, event.delta);
        }
        return;
      }
      case 'reasoningDone': {
        if (turn === null) return;
        const known = turn.reasonings.get(event.id);
        if (known === undefined) {
          if (event.text === null) return;
          const item = runtime.log.add({
            kind: 'reasoning',
            turnId: turn.id,
            text: event.text,
            streaming: false,
            durationMs: null,
          });
          turn.reasonings.set(event.id, { itemId: item.id, startedAt: this.#now() });
        } else {
          const item = runtime.log.get(known.itemId);
          if (item?.kind === 'reasoning') {
            runtime.log.replace({
              ...item,
              text: event.text ?? item.text,
              streaming: false,
              durationMs: this.#now() - known.startedAt,
            });
          }
        }
        runtime.log.write();
        return;
      }
      case 'tool': {
        if (turn === null) return;
        const parent =
          event.tool.parentItemId === null
            ? null
            : (turn.tools.get(event.tool.parentItemId) ?? null);
        const refusedByPerson =
          event.tool.status === 'denied' &&
          event.tool.deniedBy === undefined &&
          turn.declined.has(event.id);
        const tool: ToolCall = {
          ...event.tool,
          parentItemId: parent,
          ...(refusedByPerson ? { deniedBy: 'person' as const } : {}),
        };
        const itemId = turn.tools.get(event.id);
        const before = itemId === undefined ? undefined : runtime.log.get(itemId);
        const media = this.#toolMedia(
          runtime.threadId,
          tool,
          event.media ?? [],
          before?.kind === 'tool' ? (before.tool.media ?? []) : [],
        );
        const shown: ToolCall = media.length > 0 ? { ...tool, media } : tool;
        if (itemId === undefined) {
          const item = runtime.log.add({ kind: 'tool', turnId: turn.id, tool: shown });
          turn.tools.set(event.id, item.id);
        } else if (before?.kind === 'tool') {
          runtime.log.replace({ ...before, tool: shown });
        }
        return;
      }
      case 'plan': {
        if (turn === null) return;
        if (turn.planItemId === null) {
          const item = runtime.log.add({ kind: 'plan', turnId: turn.id, steps: event.steps });
          turn.planItemId = item.id;
        } else {
          const item = runtime.log.get(turn.planItemId);
          if (item?.kind === 'plan') runtime.log.replace({ ...item, steps: event.steps });
        }
        return;
      }
      case 'context': {
        const record = this.#store.getThread(runtime.threadId);
        if (record === undefined) return;
        record.context = { usedTokens: event.usedTokens, windowTokens: event.windowTokens };
        this.#store.saveThread(record);
        this.#emitThread(runtime.threadId, record);
        return;
      }
      case 'control': {
        const record = this.#store.getThread(runtime.threadId);
        if (record === undefined || !(event.id in record.controls)) return;
        if (record.controls[event.id] === event.value) return;
        record.controls = { ...record.controls, [event.id]: event.value };
        this.#store.saveThread(record);
        this.#emitThread(runtime.threadId, record);
        return;
      }
      case 'commands': {
        const providerId = this.#store.getThread(runtime.threadId)?.providerId;
        if (providerId === undefined) return;
        if (this.#commands.report(providerId, runtime.threadId, event.commands)) {
          this.#emit({ type: 'commandsChanged', providerId, threadId: runtime.threadId });
        }
        return;
      }
      case 'limits': {
        const providerId = this.#store.getThread(runtime.threadId)?.providerId;
        if (providerId === undefined) return;
        const sink = this.#limitsSink(runtime.threadId, providerId);
        if (sink !== null) sink.record({ ...event.limits, providerId });
        else this.#o.limits.record({ ...event.limits, providerId });
        return;
      }
      case 'notice': {
        runtime.log.add({
          kind: 'notice',
          turnId: turn?.id ?? null,
          notice: {
            level: event.level,
            code: event.code,
            text: event.text,
            resetsAt: event.resetsAt,
            action: event.action ?? null,
          },
        });
        if (turn === null) runtime.log.settle();
        if (event.code === 'limitReached') {
          if (turn !== null) turn.limit = { resetsAt: event.resetsAt };
          // For a tool with no figure, its own sentence is what its usage can say.
          const providerId = this.#store.getThread(runtime.threadId)?.providerId;
          const sink =
            providerId === undefined ? null : this.#limitsSink(runtime.threadId, providerId);
          if (sink !== null) sink.refused(event.text);
          else if (providerId !== undefined) this.#o.limits.refused(providerId, event.text);
        }
        return;
      }
      case 'turnEnded': {
        if (turn === null) return;
        // A tool that resumes only when the message goes says here that the conversation is gone.
        if (
          event.status === 'failed' &&
          event.error !== null &&
          quietSoFar(turn) &&
          this.#renewLost(runtime, turn, event.error, true)
        ) {
          return;
        }
        const status =
          turn.interrupting && event.status === 'failed' ? 'interrupted' : event.status;
        if (status === 'interrupted' && !this.#hasInterruptNotice(runtime, turn)) {
          this.#addNotice(runtime, turn, 'info', 'interrupted', this.#o.strings().interrupted);
        }
        this.#endTurn(runtime, status, event.model, event.error);
        return;
      }
      case 'closed': {
        runtime.session = null;
        runtime.generation++;
        if (
          turn !== null &&
          event.error !== null &&
          quietSoFar(turn) &&
          this.#renewLost(runtime, turn, event.error)
        ) {
          return;
        }
        if (turn !== null) {
          const strings = this.#o.strings();
          if (turn.interrupting) {
            this.#addNotice(runtime, turn, 'info', 'interrupted', strings.interrupted);
            this.#endTurn(runtime, 'interrupted', null, null);
          } else {
            this.#addNotice(
              runtime,
              turn,
              'error',
              'processExited',
              event.error === null
                ? strings.processExitedClean
                : strings.processExited(event.error),
            );
            this.#endTurn(runtime, 'failed', null, event.error);
          }
        }
        this.#o.log.info('session closed', {
          thread: runtime.threadId,
          error: event.error !== null,
        });
        return;
      }
      default:
        return;
    }
  }

  /**
   * The tool says the conversation it was asked to resume does not exist (its saved data
   * was converted, moved or removed): a new session starts at once, opened with a brief of
   * the thread so far, and this turn's message goes to it; one quiet line says so. Once per
   * turn, so a tool that loses the new session too ends the turn as it always did.
   * `closeCurrent`: the session is still open (the failure came as a turn's end).
   */
  #renewLost(runtime: Runtime, turn: ActiveTurn, text: string, closeCurrent = false): boolean {
    const lost = runtime.resumed;
    const input = turn.delivered;
    if (turn.ended || turn.renewed || turn.interrupting || lost === null || input === null) {
      return false;
    }
    if (!saysSessionLost(text, lost)) return false;
    const record = this.#store.getThread(runtime.threadId);
    if (record === undefined) return false;
    turn.renewed = true;
    runtime.resumed = null;
    if (closeCurrent) {
      const current = runtime.session;
      runtime.session = null;
      runtime.generation++;
      if (current !== null) void this.#closeSession(current);
    }
    record.providerSessionId = null;
    record.forkOf = null;
    this.#store.saveThread(record);
    this.#o.log.warn('the tool lost the conversation; a new session starts with a brief', {
      thread: runtime.threadId,
      provider: record.providerId,
      error: text,
    });
    const strings = this.#o.strings();
    const from = this.#o.providers.status(record.providerId)?.name ?? record.providerId;
    // The same conversation so far a moved thread's new session hears (`#carried`).
    const renewed = (where: CarryContext | null): TurnInput => {
      const brief = this.#transcript(runtime, turn, strings.renewedIntro(from), where);
      return brief === null
        ? input
        : { ...input, text: `${brief}\n\n## ${strings.renewedMessage}\n\n${input.text}` };
    };
    this.#addNotice(runtime, turn, 'info', 'sessionRenewed', strings.sessionRenewed);
    runtime.log.emit();
    const where = this.#where(runtime.threadId);
    if (where === null) void this.#deliver(runtime, turn, renewed(null));
    else {
      void where.then((found) => {
        if (!turn.ended) void this.#deliver(runtime, turn, renewed(found));
      });
    }
    return true;
  }

  /**
   * The first message after a move to another tool (`moveThread`): its new session hears the
   * conversation so far in front of it, once, with where the work stands when a domain knows
   * (`addCarrySource`). A session that resumed one of the new tool's own conversations heard it
   * already.
   */
  #carried(runtime: Runtime, turn: ActiveTurn, input: TurnInput): TurnInput | Promise<TurnInput> {
    if (turn.carried || runtime.resumed !== null) return input;
    const from = this.#store.carryOf(runtime.threadId);
    if (from === null) return input;
    turn.carried = true;
    const language = this.#o.setting('general.language') === 'es' ? 'es' : 'en';
    const name = this.#o.providers.status(from)?.name ?? limitsStrings[language].unknownTool;
    const told = (where: CarryContext | null): TurnInput => {
      const text = this.#transcript(runtime, turn, limitsStrings[language].carryIntro(name), where);
      if (text === null) return input;
      return {
        ...input,
        text: `${text}\n\n## ${this.#o.strings().renewedMessage}\n\n${input.text}`,
      };
    };
    const where = this.#where(runtime.threadId);
    return where === null ? told(null) : where.then(told);
  }

  /**
   * Where the thread's work stands, from the first carry source that answers for it; `null` at
   * once when no domain gives one. A source that fails or is slow is passed over.
   */
  #where(threadId: string): Promise<CarryContext | null> | null {
    if (this.#carrySources.size === 0) return null;
    const record = this.#store.getThread(threadId);
    if (record === undefined) return null;
    const thread = this.#toThread(record);
    const sources = [...this.#carrySources];
    return (async () => {
      for (const source of sources) {
        try {
          const found = await withTimeout(Promise.resolve(source(thread)), CARRY_SOURCE_TIMEOUT_MS);
          if (found !== null) return found;
        } catch (error) {
          if (!this.#stopping) {
            this.#o.log.warn('carry source failed', { thread: threadId, error: errorText(error) });
          }
        }
      }
      return null;
    })();
  }

  /** The thread before this turn, as a new session hears it (`buildTranscript`). */
  #transcript(
    runtime: Runtime,
    turn: ActiveTurn,
    intro: string,
    where: CarryContext | null,
  ): string | null {
    runtime.log.write();
    const pages: Item[][] = [];
    let before: number | null = null;
    for (let page = 0; page < 5; page++) {
      const { items, hasMore } = this.#store.readItems(runtime.threadId, before, 200);
      pages.unshift(items);
      const first = items[0];
      if (!hasMore || first === undefined) break;
      before = first.seq;
    }
    const language = this.#o.setting('general.language') === 'es' ? 'es' : 'en';
    return buildTranscript({
      items: pages.flat().filter((item) => item.turnId !== turn.id),
      words: limitsStrings[language],
      intro,
      where,
    });
  }

  #hasInterruptNotice(runtime: Runtime, turn: ActiveTurn): boolean {
    return this.#store
      .itemsOfTurn(runtime.threadId, turn.id)
      .some((item) => item.kind === 'notice' && item.notice.code === 'interrupted');
  }

  #onRequest(
    runtime: Runtime,
    request: DriverRequest,
    signal: AbortSignal,
    source: 'tool' | 'app',
  ): Promise<RequestAnswer> {
    const turn = runtime.turn;
    if (turn === null || turn.ended || turn.interrupting || signal.aborted) {
      return Promise.reject(abortError());
    }
    const { toolId, ...shown } = request;
    // A side panel page tool is asked for in words: never by its identifier, nor its input as data.
    const called = toolId === undefined ? undefined : turn.tools.get(toolId);
    const call = called === undefined ? undefined : runtime.log.get(called);
    const name = call?.kind === 'tool' ? call.tool.name : shown.title;
    const panel = source === 'tool' && panelToolOf(name) !== null;
    const input =
      call?.kind === 'tool' && call.tool.detail?.type === 'generic'
        ? call.tool.detail.input
        : shown.detail?.type === 'generic'
          ? shown.detail.input
          : null;
    const allow = request.choices.find((choice) => choice.role === 'allow');
    if (
      source === 'tool' &&
      call?.kind === 'tool' &&
      allow !== undefined &&
      this.#screens.size > 0
    ) {
      return this.#screened({ threadId: runtime.threadId, tool: name, input }).then((line) => {
        if (runtime.turn !== turn || turn.ended || turn.interrupting || signal.aborted) {
          throw abortError();
        }
        if (line === null)
          return this.#ask(runtime, turn, shown, toolId, panel, name, input, signal, source);
        // The call acts on nothing and answers in a line of its own: no card for it.
        this.#o.log.info('request let through: the call acts on nothing', {
          thread: runtime.threadId,
          tool: name,
        });
        return { choiceId: allow.id, text: null, picks: {} };
      });
    }
    return this.#ask(runtime, turn, shown, toolId, panel, name, input, signal, source);
  }

  /** Shows the request as a card in the turn and waits for its answer. */
  #ask(
    runtime: Runtime,
    turn: ActiveTurn,
    shown: Omit<DriverRequest, 'toolId'>,
    toolId: string | undefined,
    panel: boolean,
    name: string,
    input: string | null,
    signal: AbortSignal,
    source: 'tool' | 'app',
  ): Promise<RequestAnswer> {
    const callItemId = toolId === undefined ? undefined : turn.tools.get(toolId);
    const stored: PersonRequest = {
      ...shown,
      ...(panel ? { title: this.#o.strings().panelAsk(name, input), detail: null } : {}),
      ...(callItemId === undefined ? {} : { callItemId }),
      id: crypto.randomUUID(),
      state: 'pending',
      answeredWith: null,
    };
    const item = runtime.log.add({ kind: 'request', turnId: turn.id, request: stored });
    runtime.log.emit();
    return new Promise<RequestAnswer>((resolve, reject) => {
      const pending = { itemId: item.id, toolId: toolId ?? null, source, resolve, reject };
      turn.requests.set(stored.id, pending);
      this.#syncWaiting(runtime);
      signal.addEventListener(
        'abort',
        () => {
          if (turn.requests.get(stored.id) !== pending) return;
          turn.requests.delete(stored.id);
          if (source === 'tool') {
            // The tool closed its own request while its turn went on: whatever it went on
            // with, the person did not give it. The line says so, and so does the tool's next message.
            this.#markRequest(runtime, pending.itemId, 'cancelled', 'tool');
            runtime.untold.push(stored.title);
            this.#audit({
              thread: runtime.threadId,
              request: stored.id,
              kind: stored.type,
              choice: null,
              typed: null,
              via: 'tool',
              by: 'tool',
            });
          } else {
            this.#markRequest(runtime, pending.itemId, 'cancelled');
          }
          this.#syncWaiting(runtime);
          pending.reject(abortError());
        },
        { once: true },
      );
    });
  }

  #cancelRequests(runtime: Runtime, turn: ActiveTurn): void {
    const pending = [...turn.requests.values()];
    turn.requests.clear();
    for (const request of pending) {
      this.#markRequest(runtime, request.itemId, 'cancelled');
      request.reject(abortError());
    }
    if (pending.length > 0) this.#syncWaiting(runtime);
  }

  #markRequest(runtime: Runtime, itemId: string, state: 'cancelled', leftBy?: 'tool'): void {
    const item = runtime.log.get(itemId);
    if (item?.kind !== 'request' || item.request.state !== 'pending') return;
    const request =
      leftBy === undefined ? { ...item.request, state } : { ...item.request, state, leftBy };
    runtime.log.replace({ ...item, request });
    runtime.log.emit();
  }

  /** Keeps `state` and `pendingRequestId` in step with the open requests. */
  #syncWaiting(runtime: Runtime): void {
    const turn = runtime.turn;
    const record = this.#store.getThread(runtime.threadId);
    if (record === undefined || turn === null || turn.ended) return;
    const first = turn.requests.keys().next();
    const pendingId = first.done ? null : first.value;
    const state = pendingId === null ? 'running' : 'waiting';
    if (record.state === state && record.pendingRequestId === pendingId) return;
    record.state = state;
    record.pendingRequestId = pendingId;
    record.updatedAt = this.#now();
    this.#store.saveThread(record);
    this.#emitThread(runtime.threadId, record);
  }

  #addNotice(
    runtime: Runtime,
    turn: ActiveTurn,
    level: 'info' | 'warn' | 'error',
    code: string,
    text: string,
  ): void {
    runtime.log.add({
      kind: 'notice',
      turnId: turn.id,
      notice: { level, code, text, resetsAt: null, action: null },
    });
  }

  /**
   * Adds files a turn made to its end: pictures under the answer, the rest as
   * cards. Code finds them in the turn's changes (a script that drew a chart
   * writes no edit). Text files, missing files and files already listed are
   * left out.
   */
  addTurnMedia(threadId: string, turnId: string, paths: readonly string[]): void {
    const record = this.#store.getThread(threadId);
    if (record === undefined || paths.length === 0) return;
    const runtime = this.#runtimes.get(threadId);
    runtime?.log.write();
    const end = this.#store
      .itemsOfTurn(threadId, turnId)
      .find((item): item is Extract<Item, { kind: 'turnEnd' }> => item.kind === 'turnEnd');
    if (end === undefined) return;
    const found = [];
    for (const raw of paths) {
      const path = absoluteIn(raw, record.cwd);
      if (path === null) continue;
      const ref = probeFile(path, 'made');
      if (ref !== null) found.push(ref);
    }
    const before = end.summary.media ?? [];
    const media = mergeMedia(before, found, MEDIA_PER_TURN);
    const same =
      media.length === before.length &&
      media.every((ref, index) => pathKey(ref.path) === pathKey(before[index]?.path ?? ''));
    if (same) return;
    const item: Item = { ...end, summary: { ...end.summary, media } };
    if (runtime !== undefined) {
      runtime.log.replace(item);
      runtime.log.write();
    } else {
      this.#store.saveItem(threadId, item);
      this.#emit({ type: 'itemsChanged', threadId, ops: [{ op: 'replace', item }] });
    }
  }

  /** The media of one tool call; a failure here never stops the turn. */
  #toolMedia(
    threadId: string,
    tool: ToolCall,
    given: NonNullable<Extract<DriverEvent, { type: 'tool' }>['media']>,
    known: NonNullable<ToolCall['media']>,
  ): NonNullable<ToolCall['media']> {
    const store = this.#o.media;
    if (store === undefined) return known;
    try {
      const cwd = this.#store.getThread(threadId)?.cwd ?? '';
      return resolveToolMedia({ threadId, cwd, tool, given, known, store });
    } catch (error) {
      this.#o.log.warn('the media of a tool call were not read', { error });
      return known;
    }
  }

  /** A turn's summary with its model's name as the tool's model list gives it, once read. */
  #named(threadId: string, summary: TurnSummary): TurnSummary {
    if (summary.model === null) return summary;
    const providerId = this.#store.getThread(threadId)?.providerId;
    if (providerId === undefined) return summary;
    const name = this.#o.providers.modelName(providerId, summary.model);
    return name === null ? summary : { ...summary, modelName: name };
  }

  #endTurn(
    runtime: Runtime,
    status: TurnSummary['status'],
    model: string | null,
    error: string | null,
    asked: LapsedAsk | null = null,
  ): void {
    const turn = runtime.turn;
    if (turn === null || turn.ended) return;
    turn.ended = true;
    if (turn.stopTimer !== null) this.#timers.clearTimeout(turn.stopTimer);
    this.#cancelRequests(runtime, turn);
    const now = this.#now();
    for (const itemId of [
      ...turn.texts.values(),
      ...[...turn.reasonings.values()].map((r) => r.itemId),
    ]) {
      const item = runtime.log.get(itemId);
      if ((item?.kind === 'text' || item?.kind === 'reasoning') && item.streaming) {
        runtime.log.replace({ ...item, streaming: false });
      }
    }
    runtime.leftOpen = false;
    for (const itemId of turn.tools.values()) {
      const item = runtime.log.get(itemId);
      if (item?.kind === 'tool' && item.tool.status === 'running') {
        if (status === 'completed') runtime.leftOpen = true;
        runtime.log.replace({
          ...item,
          tool: { ...item.tool, status: status === 'completed' ? 'done' : 'failed', endedAt: now },
        });
      }
    }
    const turnModel = model ?? turn.model;
    const toolItems = [...turn.tools.values()]
      .map((id) => runtime.log.get(id))
      .filter((item): item is Item => item !== undefined);
    // A turn that did not finish leaves the queue waiting for the person, and says so
    // (also when the app quits: the conversation says it after the restart). Said after the
    // turn's end, on a line of its own: the end says why it stopped, this what still waits.
    const waits = status === 'failed' ? this.#waitsFor(runtime.threadId, turn.limit, error) : null;
    const waiting =
      status !== 'completed' && runtime.sendNow === null
        ? this.#dropFires(runtime.threadId, status, waits)
        : 0;
    const summary = this.#named(
      runtime.threadId,
      summarize(toolItems, status, turn.startedAt, now, turnModel, error),
    );
    runtime.log.add({ kind: 'turnEnd', turnId: turn.id, summary });
    if (waiting > 0) {
      this.#addNotice(runtime, turn, 'info', 'queueHeld', this.#o.strings().queueHeld(waiting));
    }
    runtime.log.settle();
    this.#store.endTurn(turn.id, status, turnModel, now);
    turn.release?.();
    turn.release = null;
    runtime.turn = null;

    const record = this.#store.getThread(runtime.threadId);
    if (record !== undefined) {
      record.state = status === 'failed' ? 'failed' : 'idle';
      record.pendingRequestId = null;
      // The app closes on what it asked: it waits for the person, and there is nothing to read.
      if (asked === null) record.unread = true;
      // A stopped turn says so where the conversation is listed, never an earlier answer.
      if (asked !== null) this.#leave(record, asked);
      else if (turn.hello) {
        // The lists go on saying what they said: nobody has handed this agent anything yet.
      } else if (status === 'interrupted') record.preview = this.#o.strings().interrupted;
      else {
        // Never words the conversation folds: a notification said again shows as the notification.
        const shown = turnPreview(turn.lastText, toolItems, turn.ends);
        // Its marks go while its lines still stand: on one line a list's dash reads as a dash.
        const plain = plainLine(shown);
        if (plain !== '') record.preview = clip(plain, PREVIEW_LENGTH);
      }
      record.updatedAt = now;
      this.#store.saveThread(record);
      this.#emitThread(runtime.threadId, record);
      if (status === 'completed') {
        const sink = this.#limitsSink(runtime.threadId, record.providerId);
        if (sink !== null) sink.turnCompleted();
        else this.#o.limits.turnCompleted(record.providerId);
        // The new session heard the conversation and answered: it carries it from here.
        if (turn.carried) this.#store.clearCarry(runtime.threadId);
      }
      // A move asked for while the turn ran: the next message goes to the new tool.
      const move = runtime.pendingMove;
      runtime.pendingMove = null;
      if (move !== null) {
        this.#move(record, move.providerId, move.controls);
        this.#store.saveThread(record);
        this.#emitThread(runtime.threadId, record);
      }
    }
    const outcome: TurnOutcome = {
      threadId: runtime.threadId,
      turnId: turn.id,
      status,
      text: turn.lastText,
      error,
      ...(waits === null ? {} : { waitsFor: waits }),
    };
    for (const waiter of turn.waiters) waiter(outcome);
    this.#emit({ type: 'turnEnded', outcome });
    if (this.#stopping || record === undefined) return;

    if (runtime.restartAfterTurn) {
      runtime.restartAfterTurn = false;
      this.#restartSession(runtime.threadId);
    }
    if (record.titleSource === 'placeholder') void this.#generateTitle(record.id);
    // Send now: the message the person chose goes first, however the turn ended.
    const chosen = runtime.sendNow;
    runtime.sendNow = null;
    if (chosen !== null && this.#drainQueue(runtime, chosen)) return;
    if (status === 'completed' && this.#drainQueue(runtime)) return;
    this.#scheduleIdle(runtime, turn.fired);
  }

  /** Starts the next queued message (or the one named). Returns true when one started. */
  #drainQueue(runtime: Runtime, id: string | null = null): boolean {
    const queue = this.#store.listQueue(runtime.threadId);
    const next = id === null ? queue[0] : queue.find((q) => q.id === id);
    if (next === undefined) return false;
    // A refused thread keeps its queue until the person sends it on.
    const record = this.#store.getThread(runtime.threadId);
    if (record === undefined || this.#refusal(record) !== null) return false;
    this.#store.removeQueued(runtime.threadId, next.id);
    const origin = next.origin ?? null;
    this.#startTurn(runtime, runtime.threadId, next, this.#takeQueuedWaiters(next.id), origin);
    return true;
  }

  /**
   * A queue that waits for the person keeps their messages and other agents' replies. What nobody
   * would see wait there leaves it, and whoever sent it hears how the turn ahead ended and what
   * its tool waits for: a routine's or a watch's fire, a room's message (the room says the member
   * stopped), and a task from another agent (the one that assigned it hears it did not start).
   * Returns how many messages wait.
   */
  #dropFires(
    threadId: string,
    ended: 'failed' | 'interrupted' = 'interrupted',
    waits: TurnWait | null = null,
  ): number {
    let waiting = 0;
    for (const queued of this.#store.listQueue(threadId)) {
      const { origin } = queued;
      if (!isFire(origin) && origin?.kind !== 'room' && !isTask(origin)) {
        waiting++;
        continue;
      }
      this.#store.removeQueued(threadId, queued.id);
      this.#resolveQueued(queued.id, threadId, {
        dropped: ended,
        ...(waits === null ? {} : { waitsFor: waits }),
      });
    }
    return waiting;
  }

  /** What a failed turn's tool waits for before it can take another; `null`: it only failed. */
  #waitsFor(threadId: string, limit: ActiveTurn['limit'], error: string | null): TurnWait | null {
    if (limit !== null) return { for: 'limit', until: limit.resetsAt };
    const providerId = this.#store.getThread(threadId)?.providerId;
    const signedOut =
      saysSignedOut(error) ||
      (providerId !== undefined && this.#o.providers.status(providerId)?.state === 'signedOut');
    return signedOut ? { for: 'signIn', until: null } : null;
  }

  #takeQueuedWaiters(queuedId: string): ((outcome: TurnOutcome) => void)[] {
    const waiters = this.#queuedWaiters.get(queuedId) ?? [];
    this.#queuedWaiters.delete(queuedId);
    return waiters;
  }

  #resolveQueuedIntoTurn(queuedId: string, turn: ActiveTurn | null): void {
    const waiters = this.#takeQueuedWaiters(queuedId);
    if (turn !== null) turn.waiters.push(...waiters);
  }

  /** A queued message that will never run. */
  #resolveQueued(
    queuedId: string,
    threadId: string | null,
    why: Pick<TurnOutcome, 'dropped' | 'waitsFor'> = {},
  ): void {
    for (const waiter of this.#takeQueuedWaiters(queuedId)) {
      waiter({
        threadId: threadId ?? '',
        turnId: null,
        status: 'cancelled',
        text: '',
        error: null,
        ...why,
      });
    }
  }

  async #generateTitle(threadId: string): Promise<void> {
    // A fork's own first message, not one it took over from its source.
    const first = this.#store.firstOwnUserText(threadId) ?? this.#store.firstUserText(threadId);
    if (first === null || first.trim() === '') return;
    const record = this.#store.getThread(threadId);
    if (record === undefined) return;
    try {
      const result = await this.#o.writer.generate({
        purpose: 'threadTitle',
        input: first,
        cwd: record.cwd,
      });
      if (this.#stopping) return;
      const latest = this.#store.getThread(threadId);
      if (latest === undefined || latest.titleSource !== 'placeholder') return;
      latest.title = result.title === '' ? latest.title : result.title;
      latest.titleSource = 'generated';
      this.#store.saveThread(latest);
      this.#emitThread(threadId, latest);
    } catch (error) {
      if (this.#stopping) return;
      this.#o.log.warn('title not generated', { thread: threadId, error: errorText(error) });
    }
  }

  async #applyControls(
    record: ThreadRecord,
    next: Readonly<Record<string, string>>,
  ): Promise<void> {
    const runtime = this.#runtimes.get(record.id);
    const session = runtime?.session;
    if (runtime === undefined || session === null || session === undefined) return;
    for (const [id, value] of Object.entries(next)) {
      if (record.controls[id] === value) continue;
      let result: 'applied' | 'nextTurn' | 'restartNeeded';
      try {
        result = await session.setControl(id, value);
      } catch (error) {
        this.#o.log.warn('control change needs a restart', {
          thread: record.id,
          control: id,
          error: errorText(error),
        });
        result = 'restartNeeded';
      }
      if (result === 'restartNeeded') this.#restartSession(record.id);
    }
  }

  /** Closes the tool's process now, or after the running turn; the next send resumes. */
  #restartSession(threadId: string): void {
    const runtime = this.#runtimes.get(threadId);
    if (runtime === undefined) return;
    if (runtime.turn !== null) {
      runtime.restartAfterTurn = true;
      return;
    }
    const session = runtime.session;
    runtime.session = null;
    runtime.generation++;
    if (session !== null) void this.#closeSession(session);
  }

  /**
   * A session was left with nothing to do. It closes after the setting's minutes, or about a
   * minute after a turn nobody was waiting for (never sooner than a message of the person's
   * before it allows). The ones over the `IDLE_KEPT` last used close now, and all of them soon
   * while the computer is short of memory. The next message opens it again where it was.
   */
  #scheduleIdle(runtime: Runtime, unasked = false): void {
    this.#clearIdle(runtime);
    const fired = unasked && !runtime.leftOpen;
    const minutes = this.#o.setting('sessions.idleCloseMinutes');
    if (minutes <= 0) return;
    const now = this.#now();
    const longest = minutes * 60_000;
    runtime.idleSince = now;
    runtime.keepUntil = fired
      ? Math.max(runtime.keepUntil, now + Math.min(IDLE_FIRED_MS, longest))
      : now + longest;
    this.#closeIn(runtime, runtime.keepUntil - now, fired ? 'fired' : 'time');
    this.#closeOver();
    this.#watchMemory();
  }

  #closeIn(runtime: Runtime, ms: number, why: string): void {
    this.#clearIdle(runtime);
    runtime.idleTimer = this.#timers.setTimeout(() => {
      runtime.idleTimer = null;
      void this.#closeIdle(runtime, why);
    }, ms);
  }

  /** Nothing runs in it, nothing waits for an answer, and it is not opening. */
  #isIdle(runtime: Runtime): boolean {
    return !this.#stopping && runtime.turn === null && runtime.opening === null;
  }

  /**
   * The sessions that wait, the one a person may still write to for longest first: one a watch
   * just used never pushes out the one the person left a moment ago.
   */
  #waiting(): Runtime[] {
    return [...this.#runtimes.values()]
      .filter((runtime) => runtime.session !== null && this.#isIdle(runtime))
      .sort((a, b) => b.keepUntil - a.keepUntil);
  }

  /** The sessions over the last few used are closed; one that may still work waits its time. */
  #closeOver(): void {
    for (const runtime of this.#waiting().slice(IDLE_KEPT)) {
      if (!runtime.leftOpen) void this.#closeIdle(runtime, 'over');
    }
  }

  /** While some session waits, the computer's memory is looked at now and then. */
  #watchMemory(): void {
    if (this.#memoryTimer !== null || this.#o.memory === undefined || this.#stopping) return;
    this.#memoryTimer = this.#timers.setTimeout(() => {
      this.#memoryTimer = null;
      const waiting = this.#waiting();
      if (waiting.length === 0) return;
      const memory = this.#o.memory?.();
      const short =
        memory !== undefined &&
        (memory.free < MEMORY_SHORT || memory.free < memory.total * MEMORY_SHORT_SHARE);
      if (short && this.#o.setting('sessions.idleCloseMinutes') > 0) {
        for (const [index, runtime] of waiting.entries()) {
          const longest = index === 0 ? IDLE_SHORT_LAST_MS : IDLE_SHORT_MS;
          if (!runtime.leftOpen && this.#now() - runtime.idleSince >= longest) {
            void this.#closeIdle(runtime, 'memory');
          }
        }
      }
      this.#watchMemory();
    }, MEMORY_LOOK_MS);
  }

  /** Something the session started goes on after its turn: a command, a sub-agent, a server. */
  async #inBackground(runtime: Runtime): Promise<boolean> {
    if (runtime.session?.background?.() === true) return true;
    for (const source of this.#backgrounds) {
      try {
        if (await source(runtime.threadId)) return true;
      } catch (error) {
        this.#o.log.warn('a background source failed', { error: errorText(error) });
      }
    }
    return false;
  }

  /** Closes a session that waits, unless something of it goes on: it is then looked at again. */
  async #closeIdle(runtime: Runtime, why: string): Promise<void> {
    if (!this.#isIdle(runtime)) return;
    const { generation, idleSince } = runtime;
    if (runtime.session !== null && (await this.#inBackground(runtime))) {
      if (this.#isIdle(runtime) && runtime.idleTimer === null) {
        this.#closeIn(runtime, BACKGROUND_LOOK_MS, why);
      }
      return;
    }
    // A message came while that was asked: the session is in use.
    if (!this.#isIdle(runtime) || runtime.generation !== generation) return;
    if (runtime.idleSince !== idleSince) return;
    this.#clearIdle(runtime);
    const session = runtime.session;
    runtime.session = null;
    runtime.generation++;
    runtime.log.settle();
    // What the tool is still to hear with the next message is kept with the thread.
    if (runtime.untold.length === 0 && this.#runtimes.get(runtime.threadId) === runtime) {
      this.#runtimes.delete(runtime.threadId);
    }
    if (session !== null) {
      this.#o.log.info('idle session closed', { thread: runtime.threadId, why });
      void this.#closeSession(session);
    }
  }

  /** Asked before a waiting session is closed (see `BackgroundSource`). Returns the undo. */
  addBackgroundSource(source: BackgroundSource): () => void {
    this.#backgrounds.add(source);
    return () => this.#backgrounds.delete(source);
  }

  #clearIdle(runtime: Runtime): void {
    if (runtime.idleTimer !== null) {
      this.#timers.clearTimeout(runtime.idleTimer);
      runtime.idleTimer = null;
    }
  }

  async #closeSession(session: DriverSession): Promise<void> {
    try {
      await session.close();
    } catch (error) {
      this.#o.log.warn('session close failed', { error: errorText(error) });
    }
  }

  async #resolveControls(
    providerId: ProviderId,
    requested: Readonly<Record<string, string>>,
    options: {
      remembered: Readonly<Record<string, string>>;
      strict: boolean;
      /** With `strict`: only these values are refused when the tool does not offer them. */
      asked?: Readonly<Record<string, string>>;
    },
  ): Promise<{ values: Record<string, string>; list: readonly SessionControl[] }> {
    let list: readonly SessionControl[];
    try {
      list = await this.#o.providers.controls(providerId, { ...options.remembered, ...requested });
    } catch (error) {
      this.#o.log.warn('controls unavailable; keeping the values given', {
        provider: providerId,
        error: errorText(error),
      });
      return { values: { ...requested }, list: [] };
    }
    const values: Record<string, string> = {};
    for (const control of list) {
      const asked = requested[control.id];
      const usable = (value: string | undefined): value is string =>
        value !== undefined &&
        control.options.some((option) => option.id === value && option.unavailable === null);
      if (asked !== undefined && !usable(asked)) {
        if (options.strict && (options.asked === undefined || control.id in options.asked)) {
          throw new RpcError(
            'invalid_params',
            this.#o.strings().invalidControl(control.label, asked),
          );
        }
      }
      const remembered = options.remembered[control.id];
      values[control.id] = usable(asked)
        ? asked
        : usable(remembered) &&
            !isUnrestricted(control, remembered) &&
            !isModeValue(control, remembered)
          ? remembered
          : control.value;
    }
    return { values, list };
  }

  /**
   * The values a person used last with a provider; unrestricted access is never carried over.
   * Neither is a mode (`ControlOption.mode`): it stays with the thread it was set in, and the
   * level used before it stays the one remembered.
   */
  #remember(
    providerId: ProviderId,
    values: Readonly<Record<string, string>>,
    list: readonly SessionControl[],
  ): void {
    const before = this.#store.providerDefaults(providerId);
    const kept: Record<string, string> = {};
    for (const [id, value] of Object.entries(values)) {
      const control = list.find((c) => c.id === id);
      if (control !== undefined && isUnrestricted(control, value)) continue;
      if (control !== undefined && isModeValue(control, value)) {
        const level = before[id];
        if (level !== undefined && !isModeValue(control, level)) kept[id] = level;
        continue;
      }
      kept[id] = value;
    }
    this.#store.setProviderDefaults(providerId, kept);
  }

  #runtime(threadId: string): Runtime {
    let runtime = this.#runtimes.get(threadId);
    if (runtime === undefined) {
      runtime = {
        threadId,
        log: this.#makeLog(threadId),
        session: null,
        opening: null,
        generation: 0,
        turn: null,
        idleTimer: null,
        idleSince: 0,
        keepUntil: 0,
        leftOpen: false,
        restartAfterTurn: false,
        pendingMove: null,
        sendNow: null,
        untold: [],
        lapsedNote: null,
        resumed: null,
      };
      this.#runtimes.set(threadId, runtime);
    }
    return runtime;
  }

  #makeLog(threadId: string): ItemLog {
    return new ItemLog({
      store: this.#store,
      threadId,
      outputDir: join(this.#o.outputsDir, threadId),
      publish: (ops) => this.#emit({ type: 'itemsChanged', threadId, ops }),
      timers: this.#timers,
      now: this.#now,
    });
  }

  #requireThread(id: string): ThreadRecord {
    const record = this.#store.getThread(id);
    if (record === undefined) {
      throw new RpcError('sessions.not_found', this.#o.strings().threadMissing);
    }
    return record;
  }

  /** Refuses new work once the engine is stopping. */
  #requireRunning(): void {
    if (this.#stopping) throw new RpcError('sessions.stopped', this.#o.strings().stopped);
  }

  #requireProvider(id: ProviderId): void {
    if (!this.#o.providers.has(id)) {
      throw new RpcError('sessions.unknown_provider', this.#o.strings().providerUnknown(id));
    }
  }

  #toThread(record: ThreadRecord): Thread {
    return {
      id: record.id,
      scope: record.scope,
      title: record.title,
      titleSource: record.titleSource,
      providerId: record.providerId,
      controls: record.controls,
      cwd: record.cwd,
      state: record.state,
      pendingRequestId: record.pendingRequestId,
      ...(record.lapsed === null ? {} : { lapsed: record.lapsed }),
      unread: record.unread,
      preview: record.preview,
      queued: this.#store.listQueue(record.id),
      context: record.context,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      archivedAt: record.archivedAt,
    };
  }

  #emitThread(threadId: string, record?: ThreadRecord): void {
    const current = record ?? this.#store.getThread(threadId);
    if (current === undefined) return;
    this.#emit({ type: 'threadChanged', thread: this.#toThread(current) });
  }

  #emit(event: SessionsEvent): void {
    if (this.#silent) return;
    try {
      this.#o.publish(event);
    } catch (error) {
      this.#o.log.error('publish failed', { event: event.type, error });
    }
    const threadId =
      event.type === 'threadChanged'
        ? event.thread.id
        : event.type === 'threadRemoved' || event.type === 'itemsChanged'
          ? event.threadId
          : event.type === 'turnEnded'
            ? event.outcome.threadId
            : undefined;
    for (const listener of [...this.#listeners]) {
      if (listener.threadId !== undefined && listener.threadId !== threadId) continue;
      try {
        listener.fn(event);
      } catch (error) {
        this.#o.log.error('sessions listener failed', { event: event.type, error });
      }
    }
  }
}

// ------------------------------------------------------------------ helpers

function isUnrestricted(control: SessionControl, value: string): boolean {
  return control.options.some((option) => option.id === value && option.risk === 'unrestricted');
}

/** The turn's closing summary; edits count only when they finished. */
export function summarize(
  items: readonly Item[],
  status: TurnSummary['status'],
  startedAt: number,
  endedAt: number,
  model: string | null,
  error: string | null = null,
): TurnSummary {
  const files = new Set<string>();
  let added = 0;
  let removed = 0;
  for (const item of items) {
    if (item.kind !== 'tool' || item.tool.status !== 'done') continue;
    const detail = item.tool.detail;
    if (detail?.type !== 'edit') continue;
    files.add(detail.path);
    added += detail.added;
    removed += detail.removed;
  }
  const media = madeByCalls(
    items.flatMap((item) =>
      item.kind === 'tool' && item.tool.status === 'done' ? [item.tool] : [],
    ),
  );
  return {
    status,
    durationMs: Math.max(0, endedAt - startedAt),
    model,
    filesChanged: files.size,
    added,
    removed,
    error,
    ...(media.length > 0 ? { media } : {}),
  };
}

/** A forked item points at its own thread's copies of the kept pictures. */
function movedMedia(item: Item, from: string, to: string): Item {
  const prefix = pathKey(from);
  const move = <T extends { readonly path: string; readonly stored?: boolean }>(ref: T): T =>
    ref.stored === true && pathKey(ref.path).startsWith(`${prefix}\\`)
      ? { ...ref, path: to + ref.path.slice(from.length) }
      : ref;
  if (item.kind === 'tool' && item.tool.media !== undefined) {
    return { ...item, tool: { ...item.tool, media: item.tool.media.map(move) } };
  }
  if (item.kind === 'turnEnd' && item.summary.media !== undefined) {
    return { ...item, summary: { ...item.summary, media: item.summary.media.map(move) } };
  }
  return item;
}

/**
 * What the thread keeps of an answer. Nothing typed into a secret question
 * is kept: the request only shows as answered.
 */
/** The tool hears it with its next message: what it asked and closed itself was never answered. */
export function untoldNote(titles: readonly string[]): string {
  const asked = titles.map((title) => `«${title}»`).join(', ');
  return `(From the app: ${titles.length === 1 ? 'your request' : 'your requests'} ${asked} closed before the person answered. They did not answer; take no answer to it as theirs.)`;
}

function describeAnswer(request: PersonRequest, answer: RequestAnswer): string | null {
  if (answer.choiceId !== null) return answer.choiceId;
  const picked: string[] = [];
  for (const question of request.questions) {
    if (question.secret === true) continue;
    for (const pick of answer.picks[question.id] ?? []) {
      picked.push(question.options.find((option) => option.id === pick)?.label ?? pick);
    }
    const typed = answer.texts?.[question.id]?.trim();
    if (typed !== undefined && typed !== '') picked.push(typed);
  }
  const secret = request.questions.some((question) => question.secret === true);
  if (!secret && answer.text !== null && answer.text.trim() !== '') picked.push(answer.text.trim());
  return picked.length === 0 ? null : clip(picked.join(', '), 500);
}

function forkedItem(item: Item): Item {
  const copy = { ...item, id: crypto.randomUUID() } as Item;
  // What waits for the person waits in the conversation it was asked in, once.
  if (copy.kind === 'request' && copy.request.state === 'lapsed') return asPassed(copy);
  if (copy.kind === 'request' && copy.request.state === 'pending') {
    return { ...copy, request: { ...copy.request, state: 'cancelled' } };
  }
  if ((copy.kind === 'text' || copy.kind === 'reasoning') && copy.streaming) {
    return { ...copy, streaming: false };
  }
  return copy;
}
