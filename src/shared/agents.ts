/**
 * Agents: persistent, named agents the person talks to. Each keeps its own
 * workspace folder and memory across conversations, uses a browser profile of
 * its own, runs on the coding tool and model the person chose, talks to other
 * agents, asks the person when it needs them, and works on routines while the
 * app runs (the tray included).
 *
 * An agent's conversations are session threads with scope `agent` (see
 * `./sessions`): read them, their items and their requests through the
 * sessions domain. Send to an agent through `agents.send`, which refuses a
 * paused agent; everything else about a conversation is the sessions domain's.
 *
 * Control values (model, effort, access) are stored exactly as the tool names
 * them, never as a normalized "permission level". Payloads are plain JSON;
 * optional values are `null`; times are epoch milliseconds.
 */

import type { PolicyMode } from './browser';
import type { Greeting, Nudge, ReplyDraft } from './presence';
import type { Ending, Life } from './routine-life';
import type { Attachment, DrawnIds, PersonRequest, ProviderId, Thread } from './sessions';
import { choice, flag, integer, text } from './setting';
import { controlsByTool } from './tool-values';
import type {
  AddressPart,
  WatchKind,
  WatchLife,
  WatchStop,
  WatchTarget,
  WatchTest,
} from './watch-kinds';

// ------------------------------------------------------------------- agents

/** Accent names; the interface maps each to a token. */
export const AGENT_COLORS = [
  'slate',
  'red',
  'orange',
  'amber',
  'green',
  'teal',
  'blue',
  'indigo',
  'violet',
  'pink',
] as const;
export type AgentColor = (typeof AGENT_COLORS)[number];

/**
 * The app's tools an agent may be given. `browser`: its own browser profile;
 * `memory`: remember / recall / forget; `routines`: schedule its own work;
 * `agents`: list and message other agents; `apps`: connected apps the person
 * granted it. Asking and notifying the person is always on.
 */
export const AGENT_TOOLS = ['browser', 'memory', 'routines', 'agents', 'apps'] as const;
export type AgentTool = (typeof AGENT_TOOLS)[number];

/** A folder the person granted besides the workspace, passed to sessions as an additional directory. */
export interface AgentFolder {
  readonly path: string;
  /** The project it came from, when it did. */
  readonly projectId: string | null;
}

export interface Agent {
  /** Lowercase; also names the agent's browser profile (`agent:<id>`). */
  readonly id: string;
  readonly name: string;
  /** One short line: what the agent is for. */
  readonly role: string;
  readonly color: AgentColor;
  /** Seed of the agent's face. */
  readonly faceSeed: string;
  /** The person's instructions, free text. */
  readonly instructions: string;
  readonly providerId: ProviderId;
  /** Value per control id (model, effort, access…), in the tool's own words. */
  readonly controls: Readonly<Record<string, string>>;
  /**
   * The app's own level: how much the agent may do without asking (a site, an action on a
   * page, an app that sends or deletes, a routine, a new agent). Its tool's own mode that asks
   * nothing sets `free` by itself, whatever is kept here (`levelOf` in `levels.ts`).
   */
  readonly browserMode: PolicyMode;
  /**
   * Money in its browser: `ask`, every order or payment waits for the person's Allow (one
   * final action on that page); `never`, it may not place one at all; `without`, it buys
   * without a card, only while its level asks nothing. Older agents read `ask`.
   */
  readonly spending: SpendingRule;
  readonly tools: Readonly<Record<AgentTool, boolean>>;
  /** Its own folder (`<data>/agents/<id>/workspace`); its sessions run here. */
  readonly workspace: string;
  readonly folders: readonly AgentFolder[];
  /** The main conversation; `null` until the first one is created. */
  readonly mainThreadId: string | null;
  /** The agent that created this one, when one did: it never has more access than its creator. */
  readonly createdBy: string | null;
  /** A paused agent runs no routines and takes no new messages. */
  readonly paused: boolean;
  readonly pinned: boolean;
  readonly order: number;
  readonly createdAt: number;
  readonly updatedAt: number;
  /**
   * The chief of staff: the one agent that leads the others (at most one).
   * It gets the team in its instructions and the team tools; `agents.list`
   * puts it first. Set with `agents.setPrimary` or `agents.createPrimary`.
   */
  readonly primary: boolean;
  /**
   * Its sessions carry the person's own setup of the coding tool too: their plugins, tool servers,
   * hooks and global notes. Off unless the person turns it on (a tool with the `ownSetup`
   * capability; any other always loads what it finds).
   */
  readonly personSetup?: boolean;
}

/**
 * Whether an agent may spend money in its browser: asked every time, never, or without
 * asking (only where its level asks nothing else either: `spendingAt` in `levels.ts`).
 */
export const SPENDING_RULES = ['ask', 'never', 'without'] as const;
export type SpendingRule = (typeof SPENDING_RULES)[number];

/** A new agent. `null` picks the safe default: the tool's careful controls, `guided`, every tool on. */
export interface AgentDraft {
  readonly name: string;
  readonly role: string;
  readonly color: AgentColor | null;
  readonly faceSeed: string | null;
  readonly instructions: string;
  readonly providerId: ProviderId;
  /** Only the controls to set; the rest take the tool's careful default. */
  readonly controls: Readonly<Record<string, string>>;
  readonly browserMode: PolicyMode | null;
  readonly tools: Readonly<Partial<Record<AgentTool, boolean>>> | null;
  readonly folders: readonly AgentFolder[];
}

/** A change to an agent: `null` keeps a field as it is. */
export interface AgentPatch {
  readonly name: string | null;
  readonly role: string | null;
  readonly color: AgentColor | null;
  readonly faceSeed: string | null;
  readonly instructions: string | null;
  /**
   * Another tool starts a new main conversation on it (conversations stay on
   * the tool they began with), opened with the brief of the one before;
   * memory and files are kept.
   */
  readonly providerId: ProviderId | null;
  readonly controls: Readonly<Record<string, string>> | null;
  readonly browserMode: PolicyMode | null;
  readonly tools: Readonly<Partial<Record<AgentTool, boolean>>> | null;
  readonly folders: readonly AgentFolder[] | null;
  readonly pinned: boolean | null;
  /** Leave out (or `null`) to keep it. */
  readonly spending?: SpendingRule | null;
  /** Leave out (or `null`) to keep it. */
  readonly personSetup?: boolean | null;
}

// -------------------------------------------------------------------- state

export type AgentState =
  | 'idle'
  | 'working'
  | 'waiting'
  | 'doneUnread'
  | 'failed'
  | 'paused'
  | 'limited';

/** What a working agent is doing: a tool call's category, or writing / thinking. */
export type ActivityKind =
  | 'command'
  | 'edit'
  | 'read'
  | 'search'
  | 'fetch'
  | 'browser'
  | 'agent'
  | 'todo'
  | 'other'
  | 'writing'
  | 'thinking';

/** One of an agent's abilities on its current tool, with the reason when it is missing. */
export interface AgentAbility {
  /** An app tool, or `instructions` (its identity and memory reach the tool) or `person` (ask, notify). */
  readonly id: AgentTool | 'instructions' | 'person';
  readonly available: boolean;
  /** Why it is missing, for the person (the tool's own reason when it gave one). */
  readonly reason: string | null;
}

/**
 * What the interface shows about an agent, published as `agents.statusChanged`.
 * One state at a time, by priority: paused, waiting, working, limited,
 * failed, doneUnread, idle.
 */
export interface AgentStatus {
  readonly agentId: string;
  readonly state: AgentState;
  /** `working`: the target of the current action in a few words (a path, a site, a command). */
  readonly activity: string | null;
  readonly activityKind: ActivityKind | null;
  /**
   * `waiting`: what the person is asked for. `answer`: a question, the agent's own or its
   * tool's. `review`: something to allow or deny.
   */
  readonly waitingFor: 'answer' | 'review' | 'takeOver' | null;
  /**
   * `waiting` since before the app was closed: what it asked came back, its turn did not. Nothing
   * runs until the person answers, has it asked again or hands the page back. Absent otherwise.
   */
  readonly lapsed?: true;
  /** The conversation the state is about. */
  readonly threadId: string | null;
  /** `waiting` on an open question (answer it with `agents.answerQuestion`). */
  readonly questionId: string | null;
  /** `waiting` for a take-over: the tab the agent asked the person to take. */
  readonly tabId: string | null;
  /**
   * Its last turn failed. Also true behind `paused` and `limited`, which stand in front of
   * a failure without hiding it: the roster says both.
   */
  readonly failed: boolean;
  /** What went wrong on that turn, in the tool's or the app's words. */
  readonly error: string | null;
  /** `limited`: when the tool's plan limit resets, when known. */
  readonly resetsAt: number | null;
  /** A page of the agent's browser is open. */
  readonly browserInUse: boolean;
  /** How many of its conversations are running a turn. */
  readonly running: number;
  readonly abilities: readonly AgentAbility[];
}

/** A conversation of an agent: a session thread, marked when it is the main one. */
export interface AgentConversation {
  readonly thread: Thread;
  readonly main: boolean;
  /** The routine that runs in it, when it is a routine's own conversation. */
  readonly routineId: string | null;
  /** The room it answers in, when it is the agent's conversation for a room. */
  readonly roomId: string | null;
}

// ------------------------------------------------------------------- memory

export const MEMORY_KINDS = ['fact', 'preference', 'lesson'] as const;
export type MemoryKind = (typeof MEMORY_KINDS)[number];

export interface Memory {
  readonly id: string;
  readonly agentId: string;
  readonly text: string;
  readonly kind: MemoryKind;
  /** Who wrote it: the agent (with `remember`) or the person. */
  readonly origin: 'agent' | 'person';
  readonly createdAt: number;
  readonly updatedAt: number;
  /** Last time `recall` returned it. */
  readonly lastUsedAt: number | null;
  /** The conversation it was remembered in. */
  readonly threadId: string | null;
}

// ----------------------------------------------------------------- routines

/** 0 is Sunday. */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

/**
 * When a routine runs, in its time zone. Times are local `HH:mm`, dates local
 * `YYYY-MM-DDTHH:mm`. A local time that a daylight-saving change skips runs as
 * much later as the change; one that happens twice runs the first time.
 */
export type RoutineSchedule =
  | { readonly kind: 'once'; readonly at: string }
  | {
      /**
       * Every N minutes or hours. Without allowed hours (`from`/`to` null) it
       * counts from when the routine was set; with them it starts at `from`
       * each allowed day and stops at `to` (inclusive; `to` before `from` runs
       * past midnight). `days: null` allows every day.
       */
      readonly kind: 'interval';
      readonly every: number;
      readonly unit: 'minutes' | 'hours';
      readonly from: string | null;
      readonly to: string | null;
      readonly days: readonly Weekday[] | null;
    }
  | { readonly kind: 'daily'; readonly time: string }
  | { readonly kind: 'weekly'; readonly days: readonly Weekday[]; readonly time: string }
  /** `day` 1–31; in a shorter month it runs on the month's last day. */
  | { readonly kind: 'monthly'; readonly day: number; readonly time: string }
  /** Five fields (minute hour day month weekday), names allowed, or `@daily` and friends. */
  | { readonly kind: 'cron'; readonly expression: string };

export type RunOutcome =
  | 'completed'
  | 'failed'
  | 'interrupted'
  | 'cancelled'
  /** Its time passed while the app was not running or the computer slept. */
  | 'missed'
  /** Its time came while the previous run still ran. */
  | 'skipped'
  /** Its tool was at its plan's limit or signed out: it runs again, once, when that is over. */
  | 'postponed';

/**
 * What an agent's tool makes its work wait for: its plan's limit, or the person signing in.
 * `until`: when it is over, if the tool said.
 */
export interface ToolWait {
  readonly for: 'limit' | 'signIn';
  readonly until: number | null;
}

/**
 * Where a routine runs: the agent's main conversation, one of its own that goes on, or a new one
 * for each run (the cheapest: no run carries what the ones before it said).
 */
export const ROUTINE_TARGETS = ['main', 'own', 'each'] as const;
export type RoutineTarget = (typeof ROUTINE_TARGETS)[number];

export interface Routine {
  readonly id: string;
  readonly agentId: string;
  readonly name: string;
  /** What the agent is told each time. */
  readonly instruction: string;
  readonly schedule: RoutineSchedule;
  /** IANA time zone, e.g. `Europe/Madrid`. */
  readonly timeZone: string;
  readonly target: RoutineTarget;
  /** Its own conversation, once created (`own`), or its last run's (`each`). */
  readonly threadId: string | null;
  readonly active: boolean;
  /**
   * Why it is not active: the person paused it, three failures in a row,
   * the agent paused it, or a one-time routine that already ran.
   */
  readonly pausedReason: 'person' | 'failures' | 'agent' | 'finished' | null;
  readonly createdBy: 'person' | 'agent';
  /** `null` when nothing is scheduled (inactive, finished, or the agent is paused). */
  readonly nextRunAt: number | null;
  readonly lastRunAt: number | null;
  readonly lastOutcome: RunOutcome | null;
  /** `lastOutcome` is `skipped`: what held that fire back (the fire's own time is `lastRunAt`). */
  readonly lastHold?: RunHold | null;
  /** `lastOutcome` is `missed`: the last time that passed with the app closed or asleep. */
  readonly missedAt?: number | null;
  /** A run of it waits for its tool: it runs once, by itself, when that is over. */
  readonly waits?: ToolWait | null;
  /** Failures in a row; three pause the routine. */
  readonly failures: number;
  readonly running: boolean;
  /** The chief of staff's daily briefing: each run reads the team's digest first. */
  readonly briefing: boolean;
  readonly createdAt: number;
  readonly updatedAt: number;
  /**
   * Why it exists, in the person's terms. `null` for a routine made before
   * routines had a reason: its agent records one on its next run.
   */
  readonly reason?: string | null;
  /**
   * How long it runs (see `./routine-life`). `null`: not decided yet (it runs
   * as it always did until its agent records it).
   */
  readonly life?: Life | null;
  /** It ended: kept, not running, out of what is due, with how and why. */
  readonly ended?: Ending | null;
}

export interface RoutineDraft {
  readonly agentId: string;
  readonly name: string;
  readonly instruction: string;
  readonly schedule: RoutineSchedule;
  /** `null`: this computer's time zone. */
  readonly timeZone: string | null;
  readonly target: RoutineTarget;
  /** Why it exists; left out by older callers. */
  readonly reason?: string | null;
  /**
   * How long it runs. `null`: always. Left out: not decided yet, and its agent records it on
   * the next run (a one-time routine always lives until its time).
   */
  readonly life?: Life | null;
}

/** A change to a routine: `null` keeps a field as it is. */
export interface RoutinePatch {
  readonly name: string | null;
  readonly instruction: string | null;
  readonly schedule: RoutineSchedule | null;
  readonly timeZone: string | null;
  readonly target: RoutineTarget | null;
  /** Left out (or `null`) to keep it. */
  readonly reason?: string | null;
  readonly life?: Life | null;
}

export interface RoutineRun {
  readonly id: string;
  readonly routineId: string;
  readonly agentId: string;
  /** Where it ran; with `turnId`, the link to the turn. */
  readonly threadId: string | null;
  readonly turnId: string | null;
  /** The time it was due. */
  readonly scheduledFor: number;
  readonly startedAt: number | null;
  readonly endedAt: number | null;
  readonly outcome: RunOutcome | 'running';
  /** Ran late, once, for times missed while the app was closed or asleep. */
  readonly catchUp: boolean;
  /** `missed`: how many times passed. */
  readonly missedCount: number;
  readonly error: string | null;
  /** A briefing run that found nothing new and nothing waiting: no turn was spent. */
  readonly nothingNew: boolean;
  /** The agent told or asked the person something during the run. Absent on older rows. */
  readonly news?: boolean;
  /**
   * `skipped`: what held that fire back (the earlier run, still running or still waiting
   * for the person) and when that run was due. Absent on older rows.
   */
  readonly heldBy?: RunHold | null;
}

/** What held a routine's fire back: its earlier run, still running or still waiting for the person. */
export interface RunHold {
  readonly reason: 'running' | 'waiting';
  /** When the run that held it was due. */
  readonly since: number;
}

// ----------------------------------------------------------------- schedule

/** One routine's times on one day of the schedule (capped: `count` is how many there are). */
export interface ScheduleSlot {
  readonly routineId: string;
  readonly times: readonly number[];
  readonly count: number;
}

/** A day of the schedule, from this computer's local midnight. */
export interface ScheduleDay {
  readonly start: number;
  readonly slots: readonly ScheduleSlot[];
}

/**
 * Everything set to happen across all agents for a range of days, in one
 * answer: each day's times per routine, every routine (ended ones too, while
 * they are kept), their last runs (newest first) and the runs going on now.
 */
export interface ScheduleView {
  readonly now: number;
  /** This computer's time zone, which the days are cut in. */
  readonly timeZone: string;
  readonly days: readonly ScheduleDay[];
  readonly routines: readonly Routine[];
  readonly runs: Readonly<Record<string, readonly RoutineRun[]>>;
  readonly running: readonly RoutineRun[];
}

/**
 * What the person wrote in the schedule's one field, as the app read it: what
 * to do, when (a schedule and its first runs) and how long; or what it could
 * not read (`missing`: the part to add; `unread`: words it did not place;
 * `invalid`: a time or date it read that cannot be used).
 */
export type ScheduleReading =
  | {
      readonly ok: true;
      /** A short name made from what to do. */
      readonly name: string;
      readonly instruction: string;
      readonly schedule: RoutineSchedule;
      readonly life: Life;
      readonly timeZone: string;
      /** The first runs, up to three. */
      readonly next: readonly number[];
    }
  | {
      readonly ok: false;
      readonly missing: 'when' | 'what' | null;
      readonly unread: string | null;
      readonly invalid: string | null;
    };

/**
 * Routines run only while the app runs (the tray counts): say so plainly with
 * this. Answered by the running host, so `runningSince` is always set.
 */
export interface SchedulerStatus {
  readonly runningSince: number;
  readonly nextRun: {
    readonly routineId: string;
    readonly agentId: string;
    readonly at: number;
  } | null;
  readonly activeRoutines: number;
  /** The `agents.catchUpMissed` setting: one late run for times missed while closed or asleep. */
  readonly catchUp: boolean;
  /** The person accepted that routines use their plan on a timer. */
  readonly consented: boolean;
}

// ------------------------------------------------------ questions, messages

/**
 * A question an agent asked with `ask`. While the asking call waits it is a
 * request in the conversation (answer it with `sessions.answer`). If the call
 * ends first (a tool's own call timeout), the question stays open as a notice
 * whose subject is `{ kind: 'question', id }`; answer it with
 * `agents.answerQuestion` and the answer goes to the agent as its next message.
 */
export interface AgentQuestion {
  readonly id: string;
  readonly agentId: string;
  readonly threadId: string;
  readonly text: string;
  /** Choices the agent offered, in its order; empty for a free answer. */
  readonly options: readonly string[];
  readonly allowText: boolean;
  readonly state: 'waiting' | 'open' | 'answered' | 'cancelled';
  /** For an approval: the id of the choice taken (`allow`, `allowForSite`, `deny`). */
  readonly answer: string | null;
  readonly askedAt: number;
  readonly answeredAt: number | null;
  /**
   * `approval`: leave the agent asked for (open a site, place an order), drawn as the request
   * card it was (`request`) and answered with `agents.answerAsk`. Older rows and the `ask`
   * tool's questions read `question`.
   */
  readonly kind?: 'question' | 'approval';
  /** An approval's card as it was shown: title, detail and choices, in order. */
  readonly request?: PersonRequest | null;
  /** What the person wrote with a denial ("say what to do instead"). */
  readonly note?: string | null;
  /**
   * Who or what answered: `person`; the id of the agent that answered a plain question for the
   * person (the chief of staff, for an agent working on its task); `test` for a test hook.
   * Absent or `null` when it is not answered, or was answered before this was kept (the person
   * then). Approvals are never answered by an agent. Read it with {@link answeringAgent}.
   */
  readonly answeredBy?: string | null;
}

/** The agent that answered a question for the person, or null when no agent did. */
export function answeringAgent(
  question: Pick<AgentQuestion, 'answeredBy'> | undefined,
): string | null {
  const by = question?.answeredBy ?? null;
  return by === null || by === 'person' || by === 'test' || by === 'tool' ? null : by;
}

/** A message one agent sent another with `send_message`. */
export interface AgentMessage {
  readonly id: string;
  readonly fromAgentId: string;
  readonly toAgentId: string;
  readonly text: string;
  /** 1 for a message an agent sent on its own; one more for each agent in the chain before it. */
  readonly depth: number;
  /** The receiver's conversation it was delivered to. */
  readonly threadId: string | null;
  readonly state: 'delivering' | 'replied' | 'noReply' | 'refused' | 'failed';
  readonly reply: string | null;
  /** Why it was refused or failed. */
  readonly error: string | null;
  readonly sentAt: number;
  readonly repliedAt: number | null;
}

// ------------------------------------------------------------ connected apps

/**
 * Where a connector the app does not list came from: the public registry of
 * tool servers. `publisher` is what the registry checked of whoever put it
 * there: their domain, or their account on GitHub (`github.com/…`).
 */
export interface ConnectorOrigin {
  /** Its name in the registry (`com.example/server`). */
  readonly name: string;
  readonly publisher: string;
  /**
   * The service itself runs it: the words searched name the publisher's own
   * checked domain and the server is under it. `false`: someone else's, whose
   * word that a tool only reads is not believed.
   */
  readonly service: boolean;
}

/** A connector a search of the public registry found, as the person reads it. */
export interface FoundConnector {
  /** Its name in the registry: what connecting it names. */
  readonly id: string;
  readonly title: string;
  /** Its publisher's own line about it. */
  readonly line: string;
  readonly publisher: string;
  readonly service: boolean;
  /** The host its server answers at. */
  readonly host: string;
  /** Its server takes only a key. */
  readonly key: boolean;
}

/** How the app reaches a connected app's tool server. Secret values never travel back. */
export type AppTransport =
  | {
      readonly kind: 'http';
      readonly url: string;
      /** Names of the headers sent; their values are kept in the OS-protected store. */
      readonly headerNames: readonly string[];
    }
  | {
      readonly kind: 'command';
      readonly command: string;
      readonly args: readonly string[];
      readonly cwd: string | null;
      /** Names of the environment values set; their values are kept in the OS-protected store. */
      readonly envNames: readonly string[];
    }
  | {
      /**
       * A service's own tool server, reached with the person's own sign-in to
       * that service. The host is the client: the sign-in stays in the
       * OS-protected store and sessions reach the server through the tool hub.
       */
      readonly kind: 'account';
      readonly url: string;
      /** The listed service it came from (`APP_CATALOG`), `null` for an address the person typed. */
      readonly service: string | null;
      /**
       * The client ID of the person's own app, registered with a service that
       * lets in only apps registered with it (`CatalogApp.ownApp`). Absent:
       * the app registers itself. The app's secret, when it has one, is kept
       * only in the OS-protected store, with the sign-in.
       */
      readonly clientId?: string;
      /** Its server answers anyone: there was nothing to sign in to, and nothing is kept for it. */
      readonly open?: true;
      /** Found in the public registry, and by whom it was put there. */
      readonly from?: ConnectorOrigin;
    }
  | {
      /**
       * A site the person signed in to themselves, in one agent's own browser
       * ("signed in on the agent's computer"). The sign-in lives only in that
       * agent's browser storage; the app never sees, fills or keeps it. The
       * agent uses the site in its browser, as the person could there.
       */
      readonly kind: 'site';
      /** The agent whose browser holds the sign-in. */
      readonly agentId: string;
      /** The listed service (`APP_CATALOG`), `null` for any other site. */
      readonly service: string | null;
      /** The site's own page: where the agent goes to use it. */
      readonly url: string;
      /** Where the person signs in (Sign in again opens it). */
      readonly signIn: string;
      /** Sites and cookie domains whose storage Sign out clears, for that agent only. */
      readonly origins: readonly string[];
      readonly domains: readonly string[];
    }
  | {
      /**
       * A service's own tool server reached with a key the person made there
       * and pasted. The key stays in the OS-protected store, is never shown
       * again, and only the host sends it: sessions reach the server through
       * the tool hub, as for an `account`.
       */
      readonly kind: 'key';
      readonly url: string;
      /** The listed service it came from (`APP_CATALOG`), `null` for an address the person typed. */
      readonly service: string | null;
      /** The header the key travels in, and what comes before it there (`Bearer `). */
      readonly header: string;
      readonly prefix: string;
      /**
       * A store reached through the app's own connector (`CatalogApp.store`,
       * `url` the store's own address): the client ID of the person's app for
       * that store, whose secret is then the key, traded for a token that
       * lasts a day. Absent: the key is the store's access token itself.
       */
      readonly clientId?: string;
      /**
       * A mailbox reached through the app's own mail connector
       * (`CatalogApp.mail`, `url` its IMAP server): the address it signs in
       * as. The key is the app password the person made for it.
       */
      readonly account?: string;
      /** Found in the public registry, and by whom it was put there. */
      readonly from?: ConnectorOrigin;
    };

/**
 * Why connecting with a key did not work, for an interface to word: the
 * service said no to the key (`refused`), nothing answered (`unreachable`),
 * not in time (`timeout`), it answered with an error status (`status`, the
 * number in `detail`), it answered something that is not a tool server
 * (`protocol`), or the key could not be stored safely (`storage`).
 */
export type AppKeyFailure =
  | 'refused'
  | 'unreachable'
  | 'timeout'
  | 'status'
  | 'protocol'
  | 'storage';

/**
 * Why connecting a store did not work, for an interface to word with one
 * action: no store answers at that address (`noStore`), the store refused
 * the access token (`refused`), the service knows no app with that client
 * ID (`unknownClient`) or refused its secret (`wrongSecret`), the app and
 * the store are not in the same organization (`otherOrg`), the app is not
 * installed on the store (`notInstalled`), the app may use none of what the
 * agents would (`noScope`), the service asked to slow down (`busy`), or
 * as for a key (`unreachable`, `timeout`, `status`, `storage`).
 */
export type AppStoreFailure =
  | 'noStore'
  | 'refused'
  | 'unknownClient'
  | 'wrongSecret'
  | 'otherOrg'
  | 'notInstalled'
  | 'noScope'
  | 'busy'
  | 'unreachable'
  | 'timeout'
  | 'status'
  | 'storage';

/**
 * Why connecting a mailbox did not work, for an interface to word in one
 * line: the service did not take the address and app password (`refused`),
 * it wants an app password and was given the account's own password
 * (`appPassword`), IMAP is off for the account (`imapOff`), it wants the
 * person to sign in on its website first (`webLogin`), it has too many
 * connections open for the account (`busy`), the address is not one
 * (`address`), or as for a key (`unreachable`, `timeout`, `storage`).
 */
export type AppMailFailure =
  | 'refused'
  | 'appPassword'
  | 'imapOff'
  | 'webLogin'
  | 'busy'
  | 'address'
  | 'unreachable'
  | 'timeout'
  | 'storage';

/** How connecting a mailbox ended: the app, or why it did not connect (nothing new is kept then). */
export interface AppMailResult {
  readonly app: ConnectedApp | null;
  readonly failed: AppMailFailure | null;
}

/** How connecting a store ended: the app, or why it did not connect (nothing new is kept then). */
export interface AppStoreResult {
  readonly app: ConnectedApp | null;
  readonly failed: AppStoreFailure | null;
  /** The service's own words or the status, a detail only (never the secret). */
  readonly detail: string | null;
}

/** How connecting with a key ended: the app, or why it did not connect (nothing is kept then). */
export interface AppKeyResult {
  readonly app: ConnectedApp | null;
  readonly failed: AppKeyFailure | null;
  /** The server's or the system's own words, a detail only (never the key). */
  readonly detail: string | null;
}

/**
 * Where the sign-in of an app that signs in stands: its page is open in the
 * person's browser (`signingIn`), it works (`connected`), the service stopped
 * taking it (`lapsed`: sign in again), or it did not finish (`failed`). For a
 * site signed in to on an agent's computer, `signingIn` means the page is
 * open there in the person's hands, and `lapsed` that it is signed out.
 */
export type AppSignState = 'signingIn' | 'connected' | 'lapsed' | 'failed';

/**
 * Why a sign-in did not finish or lapsed, for an interface to word:
 * the person said no on the service's page (`denied`), nobody finished it in
 * time (`timeout`), the person stopped it (`cancelled`), the server asks for no
 * sign-in (`noSignIn`), the service lets no new app register itself
 * (`unsupported`), something did not answer (`unreachable`), the service
 * refused or answered something the app cannot trust (`refused`), the sign-in
 * could not be stored (`storage`), the service no longer takes it (`expired`),
 * or the person signed out of a site on an agent's computer (`signedOut`).
 */
export type AppSignReason =
  | 'denied'
  | 'timeout'
  | 'cancelled'
  | 'noSignIn'
  | 'unsupported'
  | 'unreachable'
  | 'refused'
  | 'storage'
  | 'expired'
  | 'signedOut'
  /** The person's own app: the service does not know its client ID. */
  | 'unknownClient'
  /** The person's own app: the service refused its secret. */
  | 'wrongSecret'
  /** The person's own app: its return address is not the one this app uses. */
  | 'redirectMismatch'
  /** The person's own app: the fixed port its return address names is taken on this computer. */
  | 'portBusy';

export interface AppSignIn {
  readonly state: AppSignState;
  readonly reason: AppSignReason | null;
  /** The service's or the system's own words, a detail only (never a token). */
  readonly detail: string | null;
  readonly at: number;
  /** Every host the app talks to for this service, from its own discovery documents. */
  readonly hosts: readonly string[];
  /** A site signing in on an agent's computer: the page the person signs in on. */
  readonly tabId?: string | null;
}

/** A sign-in on an agent's computer that started: the app and the page in the person's hands. */
export interface SiteSignInStart {
  readonly app: ConnectedApp;
  readonly tabId: string;
}

export type AppGrant =
  | { readonly kind: 'agent'; readonly agentId: string }
  | { readonly kind: 'thread'; readonly threadId: string };

/**
 * Why a test failed, for an interface to word in its own language: the address did not
 * answer, the server answered with a status that is not success (`error` holds the number),
 * nothing answered in time, the command did not start, or it stopped before it answered.
 */
export type AppTestReason = 'unreachable' | 'status' | 'timeout' | 'notStarted' | 'stopped';

export interface AppTest {
  readonly ok: boolean;
  /** Tool names the server offered. */
  readonly tools: readonly string[];
  /** The failure as the engine or the system worded it: a detail, never the whole message. */
  readonly error: string | null;
  /** Absent on a test stored before reasons existed, and for a failure with no known cause. */
  readonly reason?: AppTestReason | null;
  readonly at: number;
  readonly ms: number;
}

export interface ConnectedApp {
  readonly id: string;
  readonly name: string;
  readonly transport: AppTransport;
  /**
   * Who may use it. An agent has every app unless the person turned it off
   * for that agent; a Code thread has only the apps granted to it.
   */
  readonly grants: readonly AppGrant[];
  readonly lastTest: AppTest | null;
  /** The sign-in of an `account` app; absent for the others. */
  readonly signIn?: AppSignIn | null;
  readonly createdAt: number;
  readonly updatedAt: number;
}

// ------------------------------------------------------------------ watches

/**
 * An agent watching something: a connected app (a mail account, or one of an
 * app's read tools), a part of a page in its own browser, or an address read
 * without a browser (`./watch-kinds`). The app looks on its own every
 * `everySeconds`, spends no turn while its test is false, and wakes the agent
 * with what changed, under `instruction`. Every watch knows why it exists
 * (`reason`) and when it ends (`life`); an ended watch is kept, with how and
 * why (`ended`), and can be started again.
 */
export interface Watch {
  readonly id: string;
  readonly agentId: string;
  /** What it follows (`app` for every watch made before the other kinds). */
  readonly kind: WatchKind;
  /** What the person and the agent call it: the app's name for a mail watch. */
  readonly name: string;
  /** The connected app it reads (`app` only). */
  readonly appId: string | null;
  /** `null`: what arrives in `appId` (a mail watch). */
  readonly target: WatchTarget | null;
  readonly test: WatchTest;
  readonly instruction: string;
  readonly everySeconds: number;
  /** `everySeconds` in whole minutes, rounded up (older readers). */
  readonly everyMinutes: number;
  /** Local `HH:mm` hours in which it neither looks nor wakes; what arrives is told after. */
  readonly quiet: { readonly from: string; readonly to: string } | null;
  /**
   * At most this many wakes in any hour; what arrives beyond waits for the next.
   * `null`: no limit (the default), every change is told.
   */
  readonly perHour: number | null;
  /** Its wakes may send, delete, move and act without asking first (off by default). */
  readonly actsFreely: boolean;
  readonly active: boolean;
  readonly lastLookAt: number | null;
  /** When what it reads last changed (or its test was last true). */
  readonly changedAt: number | null;
  /** What it read last, short, as the page or the app gave it (`null` for a mail watch). */
  readonly reading: string | null;
  /** Why it exists, in the person's terms; `null` for a watch made before watches had one. */
  readonly reason: string | null;
  /** How long it runs; `null` for a watch made before: it runs until it is stopped. */
  readonly life: WatchLife | null;
  /** It ended: kept, not looking, with how and why. */
  readonly ended: Ending | null;
  /** It stopped looking on its own after a few failed looks, and said so once. */
  readonly stopped: WatchStop | null;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface WatchDraft {
  readonly agentId: string;
  /** Left out: `app`. */
  readonly kind?: WatchKind;
  /** Left out: the app's name, or the page's or the address's site. */
  readonly name?: string | null;
  /** The connected app (`app` only). */
  readonly appId?: string | null;
  /** Left out for a mail watch; required for a page or an address. */
  readonly target?: WatchTarget | null;
  readonly test?: WatchTest | null;
  readonly instruction: string;
  /** Left out: `everyMinutes`, else the kind's own default. */
  readonly everySeconds?: number;
  readonly everyMinutes?: number;
  readonly quiet?: { readonly from: string; readonly to: string } | null;
  /** Left out or `null`: no limit. */
  readonly perHour?: number | null;
  readonly actsFreely?: boolean;
  readonly reason?: string | null;
  /** Left out or `null`: until it is stopped. */
  readonly life?: WatchLife | null;
}

export interface WatchPatch {
  readonly name?: string;
  readonly instruction?: string;
  readonly test?: WatchTest;
  readonly everySeconds?: number;
  readonly everyMinutes?: number;
  readonly quiet?: { readonly from: string; readonly to: string } | null;
  /** `null`: no limit. */
  readonly perHour?: number | null;
  readonly actsFreely?: boolean;
  readonly reason?: string | null;
  readonly life?: WatchLife | null;
  /** An address watch's address. */
  readonly url?: string;
}

/**
 * What one look found and did: the first look only learns what is already
 * there (`first`); `nothingNew`; `woke` the agent; saw a change it holds for
 * now (`held`: the last wake is still running or waiting for the person, or
 * came a few seconds ago, in the same burst); did not wake because of the limit
 * (`ceiling`: what it found waits for the next hour); did not look in quiet
 * hours (`quiet`) or while the agent is paused (`paused`); the look failed
 * (`failed`, `reason`); the watch stopped looking after failed looks
 * (`stopped`, `reason`) or ended (`ended`). Looks in a row that ended the same
 * way are one entry (`looks`, from `at` to `until`).
 */
export type WatchOutcome =
  | 'first'
  | 'nothingNew'
  | 'woke'
  | 'held'
  | 'ceiling'
  | 'quiet'
  | 'paused'
  | 'failed'
  | 'stopped'
  | 'ended';

/** Why a look failed, for an interface to word. */
export type WatchFailure =
  /** The look saw a change and the turn that told it failed: it is told again. */
  | 'turn'
  | 'lapsed'
  | 'noLister'
  | 'unreachable'
  | 'appGone'
  | 'signedOut'
  | 'blocked'
  | 'gone'
  | 'other';

export interface WatchLook {
  readonly id: number;
  readonly watchId: string;
  readonly at: number;
  readonly until: number;
  readonly looks: number;
  /** New items seen (for `woke`, what the agent was given). */
  readonly found: number;
  readonly outcome: WatchOutcome;
  readonly reason: WatchFailure | null;
  /**
   * For `woke` and `held`, what changed in one line ("1 – 0 → 2 – 0"); for a
   * failure, the system's or the app's own words, a detail only.
   */
  readonly detail: string | null;
  /** The conversation a wake went to. */
  readonly threadId: string | null;
  /**
   * For `held`: what held the change back: the last wake still running or waiting for the
   * person, it came less than a minute ago (`window`), or the agent's tool is at its plan's
   * limit (`limit`) or signed out (`signIn`).
   */
  readonly held?: 'running' | 'waiting' | 'window' | 'limit' | 'signIn' | null;
}

/** A new connected app, with its secret values (stored encrypted, never returned). */
export type AppTransportDraft =
  | {
      readonly kind: 'http';
      readonly url: string;
      readonly headers: Readonly<Record<string, string>>;
    }
  | {
      readonly kind: 'command';
      readonly command: string;
      readonly args: readonly string[];
      readonly cwd: string | null;
      readonly env: Readonly<Record<string, string>>;
    };

/** What a coding tool has configured on its own, read through its own listing command. */
export interface ToolAppsListing {
  readonly providerId: ProviderId;
  /** The command that was run, for the person to recognize. */
  readonly command: string | null;
  /** The tool's own output, bounded. */
  readonly output: string | null;
  /** Why there is no listing: the tool has no such command, it is not installed, it failed. */
  readonly unavailable: string | null;
}

// ----------------------------------------------------------- chief of staff

/** `agents.createPrimary`: the chief of staff from the app's template. */
export interface CreatePrimary {
  readonly providerId: ProviderId;
  /** Model and effort in the tool's own words; access stays at the tool's careful option. */
  readonly controls: Readonly<Record<string, string>>;
  readonly name: string | null;
  /**
   * Turns the daily briefing on with it, when the person chose to (a routine
   * spends their plan on a timer, so it is never on by default).
   */
  readonly briefing?: BriefingTime | null;
}

/** When the daily briefing runs: a time of day (`HH:MM`) in a time zone (`null`: the computer's). */
export interface BriefingTime {
  readonly time: string;
  readonly timeZone: string | null;
}

/** A waiting item as a briefing names it: `tag` (`1`, `2`…) is how the chief cites it in its text. */
export interface BriefingItem extends AttentionItem {
  readonly tag: string;
}

/**
 * One briefing of the chief of staff. `nothingNew`: nothing happened and
 * nothing waited, so no turn was spent (one quiet marker in its
 * conversation); `writing`: its turn runs; `done`; `failed`.
 */
export interface Briefing {
  readonly id: string;
  readonly agentId: string;
  /** The routine run that made it; `null` for one asked for with `briefNow`. */
  readonly routineId: string | null;
  readonly runId: string | null;
  readonly threadId: string | null;
  readonly turnId: string | null;
  /** The notice in the chief's conversation that marks it (subject `{ kind: 'briefing', id }`). */
  readonly itemId: string | null;
  /** The period its facts cover. */
  readonly since: number;
  readonly until: number;
  readonly state: 'nothingNew' | 'writing' | 'done' | 'failed';
  /** What needed the person when it was made, each with where to jump to. */
  readonly needsYou: readonly BriefingItem[];
  readonly error: string | null;
  readonly createdAt: number;
  readonly endedAt: number | null;
}

/**
 * Where a delegation stands: `sent` (waiting in the specialist's queue),
 * `working` (its turn runs), `replied`, `failed` (the turn failed or was
 * stopped), `refused` (the specialist was paused or at its plan limit),
 * `done` (replied, and the chief's turn that read the answer ended without
 * following it up). Waiting on the person is the specialist's status, not a
 * state of the task; a follow-up is a delegation whose `parentId` names the task.
 */
export type DelegationState = 'sent' | 'working' | 'replied' | 'failed' | 'refused' | 'done';

/**
 * Why a task was not taken (`refused`) or did not finish (`failed`), for an
 * interface to word in its own language:
 *
 *   refused  `paused` (the specialist is paused), `limited` (at its plan limit;
 *            `resetsAt` says until when), `capacity` (it already has as many
 *            open tasks from this assigner as the setting allows), `duplicate`
 *            (the same task is open with another agent), `chain` (too long a
 *            chain of agents handing work on), `rate` (too many tasks and
 *            messages this hour), `unknownAgent` (no agent has that name),
 *            `self` (the assigner named itself);
 *   failed   `stopped` (its turn was stopped), `cancelled` (taken off the queue
 *            before it started), `failed` (the turn failed: `toolError` has the
 *            tool's words when it gave some), `appStopped` (Complot closed
 *            before the answer came).
 */
/**
 * What answer_question says when what an agent waits on is an approval: the chief passes it to
 * the person and never gives it. The conversation reads a call that came back with it as that.
 */
export const APPROVAL_PASSED = "Approvals are the person's alone";

export const DELEGATION_REASONS = [
  'paused',
  'limited',
  'capacity',
  'duplicate',
  'chain',
  'rate',
  'unknownAgent',
  'self',
  'stopped',
  'cancelled',
  'failed',
  'appStopped',
  /** It waited behind a turn that failed or was stopped, and never started. */
  'notStarted',
] as const;
export type DelegationReason = (typeof DELEGATION_REASONS)[number];

/**
 * A task the chief of staff handed to another agent with `assign`. Both
 * conversations carry a notice for it with the subject
 * `{ kind: 'delegation', id }` (render it as a centred event); the items
 * below are those notices, so the interface can jump to either side. A task
 * that was not taken is kept too, `refused` with its reason, and only the
 * assigning conversation carries its notice.
 */
export interface Delegation {
  readonly id: string;
  /** The agent that assigned it (the chief, or the chief it was when it assigned). */
  readonly fromAgentId: string;
  /** Empty when no agent has the name the assigner gave (`reason: 'unknownAgent'`). */
  readonly toAgentId: string;
  /** The specialist's name when it was assigned, or the name the assigner gave. */
  readonly toName: string;
  readonly task: string;
  readonly state: DelegationState;
  /** The assigning conversation and the notice there. */
  readonly fromThreadId: string | null;
  readonly fromItemId: string | null;
  /** The specialist's conversation that took the task, the notice there, and the turn that worked on it. */
  readonly toThreadId: string | null;
  readonly toItemId: string | null;
  readonly toTurnId: string | null;
  /** The specialist's answer (its last text), delivered to the assigner as its next message. */
  readonly reply: string | null;
  /** Why it failed or was refused, as a code (see `DelegationReason`); `null` while it is open or once replied. */
  readonly reason: DelegationReason | null;
  /** Why it failed or was refused, in the sentence written for the assigning agent. Not for the person. */
  readonly error: string | null;
  /** `reason: 'failed'`: the coding tool's own words for the failure, when it gave some. */
  readonly toolError: string | null;
  /** `refused` at a plan limit: when the limit resets, when known. */
  readonly resetsAt: number | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly endedAt: number | null;
  /**
   * A follow-up: the task it continues (always the first of the chain), in the same
   * conversation of the same agent. Absent or `null` for a task handed out fresh.
   */
  readonly parentId?: string | null;
  /**
   * A task of one of the chief's plans (`goals.ts`): the plan follows it and says how it stands,
   * so the assigning conversation has no notice of it and its end wakes nobody. Absent: no.
   */
  readonly plan?: boolean;
}

/** An agent as a proposal describes it; accepting creates it exactly so. */
export interface ProposedAgent {
  readonly name: string;
  readonly role: string;
  readonly instructions: string;
}

/** A routine as a proposal describes it, for the agent that suggested it. */
export interface ProposedRoutine {
  readonly name: string;
  /** What the agent is told each time. */
  readonly instruction: string;
  readonly schedule: RoutineSchedule;
  readonly timeZone: string;
  /** Where it would run; left out: the main conversation. */
  readonly target?: RoutineTarget;
}

/**
 * Something an agent offers and the person decides: a routine (any agent,
 * `suggest_routine`), one new agent or a team of up to five (the chief,
 * `propose_agent` / `propose_team`). It shows in the proposing conversation
 * as a notice with the subject `{ kind: 'proposal', id }` (render it as a
 * card). Nothing is created until it is accepted; an open one expires
 * quietly after seven days.
 */
export interface Proposal {
  readonly id: string;
  /** The agent that proposed it (and, for a routine, the agent it is for). */
  readonly agentId: string;
  readonly kind: 'routine' | 'agent' | 'team';
  /** `kind: 'routine'`. */
  readonly routine: ProposedRoutine | null;
  /** `kind: 'agent'` (one) or `'team'` (two to five), in the proposed order. */
  readonly agents: readonly ProposedAgent[];
  readonly state: 'open' | 'accepted' | 'dismissed' | 'expired';
  readonly threadId: string | null;
  /** The notice in that conversation. */
  readonly itemId: string | null;
  /** What accepting created: the routine's id, or the new agents' ids. */
  readonly created: readonly string[];
  readonly createdAt: number;
  readonly answeredAt: number | null;
  readonly expiresAt: number;
}

/**
 * Kinds of things that wait for the person: an agent's `question`; an
 * `approval` (any request waiting in a conversation); a `takeOver` (a page an
 * agent asked the person to take); an open `proposal`; a routine paused after
 * three failures (`routinePaused`); a coding tool that is signed out while
 * agents need it (`signedOut`); what a plan that ended leaves for the person
 * to answer or do (`decide`); a thread of Code an agent started whose work is
 * done and not home (`ready`; `threadId` is that thread).
 */
export const ATTENTION_KINDS = [
  'question',
  'approval',
  'takeOver',
  'proposal',
  'routinePaused',
  'signedOut',
  'decide',
  'ready',
  /** An agent's last turn failed: it stands until it is tried again, or the chief hands it on. */
  'failed',
] as const;
export type AttentionKind = (typeof ATTENTION_KINDS)[number];

/** One thing that waits for the person, with where to jump to act on it. */
export interface AttentionItem {
  /** Stable while it waits: `<kind>:<subjectId>`. */
  readonly key: string;
  readonly kind: AttentionKind;
  readonly agentId: string;
  /** The conversation it lives in, when it has one. */
  readonly threadId: string | null;
  /** The item there to scroll to (the request, the question's or the proposal's notice). */
  readonly itemId: string | null;
  /** The thing's own id: question, request, tab, proposal, routine, or the tool's provider id. */
  readonly subjectId: string;
  readonly since: number;
  /** One line, in the person's language (the agent's question as it asked it). */
  readonly text: string;
}

/** Everything that waits for the person, oldest first, and how many of each kind. */
export interface AttentionList {
  readonly items: readonly AttentionItem[];
  readonly counts: Readonly<Record<AttentionKind, number>>;
}

/**
 * Why the engine checked in with the person in the chief's conversation:
 * something waited for them past the setting's minutes (`waiting`), a
 * specialist's turn failed (`failed`) or hit its plan limit (`limited`), a
 * tool agents need is signed out (`signedOut`), a routine's time came while
 * its previous run still ran (`skipped`).
 */
export type CheckInCause = 'waiting' | 'failed' | 'limited' | 'signedOut' | 'skipped';

/** One fact of a check-in, with where to jump to. */
export interface CheckInFact {
  readonly cause: CheckInCause;
  readonly agentId: string;
  readonly threadId: string | null;
  readonly itemId: string | null;
  /** The thing's own id: the attention item's subject, the turn, the run, the provider. */
  readonly subjectId: string;
  readonly since: number;
  /** One line, in the person's language. */
  readonly text: string;
}

/**
 * A notice the engine wrote in the chief's conversation without spending a
 * turn (subject `{ kind: 'checkIn', id }`). Facts found together share one.
 */
export interface CheckIn {
  readonly id: string;
  /** The chief it was written to. */
  readonly agentId: string;
  readonly threadId: string;
  readonly itemId: string;
  readonly facts: readonly CheckInFact[];
  readonly createdAt: number;
}

// -------------------------------------------------------------------- rooms

/** A room has this many members, at least and at most. */
export const ROOM_MEMBERS = { min: 2, max: 6 } as const;

/** Several agents the person talks to at once. */
export interface Room {
  readonly id: string;
  readonly name: string;
  /** Agent ids, in the order the person gave them. */
  readonly memberIds: readonly string[];
  /**
   * Who answers a message that mentions no one: the chief of staff when it
   * is a member, otherwise the member the person picked (the first by default).
   */
  readonly hostId: string;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface RoomDraft {
  readonly name: string;
  readonly memberIds: readonly string[];
  readonly hostId: string | null;
}

export interface RoomPatch {
  readonly name: string | null;
  readonly memberIds: readonly string[] | null;
  readonly hostId: string | null;
}

/**
 * Why the engine wrote a notice in a room, about one member: `paused`
 * (skipped), `limited` (at its plan limit), `request` (it waits for the
 * person in its own conversation: the notice points there), `failed` (its
 * turn failed).
 */
export type RoomNoticeCode = 'paused' | 'limited' | 'request' | 'failed' | 'stopped';

/** One message in a room: the person's, an agent's answer, or the engine's notice about a member. */
export interface RoomMessage {
  readonly id: string;
  readonly roomId: string;
  /** Order in the room, from 1. */
  readonly seq: number;
  readonly kind: 'message' | 'notice';
  /** The agent who wrote it or whom the notice is about; `null`: the person. */
  readonly agentId: string | null;
  /** Its name when it was written. */
  readonly name: string | null;
  readonly text: string;
  /** The agents it addressed (by mention, reply or host; an agent mentions with the `mention` tool); a paused or limited one is skipped with a notice. */
  readonly mentions: readonly string[];
  readonly replyTo: string | null;
  /** The member's own conversation for this room, and the item there (a request) or its turn. */
  readonly threadId: string | null;
  readonly itemId: string | null;
  readonly turnId: string | null;
  readonly code: RoomNoticeCode | null;
  /** A `limited` notice: when the member's plan limit resets, when known. */
  readonly resetsAt: number | null;
  readonly at: number;
  /** What the person attached to their message (pictures, files); absent when nothing was. */
  readonly attachments?: readonly Attachment[];
}

// ----------------------------------------------------------------- contract

export interface AgentsDomain {
  methods: {
    /**
     * The person has a task of the chief's that failed done after all: by the same agent, in the
     * same conversation (`to: null`), or by another. The chief hears its answer as any other.
     */
    taskAgain: { params: { readonly id: string; readonly to: string | null }; result: void };
    list: { params: undefined; result: readonly Agent[] };
    get: { params: { readonly id: string }; result: Agent | null };
    create: { params: AgentDraft; result: Agent };
    update: { params: { readonly id: string; readonly patch: AgentPatch }; result: Agent };
    /** The new order of every agent, by id. */
    reorder: { params: { readonly ids: readonly string[] }; result: readonly Agent[] };
    /** Copies an agent's settings and instructions (no memories, no files, no routines). */
    duplicate: { params: { readonly id: string }; result: Agent };
    /**
     * Deletes an agent and its conversations, memories and routines. Its
     * workspace folder is kept or moved to the recycle bin; its browser
     * profile is closed, and with `clearBrowser` its logins and site data are
     * erased.
     */
    remove: {
      params: {
        readonly id: string;
        readonly workspace: 'keep' | 'trash';
        readonly clearBrowser: boolean;
      };
      result: void;
    };
    /** Stops its routines and refuses new messages; running turns are stopped. */
    pause: { params: { readonly id: string }; result: Agent };
    resume: { params: { readonly id: string }; result: Agent };
    /** A file's content (JSON). Memories, routines and workspace files only when asked. */
    exportAgent: {
      params: {
        readonly id: string;
        readonly memories: boolean;
        readonly routines: boolean;
        readonly files: boolean;
      };
      result: { readonly fileName: string; readonly content: string };
    };
    /** A new agent from an exported file, always with careful access and at most `guided` browsing. */
    importAgent: { params: { readonly content: string }; result: Agent };

    statuses: { params: undefined; result: readonly AgentStatus[] };

    conversations: {
      params: { readonly agentId: string; readonly archived: boolean };
      result: readonly AgentConversation[];
    };
    /**
     * A side conversation, or with `main` a new main conversation (the old one
     * is archived; memory and files stay).
     */
    newConversation: {
      params: { readonly agentId: string; readonly title: string | null; readonly main: boolean };
      result: AgentConversation;
    };
    archiveConversation: {
      params: { readonly threadId: string; readonly archived: boolean };
      result: AgentConversation;
    };
    /** Sends the person's message to an agent; `threadId: null` is its main conversation. */
    send: {
      params: {
        readonly agentId: string;
        readonly threadId: string | null;
        readonly text: string;
        readonly whenBusy: 'auto' | 'queue' | 'steer';
        /**
         * Pictures and files the person attached, as `sessions.send` takes them: the agent's
         * tool gets them its own way. Absent: none.
         */
        readonly attachments?: readonly Attachment[];
        /** The window drew it as it was sent (`sessions.send` says what these ids are for). */
        readonly drawn?: DrawnIds;
      };
      result: {
        readonly threadId: string;
        readonly turnId: string | null;
        readonly queuedId: string | null;
      };
    };
    /** The composed instructions its next session would get, for the person to read. */
    instructions: { params: { readonly agentId: string }; result: { readonly text: string } };

    /** Newest first; with `query`, the best matches first. */
    memories: {
      params: {
        readonly agentId: string;
        readonly query: string | null;
        readonly limit: number;
        readonly offset: number;
      };
      result: { readonly memories: readonly Memory[]; readonly total: number };
    };
    addMemory: {
      params: { readonly agentId: string; readonly text: string; readonly kind: MemoryKind };
      result: Memory;
    };
    updateMemory: {
      params: {
        readonly id: string;
        readonly text: string | null;
        readonly kind: MemoryKind | null;
      };
      result: Memory;
    };
    removeMemory: { params: { readonly id: string }; result: void };
    /** Undoes a `remember`: the fact is removed and its notice says so. */
    undoRemember: { params: { readonly id: string }; result: void };

    questions: {
      params: { readonly agentId: string | null };
      result: readonly AgentQuestion[];
    };
    question: { params: { readonly id: string }; result: AgentQuestion | null };
    /** Answers an open question: a picked option's label, or typed text. */
    answerQuestion: {
      /** `via`: how the person gave it, a press or a key (for the host log's audit line). */
      params: { readonly id: string; readonly answer: string; readonly via?: 'press' | 'key' };
      result: AgentQuestion;
    };
    dismissQuestion: { params: { readonly id: string }; result: AgentQuestion };
    /**
     * Answers an open approval with one of its choices; `note` (with a denial) is what the
     * person wrote instead. The agent hears it as its next message and goes on.
     */
    answerAsk: {
      params: {
        readonly id: string;
        readonly choiceId: string;
        readonly note: string | null;
        readonly via?: 'press' | 'key';
      };
      result: AgentQuestion;
    };
    messages: {
      params: { readonly agentId: string; readonly limit: number };
      result: readonly AgentMessage[];
    };

    routines: { params: { readonly agentId: string | null }; result: readonly Routine[] };
    createRoutine: { params: RoutineDraft; result: Routine };
    updateRoutine: {
      params: { readonly id: string; readonly patch: RoutinePatch };
      result: Routine;
    };
    removeRoutine: { params: { readonly id: string }; result: void };
    setRoutineActive: {
      params: { readonly id: string; readonly active: boolean };
      result: Routine;
    };
    /** Runs a routine now, outside its schedule (refused while it runs). */
    runRoutine: { params: { readonly id: string }; result: RoutineRun };
    runs: {
      params: { readonly routineId: string; readonly limit: number };
      result: readonly RoutineRun[];
    };
    /**
     * The person ends a routine: it is kept, marked ended, and leaves what is
     * due. Start it again with `setRoutineActive`.
     */
    endRoutine: {
      params: { readonly id: string; readonly reason: string | null };
      result: Routine;
    };
    /**
     * The answer to "Keep it?", asked once about a temporary routine that outlived its sense, or
     * to "Keep watching?" about a watch until something happens that saw no change for days.
     */
    answerLife: {
      params: {
        readonly kind: 'routine' | 'watch';
        readonly id: string;
        readonly noticeId: string;
        readonly answer: 'keep' | 'end';
      };
      result: Routine | Watch;
    };
    /** Everything set to happen across all agents, from `from` (a local midnight) for `days` days. */
    schedule: {
      params: { readonly from: number; readonly days: number };
      result: ScheduleView;
    };
    /** Reads what the person wrote in the schedule's field ("every weekday at 9, …"). */
    readSchedule: {
      params: { readonly text: string; readonly language: 'en' | 'es' | null };
      result: ScheduleReading;
    };
    /** The next run times of a schedule, for a form to show while it is edited. */
    previewSchedule: {
      params: {
        readonly schedule: RoutineSchedule;
        readonly timeZone: string | null;
        readonly count: number;
        /**
         * The routine being edited: while its schedule is the one it has, its times are its own
         * (every two hours counts from when it was set, not from when the form is opened).
         */
        readonly routineId?: string | null;
      };
      result: { readonly times: readonly number[]; readonly timeZone: string };
    };
    scheduler: { params: undefined; result: SchedulerStatus };

    apps: { params: undefined; result: readonly ConnectedApp[] };
    addApp: {
      params: { readonly name: string; readonly transport: AppTransportDraft };
      result: ConnectedApp;
    };
    /** `transport: null` keeps the connection; a new one replaces every secret value. */
    updateApp: {
      params: {
        readonly id: string;
        readonly name: string | null;
        readonly transport: AppTransportDraft | null;
      };
      result: ConnectedApp;
    };
    removeApp: { params: { readonly id: string }; result: void };
    /** Connects, lists the server's tools, disconnects. */
    testApp: { params: { readonly id: string }; result: AppTest };
    grantApp: {
      params: { readonly id: string; readonly grant: AppGrant; readonly granted: boolean };
      result: ConnectedApp;
    };
    /** What a coding tool already has configured on its own (read-only). */
    toolApps: { params: { readonly providerId: ProviderId }; result: ToolAppsListing };
    /**
     * Adds a listed service (`APP_CATALOG`) and opens its own sign-in page in
     * the system browser. Returns at once (`signingIn`); how it ends arrives
     * as `appsChanged`.
     */
    connectApp: { params: { readonly service: string }; result: ConnectedApp };
    /**
     * Adds a listed service through the person's own app, registered with the
     * service (`CatalogApp.ownApp`): its client ID and, where the service
     * gives one, its secret. Opens the service's sign-in as `connectApp`
     * does; the secret is sealed with the sign-in once it worked, and is
     * never sent back. A service already connected this way takes the new
     * client in place of the old one.
     */
    connectOwnApp: {
      params: {
        readonly service: string;
        readonly clientId: string;
        readonly secret: string | null;
      };
      result: ConnectedApp;
    };
    /** Signs an app in again (lapsed or failed), the same way. */
    reconnectApp: { params: { readonly id: string }; result: ConnectedApp };
    /** Stops a sign-in that waits for the browser. */
    cancelSignIn: { params: { readonly id: string }; result: ConnectedApp };
    /**
     * Connects with a key the person pasted: a listed service (`service`), a
     * server by its address (`name` + `url`, sent as a bearer key), or a new
     * key for an app connected so before (`id`). The server is asked for its
     * tools first; when that fails nothing is kept and the reason comes back.
     */
    connectAppKey: {
      params:
        | { readonly service: string; readonly key: string }
        | { readonly name: string; readonly url: string; readonly key: string }
        | { readonly id: string; readonly key: string };
      result: AppKeyResult;
    };
    /**
     * Searches the public registry of tool servers for connectors the app does
     * not list. Only the words are sent. `failed`: the registry did not answer.
     */
    findConnectors: {
      params: { readonly words: string };
      result: { readonly found: readonly FoundConnector[]; readonly failed: boolean };
    };
    /**
     * Connects a connector `findConnectors` just showed, by its id: its server's own
     * sign-in opens, or `key` is tried first. `confirmed`: the person said yes to a
     * publisher that is not the service itself.
     */
    connectFound: {
      params: {
        readonly id: string;
        readonly key: string | null;
        readonly confirmed: boolean;
      };
      result: AppKeyResult;
    };
    /**
     * Connects a store through the app's own connector (`CatalogApp.store`):
     * its address and what the service gave the person, the client ID and
     * secret of their app for that store, or an access token. A listed
     * service (`service`) or a store connected before (`id`). The store is
     * asked first; when that fails nothing new is kept and the reason comes
     * back.
     */
    connectStore: {
      params: ({ readonly service: string } | { readonly id: string }) & {
        readonly store: string;
      } & ({ readonly clientId: string; readonly secret: string } | { readonly token: string });
      result: AppStoreResult;
    };
    /**
     * Connects a mailbox through the app's own mail connector
     * (`CatalogApp.mail`): the address and the app password the person
     * typed. A listed service (`service`) or a mailbox connected before
     * (`id`). The service is signed in to once first; when that fails
     * nothing new is kept and the reason comes back. The password is sealed
     * and never returned.
     */
    connectMail: {
      params: ({ readonly service: string } | { readonly id: string }) & {
        readonly address: string;
        readonly password: string;
      };
      result: AppMailResult;
    };
    /**
     * Adds a tool server at an address the person typed that has its own
     * sign-in, and opens that sign-in, as `connectApp` does for a listed one.
     */
    connectAddress: {
      params: { readonly name: string; readonly url: string };
      result: ConnectedApp;
    };
    /**
     * Opens an agent's computer at a listed service's sign-in page, in the
     * person's hands (`agentId` + `service`), or at an app's again (`id`).
     * The person signs in there themselves; how it ends arrives as
     * `appsChanged`.
     */
    signInSite: {
      params: { readonly agentId: string; readonly service: string } | { readonly id: string };
      result: SiteSignInStart;
    };
    /**
     * The person hands back a page they were asked to sign in on, saying
     * whether they did (a listed service decides from its page instead).
     */
    finishSiteSignIn: {
      params: { readonly tabId: string; readonly signedIn: boolean };
      result: ConnectedApp | null;
    };
    /** Signs a site out of its agent's browser: that site's storage, for that agent only. */
    signOutSite: { params: { readonly id: string }; result: ConnectedApp };

    watches: { params: { readonly agentId: string | null }; result: readonly Watch[] };
    createWatch: { params: WatchDraft; result: Watch };
    updateWatch: { params: { readonly id: string; readonly patch: WatchPatch }; result: Watch };
    removeWatch: { params: { readonly id: string }; result: void };
    setWatchActive: { params: { readonly id: string; readonly active: boolean }; result: Watch };
    /** The latest looks, newest first. */
    watchLooks: {
      params: { readonly watchId: string; readonly limit: number };
      result: readonly WatchLook[];
    };
    /**
     * Opens what a page or an address watch reads in its agent's browser, in the person's
     * hands (to sign in again after the watch stopped because the site signed out).
     */
    openWatchPage: { params: { readonly id: string }; result: { readonly tabId: string } };
    /**
     * The system is going to sleep or woke (main's power events): watches look at nothing while
     * asleep and once each on waking. Main only.
     */
    power: { params: { readonly state: 'suspend' | 'resume' }; result: void };
    /**
     * Reads an address once, as the agent's watch would, for the form: all of it first, then
     * each part it can follow with what it holds now. Fails with why it could not be read.
     */
    readAddress: {
      params: { readonly agentId: string; readonly url: string };
      result: readonly AddressPart[];
    };

    // ------------------------------------------------------ chief of staff
    /**
     * Makes an agent the chief of staff (`null`: no agent leads). The role,
     * the team tools and the daily briefing move to it; delegations the
     * previous chief opened stay its own and still deliver. Returns the new
     * chief, or `null`.
     */
    setPrimary: { params: { readonly id: string | null }; result: Agent | null };
    /**
     * Creates the chief of staff from the app's template (name, role and
     * instructions in the person's language, the team tools on, careful
     * access) and makes it the one that leads. `name: null` keeps the
     * template's name.
     */
    createPrimary: { params: CreatePrimary; result: Agent };
    /** Open delegations first, then the most recent (at most 100); with an agent, those it gave or took. */
    delegations: { params: { readonly agentId: string | null }; result: readonly Delegation[] };
    /** Open proposals first, then the most recent (at most 100); with an agent, those it made. */
    proposals: { params: { readonly agentId: string | null }; result: readonly Proposal[] };
    /**
     * Creates what an open proposal describes, exactly. `picks`: for a team,
     * the indexes of the members to create (the person may untick some);
     * `null` creates every one.
     */
    acceptProposal: {
      params: { readonly id: string; readonly picks: readonly number[] | null };
      result: Proposal;
    };
    dismissProposal: { params: { readonly id: string }; result: Proposal };
    /**
     * Turns the chief's daily briefing on at a time of day, or moves it
     * (one per chief). The person's explicit act: never called for them.
     */
    briefingPreset: { params: BriefingTime; result: Routine };
    /**
     * Briefs now: the digest first; with nothing new and nothing waiting no
     * turn is spent. Returns at once (a briefing already being written is
     * returned instead of a second one).
     */
    briefNow: { params: undefined; result: Briefing };
    /** The latest briefings, newest first. */
    briefings: { params: { readonly limit: number | null }; result: readonly Briefing[] };
    /** Everything that waits for the person across every agent (also `attentionChanged`). */
    attention: { params: undefined; result: AttentionList };
    /** The latest check-ins, newest first. */
    checkIns: { params: { readonly limit: number | null }; result: readonly CheckIn[] };
    rooms: { params: undefined; result: readonly Room[] };
    createRoom: { params: RoomDraft; result: Room };
    updateRoom: { params: { readonly id: string; readonly patch: RoomPatch }; result: Room };
    /** Deletes the room and its messages; each member's conversation for it stays. */
    removeRoom: { params: { readonly id: string }; result: void };
    /** The latest messages, oldest first; `before`: a `seq`, for older pages. */
    roomMessages: {
      params: {
        readonly roomId: string;
        readonly limit: number | null;
        readonly before?: number | null;
      };
      result: { readonly messages: readonly RoomMessage[]; readonly hasMore: boolean };
    };
    /**
     * Posts the person's message. `mentions`: agent ids, or `everyone`; with
     * none, a reply (`replyTo`) wakes the agent it answers, otherwise the host
     * answers. Each woken member spends its own plan: `woken` says how many.
     */
    postToRoom: {
      params: {
        readonly roomId: string;
        readonly text: string;
        readonly mentions: readonly string[];
        readonly replyTo?: string | null;
        /** What the person attached: each woken member's tool takes it its own way. */
        readonly attachments?: readonly Attachment[];
      };
      result: { readonly message: RoomMessage; readonly woken: number };
    };
    /**
     * The app's first message to a new agent, in the person's language: it
     * introduces itself and asks what it needs to know. Marked as the app's
     * (origin `greeting`), so a conversation draws it as where the agent starts.
     */
    greet: {
      params: { readonly agentId: string };
      result: { readonly threadId: string; readonly turnId: string | null };
    };
    /** The times the chief spoke first, newest first (also `greetingChanged`). */
    greetings: { params: { readonly limit: number | null }; result: readonly Greeting[] };
    /** Replies the agents prepared for mails, newest first (also `draftChanged`). */
    drafts: { params: { readonly limit: number | null }; result: readonly ReplyDraft[] };
    /** The person changes a prepared reply before sending it. */
    editDraft: {
      params: {
        readonly id: string;
        readonly to: string;
        readonly subject: string;
        readonly body: string;
      };
      result: ReplyDraft;
    };
    /** The person's press: sends the prepared reply through that app's own tool. */
    sendDraft: { params: { readonly id: string }; result: ReplyDraft };
    /** The small cards under greetings, newest first (also `nudgeChanged`). */
    nudges: { params: { readonly limit: number | null }; result: readonly Nudge[] };
    /** `accept`: Open it, or the offer's own action; `later`: Not now, remembered. */
    answerNudge: {
      params: { readonly id: string; readonly answer: 'accept' | 'later' };
      result: Nudge;
    };
    /**
     * Test hook (`COMPLOT_TEST_PRESENCE`, never packaged): moves the clock the chief greets by
     * forward by `shiftMs`, then counts the person as active, so a scripted run sees a new day
     * or a return after hours without waiting for one.
     */
    /**
     * Scripted runs only (`COMPLOT_TEST_PRESENCE`): time moves on by `shiftMs` and the person
     * is active again; with `prepare`, the chief first prepares that reply in its conversation,
     * as its own tool would.
     */
    presenceTest: {
      params: {
        readonly shiftMs: number;
        readonly prepare?: {
          readonly app: string;
          readonly to: string;
          readonly subject: string;
          readonly body: string;
          readonly about: string | null;
          /** Where a fact it states comes from, as the agent would say it. */
          readonly source?: string | null;
        };
      };
      /** What the chief decided (`greet:first`, `hold:typing`, `quiet:notAway` …) and how long gathering took. */
      result: { readonly decision: string; readonly gatherMs: number };
    };
  };
  events: {
    changed: Agent;
    removed: { readonly id: string };
    statusChanged: AgentStatus;
    memoryChanged: {
      readonly agentId: string;
      readonly id: string;
      readonly memory: Memory | null;
    };
    questionChanged: AgentQuestion;
    messageChanged: AgentMessage;
    routineChanged: Routine;
    routineRemoved: { readonly id: string; readonly agentId: string };
    runChanged: RoutineRun;
    schedulerChanged: SchedulerStatus;
    appsChanged: readonly ConnectedApp[];
    watchChanged: Watch;
    watchRemoved: { readonly id: string; readonly agentId: string };
    watchLook: WatchLook;
    delegationChanged: Delegation;
    proposalChanged: Proposal;
    briefingChanged: Briefing;
    /** The attention list changed (never on a timer: from the engine's own events). */
    attentionChanged: AttentionList;
    checkInAdded: CheckIn;
    roomChanged: Room;
    roomRemoved: { readonly id: string };
    roomMessage: RoomMessage;
    greetingChanged: Greeting;
    draftChanged: ReplyDraft;
    nudgeChanged: Nudge;
  };
}

// ----------------------------------------------------------------- settings

export const agentsSettings = {
  /** The tool an agent the person makes starts with; empty: the one of the last agent made. */
  newProvider: text('', 64),
  /** What the person chose for new agents in each tool's controls; a tool with none uses its own. */
  newControls: controlsByTool,
  /** How much a new agent does without asking. The level that asks nothing is given to one agent. */
  newLevel: choice(['ask', 'guided'], 'guided'),
  /** After the app was closed or the computer slept: run each missed routine once, late. */
  catchUpMissed: flag(false),
  /** How long a chain of agents messaging agents may get. */
  messageDepth: integer(3, { min: 1, max: 8 }),
  /** Messages one agent may send other agents in an hour. */
  messagesPerHour: integer(20, { min: 1, max: 500 }),
  /** How long a sender waits for another agent's reply, in minutes. */
  replyMinutes: integer(10, { min: 1, max: 240 }),
  /** Characters of remembered facts placed in a session's instructions. */
  memoryBudget: integer(4000, { min: 0, max: 20_000 }),
  /** Tasks the chief of staff may have open with one agent at a time. */
  delegationsPerAgent: integer(3, { min: 1, max: 10 }),
  /** The engine checks in with the person in the chief's conversation (no turn is spent). */
  checkIns: flag(true),
  /** How long something waits for the person before a check-in, in minutes. */
  checkInMinutes: integer(20, { min: 5, max: 1440 }),
  /**
   * How the chief of staff gets a new agent: it creates it itself (`itself`), or it proposes
   * it and the person accepts a card (`ask`). Where the chief's permission asks nothing, it
   * creates without asking whatever this says.
   */
  chiefCreates: choice(['itself', 'ask'], 'itself'),
  /** New agents the chief of staff may create itself in a day. */
  newAgentsPerDay: integer(5, { min: 1, max: 50 }),
  /** The most agents the chief of staff leads; past it, it creates no more. */
  teamSize: integer(12, { min: 1, max: 100 }),
};
