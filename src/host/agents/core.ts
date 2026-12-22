import { mkdirSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { Logger } from '../../node/log';
import {
  AGENT_COLORS,
  AGENT_TOOLS,
  type Agent,
  type AgentColor,
  type AgentConversation,
  type AgentDraft,
  type AgentFolder,
  type AgentMessage,
  type AgentPatch,
  type AgentQuestion,
  type AgentStatus,
  type AgentsDomain,
  type AgentTool,
  type AppSignState,
  type AttentionItem,
  type AttentionList,
  answeringAgent,
  type Briefing,
  type BriefingItem,
  type BriefingTime,
  type CheckIn,
  type CheckInFact,
  type ConnectedApp,
  type CreatePrimary,
  type Delegation,
  type DelegationReason,
  type Memory,
  type MemoryKind,
  type Proposal,
  type ProposedAgent,
  type ProposedRoutine,
  ROOM_MEMBERS,
  type Room,
  type RoomDraft,
  type RoomMessage,
  type RoomNoticeCode,
  type RoomPatch,
  type Routine,
  type RoutineDraft,
  type RoutinePatch,
  type RoutineRun,
  type RoutineSchedule,
  type RoutineTarget,
  type SchedulerStatus,
  type ToolWait,
  type Watch,
  type WatchDraft,
  type WatchFailure,
  type WatchLook,
  type WatchPatch,
} from '../../shared/agents';
import { catalogApp } from '../../shared/app-catalog';
import type { PolicyMode } from '../../shared/browser';
import { dayOfYear } from '../../shared/format';
import { clockTime, type Language } from '../../shared/i18n';
import { levelOf, spendingAt } from '../../shared/levels';
import type { NotifyAbout } from '../../shared/notify';
import type { SpeaksFirst } from '../../shared/presence';
import {
  cleanReason,
  type Ending,
  type Life,
  LifeError,
  parseLife,
} from '../../shared/routine-life';
import type {
  Attachment,
  DrawnIds,
  Item,
  ItemOp,
  MessageOrigin,
  Notice,
  ProviderLimits,
  ProviderStatus,
  SessionControl,
  Thread,
} from '../../shared/sessions';
import { argumentLines, withoutFinalPeriod } from '../../shared/wording';
import type { BrowserService, LapsedPage } from '../browser/service';
import type { HandOut, TeamPort } from '../goals/team';
import type { Database } from '../kernel/database';
import { isUnattended } from '../sessions/engine/engine';
import type {
  SendRefusal,
  SessionContribution,
  SessionsEvent,
  SessionsService,
  TurnOutcome,
} from '../sessions/engine/service';
import type { ApprovalHandler, ToolsService } from '../tools/types';
import {
  accessRisk,
  clampBrowser,
  clampControls,
  clampFolders,
  clampTools,
  safeControls,
} from './access';
import { Accounts } from './accounts';
import { AppLapses, stoppedWords } from './app-lapses';
import { AppError, AppStore, connectedServerName, type SecretBox } from './apps';
import { agentApprovals, appDetail, lateAnswerText, TaskAllowances, waitOf } from './asks';
import { attentionCounts, attentionItems, proposalLine, proposalSummary } from './attention';
import { BriefingStore } from './briefings';
import { attentionCauses, type Cause, CheckInStore, nextWait, statusCause } from './checkins';
import { type ChiefCreates, endedLine, stateWords } from './chief';
import {
  type DelegationRecord,
  DelegationStore,
  failureOf,
  isOpen,
  refusalOf,
  taskKey,
  taskLine,
} from './delegations';
import { renderDigest, type TeamDigest, teamDigest, waitingTag } from './digest';
import { DraftDesk } from './drafts';
import {
  answerForModel,
  answerToChief,
  assignedForModel,
  briefingForModel,
  failureForModel,
  messageForModel,
  pageBackForModel,
  replyFailedForModel,
  replyForModel,
  roomForModel,
  taskForModel,
} from './framing';
import { type CodeReader, Greeter, presenceSources } from './greetings';
import { heldBy } from './holds';
import { composeInstructions, purposeOf, type TeamMember } from './instructions';
import { TeamLead } from './lead';
import { type LegacyLookups, legacyOrigin } from './legacy';
import { LifeAnswerError, lifeLine, publicRoutine, RoutineLives, runText } from './lives';
import type { MailServers } from './mail';
import { MEMORY_COUNT_LIMIT, MEMORY_TEXT_LIMIT, MemoryStore } from './memory';
import { MessageStore } from './messages';
import type { Fetch } from './oauth';
import { PROPOSAL_TTL_MS, ProposalStore, TEAM_LIMIT } from './proposals';
import { Questions } from './questions';
import { RemoteError } from './remote-client';
import {
  hostOf,
  publicMessage,
  type RoomMessageRecord,
  type RoomRecord,
  RoomStore,
  toRoom,
} from './rooms';
import { type RoutineRecord, RoutineStore } from './routines';
import {
  describeSchedule,
  endInstant,
  isTimeZone,
  nextRun,
  parseSchedule,
  ScheduleError,
  systemTimeZone,
} from './schedule';
import { scheduleView } from './schedule-view';
import {
  type MissedRuns,
  type RunResult,
  realClock,
  Scheduler,
  type SchedulerClock,
} from './scheduler';
import type { NotifyService } from './services';
import { catalogSite, type ListedSite, SiteError, SiteSignIns } from './sites';
import { abilitiesOf, StatusTracker } from './status';
import { SteeredTurns } from './steered';
import { AgentStore } from './store';
import { agentStrings, lifeStrings } from './strings';
import type { Waits } from './supervise';
import { chiefWords } from './team-lead/strings';
import { ToolWaits } from './tool-waits';
import type { AgentProposalInput, AgentToolHost, RoutineInput } from './toolsets';
import { TurnNotes } from './turn-notes';
import { WatchDuties } from './watch-duties';
import { WatchReaders, type WatchReadersOptions } from './watch-readers';
import { WatchLookError } from './watch-sources';
import type { WatchToolHost } from './watch-tools';
import { publicWatch, type WakeEnd, WatchError, WatchRunner, WatchStore } from './watches';

type Events = AgentsDomain['events'];

/** A member's turn in a room: who woke it, how deep the chain is, whom it mentions. */
interface RoomWake {
  readonly roomId: string;
  readonly agentId: string;
  readonly depth: number;
  readonly mentions: string[];
}

const ROOM_NAME_LIMIT = 80;
/** The most earlier messages of a room a member is given when it is woken. */
const ROOM_EARLIER = 20;

/** A refusal with a code the interface can act on; the message is for people and models. */
export class AgentsError extends Error {
  override readonly name = 'AgentsError';
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export interface CoreSettings {
  catchUp(): boolean;
  depth(): number;
  perHour(): number;
  replyMinutes(): number;
  memoryBudget(): number;
  language(): Language;
  /** Open tasks the chief may have with one agent. */
  delegationsPerAgent(): number;
  /** The engine checks in with the person in the chief's conversation. */
  checkIns(): boolean;
  checkInMinutes(): number;
  /** How the chief of staff gets a new agent (default: it creates it itself). */
  chiefCreates?(): ChiefCreates;
  /** New agents the chief may create itself in a day (default 5). */
  newAgentsPerDay?(): number;
  /** The most agents the chief leads (default 12). */
  teamSize?(): number;
  /** When the chief speaks first (default: when the person comes back). */
  speaksFirst?(): SpeaksFirst;
  /** One thing the chief can do, under its first greeting of the day (default on). */
  dailyTip?(): boolean;
}

export interface CoreOptions {
  readonly db: Database;
  readonly dataDir: string;
  readonly log: Logger;
  readonly sessions: SessionsService;
  readonly tools: ToolsService;
  /** `null` (or a throw) while no browser domain provides one. */
  readonly browser: () => BrowserService | null;
  readonly notify: () => NotifyService | null;
  readonly settings: CoreSettings;
  readonly emit: <E extends keyof Events & string>(event: E, payload: Events[E]) => void;
  readonly box: SecretBox | null;
  readonly trash: ((path: string) => Promise<void>) | null;
  /** Holds what the start does not need until the window shows; at once without it. */
  readonly afterLaunch?: (task: () => void) => void;
  readonly clock?: SchedulerClock;
  /**
   * Opens a service's sign-in page in the person's own browser; `null` where
   * there is no browser to open (a sign-in then fails at once).
   */
  readonly openUrl?: ((url: string) => Promise<void>) | null;
  /** How the host reaches apps the person signed in to (tests point it at a stand-in). */
  readonly appFetch?: Fetch;
  /** How long a sign-in waits for the person (tests shorten it). */
  readonly signInMs?: number;
  /** How long a server may take to answer a key it is first given (tests shorten it). */
  readonly keyCheckMs?: number;
  /** The port the person's own app returns to (tests give a free one). */
  readonly ownAppPort?: number;
  /** Where a store's own address is reached (tests point it at a stand-in). */
  readonly storeOrigin?: (domain: string) => string;
  /** The wait after a store asked to slow down (tests make it instant). */
  readonly storeSleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  /** Where a mailbox's servers are reached (tests point them at stand-ins). */
  readonly mailServers?: (service: string) => MailServers | null;
  /** A listed service signed in to on an agent's computer (tests point it at a stand-in). */
  readonly site?: (service: string) => ListedSite | null;
  /** How an address watch reads where there is no browser (tests point it at a stand-in). */
  readonly watchFetch?: WatchReadersOptions['fetch'];
  /** How long the chief's wakes wait (tests shorten them). */
  readonly chiefWaits?: Waits;
  /** The person's projects and their changes, for what the chief says first; `null` without them. */
  readonly code?: () => CodeReader | null;
  /** Test hook: watches are checked this much faster than their pace (`WatchHost.pace`). */
  readonly watchPace?: number;
  /**
   * The usage of a tool's account in use when it is an added one (`null`: not read yet);
   * `undefined`: the tool's own account, whose figure the sessions keep. An agent is limited
   * by the account it runs on.
   */
  readonly accountLimits?: (providerId: string) => ProviderLimits | null | undefined;
}

const NAME_LIMIT = 40;
const ROLE_LIMIT = 120;
const ROUTINE_NAME_LIMIT = 80;
const INSTRUCTIONS_LIMIT = 20_000;
const ROUTINE_TEXT_LIMIT = 4000;
const MESSAGE_LIMIT = 8000;
const AGENT_LIMIT = 200;
const ROUTINES_PER_AGENT = 50;
const CONSENT_KEY = 'routinesConsented';
/** Set once older messages carry their origin (`#migrateOrigins`). */
const ORIGINS_KEY = 'originsMarked';

/** Text that looks like a credential is never remembered. */
const SECRET_SHAPES = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b(sk|pk|rk)[-_][A-Za-z0-9_-]{16,}/,
  /\b(ghp|gho|ghs|github_pat|glpat|xox[abpr])[-_][A-Za-z0-9_-]{10,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\./,
  /\b(password|passwd|contraseña)\s*[:=]\s*\S+/i,
];

export function looksSecret(text: string): boolean {
  return SECRET_SHAPES.some((shape) => shape.test(text));
}

function clean(text: unknown, limit: number, what: string, required = true): string {
  const value = typeof text === 'string' ? text.trim() : '';
  if (required && value === '') throw new AgentsError('agents.invalid', `${what} is empty`);
  if (value.length > limit) {
    throw new AgentsError('agents.invalid', `${what} is longer than ${limit} characters`);
  }
  return value;
}

/** The sooner of two times the engine must look at; `null` when neither. */
interface Times {
  readonly schedule: RoutineSchedule;
  readonly timeZone: string;
}

/** The same times of day, on the same clock. */
const sameTimes = (a: Times, b: Times): boolean =>
  a.timeZone === b.timeZone && isDeepStrictEqual(a.schedule, b.schedule);

function earliest(a: number | null, b: number | null): number | null {
  return a === null ? b : b === null ? a : Math.min(a, b);
}

function scheduleHelp(error: unknown): string {
  if (!(error instanceof ScheduleError)) {
    return error instanceof Error ? error.message : String(error);
  }
  switch (error.code) {
    case 'interval':
      return 'every must be 1 minute to 7 days (minutes 1 to 10080, hours 1 to 168)';
    case 'time':
      return `times are local HH:mm, and from/to come together and differ (${error.detail})`;
    case 'date':
      return `at is a local date and time, YYYY-MM-DDTHH:mm (${error.detail})`;
    case 'days':
      return 'days are 0 (Sunday) to 6 (Saturday), at least one';
    case 'day':
      return 'day is the day of the month, 1 to 31';
    case 'cron':
      return `the cron expression is not valid (${error.detail})`;
    case 'zone':
      return `unknown time zone ${error.detail}`;
    case 'never':
      return 'this schedule never runs';
    default:
      return `the schedule is not valid (${error.detail})`;
  }
}

/** How long a lapse waits to know in which conversation it was met, before it is told. */
const LAPSE_SETTLES_MS = 100;

/**
 * The agents domain's work: agents and their conversations, memory,
 * questions, messages between agents, routines and connected apps. The RPC
 * layer (`index.ts`) checks shapes and hands over; this class keeps the rules.
 */
export class AgentsCore {
  readonly store: AgentStore;
  readonly memories: MemoryStore;
  readonly routines: RoutineStore;
  readonly messages: MessageStore;
  readonly delegations: DelegationStore;
  readonly proposals: ProposalStore;
  readonly briefings: BriefingStore;
  readonly checkInStore: CheckInStore;
  readonly roomStore: RoomStore;
  readonly apps: AppStore;
  readonly accounts: Accounts;
  readonly #appLapses: AppLapses;
  readonly sites: SiteSignIns;
  readonly watches: WatchStore;
  readonly watchRunner: WatchRunner;
  readonly watchReaders: WatchReaders;
  readonly watchDuties: WatchDuties;
  readonly questions: Questions;
  readonly status: StatusTracker;
  readonly scheduler: Scheduler;
  /** Why each routine exists and when it ends (`lives.ts`). */
  readonly lives: RoutineLives;
  /** The chief of staff's work: agents it creates, reads back, follows up, supervises. */
  readonly lead: TeamLead;
  /** The chief of staff speaks first: its greetings and the cards under them. */
  readonly greeter: Greeter;
  /** Replies agents prepared for mails, sent on the person's press. */
  readonly drafts: DraftDesk;
  readonly #o: CoreOptions;
  readonly #clock: SchedulerClock;
  readonly #providers = new Map<string, ProviderStatus>();
  #stopped = false;
  readonly #threadAgent = new Map<string, string | null>();
  readonly #lastTurn = new Map<string, TurnOutcome['status']>();
  /** Turns another agent started: never looser than that agent. */
  readonly #steered: SteeredTurns;
  readonly #listeners = new Set<(event: { id: string; agent: Agent | null }) => void>();
  readonly #inlineReplies = new Set<string>();
  readonly #offs: (() => void)[] = [];
  /** Delegations waiting in a specialist's queue, by its conversation: they start working when their message does. */
  readonly #starting = new Map<string, Set<string>>();
  readonly #accepting = new Set<string>();
  /** What each agent's tool makes its work wait for: a plan's limit, a sign-in. */
  readonly #waits: ToolWaits;
  /** Each tool's sign-in and limit as last acted on (`#toolsChanged`). */
  #toolStates = '';
  /** When each tool was first seen signed out. */
  readonly #signedOut = new Map<string, number>();

  constructor(options: CoreOptions) {
    // Every event the engine raises also tells the attention list and the check-ins.
    this.#o = {
      ...options,
      emit: (event, payload) => {
        options.emit(event, payload);
        this.#emitted(event, payload);
      },
    };
    this.#clock = options.clock ?? realClock;
    this.store = new AgentStore(options.db);
    this.memories = new MemoryStore(options.db);
    this.routines = new RoutineStore(options.db);
    this.messages = new MessageStore(options.db);
    this.delegations = new DelegationStore(options.db);
    this.proposals = new ProposalStore(options.db);
    this.briefings = new BriefingStore(options.db);
    this.checkInStore = new CheckInStore(options.db);
    this.roomStore = new RoomStore(options.db);
    this.#steered = new SteeredTurns({
      levelOf: async (id) => {
        const agent = this.store.get(id);
        return agent === null ? 'ask' : this.#levelOf(agent);
      },
      items: (threadId) => this.#recentItems(threadId, 300),
    });
    this.apps = new AppStore(options.db, options.box);
    this.accounts = new Accounts({
      apps: this.apps,
      log: options.log.child('accounts'),
      open: async (url) => {
        if (options.openUrl === undefined || options.openUrl === null) {
          throw new AppError('There is no browser to sign in with');
        }
        await options.openUrl(url);
      },
      words: () => {
        const words = this.#words();
        return { done: words.signInDone, failed: words.signInFailed, close: words.signInClose };
      },
      now: () => this.#clock.now(),
      changed: (app, before) => this.#signInChanged(app, before),
      ...(options.appFetch === undefined ? {} : { fetch: options.appFetch }),
      ...(options.signInMs === undefined ? {} : { signInMs: options.signInMs }),
      ...(options.keyCheckMs === undefined ? {} : { keyCheckMs: options.keyCheckMs }),
      ...(options.ownAppPort === undefined ? {} : { ownAppPort: options.ownAppPort }),
      ...(options.storeOrigin === undefined ? {} : { storeOrigin: options.storeOrigin }),
      ...(options.storeSleep === undefined ? {} : { storeSleep: options.storeSleep }),
      ...(options.mailServers === undefined ? {} : { mailServers: options.mailServers }),
    });
    this.sites = new SiteSignIns({
      apps: this.apps,
      browser: () => this.#browser(),
      log: options.log.child('sites'),
      now: () => this.#clock.now(),
      listed: options.site ?? catalogSite,
      changed: (app, before) => this.#signInChanged(app, before),
    });
    this.watches = new WatchStore(options.db);
    this.watchReaders = new WatchReaders({
      browser: () => this.#browser(),
      call: (app, tool, input, signal) => this.accounts.call(app, tool, input, signal),
      ...(options.watchFetch === undefined ? {} : { fetch: options.watchFetch }),
    });
    this.watchDuties = new WatchDuties({
      store: this.watches,
      runner: () => this.watchRunner,
      readers: this.watchReaders,
      apps: this.apps,
      accounts: this.accounts,
      agent: (id) => this.store.get(id),
      require: (id) => this.require(id),
      browser: () => this.#browser(),
      readsAddresses: () => this.#browser()?.available === true || options.watchFetch !== undefined,
      site: (service) => (this.#o.site ?? catalogSite)(service),
      now: () => this.#clock.now(),
      language: () => this.#o.settings.language(),
      refuse: (code, message) => new AgentsError(code, message),
      emitChanged: (watch) => this.#o.emit('watchChanged', watch),
      appsChanged: () => this.#o.emit('appsChanged', this.apps.list()),
      note: (threadId, notice, replace) => this.#note(threadId, notice, replace ?? null),
      notify: (agentId, threadId, text, urgency, about) => {
        void this.#notify(agentId, threadId, text, urgency ?? 'normal', about);
      },
      mainThread: async (agent) => (await this.#ensureMain(agent)).id,
      send: (threadId, text, origin) => this.#o.sessions.sendAndWait({ threadId, text, origin }),
      wakeEnd: (agentId, outcome) => this.#wakeEnd(agentId, outcome),
      granted: (agentId, threadId) =>
        this.apps.grantedTo([
          `agent:${agentId}`,
          ...(threadId === null ? [] : [`thread:${threadId}`]),
        ]),
    });
    const sessions = options.sessions;
    this.questions = new Questions(options.db, {
      ask: (threadId, request, signal) => sessions.ask(threadId, request, signal),
      deliver: async (threadId, text, origin) => {
        const agentId = this.#agentOfThread(threadId);
        const agent = agentId === null ? null : this.store.get(agentId);
        if (agent === null || agent.paused) return;
        // Answered in a member's conversation for a room: what it says next is said there.
        if (this.#roomAnswer(agent, threadId, text, origin)) return;
        await sessions.send({ threadId, text, attachments: [], whenBusy: 'queue', origin });
      },
      note: (threadId, notice, replace) => sessions.note(threadId, notice, replace),
      lastTurn: (threadId) => this.#lastTurn.get(threadId) ?? null,
      turnRunning: (threadId) => {
        const state = this.#o.sessions.thread({ id: threadId })?.state;
        return state === 'running' || state === 'waiting';
      },
      emit: (question) => {
        this.#o.emit('questionChanged', question);
        this.status.update(question.agentId);
      },
      now: () => this.#clock.now(),
      words: {
        open: (text) => this.#words().questionOpen(text),
        answered: (text, answer) => this.#words().questionAnswered(text, answer),
        dismissed: (text) => this.#words().questionDismissed(text),
        answeredBy: (chief, text, answer) =>
          chiefWords[options.settings.language()].answeredBy(chief, text, answer),
      },
      // One notification per ask, wherever the person is (the notify rules decide if it shows).
      asked: (question) =>
        void this.#notify(question.agentId, question.threadId, question.text, 'high'),
      approvalMessage: lateAnswerText,
      allowSite: (agentId, origin) => {
        void this.#browser()
          ?.allowSite?.(`agent:${agentId}`, origin)
          .catch((error: unknown) => this.#o.log.warn('a site was not allowed', { error }));
      },
      allowSpend: (agentId, threadId, origin) =>
        this.#browser()?.allowSpend?.(`agent:${agentId}`, threadId, origin),
      log: (message, fields) => this.#o.log.info(message, fields),
    });
    this.status = new StatusTracker(
      {
        agent: (id) => this.store.get(id),
        threads: (agentId) => this.#threads(agentId, false),
        provider: (id) => this.#providers.get(id) ?? null,
        limits: (providerId) => this.#limitsOf(providerId),
        questions: (agentId) => this.questions.pending(agentId),
        tabs: (agentId) => this.#browser()?.tabs(`agent:${agentId}`) ?? [],
        browserAvailable: () => this.#browser()?.available === true,
        words: () => this.#words(),
        chiefsFailure: (agentId, threadId, turnId) =>
          this.#chiefsFailure(agentId, threadId, turnId),
        lastFailure: (threadId) => {
          const end = this.#recentItems(threadId, 20).findLast((item) => item.kind === 'turnEnd');
          return end?.kind === 'turnEnd' && end.summary.status === 'failed'
            ? { turnId: end.turnId, itemId: end.id, at: end.at, error: end.summary.error }
            : null;
        },
      },
      (status) => this.#o.emit('statusChanged', status),
    );
    this.#waits = new ToolWaits({
      provider: (id) => this.#providers.get(id) ?? null,
      limits: (id) => this.#limitsOf(id),
      now: () => this.#clock.now(),
    });
    this.scheduler = new Scheduler(
      {
        // A routine whose end has passed does not run again.
        routines: () => this.routines.schedulable(this.#clock.now()),
        get: (id) => this.routines.get(id),
        save: (record) => this.routines.save(record),
        addRun: (run) => this.#dropRunConversations(this.routines.addRun(run)),
        saveRun: (run) => this.routines.saveRun(run),
        run: (routine, run, progress) => this.#runRoutine(routine, run, progress),
        catchUp: () => options.settings.catchUp(),
        onAutoPaused: (routine) => this.#autoPaused(routine),
        onRoutine: (routine) => this.#o.emit('routineChanged', this.#routine(routine)),
        onRun: (run) => {
          this.lives.afterRun(run);
          this.#o.emit('runChanged', this.routines.run(run.id) ?? run);
        },
        onStatus: () => this.#o.emit('schedulerChanged', this.schedulerStatus()),
        held: (record) =>
          heldBy({
            running: null,
            last:
              this.routines
                .runs(record.id, 10)
                .find((run) => run.startedAt !== null && run.outcome !== 'running') ?? null,
            waiting: (threadId, since) => this.#waitsIn(threadId, since),
          }),
        waits: (record) => this.#waitOf(record.agentId),
        onMissed: (missed) => this.#runsMissed(missed),
        // The same timer ends a routine at its date.
        deadline: () => earliest(this.#checkInDeadline(), this.lives.nextEnd()),
        onDeadline: (now) => {
          this.lives.endDue(now);
          this.#flush();
        },
      },
      this.#clock,
    );
    this.lives = new RoutineLives({
      store: this.routines,
      now: () => this.#clock.now(),
      language: () => this.#o.settings.language(),
      running: () => this.scheduler.running(),
      threadOf: (record) => record.threadId ?? this.store.get(record.agentId)?.mainThreadId ?? null,
      note: (threadId, notice, replace) => this.#note(threadId, notice, replace ?? null),
      notify: (agentId, threadId, text) => void this.#notify(agentId, threadId, text, 'normal'),
      changed: (record) => this.#o.emit('routineChanged', this.#routine(record)),
      removed: (record, conversations) => {
        this.#dropRunConversations(conversations);
        this.#o.emit('routineRemoved', { id: record.id, agentId: record.agentId });
      },
      refresh: () => this.scheduler.refresh(),
    });
    this.lead = new TeamLead({
      clock: this.#clock,
      ...(options.chiefWaits === undefined ? {} : { waits: options.chiefWaits }),
      log: options.log.child('lead'),
      sessions,
      store: this.store,
      delegations: this.delegations,
      questions: this.questions,
      status: this.status,
      settings: {
        creates: () => options.settings.chiefCreates?.() ?? 'itself',
        perDay: () => options.settings.newAgentsPerDay?.() ?? 5,
        teamSize: () => options.settings.teamSize?.() ?? 12,
        language: () => options.settings.language(),
      },
      stopped: () => this.#stopped,
      refuse: (code, message) => new AgentsError(code, message),
      // The top level (`shared/levels.ts`): the chief creates without asking there.
      asksNothing: async (agent, threadId) => (await this.#levelNow(agent, threadId)) === 'free',
      providers: () => [...this.#providers.values()],
      controlsOf: (providerId, values) => this.#controlsOf(providerId, values),
      create: (draft, creator) => this.create(draft, creator),
      propose: (chief, threadId, members) => this.#propose(chief, threadId, 'agent', members),
      note: (threadId, notice, replace) => this.#note(threadId, notice, replace ?? null),
      threads: (agentId) => this.#threads(agentId, false),
      lapsedPage: (threadId) => this.#browser()?.lapsedPageOf?.(threadId) ?? null,
      lastFailure: (agentId) => this.#lastFailure(agentId, this.#threads(agentId, false)),
      sendTask: (delegation, text, said) => this.#sendTask(delegation, text, said),
      endTask: (id, outcome) => this.#delegationEnded(id, outcome),
      delegationChanged: (id) => this.#delegationChanged(id),
      secret: looksSecret,
    });
    this.watchRunner = new WatchRunner(
      {
        store: this.watches,
        app: (appId) => this.apps.get(appId),
        paused: (agentId) => this.store.get(agentId)?.paused !== false,
        tools: (app, signal) => this.accounts.tools(app, signal),
        call: (app, tool, input, signal) => this.accounts.call(app, tool, input, signal),
        site: (app, signal) => this.sites.look(app, signal),
        read: (watch, app, signal) => this.watchReaders.read(watch, app, signal),
        wake: (watch, news) => this.watchDuties.wake(watch, news),
        waits: (agentId) => this.#waitOf(agentId),
        waiting: (threadId, since) => this.#waitsIn(threadId, since),
        failure: (error) => watchFailure(error),
        onLook: (look) => {
          this.#o.emit('watchLook', look);
          this.watchDuties.looked(look.watchId);
        },
        onWatch: (watch) => this.#o.emit('watchChanged', publicWatch(watch)),
        onStopped: (watch) => void this.watchDuties.stopped(watch),
        onEnded: (watch) => void this.watchDuties.ended(watch),
        ...(options.watchPace === undefined ? {} : { pace: options.watchPace }),
        onCeiling: (watch) => void this.watchDuties.ceiling(watch),
        onRemoved: (watch) =>
          this.#o.emit('watchRemoved', { id: watch.id, agentId: watch.agentId }),
        keepPages: (ids) => this.watchReaders.keep(ids),
      },
      this.#clock,
    );
    this.#appLapses = new AppLapses({
      items: (threadId, limit) =>
        this.#o.sessions.items({ threadId, beforeSeq: null, limit }).items,
      note: (threadId, notice, replace) => this.#note(threadId, notice, replace),
      threadsOf: (app) =>
        app.grants.flatMap((grant) =>
          grant.kind === 'agent'
            ? this.#threads(grant.agentId, false).map((thread) => thread.id)
            : [],
        ),
      resume: (threadId, app, moved) => this.#appIsBack(threadId, app, moved),
      words: () => this.#words(),
    });
    this.drafts = new DraftDesk({
      clock: this.#clock,
      db: options.db,
      appsOf: (agentId, threadId) =>
        this.store.get(agentId)?.tools.apps === true
          ? this.apps.grantedTo([`agent:${agentId}`, `thread:${threadId}`])
          : [],
      app: (appId) => this.apps.get(appId),
      tools: (app, signal) => this.accounts.tools(app, signal),
      call: (app, tool, input, signal) => this.accounts.call(app, tool, input, signal),
      items: (threadId) => this.#o.sessions.items({ threadId, beforeSeq: null, limit: 80 }).items,
      answeredSince: (threadId, since) => {
        const question = this.questions.answeredSince(threadId, since);
        if (question === null) return null;
        const agent = answeringAgent(question);
        return { by: agent === null ? null : (this.store.get(agent)?.name ?? null) };
      },
      note: (threadId, notice, replace) => this.#note(threadId, notice, replace ?? null),
      emit: (draft) => this.#o.emit('draftChanged', draft),
    });
    const sources = presenceSources({
      db: options.db,
      clock: this.#clock,
      sessions: options.sessions,
      code: () => options.code?.() ?? null,
      agents: () => this.store.list(),
      status: (agentId) => this.status.get(agentId),
      attention: () => this.attentionItems(),
      drafts: () => this.drafts.store.ready(),
      appsOn: (agentId) => this.apps.grantedTo([`agent:${agentId}`]),
      briefing: (agentId) => this.routines.list(agentId).some((routine) => routine.briefing),
      apps: () => this.apps.list().length,
      watches: () => this.watches.list(null).length,
    });
    this.greeter = new Greeter({
      clock: this.#clock,
      log: options.log.child('greeter'),
      db: options.db,
      sessions: options.sessions,
      settings: {
        speaksFirst: () => options.settings.speaksFirst?.() ?? 'back',
        dailyTip: () => options.settings.dailyTip?.() ?? true,
        language: () => options.settings.language(),
      },
      chief: () => this.primary(),
      ready: (agent) => this.#o.sessions.isReady(agent.providerId),
      ensureMain: (agent) => this.#ensureMain(agent),
      note: (threadId, notice, replace) => this.#note(threadId, notice, replace ?? null),
      facts: (chief) => sources.facts(chief),
      stale: () => sources.stale(),
      tips: (chief) => sources.tips(chief),
      scheduleBriefing: (time) => {
        this.briefingPreset({ time, timeZone: null });
      },
      // Listed newest first: the oldest is offered first.
      suggestions: () =>
        this.listProposals(null)
          .filter((proposal) => proposal.kind === 'routine' && proposal.state === 'open')
          .reverse(),
      acceptSuggestion: (id) => this.acceptProposal(id, null),
      emit: (event, payload) => this.#o.emit(event, payload as never),
      stopped: () => this.#stopped,
    });
  }

  /** Subscribes to the engine and the browser, recovers what a previous host left, starts the scheduler. */
  async start(): Promise<void> {
    const sessions = this.#o.sessions;
    this.#offs.push(sessions.subscribe((event) => this.#onSessions(event)));
    this.#offs.push(sessions.addTurnNote?.((thread) => this.turnNote(thread)) ?? (() => {}));
    // Acted on in a member's conversation for a room: what it says next is said there.
    const offCarrier = sessions.addLapsedCarrier?.((threadId, { text, origin }) => {
      const agentId = this.#agentOfThread(threadId);
      const agent = agentId === null ? null : this.store.get(agentId);
      return agent !== null && this.#roomAnswer(agent, threadId, text, origin);
    });
    if (offCarrier !== undefined) this.#offs.push(offCarrier);
    // A paused agent refuses every message, whichever way it comes in.
    this.#offs.push(sessions.addSendGuard((thread) => this.#refusal(thread)));
    const browser = this.#browser();
    if (browser !== null) {
      this.#offs.push(
        browser.subscribe((event) => {
          if (event.profile.startsWith('agent:')) this.status.update(event.profile.slice(6));
        }),
      );
      const offPages = browser.onLapsedPage?.((page) => this.#lapsedPage(page));
      if (offPages !== undefined) this.#offs.push(offPages);
      // A host that stopped without closing them left watch pages behind: they go.
      this.watchReaders.sweep();
    }
    // What the last run knew of each tool, at once; each look then arrives as `providersChanged`.
    for (const provider of sessions.knownProviders?.() ?? []) {
      if (provider.state !== 'checking') this.#providers.set(provider.id, provider);
    }
    // Not awaited: the first look at the installed tools can take many seconds, and the
    // app must not wait for it to start. What it finds also arrives as `providersChanged`.
    void sessions.providers().then(
      (providers) => {
        if (this.#stopped) return;
        for (const provider of providers) {
          if (!this.#providers.has(provider.id)) this.#providers.set(provider.id, provider);
        }
        for (const agent of this.store.list()) this.status.update(agent.id);
      },
      (error: unknown) => {
        if (!this.#stopped) this.#o.log.warn('providers unavailable', { error });
      },
    );
    this.#migrateOrigins();
    this.questions.recover();
    this.lead.resume();
    this.#recoverBriefings();
    this.greeter.start();
    this.drafts.start();
    this.#expireProposals();
    const now = this.#clock.now();
    for (const message of this.messages.abandon(now)) this.#o.emit('messageChanged', message);
    for (const run of this.routines.unfinishedRuns()) {
      this.routines.saveRun({ ...run, outcome: 'interrupted', endedAt: now });
    }
    this.lives.start();
    this.scheduler.start();
    this.accounts.recover();
    this.sites.start();
    // Looking opens pages, mailboxes and programs: after the window shows.
    (this.#o.afterLaunch ?? ((run) => run()))(() => this.watchRunner.start());
    this.checkInStore.load(this.#clock.now());
    this.#flush();
  }

  /**
   * Once, on the first start with structured origins: every message the
   * engine wrote before gets the origin it was stored without, told from the
   * shape the engine gave its text then (`legacy.ts`). Its text stays as the
   * model read it; nothing is lost. Afterwards no text is read to know what a
   * message is.
   */
  #migrateOrigins(): void {
    const setOrigin = this.#o.sessions.setOrigin?.bind(this.#o.sessions);
    if (setOrigin === undefined || this.store.state(ORIGINS_KEY) === '1') return;
    const db = this.#o.db;
    const look: LegacyLookups = {
      delegation: (id) => this.delegations.get(id),
      messageId: (threadId, text) =>
        (
          db
            .prepare(
              'SELECT id FROM agents_messages WHERE thread_id = ? AND text = ? ORDER BY sent_at DESC LIMIT 1',
            )
            .get(threadId, text) as { id: string } | undefined
        )?.id ?? null,
      roomOfThread: (threadId) => this.roomStore.roomOfThread(threadId)?.roomId ?? null,
      roomMessageId: (roomId, text, agentId) =>
        (
          db
            .prepare(
              'SELECT id FROM agents_room_messages WHERE room_id = ? AND text = ? AND agent_id IS ? ORDER BY seq DESC LIMIT 1',
            )
            .get(roomId, text, agentId) as { id: string } | undefined
        )?.id ?? null,
      answerOf: (questionId) => this.questions.get(questionId)?.answer ?? null,
      briefingOfTurn: (threadId, turnId) =>
        (
          db
            .prepare('SELECT id FROM agents_briefings WHERE thread_id = ? AND turn_id = ? LIMIT 1')
            .get(threadId, turnId) as { id: string } | undefined
        )?.id ?? null,
    };
    let changed = 0;
    try {
      for (const agent of this.store.list()) {
        for (const archived of [false, true]) {
          for (const thread of this.#threads(agent.id, archived)) {
            let before: number | null = null;
            for (;;) {
              const page = this.#o.sessions.items({
                threadId: thread.id,
                beforeSeq: before,
                limit: 500,
              });
              for (const item of page.items) {
                if (item.kind !== 'user') continue;
                const origin = legacyOrigin(item, thread.id, look);
                if (origin !== null && setOrigin(thread.id, item.id, origin)) changed += 1;
              }
              const first = page.items[0];
              if (!page.hasMore || first === undefined) break;
              before = first.seq;
            }
          }
        }
      }
      this.store.setState(ORIGINS_KEY, '1');
      if (changed > 0) this.#o.log.info('older messages marked with their origin', { changed });
    } catch (error) {
      // Tried again on the next start; the interface draws an unmarked message as text meanwhile.
      this.#o.log.warn('older messages not marked', { error });
    }
  }

  /** Why an agent's thread takes no message now, in words that read as its state. */
  #refusal(thread: Thread): SendRefusal | null {
    if (thread.scope.kind !== 'agent') return null;
    const agent = this.store.get(thread.scope.agentId);
    if (agent === null || !agent.paused) return null;
    return { code: 'agents.paused', message: this.#words().paused(agent.name) };
  }

  stop(): void {
    this.#stopped = true;
    this.scheduler.stop();
    this.watchRunner.stop();
    this.accounts.stop();
    this.sites.stop();
    this.questions.stop();
    this.lead.stop();
    this.greeter.stop();
    for (const off of this.#offs.splice(0)) off();
  }

  subscribe(listener: (event: { id: string; agent: Agent | null }) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  // ------------------------------------------------------------------ agents

  list(): Agent[] {
    return this.store.list();
  }

  get(id: string): Agent | null {
    return this.store.get(id);
  }

  require(id: string): Agent {
    const agent = this.store.get(id);
    if (agent === null) throw new AgentsError('agents.not_found', `No agent ${id}`);
    return agent;
  }

  async create(draft: AgentDraft, creator: Agent | null = null): Promise<Agent> {
    if (this.store.list().length >= AGENT_LIMIT) {
      throw new AgentsError('agents.limit', `At most ${AGENT_LIMIT} agents`);
    }
    const name = clean(draft.name, NAME_LIMIT, 'The name');
    const controls = await this.#controlsOf(draft.providerId, draft.controls);
    let values = safeControls(controls, draft.controls);
    let browserMode: PolicyMode = draft.browserMode ?? 'guided';
    let tools = Object.fromEntries(
      AGENT_TOOLS.map((tool) => [tool, draft.tools?.[tool] ?? true]),
    ) as Record<AgentTool, boolean>;
    let folders = this.#folders(draft.folders);
    if (creator !== null) {
      // Never more than the agent that made it.
      const creatorControls = await this.#controlsOf(creator.providerId, creator.controls);
      values = clampControls(controls, values, accessRisk(creatorControls, creator.controls));
      browserMode = clampBrowser(browserMode, creator.browserMode);
      tools = clampTools(tools, creator.tools);
      folders = clampFolders(folders, creator);
    }
    const id = crypto.randomUUID();
    const now = this.#clock.now();
    const workspace = join(this.#o.dataDir, 'agents', id, 'workspace');
    mkdirSync(workspace, { recursive: true });
    const order = this.store.nextOrder();
    // An agent made without a color wears one no other agent wears, while one is left.
    const worn = new Set(this.store.list().map((other) => other.color));
    const unworn = AGENT_COLORS.find((color) => !worn.has(color));
    const agent: Agent = {
      id,
      name,
      role: clean(draft.role, ROLE_LIMIT, 'The role', false),
      color: draft.color ?? unworn ?? (AGENT_COLORS[order % AGENT_COLORS.length] as AgentColor),
      faceSeed: draft.faceSeed ?? crypto.randomUUID().slice(0, 8),
      instructions: clean(draft.instructions, INSTRUCTIONS_LIMIT, 'The instructions', false),
      providerId: draft.providerId,
      controls: values,
      browserMode,
      // One made by another agent never spends more freely than its creator.
      spending: creator?.spending === 'never' ? 'never' : 'ask',
      tools,
      workspace,
      folders,
      mainThreadId: null,
      createdBy: creator?.id ?? null,
      paused: false,
      pinned: false,
      order,
      createdAt: now,
      updatedAt: now,
      primary: false,
    };
    this.store.insert(agent);
    this.#changed(agent);
    this.#teamChanged(agent.id);
    return agent;
  }

  // ---------------------------------------------------------- chief of staff

  /** The agent that leads the others, if one does. */
  primary(): Agent | null {
    return this.store.primary();
  }

  /**
   * Moves the lead to an agent (or to none). Both sessions restart at their
   * next message, so the team and the team tools follow the role; the
   * briefing routine moves with it. Open delegations stay with the agent
   * that made them.
   */
  setPrimary(id: string | null): Agent | null {
    const before = this.store.primary();
    if (id !== null) this.require(id);
    if ((before?.id ?? null) === id) return before;
    const now = this.#clock.now();
    this.store.setPrimary(id, now);
    if (before !== null && id !== null) this.#moveBriefing(before.id, id);
    for (const hook of this.#onLeadChange) hook(before?.id ?? null, id);
    // A room the chief is in is hosted by the chief.
    for (const room of this.roomStore.list()) {
      if (room.memberIds.some((member) => member === before?.id || member === id)) {
        this.#roomChanged(room);
      }
    }
    for (const agentId of [before?.id ?? null, id]) {
      if (agentId === null) continue;
      for (const thread of this.#threads(agentId, false)) this.#restart(thread.id);
      const agent = this.store.get(agentId);
      if (agent !== null) this.#changed(agent);
    }
    return id === null ? null : this.store.get(id);
  }

  /** The chief of staff from the app's template, in the person's language, made the lead. */
  async createPrimary(input: CreatePrimary): Promise<Agent> {
    const words = this.#words();
    const controls = await this.carefulControls(input.providerId, input.controls);
    const created = await this.create({
      name: input.name === null || input.name.trim() === '' ? words.chiefName : input.name,
      role: words.chiefRole,
      // The star the app introduces it with.
      color: 'amber',
      faceSeed: 'star:2',
      instructions: words.chiefInstructions,
      providerId: input.providerId,
      controls,
      browserMode: 'guided',
      // Its work is leading; the browser and the apps are for the agents it makes too, which take
      // its tools and its level (`lead.ts`).
      tools: { browser: true, memory: true, routines: true, agents: true, apps: true },
      folders: [],
    });
    const chief = this.setPrimary(created.id) ?? created;
    if (input.briefing !== undefined && input.briefing !== null)
      this.briefingPreset(input.briefing);
    return chief;
  }

  readonly #turnNotes = new TurnNotes();

  /** Hooks other parts of the engine add for a change of lead (the briefing routine moves). */
  readonly #onLeadChange: ((from: string | null, to: string | null) => void)[] = [];

  onLeadChange(hook: (from: string | null, to: string | null) => void): void {
    this.#onLeadChange.push(hook);
  }

  /** The team as the chief of staff is told about it when its session starts: what lasts of it. */
  teamOf(chief: Agent): TeamMember[] {
    return this.store
      .list()
      .filter((agent) => agent.id !== chief.id)
      .map((agent) => ({
        name: agent.name,
        role: agent.role,
        purpose: purposeOf(agent.instructions),
      }));
  }

  /** What the chief's agents do now, in a line: the ones that are not free. */
  #teamNow(chief: Agent): string {
    const team = this.store.list().filter((agent) => agent.id !== chief.id);
    const busy = team.flatMap((agent) => {
      const status = this.status.get(agent.id);
      // What a working agent does this second is `team_status`'s to say: here it only works.
      const state = stateWords(status === null ? null : { ...status, activity: null });
      return state === 'free' ? [] : [`${agent.name} ${state}`];
    });
    if (busy.length === 0) return 'everyone is free';
    return [...busy, ...(busy.length < team.length ? ['the rest free'] : [])].join('; ');
  }

  /** What goes to the tool behind each message to an agent (`turn-notes.ts`). */
  turnNote(thread: Thread): string | null {
    if (thread.scope.kind !== 'agent') return null;
    const agent = this.store.get(thread.scope.agentId);
    if (agent === null) return null;
    const team = agent.primary && this.store.list().length > 1 ? this.#teamNow(agent) : null;
    return this.#turnNotes.note(thread.id, this.#clock.now(), systemTimeZone(), team);
  }

  /**
   * The roster changed (an agent came, went, was renamed or reshaped): the
   * chief's sessions restart at their next message so its instructions carry
   * the team as it is. A pause changes no roster: the next message says it.
   */
  #teamChanged(changedId: string): void {
    const chief = this.store.primary();
    if (chief === null || chief.id === changedId) return;
    for (const thread of this.#threads(chief.id, false)) this.#restart(thread.id);
  }

  /** The values with every access control at the tool's careful option (an imported agent). */
  async carefulControls(
    providerId: string,
    requested: Readonly<Record<string, string>>,
  ): Promise<Record<string, string>> {
    const controls = await this.#controlsOf(providerId, requested);
    return clampControls(controls, safeControls(controls, requested), 0);
  }

  async update(id: string, patch: AgentPatch): Promise<Agent> {
    const agent = this.require(id);
    const providerChanged = patch.providerId !== null && patch.providerId !== agent.providerId;
    const providerId = patch.providerId ?? agent.providerId;
    let controls = agent.controls;
    if (providerChanged || patch.controls !== null) {
      const requested = providerChanged
        ? (patch.controls ?? {})
        : { ...agent.controls, ...(patch.controls ?? {}) };
      controls = safeControls(await this.#controlsOf(providerId, requested), requested);
    }
    const tools =
      patch.tools === null
        ? agent.tools
        : (Object.fromEntries(
            AGENT_TOOLS.map((tool) => [tool, patch.tools?.[tool] ?? agent.tools[tool]]),
          ) as Record<AgentTool, boolean>);
    const updated: Agent = {
      ...agent,
      name: patch.name === null ? agent.name : clean(patch.name, NAME_LIMIT, 'The name'),
      role: patch.role === null ? agent.role : clean(patch.role, ROLE_LIMIT, 'The role', false),
      color: patch.color ?? agent.color,
      faceSeed: patch.faceSeed ?? agent.faceSeed,
      instructions:
        patch.instructions === null
          ? agent.instructions
          : clean(patch.instructions, INSTRUCTIONS_LIMIT, 'The instructions', false),
      providerId,
      controls,
      browserMode: patch.browserMode ?? agent.browserMode,
      spending: patch.spending ?? agent.spending,
      personSetup: patch.personSetup ?? agent.personSetup ?? false,
      tools,
      folders: patch.folders === null ? agent.folders : this.#folders(patch.folders),
      pinned: patch.pinned ?? agent.pinned,
      // One conversation: a change of tool or model goes on in the same one.
      mainThreadId: agent.mainThreadId,
      updatedAt: this.#clock.now(),
    };
    // The level rules every ask; a change of the tool's mode can move it (`shared/levels.ts`).
    const level = await this.#levelOf(updated);
    const moved = level !== (await this.#levelOf(agent));
    // "Without asking" counts only where nothing else asks: anywhere else it is "Ask every time".
    const kept: Agent =
      updated.spending === 'without' && level !== 'free'
        ? { ...updated, spending: 'ask' }
        : updated;
    this.store.save(kept);
    const threads = this.#threads(id, false);
    if (providerChanged || patch.controls !== null) {
      // One conversation, whatever it runs on: every open one goes on in place, with a line saying
      // on what. Another tool's new session hears the conversation so far with the next message
      // (a running turn finishes first); a model of the same tool keeps the tool's own session.
      for (const thread of threads) {
        if (!providerChanged && thread.providerId !== providerId) continue;
        await this.#moveThread(thread.id, providerId, controls).catch((error: unknown) =>
          this.#o.log.warn('conversation not moved', { error }),
        );
      }
    }
    const reshaped =
      moved ||
      patch.name !== null ||
      patch.role !== null ||
      patch.instructions !== null ||
      patch.tools !== null ||
      patch.browserMode !== null ||
      (patch.spending ?? null) !== null ||
      (patch.personSetup ?? null) !== null ||
      patch.folders !== null;
    // A level that moved also changes how the chief gets new agents (`lead.creates`).
    if (reshaped) {
      // The next message starts a session with the new identity and tools.
      for (const thread of threads) this.#restart(thread.id);
    }
    this.#changed(kept);
    if (patch.name !== null || patch.role !== null || patch.instructions !== null) {
      this.#teamChanged(id);
    }
    return this.store.get(id) ?? kept;
  }

  reorder(ids: readonly string[]): Agent[] {
    const known = new Set(this.store.list().map((a) => a.id));
    const order = ids.filter((id) => known.has(id));
    for (const id of known) if (!order.includes(id)) order.push(id);
    this.store.setOrder(order, this.#clock.now());
    const agents = this.store.list();
    for (const agent of agents) this.#o.emit('changed', agent);
    return agents;
  }

  async duplicate(id: string): Promise<Agent> {
    const agent = this.require(id);
    const creator = agent.createdBy === null ? null : this.store.get(agent.createdBy);
    const copy = await this.create(
      {
        name: `${agent.name} 2`.slice(0, NAME_LIMIT),
        role: agent.role,
        color: agent.color,
        faceSeed: null,
        instructions: agent.instructions,
        providerId: agent.providerId,
        controls: agent.controls,
        browserMode: agent.browserMode,
        tools: agent.tools,
        folders: agent.folders,
      },
      // A copy of an agent made by an agent keeps the same ceiling.
      creator,
    );
    if (agent.personSetup !== true) return copy;
    const same: Agent = { ...copy, personSetup: true };
    this.store.save(same);
    this.#changed(same);
    return same;
  }

  async remove(id: string, workspace: 'keep' | 'trash', clearBrowser: boolean): Promise<void> {
    const agent = this.require(id);
    await this.#stopAgent(agent);
    const routines = this.routines.list(id);
    for (const thread of [...this.#threads(id, false), ...this.#threads(id, true)]) {
      await this.#o.sessions.removeThread({ id: thread.id }).catch(() => undefined);
    }
    // What the person signed in to on its computer goes with it, whatever else the browser keeps.
    for (const site of this.apps.sitesOf(id)) {
      await this.sites.forget(site.id);
      this.apps.remove(site.id);
    }
    await this.#browser()
      ?.closeProfile(`agent:${id}`, { clear: clearBrowser })
      .catch((error: unknown) => this.#o.log.warn('browser profile not closed', { error }));
    this.store.remove(id);
    this.#leaveRooms(id);
    this.#teamChanged(id);
    if (this.apps.forget(`agent:${id}`)) this.#o.emit('appsChanged', this.apps.list());
    for (const routine of routines) this.#o.emit('routineRemoved', { id: routine.id, agentId: id });
    for (const watch of this.watches.removeWhere('agent_id', id)) {
      this.#o.emit('watchRemoved', { id: watch.id, agentId: id });
    }
    this.watchRunner.changed();
    this.scheduler.refresh();
    this.status.forget(id);
    if (workspace === 'trash' && this.#o.trash !== null) {
      const root = resolve(this.#o.dataDir, 'agents');
      const folder = resolve(root, id);
      if (folder.startsWith(`${root}${sep}`)) {
        await this.#o
          .trash(folder)
          .catch((error: unknown) =>
            this.#o.log.warn('workspace not moved to the recycle bin', { error }),
          );
      }
    }
    this.#o.emit('removed', { id });
    for (const listener of [...this.#listeners]) listener({ id, agent: null });
  }

  async pause(id: string): Promise<Agent> {
    const agent = this.require(id);
    if (agent.paused) return agent;
    const paused: Agent = { ...agent, paused: true, updatedAt: this.#clock.now() };
    this.store.save(paused);
    await this.#stopAgent(paused);
    this.scheduler.refresh();
    for (const routine of this.routines.list(id)) {
      this.#o.emit('routineChanged', this.#routine(routine));
    }
    this.#changed(paused);
    return this.store.get(id) ?? paused;
  }

  resume(id: string): Agent {
    const agent = this.require(id);
    if (!agent.paused) return agent;
    const resumed: Agent = { ...agent, paused: false, updatedAt: this.#clock.now() };
    this.store.save(resumed);
    // Times that passed while paused are not missed: they were not wanted.
    for (const routine of this.routines.list(id)) {
      if (!routine.active) continue;
      const scheduled = this.scheduler.schedule({ ...routine, nextRunAt: null });
      this.#o.emit('routineChanged', this.#routine(scheduled));
    }
    this.#changed(resumed);
    return this.store.get(id) ?? resumed;
  }

  statuses(): AgentStatus[] {
    return this.store
      .list()
      .map((agent) => this.status.get(agent.id))
      .filter((s): s is AgentStatus => s !== null);
  }

  // ----------------------------------------------------------- conversations

  conversations(agentId: string, archived: boolean): AgentConversation[] {
    const agent = this.require(agentId);
    const routines = this.routines.list(agentId);
    return this.#threads(agentId, archived).map((thread) =>
      this.#conversation(agent, thread, routines),
    );
  }

  async newConversation(
    agentId: string,
    title: string | null,
    main: boolean,
  ): Promise<AgentConversation> {
    const agent = this.require(agentId);
    const thread = await this.#createThread(agent, title);
    if (!main) return { thread, main: false, routineId: null, roomId: null };
    if (agent.mainThreadId !== null) {
      await this.#archive(agent.mainThreadId, true).catch(() => undefined);
    }
    const updated: Agent = { ...agent, mainThreadId: thread.id, updatedAt: this.#clock.now() };
    this.store.save(updated);
    this.#changed(updated);
    return { thread, main: true, routineId: null, roomId: null };
  }

  async archiveConversation(threadId: string, archived: boolean): Promise<AgentConversation> {
    const agentId = this.#agentOfThread(threadId);
    if (agentId === null) {
      throw new AgentsError('agents.not_found', `No agent conversation ${threadId}`);
    }
    const agent = this.require(agentId);
    const thread = await this.#archive(threadId, archived);
    if (archived && agent.mainThreadId === threadId) {
      const updated: Agent = { ...agent, mainThreadId: null, updatedAt: this.#clock.now() };
      this.store.save(updated);
      this.#changed(updated);
    }
    return this.#conversation(this.require(agentId), thread, this.routines.list(agentId));
  }

  async send(
    agentId: string,
    threadId: string | null,
    text: string,
    whenBusy: 'auto' | 'queue' | 'steer',
    /** What the person attached: the agent's tool takes it its own way, as a Code thread's does. */
    attachments: readonly Attachment[] = [],
    drawn?: DrawnIds,
  ): Promise<{ threadId: string; turnId: string | null; queuedId: string | null }> {
    const agent = this.require(agentId);
    if (agent.paused) throw new AgentsError('agents.paused', this.#words().paused(agent.name));
    const target =
      threadId === null
        ? (await this.#ensureMain(agent)).id
        : this.#requireThreadOf(agentId, threadId);
    // Written in by the person, a run's conversation is the agent's: listed, and no longer
    // deleted with the run.
    if (this.routines.keepConversation(target)) {
      const archived = this.#o.sessions.thread({ id: target })?.archivedAt ?? null;
      if (archived !== null) await this.#archive(target, false);
    }
    const sent = await this.#o.sessions.send({
      threadId: target,
      text,
      attachments,
      whenBusy,
      ...(drawn === undefined ? {} : { drawn }),
    });
    return { threadId: target, ...sent };
  }

  /**
   * The app's first message to a new agent, in the person's language: the
   * agent introduces itself. Marked as the app's, so it is drawn as a quiet
   * line and never as something the person typed.
   */
  async greet(agentId: string): Promise<{ threadId: string; turnId: string | null }> {
    const agent = this.require(agentId);
    if (agent.paused) throw new AgentsError('agents.paused', this.#words().paused(agent.name));
    const thread = await this.#ensureMain(agent);
    const sent = await this.#o.sessions.send({
      threadId: thread.id,
      text: this.#words().greeting,
      attachments: [],
      whenBusy: 'queue',
      origin: { kind: 'greeting' },
    });
    return { threadId: thread.id, turnId: sent.turnId };
  }

  /**
   * The instructions the agent's next session gets: the same words until something the person set
   * changes (`composeInstructions` says why). `threadId`: the conversation it opens, which keeps
   * the facts it was opened with while it is warm (`turn-notes.ts`).
   */
  instructionsOf(
    agent: Agent,
    subject: string | null,
    level: PolicyMode = agent.browserMode,
    threadId: string | null = null,
  ): string {
    const provider = this.#providers.get(agent.providerId) ?? null;
    const abilities = abilitiesOf(
      agent,
      provider,
      this.#browser()?.available === true,
      this.#words(),
    );
    const can = (id: string) => abilities.find((a) => a.id === id)?.available === true;
    const toolsMissing = can('person')
      ? null
      : (abilities.find((a) => a.id === 'person')?.reason ?? null);
    const apps = can('apps')
      ? this.apps
          .grantedTo([`agent:${agent.id}`])
          // Only what works now is called ready: one that lapsed says so when it is used.
          .filter(
            (app) =>
              app.transport.kind !== 'site' && (app.signIn?.state ?? 'connected') === 'connected',
          )
          .map((app) => app.name)
      : [];
    const sites = can('browser')
      ? this.apps
          .sitesOf(agent.id)
          .filter((app) => app.signIn?.state === 'connected')
          .map((app) => ({
            name: app.name,
            url: app.transport.kind === 'site' ? app.transport.url : '',
          }))
      : [];
    const given = new Set(this.#toolSources.flatMap((source) => Object.keys(source(agent))));
    const facts = can('memory')
      ? this.memories.forInstructions(agent.id, subject, this.#o.settings.memoryBudget())
      : { included: [], omitted: 0 };
    const memories =
      threadId === null
        ? facts
        : this.#turnNotes.memories(threadId, facts, this.#clock.now(), (id) =>
            can('memory') ? this.memories.get(id) : null,
          );
    return composeInstructions({
      agent,
      language: this.#o.settings.language(),
      tools: {
        memory: can('memory'),
        browser: can('browser'),
        routines: can('routines'),
        agents: can('agents'),
        person: can('person'),
        watches: can('routines') && (can('browser') || can('apps')),
        apps,
        sites,
        ...(can('browser') ? { spending: spendingAt(level, agent.spending) } : {}),
        code: given.has('code'),
        asksNothing: level === 'free',
      },
      toolsMissing,
      memories,
      team: agent.primary
        ? {
            members: this.teamOf(agent),
            tools: can('agents'),
            creates: this.lead.known(agent),
            plans: given.has('plan'),
          }
        : null,
    });
  }

  /**
   * Session parts for a thread: an agent's identity, memory and tools for its
   * conversations; connected apps granted to a Code thread.
   */
  async contribute(thread: Thread): Promise<SessionContribution | null> {
    const provider = await this.#provider(thread.providerId);
    const toolsOk = provider?.capabilities.includes('tools') === true;
    if (thread.scope.kind !== 'agent') {
      // A Code thread's apps; the relayed ones under their own key, beside the
      // thread's other grant (the browser's `thread:<id>`).
      const key = `apps:thread:${thread.id}`;
      const granted = toolsOk ? this.apps.grantedTo([`thread:${thread.id}`]) : [];
      const { servers, relays } = await this.apps.servers(granted);
      const remotes = this.#remotes(granted, thread.id, [
        ...servers.map((server) => server.name),
        ...relays.map((relay) => relay.name),
      ]);
      if (relays.length === 0 && remotes.length === 0) this.#o.tools.revoke(key);
      else {
        const grant = await this.#o.tools.grant({
          sessionKey: key,
          toolsets: [],
          relays,
          remotes,
          label: thread.title,
          threadId: thread.id,
          // An app the person signed in to asks in the thread before it acts.
          requestApproval: this.#askInThread(thread.id),
        });
        servers.push(...grant.servers);
      }
      return servers.length === 0 ? null : { toolServers: servers };
    }
    const agent = this.store.get(thread.scope.agentId);
    if (agent === null) return null;
    this.#threadAgent.set(thread.id, agent.id);
    // Its name alone: the last message (`preview`) would pick other facts at every opening.
    const subject = thread.title.trim();
    // The level the person chose rules every ask of the app (`shared/levels.ts`).
    const level = await this.#levelOf(agent);
    // How the chief gets a new agent, so its instructions and tools say it as it is.
    const creates = agent.primary ? await this.lead.creates(agent) : 'ask';
    const instructions =
      provider?.capabilities.includes('instructions') === true
        ? this.instructionsOf(agent, subject === '' ? null : subject, level, thread.id)
        : null;
    const additionalDirectories = agent.folders.map((folder) => folder.path);
    const withoutPersonSetup = agent.personSetup !== true;
    if (!toolsOk || agent.paused) {
      return { instructions, additionalDirectories, withoutPersonSetup };
    }
    const browser = this.#browser();
    const toolsets = ['person'];
    if (agent.tools.memory) toolsets.push('memory');
    if (agent.tools.routines) toolsets.push('routines');
    if (agent.tools.agents) toolsets.push('agents');
    const withBrowser = agent.tools.browser && browser?.available === true;
    if (withBrowser) toolsets.push('browser');
    // Watches spend turns only when something changes: they follow the routines ability.
    if (agent.tools.routines && (withBrowser || agent.tools.apps)) toolsets.push('watches');
    const browserOptions = {
      profile: `agent:${agent.id}`,
      mode: level,
      asksNothing: level === 'free',
      levelNow: () => this.#steered.level(thread.id, level),
      spending: spendingAt(level, agent.spending),
      evaluate: false,
      uploadRoots: [agent.workspace, ...additionalDirectories],
    };
    const granted = agent.tools.apps
      ? this.apps.grantedTo([`agent:${agent.id}`, `thread:${thread.id}`])
      : [];
    // With an app on, it may prepare a reply to a mail for the person to send.
    if (granted.length > 0) toolsets.push('replies');
    // What other domains give it: the chief's plans, work in Code (`host/goals`).
    const given = this.#toolSources.map((source) => source(agent));
    toolsets.push(...given.flatMap((entry) => Object.keys(entry)));
    const apps = await this.apps.servers(granted);
    const remotes = this.#remotes(
      granted,
      thread.id,
      [...apps.servers.map((server) => server.name), ...apps.relays.map((relay) => relay.name)],
      level === 'free',
    );
    const grant = await this.#o.tools.grant({
      sessionKey: `thread:${thread.id}`,
      toolsets,
      label: agent.name,
      threadId: thread.id,
      agentId: agent.id,
      options: {
        ...this.#toolOptions,
        // The team tools follow the role: a session of the chief of staff gets them.
        agents: {
          ...((this.#toolOptions.agents as Record<string, unknown> | undefined) ?? {}),
          chief: agent.primary,
          room: this.roomStore.roomOfThread(thread.id)?.roomId ?? null,
          creates,
        },
        ...(withBrowser ? { browser: browserOptions } : {}),
        watches: {
          ...((this.#toolOptions.watches as Record<string, unknown> | undefined) ?? {}),
          browser: withBrowser ? browserOptions : null,
          apps: agent.tools.apps,
        },
        ...Object.assign({}, ...given),
      },
      // Its asks wait for the person and join while open (`asks.ts`).
      requestApproval: this.#askAsAgent(agent.id, thread.id),
      relays: apps.relays,
      remotes,
    });
    return {
      instructions,
      // An agent needs its own tools on every turn: they are offered up front, not looked
      // up first (recorded: the lookup cost a chief two round trips before it could act).
      toolServers: [
        ...grant.servers.map((server) =>
          server.own === true && server.preload !== false ? { ...server, preload: true } : server,
        ),
        ...apps.servers,
      ],
      additionalDirectories,
      withoutPersonSetup,
    };
  }

  /** Toolsets other domains give an agent's sessions, by id, with their options. */
  readonly #toolSources: ((agent: Agent) => Readonly<Record<string, unknown>>)[] = [];

  addTools(source: (agent: Agent) => Readonly<Record<string, unknown>>): void {
    this.#toolSources.push(source);
  }

  /** What an agent is given changed: its conversations start with it at their next message. */
  toolsChanged(agentId: string): void {
    for (const thread of this.#threads(agentId, false)) this.#restart(thread.id);
  }

  /** Options for the agent toolsets in every grant (tests shorten the waits). */
  #toolOptions: Readonly<Record<string, unknown>> = {};

  setToolOptions(options: Readonly<Record<string, unknown>>): void {
    this.#toolOptions = options;
  }

  // ---------------------------------------------------- apps signed in to

  /**
   * The apps a person signed in to or connected with a key, as the tool hub
   * offers them to a session. One that never finished signing in is not
   * offered; one that lapsed is, and its calls say so. An acting tool asks
   * first, except in a watch's wake that was allowed to act.
   */
  #remotes(
    apps: readonly ConnectedApp[],
    threadId: string,
    taken: readonly string[],
    free = false,
  ) {
    const used = new Set(taken);
    return apps
      .filter(
        (app) =>
          (app.transport.kind === 'account' || app.transport.kind === 'key') &&
          (app.signIn?.state === 'connected' || app.signIn?.state === 'lapsed'),
      )
      .map((app) => {
        let name = connectedServerName(app);
        if (used.has(name)) name = `${name}-${app.id.slice(0, 4)}`;
        used.add(name);
        const remote = this.accounts.remote(app, name, {
          actsFreely: async () =>
            (free && (await this.#steered.level(threadId, 'free')) === 'free') ||
            this.#watchMayAct(threadId, app.id),
          approvalTitle: (tool) => this.#words().appApproval(app.name, tool),
        });
        // An agent whose app lapses under it leaves the way to renew it right there.
        if (this.#agentOfThread(threadId) === null) return remote;
        return {
          ...remote,
          failed: () => {
            const now = this.apps.get(app.id);
            if (now?.signIn?.state !== 'lapsed') return null;
            this.#appLapses.met(threadId, now);
            return stoppedWords(now.name);
          },
        };
      });
  }

  /**
   * An app an agent was waiting for works again: its conversation goes on by itself. The message
   * is an answer, so its turn runs at the level of the work it goes on with (`steered.ts`); when
   * something else was said since (`moved`), that is what it goes on with, never the older work.
   */
  async #appIsBack(threadId: string, app: ConnectedApp, moved: boolean): Promise<void> {
    const agentId = this.#agentOfThread(threadId);
    if (agentId === null || this.store.get(agentId)?.paused !== false) return;
    try {
      await this.#o.sessions.send({
        threadId,
        text: `${app.name} works again: the person renewed its sign-in. ${
          moved
            ? 'Use it only if what you were last asked still needs it'
            : 'Go on with what you were doing with it when it stopped, from where you left it'
        }. If nothing is left to do with it, say so in one short line.`,
        attachments: [],
        whenBusy: 'queue',
        origin: {
          kind: 'answer',
          questionId: `app:${app.id}`,
          said: this.#words().appBack(app.name),
        },
      });
    } catch (error) {
      this.#o.log.warn('an agent was not told its app is back', { threadId, error });
    }
  }

  /** The turn running in this thread is a watch's wake on this app that may act without asking. */
  #watchMayAct(threadId: string, appId: string): boolean {
    const items = this.#o.sessions.items({ threadId, beforeSeq: null, limit: 50 }).items;
    for (let index = items.length - 1; index >= 0; index--) {
      const item = items[index];
      if (item?.kind !== 'user') continue;
      if (item.origin?.kind !== 'watch') return false;
      const watch = this.watches.get(item.origin.watchId);
      return watch !== null && watch.appId === appId && watch.actsFreely;
    }
    return false;
  }

  /** Adds a listed service and opens its sign-in (one app per service: a second asks again). */
  connectService(service: string, url: string): ConnectedApp {
    const listed = catalogApp(service);
    if (listed === null) throw new AppError(`No listed service ${service}`);
    const existing = this.apps.ofService(service);
    if (existing !== null) return this.accounts.begin(existing.id);
    const app = this.apps.addAccount(listed.name, url, service, this.#clock.now());
    this.#o.emit('appsChanged', this.apps.list());
    return this.accounts.begin(app.id);
  }

  /**
   * Connects a listed service through the person's own app: its client ID is
   * kept with the app, its secret only for this sign-in until it worked. A
   * service connected so before takes the new client in place of the old.
   */
  connectOwnApp(
    service: string,
    url: string,
    clientId: string,
    secret: string | null,
  ): ConnectedApp {
    const listed = catalogApp(service);
    if (listed?.ownApp === undefined) {
      throw new AppError(`${listed?.name ?? service} does not take an app of your own`);
    }
    if (clientId.trim() === '') throw new AppError('Paste the app’s client ID');
    if (listed.ownApp.secret && (secret === null || secret === '')) {
      throw new AppError(`${listed.name} gives the app a secret: paste it too`);
    }
    const existing = this.apps.ofService(service);
    const app =
      existing === null
        ? this.apps.addAccount(listed.name, url, service, this.#clock.now(), { clientId })
        : this.apps.setClient(existing.id, url, clientId, this.#clock.now());
    this.#o.emit('appsChanged', this.apps.list());
    return this.accounts.beginOwn(app.id, listed.ownApp.secret ? secret : null);
  }

  /** Adds a tool server at an address the person typed that wants a sign-in. */
  connectAddress(name: string, url: string): ConnectedApp {
    const app = this.apps.addAccount(name, url, null, this.#clock.now());
    this.#o.emit('appsChanged', this.apps.list());
    return this.accounts.begin(app.id);
  }

  reconnectApp(id: string): ConnectedApp {
    return this.accounts.begin(id);
  }

  cancelSignIn(id: string): ConnectedApp {
    return this.accounts.cancel(id);
  }

  /**
   * Removes an app, its watches, and what the host held of its sign-in (a
   * site's sign-in is erased from its agent's browser first).
   */
  async removeApp(id: string): Promise<void> {
    const app = this.apps.get(id);
    await this.sites.forget(id);
    this.accounts.forget(id);
    this.apps.remove(id);
    for (const watch of this.watches.removeWhere('app_id', id)) {
      this.#o.emit('watchRemoved', { id: watch.id, agentId: watch.agentId });
    }
    this.watchRunner.changed();
    for (const grant of app?.grants ?? []) {
      this.appGrantChanged(
        grant.kind === 'agent' ? `agent:${grant.agentId}` : `thread:${grant.threadId}`,
      );
    }
  }

  #signInChanged(app: ConnectedApp, before: AppSignState | null): void {
    this.#o.emit('appsChanged', this.apps.list());
    const state = app.signIn?.state ?? null;
    // A first sign-in brings the app to every session that has it; a renewed one is already there.
    if (state === 'connected' && before !== 'connected' && before !== 'lapsed') {
      for (const grant of app.grants) {
        this.appGrantChanged(
          grant.kind === 'agent' ? `agent:${grant.agentId}` : `thread:${grant.threadId}`,
        );
      }
    }
    if (state === 'connected' && before !== 'connected') void this.#appLapses.renewed(app);
    // One notice when a sign-in lapses, not one per call; signing out was the person's own doing.
    if (state === 'lapsed' && before !== 'lapsed' && app.signIn?.reason !== 'signedOut') {
      const service = this.#o.notify;
      void (async () => {
        // The call that found it out leaves its card right after: the notice then leads there,
        // and is not shown over a conversation that already says it.
        await new Promise((resolve) => setTimeout(resolve, LAPSE_SETTLES_MS).unref());
        if (this.#stopped) return;
        const threadId = this.#appLapses.whereMet(app.id);
        const agentId = threadId === null ? null : this.#agentOfThread(threadId);
        const words = this.#words();
        try {
          await service()?.notify({
            title: app.name,
            body: agentId === null ? words.appLapsed(app.name) : words.appStopped(app.name),
            agentId,
            threadId: agentId === null ? null : threadId,
            urgency: 'normal',
          });
        } catch (error) {
          this.#o.log.warn('lapsed notice not shown', { error });
        }
      })();
    }
  }

  // ---------------------------------------------------------------- watches

  watchList(agentId: string | null): Watch[] {
    return this.watches.list(agentId).map(publicWatch);
  }

  createWatch(draft: WatchDraft): Watch {
    return this.watchDuties.create(draft);
  }

  updateWatch(id: string, patch: WatchPatch): Watch {
    const before = this.watches.get(id);
    const app = before?.appId == null ? null : this.apps.get(before.appId);
    // Only a watch on an app's own account may act; a site or a page only reads.
    const onlyReads = before !== null && (before.kind !== 'app' || app?.transport.kind === 'site');
    const allowed =
      onlyReads && patch.actsFreely === true ? { ...patch, actsFreely: false } : patch;
    const watch = this.#watchCall(() => this.watches.update(id, allowed, this.#clock.now()));
    this.#o.emit('watchChanged', publicWatch(watch));
    this.watchRunner.changed();
    return publicWatch(watch);
  }

  setWatchActive(id: string, active: boolean): Watch {
    return this.watchDuties.setActive(id, active);
  }

  /** What the watch tools ask of this domain. */
  watchTools(): WatchToolHost {
    return this.watchDuties.toolHost();
  }

  removeWatch(id: string): void {
    const watch = this.watches.get(id);
    if (watch === null) return;
    this.watches.remove(id);
    this.#o.emit('watchRemoved', { id, agentId: watch.agentId });
    this.watchRunner.changed();
  }

  watchLooks(watchId: string, limit: number): WatchLook[] {
    return this.watches.looks(watchId, limit);
  }

  #watchCall<T>(work: () => T): T {
    try {
      return work();
    } catch (error) {
      if (error instanceof WatchError) throw new AgentsError('agents.invalid', error.message);
      throw error;
    }
  }

  // ------------------------------------------------------------------ memory

  addMemory(agentId: string, text: string, kind: MemoryKind): Memory {
    this.require(agentId);
    const value = clean(text, MEMORY_TEXT_LIMIT, 'The fact');
    if (this.memories.count(agentId) >= MEMORY_COUNT_LIMIT) {
      throw new AgentsError('agents.limit', `At most ${MEMORY_COUNT_LIMIT} facts per agent`);
    }
    const memory = this.memories.add({
      agentId,
      text: value,
      kind,
      origin: 'person',
      threadId: null,
      now: this.#clock.now(),
    });
    this.#o.emit('memoryChanged', { agentId, id: memory.id, memory });
    return memory;
  }

  updateMemory(id: string, text: string | null, kind: MemoryKind | null): Memory {
    const value = text === null ? null : clean(text, MEMORY_TEXT_LIMIT, 'The fact');
    const memory = this.memories.update(id, { text: value, kind }, this.#clock.now());
    if (memory === null) throw new AgentsError('agents.not_found', `No fact ${id}`);
    this.#o.emit('memoryChanged', { agentId: memory.agentId, id, memory });
    return memory;
  }

  removeMemory(id: string): void {
    const memory = this.memories.remove(id);
    if (memory === null) return;
    this.#o.emit('memoryChanged', { agentId: memory.agentId, id, memory: null });
  }

  /** Undoes a `remember`: the fact goes, and its notice says it was forgotten again. */
  undoRemember(id: string): void {
    const notice = this.memories.noticeItem(id);
    const memory = this.memories.remove(id);
    if (memory === null) return;
    if (notice !== null && memory.threadId !== null) {
      this.#note(
        memory.threadId,
        {
          level: 'info',
          code: 'agentRemembered',
          text: this.#words().rememberUndone(memory.text),
          resetsAt: null,
          subject: { kind: 'memory', id },
        },
        notice,
      );
    }
    this.#o.emit('memoryChanged', { agentId: memory.agentId, id, memory: null });
  }

  // ---------------------------------------------------------------- routines

  routineList(agentId: string | null): Routine[] {
    return this.routines.list(agentId).map((record) => this.#routine(record));
  }

  createRoutine(
    draft: RoutineDraft,
    createdBy: 'person' | 'agent' = 'person',
    briefing = false,
  ): Routine {
    const agent = this.require(draft.agentId);
    // Ended routines are kept for a while; they do not count toward the limit.
    if (this.routines.list(agent.id).filter((r) => r.ended === null).length >= ROUTINES_PER_AGENT) {
      throw new AgentsError('agents.limit', `At most ${ROUTINES_PER_AGENT} routines per agent`);
    }
    const now = this.#clock.now();
    const schedule = this.#schedule(draft.schedule);
    const record: RoutineRecord = {
      id: crypto.randomUUID(),
      agentId: agent.id,
      name: clean(draft.name, ROUTINE_NAME_LIMIT, 'The name'),
      instruction: clean(draft.instruction, ROUTINE_TEXT_LIMIT, 'The instruction'),
      schedule,
      timeZone: this.#zone(draft.timeZone),
      target: draft.target,
      threadId: null,
      active: true,
      pausedReason: null,
      createdBy,
      anchor: now,
      nextRunAt: null,
      lastRunAt: null,
      lastOutcome: null,
      failures: 0,
      briefing,
      createdAt: now,
      updatedAt: now,
      reason:
        draft.reason === undefined || draft.reason === null || draft.reason.trim() === ''
          ? null
          : cleanReason(draft.reason),
      // Left out: its agent records it on the next run. The briefing is for always.
      life: briefing
        ? { kind: 'always' }
        : this.#life(
            draft.life === undefined ? null : (draft.life ?? { kind: 'always' }),
            schedule,
          ),
      ended: null,
      quiet: { since: now, runs: 0 },
      asked: null,
    };
    this.#checkRuns(record);
    this.#checkEnd(record);
    this.routines.insert(record);
    if (createdBy === 'person') this.store.setState(CONSENT_KEY, '1');
    const scheduled = agent.paused ? record : this.scheduler.schedule(record);
    const routine = this.#routine(scheduled);
    this.#o.emit('routineChanged', routine);
    return routine;
  }

  updateRoutine(id: string, patch: RoutinePatch): Routine {
    const current = this.#requireRoutine(id);
    const target = patch.target ?? current.target;
    const record: RoutineRecord = {
      ...current,
      name: patch.name === null ? current.name : clean(patch.name, ROUTINE_NAME_LIMIT, 'The name'),
      instruction:
        patch.instruction === null
          ? current.instruction
          : clean(patch.instruction, ROUTINE_TEXT_LIMIT, 'The instruction'),
      schedule: patch.schedule === null ? current.schedule : this.#schedule(patch.schedule),
      timeZone: patch.timeZone === null ? current.timeZone : this.#zone(patch.timeZone),
      target,
      // Its conversation is kept only by a routine that goes on in it: a run's is that run's.
      threadId: target === 'main' || target !== current.target ? null : current.threadId,
      updatedAt: this.#clock.now(),
      reason:
        patch.reason === undefined || patch.reason === null
          ? current.reason
          : patch.reason.trim() === ''
            ? null
            : cleanReason(patch.reason),
    };
    const lifeChanged = patch.life !== undefined && patch.life !== null;
    if (lifeChanged || patch.schedule !== null) {
      const life = lifeChanged ? (patch.life as Life) : current.life;
      Object.assign(record, {
        life: life === null ? null : this.#life(life, record.schedule),
        // A new life is a new start: "keep it?" may be asked again, from now.
        ...(lifeChanged ? { asked: null, quiet: { since: record.updatedAt, runs: 0 } } : {}),
      });
    }
    if (current.target === 'each' && target !== 'each') {
      void this.#putAwayRuns(current.agentId, id, null);
    }
    if (current.ended !== null) {
      // An ended routine is edited, not started: "Start again" does that.
      this.routines.save(record);
      const routine = this.#routine(record);
      this.#o.emit('routineChanged', routine);
      return routine;
    }
    this.#checkRuns(record);
    if (lifeChanged) this.#checkEnd(record);
    // Saved with the schedule it had (a new name, a new reason), its times stay where they were:
    // one that runs every two hours counts from when it was set.
    const reanchor = !sameTimes(record, current);
    const agent = this.require(current.agentId);
    let saved = record;
    if (agent.paused || !record.active) this.routines.save(record);
    else saved = this.scheduler.schedule({ ...record, nextRunAt: null }, { reanchor });
    const routine = this.#routine(saved);
    this.#o.emit('routineChanged', routine);
    return routine;
  }

  /**
   * The chief of staff tidies what has ended: with no ids, every ended watch and routine of the
   * team, with how and why it ended; with ids (or names), those removed. Only what has ended is
   * ever removed here: a running one is left as it is.
   */
  removeEnded(agentId: string, ids: readonly string[]): string {
    this.#leader(agentId);
    const names = new Map(this.store.list().map((agent) => [agent.id, agent.name]));
    const ended = [
      // What it is goes last: a watch's own `kind` (what it follows) must not stand for it.
      ...this.watches.list(null).map((w) => ({ ...w, kind: 'watch' as const })),
      ...this.routines.list(null).map((r) => ({ ...r, kind: 'routine' as const })),
    ].filter((item) => item.ended != null);
    if (ids.length === 0) {
      return ended.length === 0
        ? 'Nothing has ended.'
        : ended
            .map((item) =>
              endedLine({
                kind: item.kind,
                id: item.id,
                name: item.name,
                agent: names.get(item.agentId) ?? '?',
                ending: item.ended as Ending,
                why: item.reason ?? null,
              }),
            )
            .join('\n');
    }
    const wanted = new Set(ids.map((id) => id.trim().toLowerCase()));
    const removed: string[] = [];
    for (const item of ended) {
      if (!wanted.has(item.id.toLowerCase()) && !wanted.has(item.name.trim().toLowerCase()))
        continue;
      if (item.kind === 'watch') this.removeWatch(item.id);
      else this.removeRoutine(item.id);
      removed.push(item.name);
    }
    return removed.length === 0
      ? 'None of those has ended: nothing removed. Call it with no ids to see what has ended.'
      : `Removed: ${removed.join(', ')}. Say it in one line of your brief.`;
  }

  removeRoutine(id: string): void {
    const routine = this.routines.get(id);
    if (routine === null) return;
    this.#dropRunConversations(this.routines.remove(id));
    this.scheduler.refresh();
    this.#o.emit('routineRemoved', { id, agentId: routine.agentId });
  }

  /**
   * Deletes conversations that the app made for one run each of a routine that starts anew every
   * time, when that run leaves the history (`RUNS_KEPT`) or its routine is deleted. Never any
   * other: only a run marks a conversation as its own (`markFresh`), and the mark goes the moment
   * the person writes in it (`send`). Files the agent wrote stay in its folder.
   */
  #dropRunConversations(threadIds: readonly string[]): void {
    for (const id of threadIds) {
      void this.#o.sessions
        .removeThread({ id })
        .catch((error: unknown) => this.#o.log.warn('a run was not removed', { error }));
    }
  }

  /**
   * The agent's list holds a routine's last run alone: the conversations of the ones before it are
   * archived, and open from the routine. One that works, or holds a question for the person, stays.
   */
  async #putAwayRuns(agentId: string, routineId: string, last: string | null): Promise<void> {
    const runs = new Set(this.routines.freshOf(routineId));
    const asked = new Set(this.questions.pending(agentId).map((question) => question.threadId));
    for (const thread of this.#threads(agentId, false)) {
      if (!runs.has(thread.id) || thread.id === last || asked.has(thread.id)) continue;
      if (thread.state === 'running' || thread.state === 'waiting') continue;
      // Nor one that was asking when the app closed.
      if (this.#waitsIn(thread.id, 0)) continue;
      await this.#archive(thread.id, true).catch((error: unknown) =>
        this.#o.log.warn('a run was not put away', { error }),
      );
    }
  }

  /** The conversation a run goes in: the main one, the routine's own, or a new one. */
  async #routineThread(agent: Agent, routine: RoutineRecord, run: RoutineRun): Promise<string> {
    if (routine.target === 'main') return (await this.#ensureMain(agent)).id;
    if (routine.target === 'own' && routine.threadId !== null) {
      const existing = this.#o.sessions.thread({ id: routine.threadId });
      if (existing !== null && existing.archivedAt === null) return existing.id;
    }
    const thread = await this.#createThread(agent, this.#words().routineStarted(routine.name));
    if (routine.target === 'each') this.routines.markFresh(run.id, thread.id);
    const current = this.routines.get(routine.id);
    if (current !== null) {
      const saved = { ...current, threadId: thread.id };
      this.routines.save(saved);
      this.#o.emit('routineChanged', this.#routine(saved));
    }
    if (routine.target === 'each') await this.#putAwayRuns(agent.id, routine.id, thread.id);
    return thread.id;
  }

  setRoutineActive(id: string, active: boolean, by: 'person' | 'agent' = 'person'): Routine {
    const current = this.#requireRoutine(id);
    let record: RoutineRecord;
    if (!active && current.ended !== null) return this.#routine(current);
    if (active) {
      // Started again after it ended: its end must still be ahead, and "keep it?" starts over.
      record = {
        ...current,
        active: true,
        pausedReason: null,
        failures: 0,
        nextRunAt: null,
        ...(current.ended === null
          ? {}
          : { ended: null, asked: null, quiet: { since: this.#clock.now(), runs: 0 } }),
      };
      if (current.ended !== null && current.life?.kind === 'until' && this.#passed(record)) {
        throw new AgentsError('agents.life_passed', this.#lifeWords().lifePassed);
      }
      this.#checkRuns(record);
      if (this.require(current.agentId).paused) this.routines.save(record);
      else record = this.scheduler.schedule(record, { reanchor: true });
    } else {
      record = { ...current, active: false, pausedReason: by, nextRunAt: null, waits: null };
      this.routines.save(record);
      this.scheduler.refresh();
    }
    const routine = this.#routine(record);
    this.#o.emit('routineChanged', routine);
    return routine;
  }

  runRoutine(id: string): RoutineRun {
    const record = this.#requireRoutine(id);
    const agent = this.require(record.agentId);
    if (agent.paused) throw new AgentsError('agents.paused', this.#words().paused(agent.name));
    if (record.ended !== null || this.#passed(record)) {
      throw new AgentsError('agents.ended', this.#lifeWords().endedRuns);
    }
    const run = this.scheduler.runNow(record);
    if (run === null) throw new AgentsError('agents.routine_running', 'The routine is running');
    return run;
  }

  /** The person ends a routine: kept, marked ended, out of what is due. */
  endRoutine(id: string, reason: string | null): Routine {
    const record = this.#requireRoutine(id);
    const why = reason === null || reason.trim() === '' ? this.#lifeWords().endedByYou : reason;
    return this.#routine(this.lives.end(record, 'person', why, null));
  }

  /** The person answered "keep it?" about a temporary routine that outlived its sense. */
  answerLife(id: string, noticeId: string, answer: 'keep' | 'end'): Routine {
    const record = this.#requireRoutine(id);
    try {
      return this.#routine(this.lives.answer(record, noticeId, answer));
    } catch (error) {
      if (error instanceof LifeAnswerError) throw new AgentsError('agents.invalid', error.message);
      throw error;
    }
  }

  /** Everything set to happen across all agents, for the schedule. */
  scheduleView(from: number, days: number) {
    return scheduleView({
      now: this.#clock.now(),
      from,
      days,
      routines: this.routines.list(null),
      paused: (agentId) => this.store.get(agentId)?.paused === true,
      publish: (record) => this.#routine(record),
      runs: (limit) => this.routines.lastRuns(limit),
      running: this.scheduler.running(),
    });
  }

  schedulerStatus(): SchedulerStatus {
    return {
      runningSince: this.scheduler.startedAt,
      nextRun: this.scheduler.next(),
      activeRoutines: this.routines.schedulable().length,
      catchUp: this.#o.settings.catchUp(),
      consented: this.store.state(CONSENT_KEY) === '1',
    };
  }

  /** Where a routine's times are counted from, while these are its times; else `null`. */
  anchorOf(id: string | null, times: Times): number | null {
    const record = id === null ? null : this.routines.get(id);
    return record !== null && sameTimes(record, times) ? record.anchor : null;
  }

  /** A schedule checked for a form's preview. */
  previewProbe(
    raw: unknown,
    timeZone: string | null,
  ): { schedule: RoutineSchedule; timeZone: string } {
    return { schedule: this.#schedule(raw), timeZone: this.#zone(timeZone) };
  }

  describe(routine: Routine | RoutineRecord): string {
    return describeSchedule(routine.schedule, routine.timeZone);
  }

  // -------------------------------------------------------------------- apps

  /** Restarts the sessions an app grant reaches, so the change applies at their next message. */
  appGrantChanged(target: string): void {
    if (target.startsWith('thread:')) {
      this.#restart(target.slice(7));
      return;
    }
    if (target.startsWith('agent:')) {
      for (const thread of this.#threads(target.slice(6), false)) this.#restart(thread.id);
    }
  }

  provider(id: string): Promise<ProviderStatus | null> {
    return this.#provider(id);
  }

  // -------------------------------------------------------------- tool host

  /** What the agent toolsets call. Refusals come back as messages the model can act on. */
  toolHost(): AgentToolHost {
    return {
      remember: (agentId, threadId, text, kind) => this.#remember(agentId, threadId, text, kind),
      recall: (agentId, query, limit) => {
        const found = this.memories.list(agentId, query, limit, 0).memories;
        this.memories.markUsed(
          found.map((m) => m.id),
          this.#clock.now(),
        );
        return found;
      },
      forget: (agentId, threadId, id) => {
        const memory = this.memories.get(id);
        if (memory === null || memory.agentId !== agentId) return null;
        this.memories.remove(id);
        if (threadId !== null) {
          this.#note(threadId, {
            level: 'info',
            code: 'agentForgot',
            text: this.#words().forgot(memory.text),
            resetsAt: null,
            subject: null,
          });
        }
        this.#o.emit('memoryChanged', { agentId, id, memory: null });
        return memory;
      },
      ask: (input) => {
        this.lives.news(input.threadId);
        return this.questions.ask(input);
      },
      notify: (agentId, threadId, text) => {
        this.lives.news(threadId);
        return this.#notify(agentId, threadId, text, 'normal');
      },
      endRoutine: (agentId, threadId, id, reason) =>
        this.#agentEndsRoutine(agentId, threadId, id, reason),
      setRoutineLife: (agentId, threadId, id, reason, life) =>
        this.#agentSetsLife(agentId, threadId, id, reason, life),
      routines: (agentId) => this.routineList(agentId),
      describe: (routine) => this.describe(routine),
      createRoutine: (agentId, threadId, input, signal) =>
        this.#agentCreatesRoutine(agentId, threadId, input, signal),
      updateRoutine: (agentId, threadId, id, input, signal) =>
        this.#agentUpdatesRoutine(agentId, threadId, id, input, signal),
      pauseRoutine: (agentId, threadId, id, paused, signal) =>
        this.#agentPausesRoutine(agentId, threadId, id, paused, signal),
      deleteRoutine: (agentId, id) => {
        this.#ownRoutine(agentId, id);
        this.removeRoutine(id);
      },
      agents: (agentId) =>
        this.store
          .list()
          .filter((agent) => agent.id !== agentId)
          .map((agent) => ({
            id: agent.id,
            name: agent.name,
            role: agent.role,
            paused: agent.paused,
            busy: this.#threads(agent.id, false).some(
              (t) => t.state === 'running' || t.state === 'waiting',
            ),
          })),
      sendMessage: (input) => this.#sendMessage(input),
      createAgent: (agentId, threadId, input, signal) =>
        this.#agentCreatesAgent(agentId, threadId, input, signal),
      makeAgent: (agentId, threadId, input) =>
        this.lead.make(this.#leader(agentId), threadId, input),
      readAgent: (agentId, name, page) =>
        this.lead.readAgent(this.#leader(agentId), this.#named(name), page),
      answerQuestion: (agentId, name, answer) =>
        this.lead.answer(this.#leader(agentId), this.#named(name), answer),
      teamStatus: (agentId) => this.#teamStatus(this.#leader(agentId)),
      removeEnded: (agentId, ids) => this.removeEnded(agentId, ids),
      assign: (input) => this.#assign(input),
      delegationLines: (agentId) =>
        [...this.#planLines(agentId), this.lead.lines(this.#leader(agentId))].join('\n'),
      teamDigest: (agentId, since) => {
        this.#leader(agentId);
        return renderDigest(this.digest(this.#sinceOf(since)));
      },
      propose: (agentId, threadId, kind, members) =>
        this.#propose(this.#leader(agentId), threadId, kind, members),
      suggestRoutine: (agentId, threadId, input) => this.#suggestRoutine(agentId, threadId, input),
      mention: (agentId, threadId, agent) => this.#mention(agentId, threadId, agent),
    };
  }

  /** Told when a tool's sign-in or its plan's limit changed: what waited for it can go on. */
  readonly #onTools: (() => void)[] = [];

  onToolsChange(hear: () => void): void {
    this.#onTools.push(hear);
  }

  /** How the chief's plans stand, said before its single tasks. */
  #planLines: (agentId: string) => readonly string[] = () => [];

  setPlanLines(lines: (agentId: string) => readonly string[]): void {
    this.#planLines = lines;
  }

  // ------------------------------------------------------------- the team

  /** Delegations, open ones first. */
  listDelegations(agentId: string | null): Delegation[] {
    return this.delegations.list(agentId);
  }

  /** Proposals, open ones first; ones whose time ran out expire first. */
  listProposals(agentId: string | null): Proposal[] {
    this.#expireProposals();
    return this.proposals.list(agentId);
  }

  /** Creates exactly what an open proposal describes (for a team, the members picked). */
  async acceptProposal(id: string, picks: readonly number[] | null): Promise<Proposal> {
    this.#expireProposals();
    const proposal = this.proposals.get(id);
    if (proposal === null) throw new AgentsError('agents.not_found', `No proposal ${id}`);
    if (proposal.state === 'expired') {
      throw new AgentsError('agents.expired', 'This proposal expired; ask for it again');
    }
    if (proposal.state !== 'open') {
      throw new AgentsError('agents.answered', `This proposal was already ${proposal.state}`);
    }
    if (this.#accepting.has(id)) {
      throw new AgentsError('agents.answered', 'This proposal is being accepted');
    }
    const proposer = this.require(proposal.agentId);
    this.#accepting.add(id);
    try {
      const created: string[] = [];
      if (proposal.routine !== null) {
        const routine = this.createRoutine(
          {
            agentId: proposer.id,
            name: proposal.routine.name,
            instruction: proposal.routine.instruction,
            schedule: proposal.routine.schedule,
            timeZone: proposal.routine.timeZone,
            target: proposal.routine.target ?? 'main',
          },
          'person',
        );
        created.push(routine.id);
      } else {
        for (const member of this.#picked(proposal, picks)) {
          const agent = await this.create(
            {
              name: member.name,
              role: member.role,
              color: null,
              faceSeed: null,
              instructions: member.instructions,
              providerId: proposer.providerId,
              controls: proposer.controls,
              browserMode: proposer.browserMode,
              tools: null,
              folders: [],
            },
            // Never more access than the agent that proposed it.
            proposer,
          );
          created.push(agent.id);
        }
      }
      const names =
        proposal.routine !== null
          ? proposal.routine.name
          : created.map((agentId) => this.store.get(agentId)?.name ?? agentId).join(', ');
      return this.#answerProposal(
        proposal,
        'accepted',
        created,
        this.#words().proposalAdded(names),
      );
    } finally {
      this.#accepting.delete(id);
    }
  }

  dismissProposal(id: string): Proposal {
    this.#expireProposals();
    const proposal = this.proposals.get(id);
    if (proposal === null) throw new AgentsError('agents.not_found', `No proposal ${id}`);
    if (proposal.state !== 'open') return proposal;
    const words = this.#words();
    return this.#answerProposal(
      proposal,
      'dismissed',
      [],
      words.proposalDismissed(proposalSummary(proposal)),
    );
  }

  /** What every agent did since a time and what waits for the person, without a turn. */
  digest(since: number, excluded: (turnId: string) => boolean = () => false): TeamDigest {
    return teamDigest(
      {
        agents: () => this.store.list(),
        threads: (agentId) => this.#threads(agentId, false),
        items: (threadId) => this.#recentItems(threadId, 300),
        routines: (agentId) => this.routines.list(agentId),
        runs: (routineId) => this.routines.runs(routineId, 20),
        delegations: (agentId) => this.delegations.list(agentId),
        waiting: () => this.attentionItems(),
        excluded,
      },
      since,
      this.#clock.now(),
    );
  }

  /** What waits for the person elsewhere and is the chief's to say (its plans). */
  readonly #attentionSources: (() => readonly AttentionItem[])[] = [];

  addAttention(source: () => readonly AttentionItem[]): void {
    this.#attentionSources.push(source);
    this.#touch();
  }

  attentionMoved(): void {
    this.#touch();
  }

  /** Everything that waits for the person across every agent, oldest first. */
  attentionItems(): AttentionItem[] {
    const more = this.#attentionSources.flatMap((source) => source());
    const items = this.#agentsAttention();
    return more.length === 0 ? items : [...items, ...more].sort((a, b) => a.since - b.since);
  }

  #agentsAttention(): AttentionItem[] {
    return attentionItems({
      agents: () => this.store.list(),
      questions: () => this.questions.allPending(),
      questionNotice: (id) => this.questions.noticeItem(id),
      threads: (agentId) => this.#threads(agentId, false),
      items: (threadId) => this.#recentItems(threadId, 60),
      tabs: (agentId) => this.#browser()?.tabs(`agent:${agentId}`) ?? [],
      proposals: () => this.proposals.open(),
      routines: () => this.routines.list(null),
      providers: () => [...this.#providers.values()],
      signedOutSince: (providerId) => this.#signedOut.get(providerId) ?? this.#clock.now(),
      words: () => this.#words(),
    });
  }

  #recentItems(threadId: string, limit: number): readonly Item[] {
    try {
      return this.#o.sessions.items({ threadId, beforeSeq: null, limit }).items;
    } catch {
      return [];
    }
  }

  /** The caller of a team tool, if it leads; a refusal it can act on otherwise. */
  #leader(agentId: string): Agent {
    const agent = this.require(agentId);
    if (!agent.primary) {
      throw new AgentsError(
        'agents.refused',
        'Only the chief of staff assigns tasks and uses the team tools',
      );
    }
    return agent;
  }

  #findAgent(name: string): Agent | null {
    const wanted = name.trim().toLowerCase();
    return this.store.list().find((a) => a.id === name || a.name.toLowerCase() === wanted) ?? null;
  }

  /** An agent the chief names, or a refusal it can act on. */
  #named(name: string): Agent {
    const agent = this.#findAgent(name);
    if (agent === null)
      throw new AgentsError('agents.not_found', `There is no agent called ${name}`);
    return agent;
  }

  /** How deep the other traffic holds a conversation, and how much the agent sent this hour. */
  #otherTraffic(
    agentId: string,
    threadId: string | null,
    now: number,
  ): { depth: number; sent: number } {
    return {
      depth: threadId === null ? 0 : this.delegations.depthOf(threadId),
      sent: this.delegations.sentInHour(agentId, now),
    };
  }

  #teamStatus(chief: Agent): string {
    const lines = this.store
      .list()
      .filter((agent) => agent.id !== chief.id)
      .map((agent) => {
        const status = this.status.get(agent.id);
        const threads = this.#threads(agent.id, false);
        const parts = [stateWords(status)];
        const last = Math.max(0, ...threads.map((t) => t.updatedAt));
        parts.push(last === 0 ? 'never active' : `last active ${new Date(last).toISOString()}`);
        const questions = this.questions.pending(agent.id).length;
        if (questions > 0) parts.push(`${questions} open question${questions === 1 ? '' : 's'}`);
        const open = this.delegations.openBetween(chief.id, agent.id).length;
        if (open > 0) parts.push(`${open} open task${open === 1 ? '' : 's'} from you`);
        const failure = this.#lastFailure(agent.id, threads);
        if (failure !== null) parts.push(`last failure: ${failure}`);
        const role = agent.role.trim() === '' ? '' : ` (${agent.role.trim()})`;
        return `- ${agent.name}${role}: ${parts.join('; ')}`;
      });
    return lines.length === 0 ? 'There are no other agents yet.' : lines.join('\n');
  }

  #lastFailure(agentId: string, threads: readonly Thread[]): string | null {
    const failed = [...threads]
      .filter((t) => t.state === 'failed')
      .sort((a, b) => b.updatedAt - a.updatedAt)[0];
    if (failed !== undefined) return this.status.errorOf(failed.id) ?? 'its last turn failed';
    const day = this.#clock.now() - 24 * 3_600_000;
    for (const routine of this.routines.list(agentId)) {
      const run = this.routines.runs(routine.id, 1)[0];
      if (run?.outcome === 'failed' && (run.endedAt ?? 0) >= day) {
        return `routine "${routine.name}": ${run.error ?? 'failed'}`;
      }
    }
    return null;
  }

  /** A digest's start: the time the model gave, else the last briefing, else a day ago; at most a week back. */
  #sinceOf(raw: string | null): number {
    const now = this.#clock.now();
    const week = now - 7 * 24 * 3_600_000;
    let since = raw === null ? Number.NaN : Date.parse(raw);
    if (raw !== null && Number.isNaN(since)) {
      throw new AgentsError('agents.invalid', 'since must be an ISO date and time');
    }
    if (Number.isNaN(since)) since = this.lastBriefingAt() ?? now - 24 * 3_600_000;
    return Math.max(week, Math.min(since, now));
  }

  /** Where the last briefing's facts ended, if one was made. */
  lastBriefingAt(): number | null {
    return this.briefings.lastUntil();
  }

  async #assign(input: {
    readonly agentId: string;
    readonly threadId: string | null;
    readonly agent: string;
    readonly task: string;
    /** It continues the task last handed this agent, in the same conversation and card. */
    readonly followUp?: boolean;
  }): Promise<string> {
    const chief = this.#leader(input.agentId);
    const task = clean(input.task, MESSAGE_LIMIT, 'The task');
    const key = taskKey(task);
    const settings = this.#o.settings;
    const now = this.#clock.now();
    const id = crypto.randomUUID();
    const target = this.#findAgent(input.agent);
    // A follow-up with nothing to follow is a task like any other.
    const root =
      input.followUp === true && target !== null
        ? this.delegations.lastTaken(chief.id, target.id)
        : null;
    const chain =
      input.threadId === null
        ? 0
        : Math.max(this.messages.depthOf(input.threadId), this.delegations.depthOf(input.threadId));
    const base: DelegationRecord = {
      id,
      parentId: root?.id ?? null,
      fromAgentId: chief.id,
      toAgentId: target?.id ?? '',
      toName: target?.name ?? input.agent.trim().slice(0, 80),
      task,
      taskKey: key,
      depth: chain + 1,
      state: 'sent',
      fromThreadId: input.threadId,
      fromItemId: null,
      toThreadId: null,
      toItemId: null,
      toTurnId: null,
      reply: null,
      reason: null,
      error: null,
      toolError: null,
      resetsAt: null,
      createdAt: now,
      updatedAt: now,
      endedAt: null,
    };
    const refuse = (reason: DelegationReason, error: string, resetsAt: number | null = null) =>
      this.#refuseTask(base, reason, error, resetsAt);

    if (target === null) {
      return refuse('unknownAgent', `There is no agent called ${input.agent}`);
    }
    if (target.id === chief.id) {
      return refuse('self', 'That is you: do it yourself instead of assigning it');
    }
    const same = root === null ? this.delegations.openWithKey(key) : null;
    if (same !== null) {
      return refuse(
        'duplicate',
        `That task is already with ${same.toName} (delegation ${same.id}). One owner per stage: wait for that answer.`,
      );
    }
    if (chain + 1 > settings.depth()) {
      return refuse(
        'chain',
        `This is already a chain of ${settings.depth()} agents handing work on; answer from what you have instead`,
      );
    }
    const sent =
      this.messages.sentInHour(chief.id, now) + this.delegations.sentInHour(chief.id, now);
    if (sent >= settings.perHour()) {
      return refuse(
        'rate',
        `You sent ${settings.perHour()} messages or tasks to other agents in the last hour; wait before sending more`,
      );
    }
    const open = this.delegations.openBetween(chief.id, target.id).length;
    if (open >= settings.delegationsPerAgent()) {
      return refuse(
        'capacity',
        `${target.name} already has ${open} open task${open === 1 ? '' : 's'} from you; wait for an answer first`,
      );
    }
    const refusal = refusalOf(target.name, target.paused, this.status.get(target.id));
    if (refusal !== null) return refuse(refusal.reason, refusal.error, refusal.resetsAt);

    const words = this.#words();
    const line = taskLine(task);
    // A follow-up goes into the conversation that took the task, so the agent keeps what it knows.
    const rootThread =
      root?.toThreadId === null || root?.toThreadId === undefined
        ? null
        : this.#o.sessions.thread({ id: root.toThreadId });
    const thread = rootThread ?? (await this.#ensureMain(target));
    this.#steered.made(id, await this.#levelNow(chief, input.threadId));
    const subject = { kind: 'delegation', id };
    // The task's card in the assigning conversation follows its follow-ups: no second event there.
    const fromItemId =
      root !== null && root.fromThreadId === input.threadId
        ? root.fromItemId
        : input.threadId === null
          ? null
          : this.#note(input.threadId, {
              level: 'info',
              code: 'delegation',
              text: words.delegationAssigned(target.name, line),
              resetsAt: null,
              subject,
            });
    const toItemId = this.#note(thread.id, {
      level: 'info',
      code: 'delegation',
      text: words.delegationTaken(chief.name, line),
      resetsAt: null,
      subject,
    });
    const record: DelegationRecord = {
      ...base,
      toThreadId: thread.id,
      fromItemId,
      toItemId,
    };
    this.delegations.insert(record);
    this.#sendTask(record, taskForModel(task, chief.name, id), task);
    return assignedForModel(target.name, id);
  }

  /** A task that failed, handed over once more by the person: to its agent, or to another. */
  async taskAgain(id: string, to: string | null): Promise<void> {
    const task = this.delegations.get(id);
    if (task === null) throw new AgentsError('agents.not_found', 'That task is gone');
    if (isOpen(task)) throw new AgentsError('agents.refused', 'That task is still open');
    const target = this.require(to ?? task.toAgentId);
    await this.#assign({
      agentId: task.fromAgentId,
      threadId: task.fromThreadId,
      agent: target.id,
      task: task.task,
      // The same agent goes on in the same conversation and on the same card.
      followUp: target.id === task.toAgentId,
    });
  }

  // --------------------------------------------------------- the chief's plans

  /** The team as a plan of the chief's works with it (`host/goals`). */
  teamPort(): TeamPort {
    return {
      agents: () => this.store.list(),
      get: (id) => this.store.get(id),
      status: (id) => this.status.get(id),
      waitOf: (id) => this.#waitOf(id),
      waitAfter: (on, outcome) => this.#waits.after(on, outcome),
      waitOn: (on) => this.#waits.of(on),
      handOut: (input) => this.#handOut(input),
      takeBack: (id) => this.#takeBack(id),
      delegation: (id) => this.delegations.get(id),
      levelNow: async (id, threadId) => {
        const agent = this.store.get(id);
        return agent === null ? 'ask' : this.#levelNow(agent, threadId);
      },
      askedAt: (id, level) => this.#steered.made(id, level),
    };
  }

  /**
   * A plan's task, handed to an agent as any task of the chief's is: into its own conversation,
   * at its own level. The plan follows it, so the chief's conversation gets no notice of it.
   */
  async #handOut(input: HandOut): Promise<Delegation> {
    const chief = this.#leader(input.chiefId);
    const target = this.require(input.agentId);
    const wait = this.#waitOf(target.id);
    if (wait?.for === 'signIn') {
      throw new AgentsError('agents.refused', `Nobody is signed in to ${target.name}'s tool.`);
    }
    const refusal = refusalOf(
      target.name,
      target.paused,
      wait === null ? null : { state: 'limited', resetsAt: wait.until },
    );
    if (refusal !== null) throw new AgentsError('agents.refused', refusal.error);
    const before = input.follows === null ? null : this.delegations.get(input.follows);
    const same =
      before?.toThreadId == null || before.toAgentId !== target.id
        ? null
        : this.#o.sessions.thread({ id: before.toThreadId });
    const thread = same ?? (await this.#ensureMain(target));
    // The level the plan was asked at, never looser than the chief works at now.
    const level = clampBrowser(input.level, await this.#levelOf(chief));
    const task = clean(input.said, MESSAGE_LIMIT * 4, 'The task');
    const now = this.#clock.now();
    const id = crypto.randomUUID();
    const record: DelegationRecord = {
      id,
      plan: true,
      parentId: same === null ? null : (before?.parentId ?? before?.id ?? null),
      fromAgentId: chief.id,
      toAgentId: target.id,
      toName: target.name,
      task,
      taskKey: taskKey(task),
      depth:
        Math.max(
          this.messages.depthOf(input.fromThreadId),
          this.delegations.depthOf(input.fromThreadId),
        ) + 1,
      state: 'sent',
      fromThreadId: input.fromThreadId,
      fromItemId: null,
      toThreadId: thread.id,
      toItemId: this.#note(thread.id, {
        level: 'info',
        code: 'delegation',
        text: this.#words().delegationTaken(chief.name, taskLine(task)),
        resetsAt: null,
        subject: { kind: 'delegation', id },
      }),
      toTurnId: null,
      reply: null,
      reason: null,
      error: null,
      toolError: null,
      resetsAt: null,
      createdAt: now,
      updatedAt: now,
      endedAt: null,
    };
    this.#steered.made(id, level);
    this.delegations.insert(record);
    this.#sendTask(record, input.text, task);
    return record;
  }

  /** A plan let go of a task: its message leaves the queue, or its turn stops. */
  async #takeBack(id: string): Promise<void> {
    const task = this.delegations.get(id);
    if (task === null || !isOpen(task) || task.toThreadId === null) return;
    const threadId = task.toThreadId;
    const thread = this.#o.sessions.thread({ id: threadId });
    for (const queued of thread?.queued ?? []) {
      const about = queued.origin?.kind === 'agent' ? (queued.origin.about ?? null) : null;
      if (about?.kind !== 'delegation' || about.id !== id) continue;
      this.#o.sessions.editQueued({ threadId, queuedId: queued.id, text: null });
      return;
    }
    if (thread?.state === 'running' || thread?.state === 'waiting') {
      await this.#o.sessions.interrupt({ threadId }).catch(() => undefined);
    }
  }

  /** Hands a task's message to the specialist's conversation and follows its turn to the end. */
  #sendTask(delegation: Delegation, text: string, said: string | null): void {
    const id = delegation.id;
    const threadId = delegation.toThreadId;
    const chief = this.store.get(delegation.fromAgentId);
    if (threadId === null || chief === null) return;
    const starting = this.#starting.get(threadId) ?? new Set<string>();
    starting.add(id);
    this.#starting.set(threadId, starting);
    this.#delegationChanged(id);
    this.#o.sessions
      .sendAndWait({
        threadId,
        text,
        origin: {
          kind: 'agent',
          agentId: chief.id,
          name: chief.name,
          about: { kind: 'delegation', id, direction: 'task' },
          said,
        },
      })
      .then(
        (outcome) => this.#delegationEnded(id, outcome),
        (error: unknown) =>
          this.#delegationEnded(id, {
            threadId,
            turnId: null,
            status: 'failed',
            text: '',
            error: error instanceof Error ? error.message : String(error),
          }),
      );
  }

  /**
   * A task that was not taken: kept with its reason code, a notice in the
   * assigning conversation that the interface words from that code, and the
   * sentence for the assigning agent as the tool's error.
   */
  #refuseTask(
    base: DelegationRecord,
    reason: DelegationReason,
    error: string,
    resetsAt: number | null,
  ): never {
    const now = this.#clock.now();
    const words = this.#words();
    const fromItemId =
      base.fromThreadId === null
        ? null
        : this.#note(base.fromThreadId, {
            level: 'warn',
            code: 'delegation',
            text: words.delegationRefused(
              base.toName,
              this.#notTakenWords(reason, base.toName, resetsAt),
            ),
            resetsAt,
            subject: { kind: 'delegation', id: base.id },
          });
    this.delegations.insert({
      ...base,
      state: 'refused',
      reason,
      error,
      resetsAt,
      fromItemId,
      updatedAt: now,
      endedAt: now,
    });
    this.#delegationChanged(base.id);
    throw new AgentsError('agents.refused', `Refused: ${error} (delegation ${base.id})`);
  }

  /** Why a task was not taken, in the person's words (the notice's text). */
  #notTakenWords(reason: DelegationReason, name: string, resetsAt: number | null): string {
    const words = this.#words();
    switch (reason) {
      case 'paused':
        return words.paused(name);
      case 'limited':
        return words.atLimit(name, this.#timeWords(resetsAt));
      case 'capacity':
        return words.notTakenCapacity(name);
      case 'duplicate':
        return words.notTakenDuplicate;
      case 'chain':
        return words.notTakenChain;
      case 'rate':
        return words.notTakenRate;
      case 'unknownAgent':
        return words.notTakenUnknown(name);
      default:
        return words.notTakenSelf(name);
    }
  }

  #delegationChanged(id: string): void {
    const delegation = this.delegations.get(id);
    if (delegation === null || this.#stopped) return;
    this.#o.emit('delegationChanged', delegation);
    // Whether a failed turn is still its agent's to answer for may have changed with it.
    const failed = this.delegations
      .list(delegation.fromAgentId)
      .filter((task) => task.state === 'failed');
    for (const id of new Set(failed.map((task) => task.toAgentId))) this.status.update(id);
    this.#touch();
  }

  /** A queued task's message started its turn: the specialist is working on it. */
  /**
   * A turn that worked on a task the chief handed out is read through the chief: its answer is
   * on the chief's card and the chief tells the person, so the agent's conversation is not left
   * unread and the agent raises no "done" of its own. Marked read before the agent's state is
   * worked out, so nothing says it first. The person's own turns there stay theirs.
   */
  #readThroughChief(thread: Thread): boolean {
    if (!thread.unread || thread.state === 'running' || thread.state === 'waiting') return false;
    const chiefs = this.delegations
      .openInto(thread.id)
      .filter((task) => task.state === 'working' && this.store.get(task.fromAgentId)?.primary);
    if (chiefs.length === 0) return false;
    void this.#o.sessions
      .updateThread({
        id: thread.id,
        title: null,
        controls: null,
        cwd: null,
        archived: null,
        unread: false,
      })
      .catch((error: unknown) => {
        this.#o.log.warn('task turn not marked read', { error });
        const scope = thread.scope;
        if (scope.kind === 'agent') this.status.update(scope.agentId);
      });
    return true;
  }

  /**
   * The chief's turn on its team's news (an answer back, a task that failed, an agent that
   * waits) that said nothing of its own: the card says it all, so there is nothing to read, and
   * no "done" goes out with words from an earlier turn.
   */
  #saidNothingOnNews(thread: Thread): boolean {
    if (!thread.unread || thread.state === 'running' || thread.state === 'waiting') return false;
    const scope = thread.scope;
    if (scope.kind !== 'agent' || this.store.get(scope.agentId)?.primary !== true) return false;
    const items = this.#o.sessions.items({ threadId: thread.id, beforeSeq: null, limit: 50 }).items;
    let asked = -1;
    for (let index = items.length - 1; index >= 0; index--) {
      if (items[index]?.kind === 'user') {
        asked = index;
        break;
      }
    }
    const news = items[asked];
    if (news?.kind !== 'user') return false;
    // Reading results its plan goes on with is no news for the person, whatever it wrote.
    const checking = news.origin?.kind === 'goal' && news.origin.step === 'check';
    if (!checking && (news.origin?.kind !== 'agent' || news.origin.about?.kind !== 'delegation')) {
      return false;
    }
    const said =
      !checking &&
      items.slice(asked + 1).some((item) => item.kind === 'text' && item.text.trim() !== '');
    if (said) return false;
    void this.#o.sessions
      .updateThread({
        id: thread.id,
        title: null,
        controls: null,
        cwd: null,
        archived: null,
        unread: false,
      })
      .catch((error: unknown) => {
        this.#o.log.warn('a quiet turn not marked read', { error });
        this.status.update(scope.agentId);
      });
    return true;
  }

  /** The chief of staff whose open task a conversation works on; `null` when none. */
  chiefOfThread(threadId: string): string | null {
    const task = this.delegations
      .openInto(threadId)
      .find((open) => this.store.get(open.fromAgentId)?.primary === true);
    return task?.fromAgentId ?? null;
  }

  /**
   * Whether a conversation's failed turn was a task the chief of staff handed out: the newest
   * task into that conversation failed, came from the chief, and (when the turn is known) was
   * that turn. The chief's card holds the failure and the chief says it; the agent is not left
   * failed for it, as its answers are read through the chief.
   */
  #chiefsFailure(agentId: string, threadId: string, turnId: string | null): boolean {
    const newest = this.delegations
      .list(agentId)
      .filter((task) => task.toAgentId === agentId && task.toThreadId === threadId)
      .sort((a, b) => b.createdAt - a.createdAt)[0];
    if (newest === undefined || this.store.get(newest.fromAgentId)?.primary !== true) return false;
    // Its turn ended failed a moment before the task is written down as failed.
    if (newest.state === 'working') return turnId !== null && newest.toTurnId === turnId;
    if (newest.state !== 'failed') return false;
    if (turnId !== null && newest.toTurnId !== turnId) return false;
    // A plan follows its own tasks: it tries again, gives it to another, or says it needs the person.
    if (newest.plan === true) return true;
    // Handed on: the chief (or the person from its card) gave the same task out again since.
    const said = newest.task.trim();
    return this.delegations
      .list(newest.fromAgentId)
      .some(
        (task) =>
          task.id !== newest.id &&
          task.createdAt >= newest.createdAt &&
          (task.parentId === newest.id || task.task.trim() === said),
      );
  }

  /**
   * The person wrote to the agent in the field while an ask of its earlier work stood open: the
   * work moved on without that answer, so the ask no longer waits (its card says it was not
   * answered) and the agent no longer reads as needing the person. An answer given through the
   * card, a task, a routine or another agent's words are not the person writing past it.
   */
  #writtenPast(agentId: string, threadId: string, ops: readonly ItemOp[]): void {
    for (const op of ops) {
      if (op.op === 'append' || op.item.kind !== 'user' || op.item.origin != null) continue;
      const at = op.item.at;
      for (const question of this.questions.pending(agentId)) {
        if (question.threadId !== threadId || question.state !== 'open') continue;
        if (question.askedAt < at) this.questions.dismiss(question.id);
      }
    }
  }

  #delegationsStarted(threadId: string, ops: readonly ItemOp[]): void {
    const waiting = this.#starting.get(threadId);
    if (waiting === undefined) return;
    for (const op of ops) {
      if (op.op === 'append' || op.item.kind !== 'user') continue;
      const item = op.item;
      const about = item.origin?.kind === 'agent' ? (item.origin.about ?? null) : null;
      if (about?.kind !== 'delegation' || about.direction !== 'task') continue;
      for (const id of [...waiting]) {
        if (about.id !== id) continue;
        waiting.delete(id);
        const current = this.delegations.get(id);
        if (current === null || current.state !== 'sent') continue;
        this.delegations.save({
          ...current,
          state: 'working',
          toTurnId: item.turnId,
          updatedAt: this.#clock.now(),
        });
        this.#delegationChanged(id);
      }
    }
    if (waiting.size === 0) this.#starting.delete(threadId);
  }

  #delegationEnded(id: string, outcome: TurnOutcome): void {
    if (this.#stopped) return;
    const current = this.delegations.get(id);
    if (current === null || !isOpen(current)) return;
    if (current.toThreadId !== null) {
      const waiting = this.#starting.get(current.toThreadId);
      waiting?.delete(id);
      if (waiting?.size === 0) this.#starting.delete(current.toThreadId);
    }
    // Stopped on a question to the person: the task waits, the answer's turn carries it on.
    if (this.lead.holds(current, outcome)) return;
    const now = this.#clock.now();
    const replied = outcome.status === 'completed';
    const target = this.store.get(current.toAgentId);
    const wait = target === null ? null : this.#waitAfter(target, outcome);
    // At its plan's limit it says until when, as a task refused for it does.
    const limited =
      target === null || wait?.for !== 'limit'
        ? null
        : refusalOf(target.name, false, { state: 'limited', resetsAt: wait.until });
    const failure =
      outcome.status === 'completed'
        ? null
        : { ...failureOf(outcome.status, outcome.error, outcome.dropped ?? null), ...limited };
    const updated: Delegation = {
      ...current,
      state: replied ? 'replied' : 'failed',
      reply: replied ? outcome.text.slice(0, 50_000) : null,
      reason: failure?.reason ?? null,
      error: failure?.error ?? null,
      toolError: failure?.toolError ?? null,
      resetsAt: limited?.resetsAt ?? null,
      toTurnId: outcome.turnId ?? current.toTurnId,
      updatedAt: now,
      endedAt: now,
    };
    this.delegations.save(updated);
    this.#delegationChanged(id);
    this.#delegationNotices(updated);
    // A plan reads its own tasks' ends, and wakes the chief when there is something to decide.
    if (updated.plan === true) return;
    // The answer goes to the agent that assigned it, as its next message: no polling.
    const from = this.store.get(updated.fromAgentId);
    if (updated.fromThreadId === null || from === null || from.paused) return;
    const name = this.store.get(updated.toAgentId)?.name ?? updated.toName;
    // The chief of staff reads, under the answer, how to ask for more.
    const answer = from.primary ? answerToChief : answerForModel;
    void this.#o.sessions
      .send({
        threadId: updated.fromThreadId,
        text: replied
          ? answer(name, id, updated.task, updated.reply ?? '')
          : failureForModel(name, id, updated.task, updated.error ?? ''),
        attachments: [],
        whenBusy: 'queue',
        origin: {
          kind: 'agent',
          agentId: updated.toAgentId,
          name,
          about: { kind: 'delegation', id, direction: replied ? 'answer' : 'failure' },
          said: replied ? (updated.reply ?? '') : updated.toolError,
        },
      })
      .catch((reason: unknown) => {
        if (!this.#stopped) this.#o.log.warn('delegation answer not delivered', { error: reason });
      });
  }

  /** Rewrites both notices of a delegation for how it ended. */
  #delegationNotices(delegation: Delegation): void {
    const words = this.#words();
    const line = taskLine(delegation.task);
    const to = this.store.get(delegation.toAgentId)?.name ?? delegation.toName;
    const from = this.store.get(delegation.fromAgentId)?.name ?? delegation.fromAgentId;
    const ok = delegation.state === 'replied';
    const subject = { kind: 'delegation', id: delegation.id };
    // A follow-up shares its task's line in the assigning conversation: it stays the task's.
    const root =
      delegation.parentId == null
        ? delegation
        : (this.delegations.get(delegation.parentId) ?? delegation);
    if (delegation.fromThreadId !== null && delegation.fromItemId !== null) {
      const rootLine = taskLine(root.task);
      this.#note(
        delegation.fromThreadId,
        {
          level: ok ? 'info' : 'warn',
          code: 'delegation',
          text: ok ? words.delegationAnswered(to, rootLine) : words.delegationFailed(to, rootLine),
          resetsAt: null,
          subject: { kind: 'delegation', id: root.id },
        },
        delegation.fromItemId,
      );
    }
    if (delegation.toThreadId !== null && delegation.toItemId !== null) {
      this.#note(
        delegation.toThreadId,
        {
          level: ok ? 'info' : 'warn',
          code: 'delegation',
          text: ok ? words.delegationDone(from, line) : words.delegationDropped(from, line),
          resetsAt: null,
          subject,
        },
        delegation.toItemId,
      );
    }
  }

  #timeWords(at: number | null): string | null {
    if (at === null) return null;
    const language = this.#o.settings.language();
    // The same clock the rest of the app writes: "3:00 am", "3:00".
    return clockTime(at, language, systemTimeZone());
  }

  #suggestRoutine(
    agentId: string,
    threadId: string | null,
    input: {
      readonly name: string;
      readonly prompt: string;
      readonly schedule: RoutineSchedule | null;
      readonly timeZone: string | null;
      readonly conversation: RoutineTarget | null;
    },
  ): string {
    this.require(agentId);
    if (threadId === null) {
      throw new AgentsError('agents.invalid', 'Suggest a routine from inside a conversation');
    }
    const name = clean(input.name, ROUTINE_NAME_LIMIT, 'The name');
    const instruction = clean(input.prompt, ROUTINE_TEXT_LIMIT, 'The prompt');
    const schedule = this.#schedule(input.schedule);
    const timeZone = this.#zone(input.timeZone);
    this.#checkRuns({ schedule, timeZone } as RoutineRecord);
    const target = input.conversation === null ? {} : { target: input.conversation };
    const routine = { name, instruction, schedule, timeZone, ...target };
    this.#addProposal(agentId, threadId, 'routine', routine, []);
    return 'Suggested. The person will see it as a card and decide; nothing is created until they accept. Do not create it yourself.';
  }

  #propose(
    chief: Agent,
    threadId: string | null,
    kind: 'agent' | 'team',
    members: readonly AgentProposalInput[],
  ): string {
    if (threadId === null) {
      throw new AgentsError('agents.invalid', 'Propose from inside a conversation');
    }
    if (kind === 'agent' && members.length !== 1) {
      throw new AgentsError('agents.invalid', 'Propose one agent at a time');
    }
    if (kind === 'team' && (members.length < 2 || members.length > TEAM_LIMIT)) {
      throw new AgentsError('agents.invalid', `A team has 2 to ${TEAM_LIMIT} members`);
    }
    const agents = members.map((member) => ({
      name: clean(member.name, NAME_LIMIT, 'The name'),
      role: clean(member.role, ROLE_LIMIT, 'The role', false),
      instructions: clean(member.instructions, 8000, 'The instructions', false),
    }));
    this.#addProposal(chief.id, threadId, kind, null, agents);
    return 'Proposed. The person will see it as a card and decide; nothing is created until they accept.';
  }

  #addProposal(
    agentId: string,
    threadId: string,
    kind: Proposal['kind'],
    routine: ProposedRoutine | null,
    agents: readonly ProposedAgent[],
  ): Proposal {
    const now = this.#clock.now();
    const draft: Proposal = {
      id: crypto.randomUUID(),
      agentId,
      kind,
      routine,
      agents,
      state: 'open',
      threadId,
      itemId: null,
      created: [],
      createdAt: now,
      answeredAt: null,
      expiresAt: now + PROPOSAL_TTL_MS,
    };
    const itemId = this.#note(threadId, {
      level: 'info',
      code: 'agentProposal',
      text: proposalLine(this.#words(), draft),
      resetsAt: null,
      subject: { kind: 'proposal', id: draft.id },
    });
    const proposal = { ...draft, itemId };
    this.proposals.insert(proposal);
    this.#o.emit('proposalChanged', proposal);
    return proposal;
  }

  #picked(proposal: Proposal, picks: readonly number[] | null): readonly ProposedAgent[] {
    if (proposal.kind !== 'team' || picks === null) return proposal.agents;
    const unique = [...new Set(picks)];
    if (unique.length === 0) throw new AgentsError('agents.invalid', 'Pick at least one member');
    for (const index of unique) {
      if (!Number.isInteger(index) || index < 0 || index >= proposal.agents.length) {
        throw new AgentsError('agents.invalid', `No member ${index} in this team`);
      }
    }
    return unique.sort((a, b) => a - b).map((index) => proposal.agents[index] as ProposedAgent);
  }

  #answerProposal(
    proposal: Proposal,
    state: 'accepted' | 'dismissed' | 'expired',
    created: readonly string[],
    text: string,
  ): Proposal {
    const updated: Proposal = { ...proposal, state, created, answeredAt: this.#clock.now() };
    this.proposals.save(updated);
    if (proposal.threadId !== null && proposal.itemId !== null) {
      this.#note(
        proposal.threadId,
        {
          level: 'info',
          code: 'agentProposal',
          text,
          resetsAt: null,
          subject: { kind: 'proposal', id: proposal.id },
        },
        proposal.itemId,
      );
    }
    if (!this.#stopped) this.#o.emit('proposalChanged', updated);
    return updated;
  }

  // -------------------------------------------------------------------- rooms

  rooms(): Room[] {
    const chiefId = this.store.primary()?.id ?? null;
    return this.roomStore.list().map((record) => toRoom(record, chiefId));
  }

  createRoom(draft: RoomDraft): Room {
    const now = this.#clock.now();
    const memberIds = this.#members(draft.memberIds);
    const record: RoomRecord = {
      id: crypto.randomUUID(),
      name: clean(draft.name, ROOM_NAME_LIMIT, 'The name'),
      memberIds,
      pickedHostId: this.#pickedHost(draft.hostId, memberIds),
      createdAt: now,
      updatedAt: now,
    };
    this.roomStore.insert(record);
    return this.#roomChanged(record);
  }

  updateRoom(id: string, patch: RoomPatch): Room {
    const current = this.#requireRoom(id);
    const memberIds = patch.memberIds === null ? current.memberIds : this.#members(patch.memberIds);
    const record: RoomRecord = {
      ...current,
      name: patch.name === null ? current.name : clean(patch.name, ROOM_NAME_LIMIT, 'The name'),
      memberIds,
      pickedHostId:
        patch.hostId === null
          ? memberIds.includes(current.pickedHostId ?? '')
            ? current.pickedHostId
            : null
          : this.#pickedHost(patch.hostId, memberIds),
      updatedAt: this.#clock.now(),
    };
    this.roomStore.save(record);
    return this.#roomChanged(record);
  }

  removeRoom(id: string): void {
    if (this.roomStore.get(id) === null) return;
    this.roomStore.remove(id);
    this.#o.emit('roomRemoved', { id });
  }

  roomMessages(
    roomId: string,
    limit: number | null,
    before: number | null,
  ): { messages: RoomMessage[]; hasMore: boolean } {
    this.#requireRoom(roomId);
    const page = this.roomStore.messages(roomId, Math.max(1, Math.min(limit ?? 50, 200)), before);
    return { messages: page.messages.map(publicMessage), hasMore: page.hasMore };
  }

  /** A member is answering in the room now. */
  roomBusy(roomId: string): boolean {
    return (this.#roomTurns.get(roomId) ?? 0) > 0;
  }

  /**
   * The person's message: it wakes the agents mentioned (`everyone`: every
   * member), else the author of the message it replies to, else the host.
   * What the person attached goes with it to each member woken.
   */
  async postToRoom(
    roomId: string,
    text: string,
    mentions: readonly string[],
    replyTo: string | null,
    attachments: readonly Attachment[] = [],
  ): Promise<{ message: RoomMessage; woken: number }> {
    const room = this.#requireRoom(roomId);
    // A picture alone is a message too.
    const body = clean(text, MESSAGE_LIMIT, 'The message', attachments.length === 0);
    let targets: string[];
    if (mentions.includes('everyone')) targets = [...room.memberIds];
    else {
      for (const mention of mentions) {
        if (!room.memberIds.includes(mention)) {
          throw new AgentsError('agents.invalid', `${mention} is not in this room`);
        }
      }
      targets = [...new Set(mentions)];
    }
    const answered = replyTo === null ? null : this.roomStore.message(replyTo);
    if (replyTo !== null && (answered === null || answered.roomId !== room.id)) {
      throw new AgentsError('agents.not_found', 'That message is not in this room');
    }
    if (targets.length === 0) {
      const author = answered?.kind === 'message' ? answered.agentId : null;
      targets = [
        author !== null && room.memberIds.includes(author)
          ? author
          : hostOf(room, this.store.primary()?.id ?? null),
      ];
    }
    const message = this.#roomPost({
      id: crypto.randomUUID(),
      roomId: room.id,
      kind: 'message',
      agentId: null,
      name: null,
      text: body,
      mentions: targets,
      replyTo,
      threadId: null,
      itemId: null,
      turnId: null,
      code: null,
      resetsAt: null,
      depth: 0,
      at: this.#clock.now(),
      ...(attachments.length === 0 ? {} : { attachments }),
    });
    const woken = this.#wake(room, targets, message);
    return { message: publicMessage(message), woken };
  }

  readonly #roomTurns = new Map<string, number>();
  /** Room turns waiting or running in each member's room conversation, oldest first. */
  readonly #roomWakes = new Map<string, RoomWake[]>();
  /** Requests already pointed to from a room. */
  readonly #roomRequests = new Set<string>();

  #requireRoom(id: string): RoomRecord {
    const room = this.roomStore.get(id);
    if (room === null) throw new AgentsError('agents.not_found', `No room ${id}`);
    return room;
  }

  #members(ids: readonly string[]): string[] {
    const unique = [...new Set(ids)];
    if (unique.length < ROOM_MEMBERS.min || unique.length > ROOM_MEMBERS.max) {
      throw new AgentsError(
        'agents.invalid',
        `A room has ${ROOM_MEMBERS.min} to ${ROOM_MEMBERS.max} members`,
      );
    }
    for (const id of unique) {
      if (this.store.get(id) === null) {
        throw new AgentsError('agents.not_found', `There is no agent ${id}`);
      }
    }
    return unique;
  }

  #pickedHost(hostId: string | null, memberIds: readonly string[]): string | null {
    if (hostId === null) return null;
    if (!memberIds.includes(hostId)) {
      throw new AgentsError('agents.invalid', 'The host must be a member of the room');
    }
    return hostId;
  }

  #roomChanged(record: RoomRecord): Room {
    const room = toRoom(record, this.store.primary()?.id ?? null);
    this.#o.emit('roomChanged', room);
    return room;
  }

  #roomPost(message: Omit<RoomMessageRecord, 'seq'>): RoomMessageRecord {
    const saved = this.roomStore.add(message);
    this.#o.emit('roomMessage', publicMessage(saved));
    return saved;
  }

  #roomNotice(
    room: RoomRecord,
    agent: Agent,
    code: RoomNoticeCode,
    text: string,
    pointer: { threadId: string | null; itemId: string | null; turnId: string | null },
    depth: number,
    resetsAt: number | null = null,
  ): void {
    this.#roomPost({
      id: crypto.randomUUID(),
      roomId: room.id,
      kind: 'notice',
      agentId: agent.id,
      name: agent.name,
      text,
      mentions: [],
      replyTo: null,
      ...pointer,
      code,
      resetsAt,
      depth,
      at: this.#clock.now(),
    });
  }

  /** Wakes members for a message; a paused or limited member is skipped with a notice. */
  #wake(room: RoomRecord, targets: readonly string[], trigger: RoomMessageRecord): number {
    const words = this.#words();
    const none = { threadId: null, itemId: null, turnId: null };
    let woken = 0;
    for (const id of new Set(targets)) {
      const agent = this.store.get(id);
      if (agent === null || !room.memberIds.includes(id)) continue;
      if (agent.paused) {
        this.#roomNotice(room, agent, 'paused', words.paused(agent.name), none, trigger.depth);
        continue;
      }
      const status = this.status.get(id);
      if (status?.state === 'limited') {
        const text = words.atLimit(agent.name, this.#timeWords(status.resetsAt));
        this.#roomNotice(room, agent, 'limited', text, none, trigger.depth, status.resetsAt);
        continue;
      }
      woken++;
      this.#roomTurns.set(room.id, (this.#roomTurns.get(room.id) ?? 0) + 1);
      void this.#roomTurn(room, agent, trigger)
        .catch((error: unknown) => {
          if (!this.#stopped) this.#o.log.warn('room turn failed', { error });
        })
        .finally(() => {
          const left = (this.#roomTurns.get(room.id) ?? 1) - 1;
          if (left > 0) this.#roomTurns.set(room.id, left);
          else this.#roomTurns.delete(room.id);
        });
    }
    return woken;
  }

  /**
   * The person's answer to a question a member asked while answering in a room: it runs as
   * that member's next turn there, and what it says is posted under the message that woke
   * the asking turn. `false` when the conversation is not a room's.
   */
  #roomAnswer(agent: Agent, threadId: string, text: string, origin: MessageOrigin): boolean {
    const inRoom = this.roomStore.roomOfThread(threadId);
    const room = inRoom === null ? null : this.roomStore.get(inRoom.roomId);
    if (room === null || inRoom?.agentId !== agent.id || !room.memberIds.includes(agent.id)) {
      return false;
    }
    const { messages } = this.roomStore.messages(room.id, 200, null);
    const asked = messages.findLast((m) => m.agentId === agent.id && m.threadId === threadId);
    const trigger =
      (asked?.replyTo == null ? null : this.roomStore.message(asked.replyTo)) ??
      messages.findLast((m) => m.agentId === null && m.kind === 'message') ??
      null;
    if (trigger === null) return false;
    this.#roomTurns.set(room.id, (this.#roomTurns.get(room.id) ?? 0) + 1);
    void this.#roomTurn(room, agent, trigger, { text, origin })
      .catch((error: unknown) => {
        if (!this.#stopped) this.#o.log.warn('room turn failed', { error });
      })
      .finally(() => {
        const left = (this.#roomTurns.get(room.id) ?? 1) - 1;
        if (left > 0) this.#roomTurns.set(room.id, left);
        else this.#roomTurns.delete(room.id);
      });
    return true;
  }

  /** Something asked in this conversation since `since` still waits for the person. */
  #waitsIn(threadId: string, since: number): boolean {
    if (this.questions.waitingIn(threadId, since) !== null) return true;
    // Asked before the app was closed: by its tool, or a page to take over.
    const lapsed = this.#o.sessions.thread({ id: threadId })?.lapsed?.at ?? null;
    const page = this.#browser()?.lapsedPageOf?.(threadId) ?? null;
    return (lapsed !== null && lapsed >= since) || (page !== null && page >= since);
  }

  /**
   * The person settled a page asked for before the app was closed. Handed back, the agent hears
   * it as its next message and goes on; let go or closed, nothing runs.
   */
  #lapsedPage(page: LapsedPage): void {
    if (this.#stopped) return;
    if (page.outcome !== 'handedBack') {
      this.lead.lapsedGone(page.threadId);
      return;
    }
    const agentId = this.#agentOfThread(page.threadId);
    const agent = agentId === null ? null : this.store.get(agentId);
    if (agent === null || agent.paused) return;
    const note = clean(page.note ?? '', MESSAGE_LIMIT, 'The note', false);
    const origin: MessageOrigin = {
      kind: 'answer',
      questionId: page.tabId,
      said: note === '' ? this.#words().pageHandedBack : note,
      again: true,
    };
    const text = pageBackForModel(page.reason, note);
    if (this.#roomAnswer(agent, page.threadId, text, origin)) return;
    void this.#o.sessions
      .send({ threadId: page.threadId, text, attachments: [], whenBusy: 'queue', origin })
      .catch((error: unknown) => {
        if (!this.#stopped) this.#o.log.warn('a page handed back was not told', { error });
      });
  }

  /**
   * One member answers in its own conversation for the room; the answer is posted with its
   * author. `input`: other words than the room's prompt (the person's answer to its question).
   */
  async #roomTurn(
    room: RoomRecord,
    agent: Agent,
    trigger: RoomMessageRecord,
    input: { readonly text: string; readonly origin: MessageOrigin } | null = null,
  ): Promise<void> {
    const thread = await this.#roomThread(room, agent);
    const wake: RoomWake = {
      roomId: room.id,
      agentId: agent.id,
      depth: trigger.depth,
      mentions: [],
    };
    const queue = this.#roomWakes.get(thread.id) ?? [];
    queue.push(wake);
    this.#roomWakes.set(thread.id, queue);
    let outcome: TurnOutcome;
    try {
      outcome = await this.#o.sessions.sendAndWait({
        threadId: thread.id,
        text: input?.text ?? this.#roomPrompt(room, agent, trigger, thread.id),
        // What the person attached reaches the member with the message that woke it, never
        // again with a later answer of theirs.
        ...(input === null && trigger.attachments !== undefined
          ? { attachments: trigger.attachments }
          : {}),
        origin: input?.origin ?? {
          kind: 'room',
          roomId: room.id,
          room: room.name,
          messageId: trigger.id,
          agentId: trigger.agentId,
          name: trigger.agentId === null ? null : (trigger.name ?? ''),
          said: trigger.text,
        },
      });
    } catch (error) {
      outcome = {
        threadId: thread.id,
        turnId: null,
        status: 'failed',
        text: '',
        error: error instanceof Error ? error.message : String(error),
      };
    } finally {
      const left = (this.#roomWakes.get(thread.id) ?? []).filter((w) => w !== wake);
      if (left.length > 0) this.#roomWakes.set(thread.id, left);
      else this.#roomWakes.delete(thread.id);
    }
    const current = this.roomStore.get(room.id);
    if (this.#stopped || current === null) return;
    const pointer = { threadId: thread.id, itemId: null, turnId: outcome.turnId };
    if (outcome.status !== 'completed') {
      const words = this.#words();
      const status = this.status.get(agent.id);
      if (status?.state === 'limited') {
        const text = words.atLimit(agent.name, this.#timeWords(status.resetsAt));
        this.#roomNotice(current, agent, 'limited', text, pointer, trigger.depth, status.resetsAt);
      } else if (outcome.status === 'interrupted') {
        // The person stopped it: said once, not as a failure.
        const text = words.roomStopped(agent.name);
        this.#roomNotice(current, agent, 'stopped', text, pointer, trigger.depth);
      } else if (outcome.status === 'cancelled' && outcome.turnId === null) {
        // A later message for it left with the stop: the stop already said so.
      } else {
        const error = outcome.error ?? `The turn ended ${outcome.status}`;
        const text = words.roomFailed(agent.name, error);
        this.#roomNotice(current, agent, 'failed', text, pointer, trigger.depth);
      }
      return;
    }
    const mentions = [...new Set(wake.mentions)].filter((id) => current.memberIds.includes(id));
    const answer = this.#roomPost({
      id: crypto.randomUUID(),
      roomId: current.id,
      kind: 'message',
      agentId: agent.id,
      name: agent.name,
      text: outcome.text.trim() === '' ? '…' : outcome.text.slice(0, 50_000),
      mentions,
      replyTo: trigger.id,
      ...pointer,
      code: null,
      resetsAt: null,
      depth: trigger.depth,
      at: this.#clock.now(),
    });
    if (mentions.length > 0) {
      const own = await this.#levelOf(agent);
      const from = trigger.agentId === null ? null : { agentId: trigger.agentId, id: trigger.id };
      this.#steered.made(answer.id, from === null ? own : await this.#steered.under(from, own));
      this.#wake(current, mentions, { ...answer, depth: trigger.depth + 1 });
    }
  }

  /** The member's own conversation for this room, made the first time it is woken there. */
  async #roomThread(room: RoomRecord, agent: Agent): Promise<Thread> {
    const known = this.roomStore.threadOf(room.id, agent.id);
    if (known !== null) {
      const thread = this.#o.sessions.thread({ id: known });
      if (thread !== null && thread.archivedAt === null) return thread;
    }
    const thread = await this.#createThread(agent, room.name);
    this.roomStore.setThread(room.id, agent.id, thread.id);
    return thread;
  }

  /**
   * What a woken member reads: what was said since it last answered here, quoted as data, then
   * what woke it. Its own conversation holds everything before that, its own answers included.
   */
  #roomPrompt(
    room: RoomRecord,
    agent: Agent,
    trigger: RoomMessageRecord,
    threadId: string,
  ): string {
    const host = hostOf(room, this.store.primary()?.id ?? null);
    const members = room.memberIds.flatMap((id) => {
      const member = this.store.get(id);
      return member === null ? [] : [`${member.name}${id === host ? ' (host)' : ''}`];
    });
    const heard = this.roomStore.heardUpTo(room.id, agent.id, threadId, trigger.seq);
    const earlier = this.roomStore
      .messages(room.id, ROOM_EARLIER, trigger.seq)
      .messages.filter((m) => heard === null || (m.seq > heard && m.threadId !== threadId))
      .map((m) => ({
        who: m.kind === 'notice' ? 'notice' : (m.name ?? 'Person'),
        text: m.text,
      }));
    return roomForModel({
      room: room.name,
      members,
      you: agent.name,
      earlier,
      again: heard !== null,
      from: trigger.agentId === null ? null : (trigger.name ?? 'A member'),
      text: trigger.text,
    });
  }

  /** The `mention` tool: the member is woken after this answer, within the loop caps. */
  #mention(agentId: string, threadId: string | null, name: string): string {
    const wake = threadId === null ? undefined : this.#roomWakes.get(threadId)?.[0];
    if (wake === undefined || wake.agentId !== agentId) {
      throw new AgentsError('agents.invalid', 'Mention works only while answering in a room');
    }
    const room = this.#requireRoom(wake.roomId);
    const wanted = name.trim().toLowerCase();
    const target = room.memberIds
      .map((id) => this.store.get(id))
      .find((a) => a !== null && (a.id === name || a.name.toLowerCase() === wanted));
    if (target === undefined || target === null) {
      throw new AgentsError('agents.not_found', `${name} is not in this room`);
    }
    if (target.id === agentId) throw new AgentsError('agents.invalid', 'That is you');
    if (wake.mentions.includes(target.id)) return `${target.name} is already mentioned.`;
    const settings = this.#o.settings;
    if (wake.depth + 1 > settings.depth()) {
      throw new AgentsError(
        'agents.refused',
        `This is already a chain of ${settings.depth()} agents mentioning each other; answer from what you have instead`,
      );
    }
    const now = this.#clock.now();
    const sent =
      this.messages.sentInHour(agentId, now) +
      this.delegations.sentInHour(agentId, now) +
      this.roomStore.mentionsSince(agentId, now - 3_600_000) +
      wake.mentions.length;
    if (sent >= settings.perHour()) {
      throw new AgentsError(
        'agents.refused',
        `You sent ${settings.perHour()} messages, tasks or mentions to other agents in the last hour; wait before sending more`,
      );
    }
    wake.mentions.push(target.id);
    return `${target.name} will answer in the room after your message.`;
  }

  /** A request in a member's room conversation stays there; the room gets a notice pointing to it. */
  #roomRequestNotices(threadId: string, ops: readonly ItemOp[]): void {
    const owner = this.roomStore.roomOfThread(threadId);
    if (owner === null) return;
    const room = this.roomStore.get(owner.roomId);
    const agent = this.store.get(owner.agentId);
    if (room === null || agent === null) return;
    for (const op of ops) {
      if (op.op === 'append' || op.item.kind !== 'request') continue;
      // Told when it is asked, never again for how it ended (one from before the app was closed).
      if (op.item.request.state !== 'pending' || this.#roomRequests.has(op.item.id)) continue;
      this.#roomRequests.add(op.item.id);
      this.#roomNotice(
        room,
        agent,
        'request',
        this.#words().roomRequest(agent.name, op.item.request.title),
        { threadId, itemId: op.item.id, turnId: op.item.turnId },
        0,
      );
    }
  }

  /**
   * A take-over asked while a member answers in a room: it lives in the
   * agent's browser and its own conversation; the room gets a notice
   * pointing to that conversation.
   */
  #roomTakeOver(status: AgentStatus): void {
    if (status.waitingFor !== 'takeOver' || status.tabId === null) return;
    const tab = this.#browser()
      ?.tabs(`agent:${status.agentId}`)
      .find((t) => t.id === status.tabId);
    if (tab === undefined || tab.request === null) return;
    const key = `takeOver:${tab.id}:${tab.request.at}`;
    if (this.#roomRequests.has(key)) return;
    // The room turn it came from: the member's room conversation that is answering now.
    const active = [...this.#roomWakes.entries()].find(([threadId, wakes]) => {
      const thread = this.#o.sessions.thread({ id: threadId });
      return (
        wakes[0]?.agentId === status.agentId &&
        (thread?.state === 'running' || thread?.state === 'waiting')
      );
    });
    const room = active === undefined ? null : this.roomStore.get(active[1][0]?.roomId ?? '');
    const agent = this.store.get(status.agentId);
    if (active === undefined || room === null || agent === null) return;
    this.#roomRequests.add(key);
    const words = this.#words();
    this.#roomNotice(
      room,
      agent,
      'request',
      words.roomRequest(agent.name, words.waitTakeOver(tab.request.reason)),
      { threadId: active[0], itemId: null, turnId: null },
      0,
    );
  }

  /** An agent deleted leaves its rooms; a room left with one member goes. */
  #leaveRooms(agentId: string): void {
    for (const room of this.roomStore.list()) {
      if (!room.memberIds.includes(agentId)) continue;
      const memberIds = room.memberIds.filter((id) => id !== agentId);
      if (memberIds.length < ROOM_MEMBERS.min) {
        this.removeRoom(room.id);
        continue;
      }
      const record: RoomRecord = {
        ...room,
        memberIds,
        pickedHostId: room.pickedHostId === agentId ? null : room.pickedHostId,
        updatedAt: this.#clock.now(),
      };
      this.roomStore.save(record);
      this.#roomChanged(record);
    }
  }

  // ------------------------------------------------- attention and check-ins

  /**
   * Everything that waits for the person across every agent, and how many of each kind: what the
   * window lists and counts. A failed turn is in it as a failed thread is in Code's; what the
   * chief reads and the check-ins (`attentionItems`) tell a failure in their own way.
   */
  attention(): AttentionList {
    const items = [...this.attentionItems(), ...this.#failures()].sort(
      (a, b) => a.since - b.since || a.key.localeCompare(b.key),
    );
    return { items, counts: attentionCounts(items) };
  }

  /** The agents whose state is a failed turn, once each: the list and the roster say the same. */
  #failures(): AttentionItem[] {
    return this.store.list().flatMap((agent): AttentionItem[] => {
      const status = this.status.get(agent.id);
      if (status?.state !== 'failed' || status.threadId === null) return [];
      const failure = this.status.failureOf(status.threadId);
      const subjectId = failure?.turnId ?? status.threadId;
      return [
        {
          key: `failed:${subjectId}`,
          kind: 'failed',
          agentId: agent.id,
          threadId: status.threadId,
          itemId: failure?.itemId ?? null,
          subjectId,
          since: failure?.at ?? agent.updatedAt,
          text: withoutFinalPeriod((failure?.error ?? this.#words().turnFailed).trim()),
        },
      ];
    });
  }

  listCheckIns(limit: number | null): CheckIn[] {
    return this.checkInStore.list(Math.max(1, Math.min(limit ?? 20, 200)));
  }

  #attentionList: AttentionList | null = null;
  #flushQueued = false;
  readonly #causes: Cause[] = [];

  /** What an event the engine raised means for the attention list and the check-ins. */
  #emitted(event: keyof Events, payload: unknown): void {
    switch (event) {
      case 'statusChanged': {
        const status = payload as AgentStatus;
        this.#roomTakeOver(status);
        this.lead.statusChanged(status);
        const cause = statusCause(status);
        const agent = this.store.get(status.agentId);
        if (cause !== null && agent !== null) {
          this.#causes.push({
            key: cause.key,
            fact: {
              ...cause.fact,
              threadId: cause.fact.threadId ?? agent.mainThreadId,
              since: this.#clock.now(),
              text: this.#words().atLimit(agent.name, this.#timeWords(status.resetsAt)),
            },
          });
        }
        this.#touch();
        return;
      }
      case 'runChanged': {
        const run = payload as RoutineRun;
        if (run.outcome !== 'skipped') return;
        const agent = this.store.get(run.agentId);
        const routine = this.routines.get(run.routineId);
        if (agent === null || routine === null || this.#skipCounted(run, agent, routine)) return;
        this.#causes.push({
          key: `skipped:${run.id}`,
          fact: {
            cause: 'skipped',
            agentId: agent.id,
            threadId: run.threadId ?? routine.threadId ?? agent.mainThreadId,
            itemId: null,
            subjectId: run.id,
            since: run.scheduledFor,
            text: this.#words().checkInSkipped(
              agent.name,
              routine.name,
              1,
              run.heldBy?.reason === 'waiting',
            ),
          },
        });
        this.#touch();
        return;
      }
      case 'questionChanged':
        this.lead.questionChanged(payload as AgentQuestion);
        this.#touch();
        return;
      case 'proposalChanged':
      case 'routineChanged':
      case 'routineRemoved':
      case 'changed':
      case 'removed':
        this.#touch();
        return;
      default:
        return;
    }
  }

  /**
   * A routine's fires skipped one after another are one line in the chief's conversation, for a
   * day: the next ones only count on it. `false`: there is no such line yet.
   */
  #skipCounted(run: RoutineRun, agent: Agent, routine: RoutineRecord): boolean {
    const key = `skips:${routine.id}`;
    const line = parsed<SkipLine>(this.store.state(key));
    const now = this.#clock.now();
    if (line === null || now - line.at >= SKIPS_TOGETHER_MS) return false;
    const checkIn = this.checkInStore.get(line.checkIn);
    if (checkIn === null) return false;
    const count = line.count + 1;
    const waiting = run.heldBy?.reason === 'waiting';
    const text = this.#words().checkInSkipped(agent.name, routine.name, count, waiting);
    const facts = checkIn.facts.map((fact) =>
      fact.subjectId === line.run ? { ...fact, text } : fact,
    );
    const item = this.#note(
      checkIn.threadId,
      this.#checkInNotice(checkIn.id, facts),
      checkIn.itemId,
    );
    if (item === null) return false;
    this.store.setState(key, JSON.stringify({ ...line, count }));
    this.checkInStore.setFacts(checkIn.id, facts);
    this.#o.emit('checkInAdded', { ...checkIn, facts });
    return true;
  }

  #checkInNotice(id: string, facts: readonly CheckInFact[]): Notice {
    const text =
      facts.length === 1
        ? (facts[0] as CheckInFact).text
        : `${this.#words().checkInMany(facts.length)} ${facts.map((f) => f.text).join(' · ')}`;
    return {
      level: 'info',
      code: 'checkIn',
      text,
      resetsAt: null,
      subject: { kind: 'checkIn', id },
    };
  }

  /** A specialist's turn failed: one check-in, unless a delegation already reports it. */
  #turnFailed(outcome: TurnOutcome): void {
    if (outcome.status !== 'failed' || outcome.turnId === null) return;
    const agentId = this.#agentOfThread(outcome.threadId);
    const agent = agentId === null ? null : this.store.get(agentId);
    if (agent === null || agent.primary) return;
    const turnId = outcome.turnId;
    if (this.delegations.list(agent.id).some((d) => d.toTurnId === turnId)) return;
    this.#causes.push({
      key: `failed:${turnId}`,
      fact: {
        cause: 'failed',
        agentId: agent.id,
        threadId: outcome.threadId,
        itemId: null,
        subjectId: turnId,
        since: this.#clock.now(),
        // The tool's own sentence ends in a period; inside this line it is a part, not a sentence.
        text: this.#words().checkInFailed(
          agent.name,
          withoutFinalPeriod(outcome.error ?? 'The turn failed'),
        ),
      },
    });
    this.#touch();
  }

  /** Looks again once the current burst of events is over: never on a timer. */
  #touch(): void {
    if (this.#flushQueued || this.#stopped) return;
    this.#flushQueued = true;
    queueMicrotask(() => this.#flush());
  }

  /** Recomputes the attention list (says so when it changed) and writes the check-ins due. */
  #flush(): void {
    this.#flushQueued = false;
    if (this.#stopped) return;
    const now = this.#clock.now();
    const list = this.attention();
    const before = this.#attentionList;
    this.#attentionList = list;
    if (before !== null && JSON.stringify(before) !== JSON.stringify(list)) {
      this.#o.emit('attentionChanged', list);
    }
    const settings = this.#o.settings;
    const causes = this.#causes.splice(0);
    if (settings.checkIns()) {
      causes.push(
        ...attentionCauses(list.items, now, settings.checkInMinutes() * 60_000, (key) =>
          this.checkInStore.seen(key),
        ),
      );
      this.#checkIn(causes, now);
    }
    this.scheduler.rearm();
  }

  /** When a wait reaches its check-in, for the scheduler's one timer; `null`: nothing to wait for. */
  #checkInDeadline(): number | null {
    const list = this.#attentionList;
    if (list === null || !this.#o.settings.checkIns() || this.store.primary() === null) return null;
    return nextWait(list.items, this.#o.settings.checkInMinutes() * 60_000, (key) =>
      this.checkInStore.seen(key),
    );
  }

  #checkIn(causes: readonly Cause[], now: number): void {
    const chief = this.store.primary();
    if (chief === null || causes.length === 0) return;
    const notify = this.#o.notify();
    const unique = new Map<string, Cause>();
    for (const cause of causes) {
      if (!this.checkInStore.seen(cause.key)) unique.set(cause.key, cause);
    }
    const handled: string[] = [];
    const facts: CheckInFact[] = [];
    for (const [key, cause] of unique) {
      const { fact } = cause;
      let looking = false;
      try {
        looking =
          notify?.onScreen?.({ kind: 'agent', agentId: fact.agentId, threadId: fact.threadId }) ===
          true;
      } catch {}
      // The chief's own waits are already in its conversation; the person already sees one on screen.
      if (fact.agentId === chief.id || looking) handled.push(key);
      else facts.push(this.#factLine(fact, now));
    }
    this.checkInStore.mark(handled, null, now);
    if (facts.length === 0) return;
    const id = crypto.randomUUID();
    this.checkInStore.mark(
      [...unique.keys()].filter((key) => !handled.includes(key)),
      id,
      now,
    );
    void this.#writeCheckIn(chief, id, facts, now).catch((error: unknown) => {
      if (!this.#stopped) this.#o.log.warn('check-in not written', { error });
    });
  }

  #factLine(fact: CheckInFact, now: number): CheckInFact {
    if (fact.cause !== 'waiting') return fact;
    const name = this.store.get(fact.agentId)?.name ?? fact.agentId;
    const minutes = Math.floor((now - fact.since) / 60_000);
    return { ...fact, text: this.#words().checkInWaiting(name, minutes, fact.text) };
  }

  async #writeCheckIn(
    chief: Agent,
    id: string,
    facts: readonly CheckInFact[],
    now: number,
  ): Promise<void> {
    const thread = await this.#ensureMain(chief);
    if (this.#stopped) return;
    const notice = this.#checkInNotice(id, facts);
    const itemId = this.#note(thread.id, notice);
    if (itemId === null) return;
    const checkIn: CheckIn = {
      id,
      agentId: chief.id,
      threadId: thread.id,
      itemId,
      facts,
      createdAt: now,
    };
    this.checkInStore.insert(checkIn);
    this.#o.emit('checkInAdded', checkIn);
    for (const fact of facts) {
      const run = fact.cause === 'skipped' ? this.routines.run(fact.subjectId) : null;
      if (run === null) continue;
      const line: SkipLine = { checkIn: id, run: run.id, count: 1, at: now };
      this.store.setState(`skips:${run.routineId}`, JSON.stringify(line));
    }
    // One notification per check-in, through the notify rules (none while it is on screen).
    const blocking = facts.some((f) => f.cause === 'waiting' || f.cause === 'signedOut');
    try {
      await this.#o.notify()?.notify({
        kind: blocking ? 'needsYou' : 'info',
        title: chief.name,
        body: notice.text.slice(0, 500),
        target: { kind: 'agent', agentId: chief.id, threadId: thread.id },
      });
    } catch (error) {
      if (!this.#stopped) this.#o.log.warn('check-in not notified', { error });
    }
  }

  // ------------------------------------------------------------- the briefing

  /** Turns the chief's daily briefing on at a time of day, or moves it: the person's explicit act. */
  briefingPreset(input: BriefingTime): Routine {
    const chief = this.primary();
    if (chief === null) throw new AgentsError('agents.no_primary', 'There is no chief of staff');
    const schedule: RoutineSchedule = { kind: 'daily', time: input.time };
    const timeZone = input.timeZone ?? systemTimeZone();
    const existing = this.routines.list(chief.id).find((routine) => routine.briefing);
    if (existing === undefined) {
      const words = this.#words();
      return this.createRoutine(
        {
          agentId: chief.id,
          name: words.briefingName,
          instruction: words.briefingInstruction,
          schedule,
          timeZone,
          target: 'main',
        },
        'person',
        true,
      );
    }
    this.updateRoutine(existing.id, {
      name: null,
      instruction: null,
      schedule,
      timeZone,
      target: 'main',
    });
    return existing.active
      ? this.#routine(this.#requireRoutine(existing.id))
      : this.setRoutineActive(existing.id, true);
  }

  /** Briefs now; returns at once with the briefing (the one being written, if there is one). */
  async briefNow(): Promise<Briefing> {
    const chief = this.primary();
    if (chief === null) throw new AgentsError('agents.no_primary', 'There is no chief of staff');
    if (chief.paused) throw new AgentsError('agents.paused', this.#words().paused(chief.name));
    const routine = this.routines.list(chief.id).find((r) => r.briefing) ?? null;
    return (await this.#brief(chief, routine, null)).briefing;
  }

  listBriefings(limit: number | null): Briefing[] {
    return this.briefings.list(Math.max(1, Math.min(limit ?? 20, 200)));
  }

  async #briefingRun(
    agent: Agent,
    routine: RoutineRecord,
    run: RoutineRun,
    progress: (patch: { threadId?: string; turnId?: string }) => void,
  ): Promise<RunResult> {
    const started = await this.#brief(agent, routine, run.id);
    const { briefing } = started;
    if (started.done === null) {
      if (briefing.state === 'nothingNew') {
        return {
          outcome: 'completed',
          threadId: briefing.threadId,
          turnId: null,
          error: null,
          nothingNew: true,
        };
      }
      return {
        outcome: 'cancelled',
        threadId: null,
        turnId: null,
        error: 'A briefing was already being written',
      };
    }
    progress({ threadId: briefing.threadId as string });
    const outcome = await started.done;
    return {
      outcome: outcome.status,
      threadId: outcome.threadId,
      turnId: outcome.turnId,
      error: outcome.error,
      waits: this.#waitAfter(agent, outcome),
    };
  }

  /**
   * The digest first: with nothing new and nothing waiting, no turn is spent
   * (one quiet marker); otherwise the chief gets the facts, quoted, and
   * writes the briefing. `done` resolves when its turn ends.
   */
  async #brief(
    chief: Agent,
    routine: RoutineRecord | null,
    runId: string | null,
  ): Promise<{ briefing: Briefing; done: Promise<TurnOutcome> | null }> {
    const busy = this.briefings.writing();
    if (busy !== null) return { briefing: busy, done: null };
    const now = this.#clock.now();
    const since = Math.max(
      now - 7 * 24 * 3_600_000,
      this.briefings.lastUntil() ?? now - 24 * 3_600_000,
    );
    const spent = this.briefings.turnIds();
    const digest = this.digest(since, (turnId) => spent.has(turnId));
    const thread = await this.#ensureMain(chief);
    const words = this.#words();
    const id = crypto.randomUUID();
    const subject = { kind: 'briefing', id };
    const needsYou: BriefingItem[] = digest.waiting.map((item, index) => ({
      ...item,
      tag: waitingTag(index),
    }));
    const base: Briefing = {
      id,
      agentId: chief.id,
      routineId: routine?.id ?? null,
      runId,
      threadId: thread.id,
      turnId: null,
      itemId: null,
      since,
      until: digest.until,
      state: 'writing',
      needsYou,
      error: null,
      createdAt: now,
      endedAt: null,
    };
    if (digest.empty) {
      // One quiet marker: a run of quiet briefings rewrites the same one.
      const previous = this.briefings.list(1)[0];
      const replace =
        previous?.state === 'nothingNew' && previous.threadId === thread.id
          ? previous.itemId
          : null;
      const itemId = this.#note(
        thread.id,
        {
          level: 'info',
          code: 'briefing',
          text: words.briefingQuiet(this.#sinceWords(since)),
          resetsAt: null,
          subject,
        },
        replace,
      );
      const quiet: Briefing = { ...base, state: 'nothingNew', itemId, endedAt: now };
      this.briefings.insert(quiet);
      this.#o.emit('briefingChanged', quiet);
      return { briefing: quiet, done: null };
    }
    const itemId = this.#note(thread.id, {
      level: 'info',
      code: 'briefing',
      text: words.briefingWriting(this.#sinceWords(since)),
      resetsAt: null,
      subject,
    });
    const writing: Briefing = { ...base, itemId };
    this.briefings.insert(writing);
    this.#o.emit('briefingChanged', writing);
    const text = briefingForModel(
      routine?.instruction ?? words.briefingInstruction,
      renderDigest(digest, true),
    );
    const done = this.#o.sessions
      .sendAndWait({
        threadId: thread.id,
        text,
        origin: { kind: 'briefing', briefingId: id, routineId: routine?.id ?? null },
      })
      .catch(
        (error: unknown): TurnOutcome => ({
          threadId: thread.id,
          turnId: null,
          status: 'failed',
          text: '',
          error: error instanceof Error ? error.message : String(error),
        }),
      )
      .then((outcome) => {
        this.#briefingEnded(id, outcome);
        return outcome;
      });
    return { briefing: writing, done };
  }

  #briefingEnded(id: string, outcome: TurnOutcome): void {
    if (this.#stopped) return;
    const current = this.briefings.get(id);
    if (current === null || current.state !== 'writing') return;
    const words = this.#words();
    const ok = outcome.status === 'completed';
    // A tool can end a turn as failed without a word on the end itself: its reason is then a
    // warning of that turn (the process exited, the tool refused). Without either, the plain
    // status, which the interface says in its own words.
    const error = ok
      ? null
      : (outcome.error ??
        this.#turnWarning(outcome.threadId, outcome.turnId) ??
        `The turn ended ${outcome.status}`);
    const ended: Briefing = {
      ...current,
      state: ok ? 'done' : 'failed',
      turnId: outcome.turnId,
      error,
      endedAt: this.#clock.now(),
    };
    this.briefings.save(ended);
    if (current.threadId !== null && current.itemId !== null) {
      this.#note(
        current.threadId,
        {
          level: ok ? 'info' : 'warn',
          code: 'briefing',
          text: ok
            ? words.briefingDone(current.needsYou.length)
            : words.briefingFailed(error ?? ''),
          resetsAt: null,
          subject: { kind: 'briefing', id },
        },
        current.itemId,
      );
    }
    this.#o.emit('briefingChanged', ended);
  }

  /** The last warning a turn left in its conversation, in the tool's or the app's words. */
  #turnWarning(threadId: string, turnId: string | null): string | null {
    if (turnId === null) return null;
    const { items } = this.#o.sessions.items({ threadId, beforeSeq: null, limit: 80 });
    for (let i = items.length - 1; i >= 0; i--) {
      const item = items[i];
      if (item === undefined || item.turnId !== turnId) continue;
      if (item.kind === 'turnEnd' && (item.summary.error ?? '').trim() !== '') {
        return item.summary.error;
      }
      if (
        item.kind === 'notice' &&
        item.notice.level !== 'info' &&
        item.notice.text.trim() !== ''
      ) {
        return item.notice.text.trim();
      }
    }
    return null;
  }

  /** At startup: a briefing a previous host was writing will not finish. */
  #recoverBriefings(): void {
    const ended = this.briefings.abandon(
      this.#clock.now(),
      'Complot stopped before the briefing was written',
    );
    for (const briefing of ended) this.#o.emit('briefingChanged', briefing);
  }

  /** The lead moved: the briefing routine is the new chief's, in its own main conversation. */
  #moveBriefing(from: string, to: string): void {
    for (const routine of this.routines.list(from)) {
      if (!routine.briefing) continue;
      const moved: RoutineRecord = {
        ...routine,
        agentId: to,
        threadId: null,
        updatedAt: this.#clock.now(),
      };
      this.routines.save(moved);
      this.scheduler.refresh();
      this.#o.emit('routineChanged', this.#routine(this.routines.get(routine.id) ?? moved));
    }
  }

  /** A time the briefing names: the hour today, the day and hour otherwise. */
  #sinceWords(at: number): string {
    const language = this.#o.settings.language();
    const sameDay = this.#clock.now() - at < 20 * 3_600_000;
    const time = clockTime(at, language, systemTimeZone());
    if (sameDay) return time;
    const day = new Intl.DateTimeFormat(language, {
      weekday: 'short',
      timeZone: systemTimeZone(),
    }).format(new Date(at));
    return `${day} ${time}`;
  }

  /** Open proposals past their seven days expire quietly: the card says so, nothing is notified. */
  #expireProposals(): void {
    const words = this.#words();
    for (const proposal of this.proposals.due(this.#clock.now())) {
      this.#answerProposal(
        proposal,
        'expired',
        [],
        words.proposalExpired(proposalSummary(proposal)),
      );
    }
  }

  // -------------------------------------------------------------- internals

  #words() {
    return agentStrings[this.#o.settings.language()];
  }

  /** The person changed the language: what the states say in words is said again. */
  languageChanged(): void {
    this.#chiefSpeaks();
    for (const agent of this.store.list()) this.status.update(agent.id);
    this.#touch();
  }

  /**
   * The chief's job and what it is told are the app's own template until the person writes
   * something else: word for word the template of another language, they follow the person's.
   */
  #chiefSpeaks(): void {
    const chief = this.store.primary();
    if (chief === null) return;
    const words = this.#words();
    const others = Object.values(agentStrings).filter((table) => table !== words);
    const role = others.some((table) => table.chiefRole === chief.role);
    const told = others.some((table) => table.chiefInstructions === chief.instructions);
    if (!role && !told) return;
    const next: Agent = {
      ...chief,
      ...(role ? { role: words.chiefRole } : {}),
      ...(told ? { instructions: words.chiefInstructions } : {}),
      updatedAt: this.#clock.now(),
    };
    this.store.save(next);
    this.#changed(next);
  }

  /** How the chief gets new agents changed: its sessions restart, so its tools say it as it is. */
  chiefCreatesChanged(): void {
    const chief = this.store.primary();
    if (chief === null) return;
    for (const thread of this.#threads(chief.id, false)) this.#restart(thread.id);
  }

  #browser(): BrowserService | null {
    try {
      const browser = this.#o.browser();
      if (browser === null) return null;
      // A lazy service proxy throws on first use when nobody provides it.
      void browser.available;
      return browser;
    } catch {
      return null;
    }
  }

  #changed(saved: Agent): void {
    // Read back: the lead is kept apart from the other fields (see AgentStore.save).
    const agent = this.store.get(saved.id) ?? saved;
    this.#o.emit('changed', agent);
    this.status.update(agent.id);
    for (const listener of [...this.#listeners]) listener({ id: agent.id, agent });
  }

  async #provider(id: string): Promise<ProviderStatus | null> {
    const known = this.#providers.get(id);
    if (known !== undefined) return known;
    try {
      for (const provider of await this.#o.sessions.providers()) {
        this.#providers.set(provider.id, provider);
      }
    } catch {}
    return this.#providers.get(id) ?? null;
  }

  /** The level an agent works at (`shared/levels.ts`), for what it is told about asking. */
  levelOf(agent: Agent): Promise<PolicyMode> {
    return this.#levelOf(agent);
  }

  /** The level an agent works at: its tool's mode that asks nothing, else its own level. */
  async #levelOf(agent: Agent): Promise<PolicyMode> {
    const controls = await this.#controlsOf(agent.providerId, agent.controls).catch(() => []);
    return levelOf(controls, agent.controls, agent.browserMode);
  }

  /** How far an agent's own tool goes without asking (`access.ts`): what it starts goes no further. */
  async accessOf(agent: Agent): Promise<number> {
    return accessRisk(await this.#controlsOf(agent.providerId, agent.controls), agent.controls);
  }

  /** The level of the turn that runs in a conversation of the agent (`steered.ts`). */
  async #levelNow(agent: Agent, threadId: string | null): Promise<PolicyMode> {
    return this.#steered.level(threadId, await this.#levelOf(agent));
  }

  async #controlsOf(
    providerId: string,
    values: Readonly<Record<string, string>>,
  ): Promise<readonly SessionControl[]> {
    try {
      return await this.#o.sessions.controls({ providerId, values });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new AgentsError(
        'agents.provider',
        `The tool ${providerId} is not available: ${reason}`,
      );
    }
  }

  #folders(folders: readonly AgentFolder[]): AgentFolder[] {
    const seen = new Set<string>();
    const result: AgentFolder[] = [];
    for (const folder of folders) {
      const path = typeof folder.path === 'string' ? folder.path.trim() : '';
      if (path === '' || !(path.startsWith('/') || /^[A-Za-z]:[\\/]/.test(path))) {
        throw new AgentsError('agents.invalid', `A folder must be an absolute path: ${path}`);
      }
      const key = path.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      result.push({
        path,
        projectId: typeof folder.projectId === 'string' ? folder.projectId : null,
      });
    }
    return result;
  }

  #threads(agentId: string, archived: boolean): readonly Thread[] {
    const threads = this.#o.sessions.threads({ scope: { kind: 'agent', agentId }, archived });
    for (const thread of threads) this.#threadAgent.set(thread.id, agentId);
    return threads;
  }

  #agentOfThread(threadId: string): string | null {
    if (this.#threadAgent.has(threadId)) return this.#threadAgent.get(threadId) ?? null;
    const thread = this.#o.sessions.thread({ id: threadId });
    const agentId = thread?.scope.kind === 'agent' ? thread.scope.agentId : null;
    if (thread !== null) this.#threadAgent.set(threadId, agentId);
    return agentId;
  }

  #requireThreadOf(agentId: string, threadId: string): string {
    if (this.#agentOfThread(threadId) !== agentId) {
      throw new AgentsError('agents.not_found', `No conversation ${threadId} of this agent`);
    }
    return threadId;
  }

  async #createThread(
    agent: Agent,
    title: string | null,
    instructions: string | null = null,
  ): Promise<Thread> {
    mkdirSync(agent.workspace, { recursive: true });
    const thread = await this.#o.sessions.createThread({
      scope: { kind: 'agent', agentId: agent.id },
      cwd: agent.workspace,
      providerId: agent.providerId,
      controls: agent.controls,
      title,
      instructions,
    });
    this.#threadAgent.set(thread.id, agent.id);
    return thread;
  }

  /** A conversation of the agent goes on with the tool and controls it has now, in place. */
  async #moveThread(
    threadId: string,
    providerId: string,
    controls: Readonly<Record<string, string>>,
  ): Promise<void> {
    const sessions = this.#o.sessions;
    if (sessions.moveThread !== undefined) {
      await sessions.moveThread({ id: threadId, providerId, controls });
      return;
    }
    await sessions.updateThread({
      id: threadId,
      title: null,
      controls,
      cwd: null,
      archived: null,
      unread: null,
    });
  }

  async #ensureMain(agent: Agent): Promise<Thread> {
    if (agent.mainThreadId !== null) {
      const thread = this.#o.sessions.thread({ id: agent.mainThreadId });
      if (thread !== null && thread.archivedAt === null) return thread;
    }
    const thread = await this.#createThread(agent, agent.name);
    const current = this.require(agent.id);
    const updated: Agent = { ...current, mainThreadId: thread.id, updatedAt: this.#clock.now() };
    this.store.save(updated);
    this.#changed(updated);
    return thread;
  }

  #archive(threadId: string, archived: boolean): Promise<Thread> {
    return this.#o.sessions.updateThread({
      id: threadId,
      title: null,
      controls: null,
      cwd: null,
      archived,
      unread: null,
    });
  }

  #conversation(
    agent: Agent,
    thread: Thread,
    routines: readonly RoutineRecord[],
  ): AgentConversation {
    return {
      thread,
      main: thread.id === agent.mainThreadId,
      routineId:
        routines.find((r) => r.threadId === thread.id)?.id ??
        (thread.archivedAt === null ? null : this.routines.routineOfRun(thread.id)),
      roomId: this.roomStore.roomOfThread(thread.id)?.roomId ?? null,
    };
  }

  #restart(threadId: string): void {
    try {
      this.#o.sessions.restartSession(threadId);
    } catch {}
  }

  /** What it was asking when the app closed waits no more (it was paused or removed). */
  async #letGo(threadId: string): Promise<void> {
    const { sessions } = this.#o;
    this.#browser()?.passLapsedPages?.(threadId);
    for (;;) {
      const lapsed = sessions.thread({ id: threadId })?.lapsed ?? null;
      if (lapsed === null || sessions.settleLapsed === undefined) return;
      const { requestId } = lapsed;
      try {
        await sessions.settleLapsed({ threadId, requestId, act: 'dismiss', answer: null });
      } catch {
        return;
      }
    }
  }

  /** The person moved the conversation on: a page asked for before the app was closed goes. */
  #personWrote(threadId: string, ops: readonly ItemOp[]): void {
    const wrote = ops.some(
      (op) => op.op === 'add' && op.item.kind === 'user' && !isUnattended(op.item.origin),
    );
    if (wrote) this.#browser()?.passLapsedPages?.(threadId);
  }

  /** Stops what an agent is doing: running turns, its tool grants, its questions. */
  async #stopAgent(agent: Agent): Promise<void> {
    for (const thread of this.#threads(agent.id, false)) {
      this.#o.tools.revoke(`thread:${thread.id}`);
      if (thread.state === 'running' || thread.state === 'waiting') {
        await this.#o.sessions.interrupt({ threadId: thread.id }).catch(() => undefined);
      }
      await this.#letGo(thread.id);
      // The next session (after a resume) is granted afresh.
      this.#restart(thread.id);
    }
    this.questions.cancelAll(agent.id);
    // What the person allowed for this work ends with it ("Always" stays).
    this.#browser()?.forgetAllowed?.(`agent:${agent.id}`);
  }

  #note(threadId: string, notice: Notice, replace: string | null = null): string | null {
    try {
      return this.#o.sessions.note(threadId, notice, replace);
    } catch {
      return null;
    }
  }

  #askInThread(threadId: string): ApprovalHandler {
    return async (request, signal) => {
      const words = this.#words();
      // A tool's arguments are labelled lines in words, never its raw input.
      const args =
        request.input === undefined
          ? null
          : argumentLines(request.input, { yes: words.yes, no: words.no }, words.argumentLabel);
      const answer = await this.#o.sessions.ask(
        threadId,
        {
          id: '',
          type: 'approval',
          title: request.title,
          detail:
            args !== null
              ? { type: 'fields', fields: args.lines, hidden: args.hidden }
              : request.detail === null
                ? null
                : { type: 'generic', input: request.detail, output: null },
          questions: [],
          choices: [
            { id: 'allow', label: words.allow, role: 'allow' },
            { id: 'deny', label: words.deny, role: 'deny', dismisses: true },
          ],
          state: 'pending',
          answeredWith: null,
        },
        signal,
      );
      return answer.choiceId === 'allow' ? 'allow' : 'deny';
    };
  }

  /** An agent conversation's approvals: one ask per thing, waiting for the person (`asks.ts`). */
  #askAsAgent(agentId: string, threadId: string): ApprovalHandler {
    return agentApprovals(
      {
        questions: this.questions,
        words: () => this.#words(),
        waitMs: () => waitOf(this.#toolOptions),
        detail: (request) => appDetail(request, this.#words()),
        allowances: this.#allowances,
        taskOf: (id) => this.#taskOf(id),
      },
      agentId,
      threadId,
    );
  }

  /** What the person allowed per task, shared with the agents it was handed to. */
  readonly #allowances = new TaskAllowances();

  /**
   * The task a conversation works on: the conversation that handed it the task it is on now
   * (followed up a short chain of hand-offs), else its own.
   */
  #taskOf(threadId: string): string {
    let current = threadId;
    for (let depth = 0; depth < 4; depth++) {
      const handed = this.delegations
        .open()
        .find(
          (delegation) => delegation.toThreadId === current && delegation.fromThreadId !== null,
        );
      if (handed?.fromThreadId == null || handed.fromThreadId === current) break;
      current = handed.fromThreadId;
    }
    return current;
  }

  async #approve(
    threadId: string | null,
    title: string,
    detail: string | null,
    signal: AbortSignal,
  ): Promise<boolean> {
    if (threadId === null) return false;
    try {
      const decision = await this.#askInThread(threadId)({ title, detail, origin: null }, signal);
      return decision === 'allow';
    } catch {
      return false;
    }
  }

  async #notify(
    agentId: string,
    threadId: string | null,
    text: string,
    urgency: 'normal' | 'high',
    about?: NotifyAbout,
  ): Promise<'sent' | 'off' | 'none'> {
    const agent = this.store.get(agentId);
    try {
      const service = this.#o.notify();
      if (service === null) return 'none';
      // A lazy service proxy throws on use when nobody provides it: inside the try.
      const title = this.#words().notifyTitle(agent?.name ?? '');
      const body = text.slice(0, 500);
      // On the chief's task, the task's card in the chief's conversation says it too.
      const chiefId = threadId === null ? null : this.chiefOfThread(threadId);
      const shown = await service.notify(
        chiefId === null
          ? { title, body, agentId, threadId, urgency, ...(about === undefined ? {} : { about }) }
          : {
              kind: urgency === 'high' ? 'needsYou' : 'info',
              title,
              body,
              target: { kind: 'agent', agentId, threadId, chiefId },
              ...(about === undefined ? {} : { about }),
            },
      );
      return shown ? 'sent' : 'off';
    } catch {
      return 'none';
    }
  }

  #remember(
    agentId: string,
    threadId: string | null,
    text: string,
    kind: MemoryKind,
  ): { memory: Memory; already: boolean } {
    const value = text.replace(/\s+/g, ' ').trim();
    if (value === '') throw new AgentsError('agents.invalid', 'There is nothing to remember');
    if (value.length > MEMORY_TEXT_LIMIT) {
      throw new AgentsError('agents.invalid', `Keep it under ${MEMORY_TEXT_LIMIT} characters`);
    }
    if (looksSecret(value)) {
      throw new AgentsError(
        'agents.secret',
        'That looks like a secret; secrets are never remembered',
      );
    }
    const same = this.memories.findSame(agentId, value);
    if (same !== null) return { memory: same, already: true };
    if (this.memories.count(agentId) >= MEMORY_COUNT_LIMIT) {
      throw new AgentsError('agents.limit', 'Memory is full; forget what is no longer true first');
    }
    const memory = this.memories.add({
      agentId,
      text: value,
      kind,
      origin: 'agent',
      threadId,
      now: this.#clock.now(),
    });
    if (threadId !== null) {
      const item = this.#note(threadId, {
        level: 'info',
        code: 'agentRemembered',
        text: this.#words().remembered(value),
        resetsAt: null,
        subject: { kind: 'memory', id: memory.id },
      });
      if (item !== null) this.memories.setNoticeItem(memory.id, item);
    }
    this.#o.emit('memoryChanged', { agentId, id: memory.id, memory });
    return { memory, already: false };
  }

  #schedule(raw: unknown) {
    try {
      return parseSchedule(raw);
    } catch (error) {
      throw new AgentsError('agents.schedule', scheduleHelp(error));
    }
  }

  #zone(raw: string | null): string {
    if (raw === null || raw === '') return systemTimeZone();
    if (!isTimeZone(raw)) throw new AgentsError('agents.schedule', `unknown time zone ${raw}`);
    return raw;
  }

  /** A schedule that never runs again is refused instead of saved silently idle. */
  #checkRuns(record: RoutineRecord): void {
    let next: number | null;
    try {
      const now = this.#clock.now();
      next = nextRun(record.schedule, record.timeZone, now, now);
    } catch (error) {
      throw new AgentsError('agents.schedule', scheduleHelp(error));
    }
    if (next === null) {
      throw new AgentsError('agents.schedule', 'This schedule has no time left to run');
    }
  }

  #requireRoutine(id: string): RoutineRecord {
    const routine = this.routines.get(id);
    if (routine === null) throw new AgentsError('agents.not_found', `No routine ${id}`);
    return routine;
  }

  #ownRoutine(agentId: string, id: string): RoutineRecord {
    const routine = this.routines.get(id);
    if (routine === null || routine.agentId !== agentId) {
      throw new AgentsError('agents.not_found', `You have no routine ${id}`);
    }
    return routine;
  }

  #routine(record: RoutineRecord): Routine {
    const agent = this.store.get(record.agentId);
    // A skipped fire says why (`holds.ts`): kept on its run, read back after a restart.
    const lastHold =
      record.lastOutcome === 'skipped'
        ? (record.lastHold ?? this.routines.runs(record.id, 1)[0]?.heldBy ?? null)
        : null;
    // A missed time is its run's: `lastRunAt` stays when it last ran.
    const missedAt =
      record.lastOutcome === 'missed'
        ? (this.routines.runs(record.id, 1)[0]?.scheduledFor ?? null)
        : null;
    return {
      ...publicRoutine(record, this.scheduler.isRunning(record.id), agent?.paused === true),
      lastHold,
      missedAt,
    };
  }

  #lifeWords() {
    return lifeStrings[this.#o.settings.language()];
  }

  /** A life checked for a schedule: a one-time routine lives until its time. */
  #life(raw: Life | null, schedule: RoutineSchedule): Life | null {
    if (schedule.kind === 'once') return { kind: 'until', at: schedule.at };
    if (raw === null) return null;
    try {
      return parseLife(raw);
    } catch (error) {
      if (error instanceof LifeError) throw new AgentsError('agents.life', error.message);
      throw error;
    }
  }

  /** Whether an `until` life's end is behind now. */
  #passed(record: RoutineRecord): boolean {
    if (record.life?.kind !== 'until' || record.schedule.kind === 'once') return false;
    return endInstant(record.life.at, record.timeZone) < this.#clock.now();
  }

  /** A routine made or given an end that has already passed is refused. */
  #checkEnd(record: RoutineRecord): void {
    if (this.#passed(record)) throw new AgentsError('agents.life', this.#lifeWords().endPassed);
  }

  /** The routine an agent names, or the one running in its conversation now. */
  #routineInCall(agentId: string, threadId: string | null, id: string | null): RoutineRecord {
    if (id !== null && id !== '') {
      const named =
        this.routines.get(id) ??
        this.routines.list(agentId).find((r) => r.name.toLowerCase() === id.trim().toLowerCase()) ??
        null;
      if (named !== null) return this.#ownRoutine(agentId, named.id);
    }
    const running = this.scheduler
      .running()
      .find((run) => run.agentId === agentId && threadId !== null && run.threadId === threadId);
    if (running !== undefined) return this.#ownRoutine(agentId, running.routineId);
    throw new AgentsError(
      'agents.not_found',
      'Name the routine (its id or name): none of yours is running in this conversation',
    );
  }

  #agentEndsRoutine(
    agentId: string,
    threadId: string | null,
    id: string | null,
    reason: string,
  ): Routine {
    const record = this.#routineInCall(agentId, threadId, id);
    if (reason.trim() === '') throw new AgentsError('agents.invalid', 'Say why it ends');
    if (record.ended !== null) return this.#routine(record);
    return this.#routine(this.lives.end(record, 'agent', reason, threadId));
  }

  #agentSetsLife(
    agentId: string,
    threadId: string | null,
    id: string | null,
    reason: string,
    life: Life,
  ): Routine {
    const record = this.#routineInCall(agentId, threadId, id);
    if (reason.trim() === '') throw new AgentsError('agents.invalid', 'Say why the routine exists');
    return this.updateRoutine(record.id, {
      name: null,
      instruction: null,
      schedule: null,
      timeZone: null,
      target: null,
      reason,
      life,
    });
  }

  /** Whether an agent's routine change must be approved, and whether it is the first ever. */
  async #mustAsk(agent: Agent, threadId: string | null): Promise<{ ask: boolean; first: boolean }> {
    const first = this.store.state(CONSENT_KEY) !== '1';
    // A level that asks nothing asks nothing here either, the first time included.
    if ((await this.#levelNow(agent, threadId)) === 'free') return { ask: false, first };
    return { ask: true, first };
  }

  /**
   * The agent pauses a routine of its own, or turns one on again. What it paused itself is its
   * to resume; what the person paused or ended, what ended on its date or what three failures
   * stopped starts again only as a new one is made: when the person says so.
   */
  async #agentPausesRoutine(
    agentId: string,
    threadId: string | null,
    id: string,
    paused: boolean,
    signal: AbortSignal,
  ): Promise<Routine> {
    const agent = this.require(agentId);
    const routine = this.#ownRoutine(agentId, id);
    // Already so. Pausing what the person paused would make it the agent's to turn on again.
    if (routine.ended === null && routine.active !== paused) return this.#routine(routine);
    if (routine.ended !== null && paused) return this.#routine(routine);
    const own = routine.ended === null && (paused || routine.pausedReason === 'agent');
    if (!own && (await this.#mustAsk(agent, threadId)).ask) {
      const title = this.#words().routineResume(agent.name, routine.name);
      const when = describeSchedule(routine.schedule, routine.timeZone);
      const detail = `${when}: ${routine.instruction}`;
      if (!(await this.#approve(threadId, title, detail, signal))) {
        throw new AgentsError('agents.denied', 'The person did not approve turning it on again');
      }
    }
    return this.setRoutineActive(id, !paused, 'agent');
  }

  async #agentCreatesRoutine(
    agentId: string,
    threadId: string | null,
    input: RoutineInput,
    signal: AbortSignal,
  ): Promise<Routine> {
    const agent = this.require(agentId);
    const schedule = this.#schedule(input.schedule);
    const timeZone = this.#zone(input.timeZone);
    // Every routine an agent makes carries why it exists and how long it runs.
    if (input.reason === undefined || input.reason === null || input.reason.trim() === '') {
      throw new AgentsError(
        'agents.invalid',
        'Give the reason: why the person wants this, in one line',
      );
    }
    if (input.life === undefined || input.life === null) {
      throw new AgentsError('agents.invalid', 'Give lasts: always, until_date or until_condition');
    }
    const draft: RoutineDraft = {
      agentId,
      name: clean(input.name, ROUTINE_NAME_LIMIT, 'The name'),
      instruction: clean(input.instruction, ROUTINE_TEXT_LIMIT, 'The instruction'),
      schedule,
      timeZone,
      target: input.conversation ?? 'main',
      reason: input.reason,
      life: input.life,
    };
    // Checked in full before the person is asked.
    const probe: RoutineRecord = {
      ...(draft as Omit<RoutineDraft, 'timeZone'>),
      timeZone,
      life: this.#life(input.life, schedule),
    } as unknown as RoutineRecord;
    this.#checkRuns(probe);
    this.#checkEnd(probe);
    const { ask, first } = await this.#mustAsk(agent, threadId);
    if (ask) {
      const words = this.#words();
      const life = probe.life;
      const detail = [
        `${describeSchedule(schedule, timeZone)}: ${draft.instruction}`,
        ...(life === null || schedule.kind === 'once'
          ? []
          : [lifeLine(life, timeZone, this.#o.settings.language())]),
        ...(first ? [words.routineFirst] : []),
      ].join('\n\n');
      const title = words.routineCreate(agent.name, draft.name);
      if (!(await this.#approve(threadId, title, detail, signal))) {
        throw new AgentsError('agents.denied', 'The person did not approve this routine');
      }
      this.store.setState(CONSENT_KEY, '1');
    }
    return this.createRoutine(draft, 'agent');
  }

  async #agentUpdatesRoutine(
    agentId: string,
    threadId: string | null,
    id: string,
    input: Partial<RoutineInput>,
    signal: AbortSignal,
  ): Promise<Routine> {
    const agent = this.require(agentId);
    const current = this.#ownRoutine(agentId, id);
    const patch: RoutinePatch = {
      name: input.name ?? null,
      instruction: input.instruction ?? null,
      schedule:
        input.schedule === undefined || input.schedule === null
          ? null
          : this.#schedule(input.schedule),
      timeZone: input.timeZone ?? null,
      target: input.conversation ?? null,
      ...(input.reason === undefined || input.reason === null ? {} : { reason: input.reason }),
      ...(input.life === undefined || input.life === null ? {} : { life: input.life }),
    };
    // Why it exists and when it ends widen nothing: they never wait for the person.
    const onlyLife =
      patch.name === null &&
      patch.instruction === null &&
      patch.schedule === null &&
      patch.timeZone === null &&
      patch.target === null;
    const { ask } = onlyLife ? { ask: false } : await this.#mustAsk(agent, threadId);
    if (ask) {
      const words = this.#words();
      const schedule = patch.schedule ?? current.schedule;
      const timeZone = this.#zone(patch.timeZone ?? current.timeZone);
      const detail = `${describeSchedule(schedule, timeZone)}: ${patch.instruction ?? current.instruction}`;
      const title = words.routineChange(agent.name, current.name);
      if (!(await this.#approve(threadId, title, detail, signal))) {
        throw new AgentsError('agents.denied', 'The person did not approve this change');
      }
    }
    return this.updateRoutine(id, patch);
  }

  async #runRoutine(
    routine: RoutineRecord,
    run: RoutineRun,
    progress: (patch: { threadId?: string; turnId?: string }) => void,
  ): Promise<RunResult> {
    const agent = this.store.get(routine.agentId);
    if (agent === null || agent.paused) {
      return {
        outcome: 'cancelled' as const,
        threadId: null,
        turnId: null,
        error: 'The agent is paused',
      };
    }
    if (routine.briefing) return this.#briefingRun(agent, routine, run, progress);
    const threadId = await this.#routineThread(agent, routine, run);
    progress({ threadId });
    const outcome = await this.#o.sessions.sendAndWait({
      threadId,
      // Each run says why the routine exists, when it ends and today's date.
      text: runText(this.routines.get(routine.id) ?? routine, this.#clock.now()),
      // The person reads the instruction alone; the note is for the model.
      origin: {
        kind: 'routine',
        routineId: routine.id,
        name: routine.name,
        said: (this.routines.get(routine.id) ?? routine).instruction,
      },
    });
    return {
      outcome: outcome.status,
      threadId,
      turnId: outcome.turnId,
      error: outcome.error,
      waits: this.#waitAfter(agent, outcome),
    };
  }

  // -------------------------------------------------------- what a tool waits for

  /** The plan usage an agent on this tool counts against: that of the account in use. */
  #limitsOf(providerId: string): ProviderLimits | null {
    const added = this.#o.accountLimits?.(providerId);
    if (added !== undefined) return added;
    return this.#o.sessions.limits().find((limits) => limits.providerId === providerId) ?? null;
  }

  /** What a turn of this agent would wait for now; `null`: its tool can take one. */
  #waitOf(agentId: string): ToolWait | null {
    const agent = this.store.get(agentId);
    return agent === null ? null : this.#waits.of(agent);
  }

  /** What an agent's work waits for after a turn that did not complete; `null`: nothing. */
  #waitAfter(agent: Agent, outcome: TurnOutcome): ToolWait | null {
    const wait = this.#waits.after(agent, outcome);
    // A sign-in that lapsed since the last look at the tool: looked at now, so the app says it
    // everywhere, and what waits goes on once the person signs in.
    if (
      outcome.waitsFor?.for === 'signIn' &&
      this.#providers.get(agent.providerId)?.state !== 'signedOut'
    ) {
      void this.#o.sessions.refreshProviders().catch(() => undefined);
    }
    return wait;
  }

  /** How the turn a watch started ended, for what the watch saw (`watches.ts`). */
  #wakeEnd(agentId: string, outcome: TurnOutcome): WakeEnd {
    const agent = this.store.get(agentId);
    if (outcome.status === 'completed') {
      if (agent !== null) this.#waits.after(agent, outcome);
      return { kind: 'told' };
    }
    if (agent === null || agent.paused) return { kind: 'again' };
    // The person stopped it, or took it off the queue: they saw it, and it is not said again.
    if (outcome.status === 'interrupted') return { kind: 'told' };
    if (outcome.status === 'cancelled' && outcome.dropped === undefined) return { kind: 'told' };
    const wait = this.#waitAfter(agent, outcome);
    if (wait !== null) return { kind: 'waits', wait };
    return outcome.status === 'cancelled'
      ? { kind: 'again' }
      : { kind: 'failed', detail: outcome.error };
  }

  /** A sign-in or a plan's limit changed: what waited for it goes on. */
  #toolsChanged(): void {
    if (this.#stopped) return;
    const states = [...this.#providers.values()]
      .map(({ id, state }) => {
        const limits = this.#limitsOf(id);
        return `${id}:${state}:${limits?.state ?? ''}:${limits?.account ?? ''}`;
      })
      .join('|');
    if (states === this.#toolStates) return;
    this.#toolStates = states;
    this.scheduler.toolsChanged();
    this.watchRunner.changed();
    for (const hear of this.#onTools) hear();
  }

  /** The account in use of a tool changed, or its usage did. */
  accountChanged(): void {
    for (const agent of this.store.list()) this.status.update(agent.id);
    this.#toolsChanged();
  }

  /**
   * Runs whose time passed with the app closed or the computer asleep: each routine says it, and
   * one line in its agent's conversation covers them all. While nothing else was said there, the
   * line is the same one, with what was missed since.
   */
  #runsMissed(missed: readonly MissedRuns[]): void {
    const words = this.#words();
    const language = this.#o.settings.language();
    const zone = systemTimeZone();
    const day = (at: number): string => dayOfYear(at, language, zone);
    const today = day(this.#clock.now());
    const when = (at: number): string =>
      words.missedAt(clockTime(at, language, zone), day(at) === today ? null : day(at));
    for (const agentId of new Set(missed.map(({ routine }) => routine.agentId))) {
      const threadId = this.store.get(agentId)?.mainThreadId ?? null;
      const thread = threadId === null ? null : this.#o.sessions.thread({ id: threadId });
      if (thread === null || thread.archivedAt !== null) continue;
      const key = `missed:${agentId}`;
      const line = parsed<MissedLine>(this.store.state(key));
      const last = this.#o.sessions.items({ threadId: thread.id, beforeSeq: null, limit: 1 }).items;
      const same = line !== null && last.at(-1)?.id === line.item;
      const runs = new Map(same ? line.runs.map((run) => [run.id, run]) : []);
      for (const { routine, at, count } of missed) {
        if (routine.agentId !== agentId) continue;
        const before = runs.get(routine.id)?.count ?? 0;
        runs.set(routine.id, { id: routine.id, name: routine.name, at, count: before + count });
      }
      const all = [...runs.values()];
      const only = all.length === 1 && all[0]?.count === 1 ? all[0] : null;
      const text =
        only !== null
          ? words.missedRun(only.name, when(only.at))
          : words.missedRuns(
              all.map((run) => words.missedItem(run.name, when(run.at), run.count)).join(' · '),
            );
      const subject = all.length === 1 ? { kind: 'routine', id: all[0]?.id ?? '' } : null;
      const item = this.#note(
        thread.id,
        { level: 'info', code: 'routinesMissed', text, resetsAt: null, subject },
        same ? line.item : null,
      );
      if (item === null) continue;
      this.store.setState(key, JSON.stringify({ item, runs: all } satisfies MissedLine));
    }
  }

  #autoPaused(routine: RoutineRecord): void {
    const agent = this.store.get(routine.agentId);
    const text = this.#words().routinePaused(routine.name);
    const threadId = routine.threadId ?? agent?.mainThreadId ?? null;
    if (threadId !== null) {
      this.#note(threadId, {
        level: 'warn',
        code: 'routinePaused',
        text,
        resetsAt: null,
        subject: { kind: 'routine', id: routine.id },
      });
    }
    void this.#notify(routine.agentId, threadId, text, 'high');
  }

  async #sendMessage(input: {
    readonly agentId: string;
    readonly threadId: string | null;
    readonly to: string;
    readonly text: string;
    readonly waitMs: number;
    readonly signal: AbortSignal;
  }): Promise<string> {
    const sender = this.require(input.agentId);
    const wanted = input.to.trim().toLowerCase();
    const target =
      this.store.list().find((a) => a.id === input.to || a.name.toLowerCase() === wanted) ?? null;
    if (target === null) {
      throw new AgentsError('agents.not_found', `There is no agent called ${input.to}`);
    }
    if (target.id === sender.id) {
      throw new AgentsError('agents.invalid', 'You cannot message yourself');
    }
    const text = clean(input.text, MESSAGE_LIMIT, 'The message');
    const now = this.#clock.now();
    const settings = this.#o.settings;
    const check = this.messages.check(
      sender.id,
      input.threadId,
      now,
      { depth: settings.depth(), perHour: settings.perHour() },
      // Tasks handed on count toward the same chain and the same hourly cap.
      this.#otherTraffic(sender.id, input.threadId, now),
    );
    let message: AgentMessage = {
      id: crypto.randomUUID(),
      fromAgentId: sender.id,
      toAgentId: target.id,
      text,
      depth: check.depth,
      threadId: null,
      state: 'delivering',
      reply: null,
      error: null,
      sentAt: now,
      repliedAt: null,
    };
    const refusal =
      check.refusal?.code === 'depth'
        ? `This is already a chain of ${check.refusal.limit} agents messaging each other; answer from what you have instead`
        : check.refusal?.code === 'rate'
          ? `You sent ${check.refusal.limit} messages to other agents in the last hour; wait before sending more`
          : target.paused
            ? `${target.name} is paused`
            : null;
    // What was sent is an event in the sender's conversation, as a task handed over is:
    // never only a step folded among the others.
    const sentNotice = (): void => {
      if (input.threadId === null) return;
      this.#note(input.threadId, {
        level: 'info',
        code: 'message',
        text: this.#words().messageSent(target.name, taskLine(text)),
        resetsAt: null,
        subject: { kind: 'message', id: message.id },
      });
    };
    if (refusal !== null) {
      message = { ...message, state: 'refused', error: refusal };
      this.messages.add(message, input.threadId);
      this.#o.emit('messageChanged', message);
      sentNotice();
      throw new AgentsError('agents.refused', refusal);
    }
    const thread = await this.#ensureMain(target);
    message = { ...message, threadId: thread.id };
    this.#steered.made(message.id, await this.#levelNow(sender, input.threadId));
    this.messages.add(message, input.threadId);
    this.#o.emit('messageChanged', message);
    sentNotice();

    const turn = this.#o.sessions.sendAndWait({
      threadId: thread.id,
      text: messageForModel(sender.name, text),
      origin: {
        kind: 'agent',
        agentId: sender.id,
        name: sender.name,
        about: { kind: 'message', id: message.id, direction: 'message' },
        said: text,
      },
    });
    let limitTimer: ReturnType<typeof setTimeout> | undefined;
    const limited = new Promise<'limit'>((resolve) => {
      limitTimer = setTimeout(() => resolve('limit'), settings.replyMinutes() * 60_000);
      limitTimer.unref?.();
    });
    const settled = Promise.race([turn, limited]).then((outcome) => {
      clearTimeout(limitTimer);
      return this.#replied(message.id, outcome, target);
    });
    let waitTimer: ReturnType<typeof setTimeout> | undefined;
    const waited = await Promise.race([
      settled.then((reply) => ({ reply })),
      new Promise<null>((resolve) => {
        waitTimer = setTimeout(() => resolve(null), input.waitMs);
        input.signal.addEventListener('abort', () => resolve(null), { once: true });
      }),
    ]);
    clearTimeout(waitTimer);
    if (waited !== null) {
      this.#inlineReplies.add(message.id);
      return waited.reply.text;
    }
    // The reply comes later, as the sender's next message.
    void settled.then((reply) => {
      if (this.#inlineReplies.delete(message.id) || reply.direction === null) return;
      const senderThread = this.messages.senderThread(message.id);
      const current = this.store.get(sender.id);
      if (senderThread === null || current === null || current.paused) return;
      void this.#o.sessions
        .send({
          threadId: senderThread,
          text: reply.text,
          attachments: [],
          whenBusy: 'queue',
          origin: {
            kind: 'agent',
            agentId: target.id,
            name: target.name,
            about: { kind: 'message', id: message.id, direction: reply.direction },
            said: reply.said,
          },
        })
        .catch(() => undefined);
    });
    return `${target.name} is still working on it. Their reply will arrive as your next message; end your turn now if you need it.`;
  }

  /**
   * How a message's turn ended: the sentence for the sender's model, and for a
   * reply delivered later its direction and what the person reads (`said`).
   * No direction: nothing goes back (the reply limit passed; a notice says it).
   */
  #replied(
    id: string,
    outcome: TurnOutcome | 'limit',
    target: Agent,
  ): {
    readonly text: string;
    readonly direction: 'reply' | 'failure' | null;
    readonly said: string | null;
  } {
    const message = this.messages.get(id);
    if (message === null) return { text: 'The message was removed.', direction: null, said: null };
    const now = this.#clock.now();
    let updated: AgentMessage;
    let reply: { text: string; direction: 'reply' | 'failure' | null; said: string | null };
    if (outcome === 'limit') {
      const minutes = this.#o.settings.replyMinutes();
      updated = { ...message, state: 'noReply', repliedAt: now };
      reply = {
        text: `${target.name} did not reply within ${minutes} minutes.`,
        direction: null,
        said: null,
      };
      const senderThread = this.messages.senderThread(id);
      if (senderThread !== null) {
        this.#note(senderThread, {
          level: 'info',
          code: 'agentNoReply',
          text: this.#words().noReply(target.name, minutes),
          resetsAt: null,
          subject: null,
        });
      }
      // The notice says it; no message goes back.
      this.#inlineReplies.add(id);
    } else if (outcome.status === 'completed') {
      updated = { ...message, state: 'replied', reply: outcome.text, repliedAt: now };
      reply = {
        text: replyForModel(target.name, outcome.text),
        direction: 'reply',
        said: outcome.text,
      };
    } else {
      const error = outcome.error ?? outcome.status;
      updated = { ...message, state: 'failed', error, repliedAt: now };
      reply = {
        text: replyFailedForModel(target.name, error),
        direction: 'failure',
        said: outcome.error,
      };
    }
    this.messages.save(updated);
    this.#o.emit('messageChanged', updated);
    return reply;
  }

  async #agentCreatesAgent(
    agentId: string,
    threadId: string | null,
    input: { name: string; role: string; instructions: string },
    signal: AbortSignal,
  ): Promise<{ id: string; name: string }> {
    const creator = this.require(agentId);
    const name = clean(input.name, NAME_LIMIT, 'The name');
    const detail = [input.role, input.instructions].filter((t) => t.trim() !== '').join('\n\n');
    // The chief of staff's own rule: its setting, its ceilings, its card (`lead.ts`).
    if (creator.primary) {
      await this.lead.make(creator, threadId, { ...input, name, tool: null, model: null });
      const made = this.#findAgent(name);
      if (made !== null) return { id: made.id, name: made.name };
      throw new AgentsError(
        'agents.proposed',
        'Proposed to the person; nothing is created until they accept',
      );
    }
    const free = (await this.#levelNow(creator, threadId)) === 'free';
    if (!free && !(await this.#approve(threadId, `${creator.name}: ${name}?`, detail, signal))) {
      throw new AgentsError('agents.denied', 'The person did not approve the new agent');
    }
    const created = await this.create(
      {
        name,
        role: input.role,
        color: null,
        faceSeed: null,
        instructions: input.instructions,
        providerId: creator.providerId,
        controls: creator.controls,
        browserMode: creator.browserMode,
        tools: creator.tools,
        folders: [],
      },
      creator,
    );
    return { id: created.id, name: created.name };
  }

  #onSessions(event: SessionsEvent): void {
    switch (event.type) {
      case 'threadChanged': {
        const scope = event.thread.scope;
        if (scope.kind !== 'agent') return;
        this.#threadAgent.set(event.thread.id, scope.agentId);
        if (this.#readThroughChief(event.thread)) return;
        if (this.#saidNothingOnNews(event.thread)) return;
        if (event.thread.state === 'idle' && event.thread.lapsed == null) {
          this.lead.lapsedGone(event.thread.id);
        }
        this.status.update(scope.agentId);
        return;
      }
      case 'threadRemoved': {
        const agentId = this.#threadAgent.get(event.threadId) ?? null;
        this.#threadAgent.delete(event.threadId);
        this.#lastTurn.delete(event.threadId);
        this.#turnNotes.forget(event.threadId);
        this.status.forgetThread(event.threadId);
        if (agentId !== null) this.#o.tools.revoke(`thread:${event.threadId}`);
        this.#o.tools.revoke(`apps:thread:${event.threadId}`);
        if (this.apps.forget(`thread:${event.threadId}`)) {
          this.#o.emit('appsChanged', this.apps.list());
        }
        if (agentId !== null) this.status.update(agentId);
        return;
      }
      case 'itemsChanged': {
        const agentId = this.#agentOfThread(event.threadId);
        if (agentId !== null && this.status.items(event.threadId, event.ops)) {
          this.status.update(agentId);
        }
        if (agentId !== null) {
          if (event.ops.some(compacts)) this.#turnNotes.forget(event.threadId);
          this.#steered.itemsChanged(event.threadId, event.ops);
          this.#writtenPast(agentId, event.threadId, event.ops);
          this.#delegationsStarted(event.threadId, event.ops);
          this.lead.itemsChanged(event.threadId, event.ops);
          this.#personWrote(event.threadId, event.ops);
          this.#roomRequestNotices(event.threadId, event.ops);
        }
        return;
      }
      case 'turnEnded': {
        this.#lastTurn.set(event.outcome.threadId, event.outcome.status);
        this.#turnNotes.turnEnded(event.outcome.threadId, this.#clock.now());
        this.questions.turnEnded(event.outcome.threadId);
        this.#turnFailed(event.outcome);
        this.lead.turnEnded(event.outcome);
        const agentId = this.#agentOfThread(event.outcome.threadId);
        const agent = agentId === null ? null : this.store.get(agentId);
        // Whoever asked for it: a turn that completed says its tool takes turns again.
        if (agent !== null && event.outcome.status === 'completed') {
          this.#waits.after(agent, event.outcome);
        }
        if (agentId !== null) this.status.update(agentId);
        return;
      }
      case 'providersChanged':
        this.#touch();
        for (const provider of event.providers) {
          const before = this.#providers.get(provider.id)?.state;
          if (before === 'signedOut' && provider.state === 'ready') {
            this.#waits.signedIn(provider.id);
          }
          this.#providers.set(provider.id, provider);
          if (provider.state !== 'signedOut') this.#signedOut.delete(provider.id);
          else if (!this.#signedOut.has(provider.id)) {
            this.#signedOut.set(provider.id, this.#clock.now());
          }
        }
        for (const agent of this.store.list()) this.status.update(agent.id);
        this.#toolsChanged();
        return;
      case 'limitsChanged':
        for (const agent of this.store.list()) this.status.update(agent.id);
        this.#toolsChanged();
        return;
    }
  }
}

/** The tool compacted the conversation: what its maker had stored of it is gone. */
const compacts = (op: ItemOp): boolean =>
  op.op !== 'append' && op.item.kind === 'notice' && op.item.notice.code === 'compacted';

/** The one line that counts a routine's skipped fires: its check-in, and the first fire it told. */
interface SkipLine {
  readonly checkIn: string;
  readonly run: string;
  readonly count: number;
  readonly at: number;
}

/** The one line that says what an agent missed: its item, and each routine with its count. */
interface MissedLine {
  readonly item: string;
  readonly runs: readonly {
    readonly id: string;
    readonly name: string;
    readonly at: number;
    readonly count: number;
  }[];
}

/** How long a routine's skipped fires are counted on one line. */
const SKIPS_TOGETHER_MS = 24 * 3_600_000;

function parsed<T>(text: string | null): T | null {
  if (text === null || text === '') return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

/** Why a watch's look failed, in the log's terms, with the app's or the system's words. */
function watchFailure(error: unknown): { reason: WatchFailure; detail: string | null } {
  const message = error instanceof Error ? error.message.slice(0, 200) : null;
  if (error instanceof WatchLookError) {
    return { reason: error.reason, detail: error.detail ?? message };
  }
  if (error instanceof SiteError) {
    if (error.reason === 'lapsed') return { reason: 'lapsed', detail: null };
    return { reason: error.reason === 'noFeed' ? 'noLister' : 'unreachable', detail: message };
  }
  if (error instanceof RemoteError) {
    return {
      reason:
        error.reason === 'lapsed'
          ? 'lapsed'
          : error.reason === 'unreachable'
            ? 'unreachable'
            : 'other',
      detail: message,
    };
  }
  if (message?.startsWith('The sign-in to ') === true) return { reason: 'lapsed', detail: null };
  return { reason: 'other', detail: message };
}
