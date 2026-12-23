/**
 * The driver contract: how the session engine talks to one coding tool.
 *
 * A driver wraps one installed tool behind this interface and nothing else. It
 * owns the tool's process and wire protocol; it knows nothing about threads,
 * storage, RPC or the interface. The engine (../engine) owns all of that and
 * turns driver events into thread items.
 *
 * Rules for every driver:
 *  - Spawn the tool's real executable, never a shell shim, hidden, attached.
 *    Stop the whole process tree on close, by the PID you started. Use the
 *    tool's own switch to keep it from starting background services that
 *    outlive the app. `dispose` has its own contract below.
 *  - Start every session in the tool's careful mode unless the controls say
 *    otherwise. Never widen access on your own.
 *  - Report the tool's vocabulary as is: model names, effort levels, mode names,
 *    tool names, approval choices.
 *  - Feature-detect against the installed version. A feature the installed
 *    version lacks is reported as a missing capability with its reason.
 *  - Never read or write the tool's credential stores. Never log message text,
 *    tokens or environment values.
 *  - A sub-agent's tool call sets `parentItemId` to the driver's own `id` of
 *    the call that started the sub-agent; the engine turns it into the item id.
 */

import type { Language } from '../../shared/i18n';
import type {
  Attachment,
  Capability,
  EarlierSession,
  GenerateRequest,
  GenerateResult,
  NoticeAction,
  PersonRequest,
  PlanStep,
  ProviderId,
  ProviderLimits,
  RequestAnswer,
  SessionControl,
  ToolCall,
  ToolCommand,
} from '../../shared/sessions';

export interface DriverContext {
  /** A private folder for this driver's caches (model lists, probes). */
  readonly cacheDir: string;
  readonly log: {
    debug(message: string, fields?: Record<string, unknown>): void;
    info(message: string, fields?: Record<string, unknown>): void;
    warn(message: string, fields?: Record<string, unknown>): void;
    error(message: string, fields?: Record<string, unknown>): void;
  };
  /** A path the person set for this tool's executable, if any. Always current. */
  readonly executableOverride: string | null;
  /**
   * The interface language, for the few words a driver writes itself and for
   * tools that take a locale. Always current: read it when needed.
   */
  readonly language?: Language;
}

export interface ProviderProbe {
  readonly state: 'ready' | 'notInstalled' | 'signedOut' | 'unsupported' | 'error';
  readonly reason: string | null;
  readonly version: string | null;
  readonly path: string | null;
  readonly account: { readonly label: string | null; readonly plan: string | null } | null;
  readonly capabilities: readonly Capability[];
  readonly missing: Readonly<Record<string, string>>;
  /** `earlierSessions` works for this version (it lists, and resume continues what it lists). */
  readonly listsSessions?: boolean;
}

/** A tool server the app offers to the session (browser, memory…). Streamable HTTP on loopback. */
export interface ToolServerRef {
  readonly name: string;
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  /**
   * The app's own server (the tool hub's). It asks the person itself when a
   * call deserves it, so a driver lets its calls through without the tool's
   * own prompt, by the tool's own mechanism, and leaves everything else to the
   * access mode. Absent for anyone else's server (a connected app): those
   * follow the access mode like any other tool.
   */
  readonly own?: boolean;
  /**
   * The app's server that asks nothing itself (a Code thread's side panel): these of its
   * tools only look, and a driver lets them through ahead of time by name, by the tool's own
   * per-tool means; every other tool of it follows the access mode exactly as the tool
   * defines it. A driver whose tool has no per-tool means leaves the whole server out
   * (`lacksAllowAhead`). Never set together with `own`.
   */
  readonly allowAhead?: readonly string[];
  /**
   * Its tools are needed on every turn: a driver whose tool keeps tools behind
   * a lookup offers these up front instead, by the tool's own per-session
   * means. Set for an agent's own servers and a Code thread's side panel.
   */
  readonly preload?: boolean;
}

export interface SessionOptions {
  readonly cwd: string;
  /** Extra environment for the tool's process, merged over the inherited one. */
  readonly env: Readonly<Record<string, string>>;
  /** Value per control id. Missing ids use the control's default. */
  readonly controls: Readonly<Record<string, string>>;
  /** Resume this conversation of the tool instead of starting a new one. */
  readonly resume: string | null;
  /**
   * With `resume`: open a fork of that conversation (a new id that starts from
   * its history) instead of continuing it. The new id arrives as a `session`
   * event. Only asked of drivers with the `fork` capability.
   */
  readonly fork?: boolean;
  /** Extra instructions appended to the tool's own, when the tool supports it. */
  readonly instructions: string | null;
  readonly toolServers: readonly ToolServerRef[];
  readonly additionalDirectories: readonly string[];
  /**
   * Start with what this session was given alone: none of the person's own setup of the tool
   * (their plugins, tool servers, hooks, global notes). Their sign-in and every rule of theirs that
   * restricts still hold. Only asked of drivers with the `ownSetup` capability.
   */
  readonly withoutPersonSetup?: boolean;
  /** Everything the session reports, in order. Never throws back into the driver. */
  onEvent(event: DriverEvent): void;
  /**
   * The tool needs the person. Resolves with their answer. Rejects with an
   * AbortError when the turn is interrupted first. Report the tool's own
   * choices; a list without a `deny` choice is fine. Never log the answer: a
   * question marked `secret` carries a password or a token.
   */
  onRequest(request: DriverRequest, signal: AbortSignal): Promise<RequestAnswer>;
}

/** A request as a driver raises it: what the person sees, and the call it is about. */
export interface DriverRequest extends PersonRequest {
  /**
   * The driver's own `id` of the tool call this request is about, as in its
   * `tool` events. When the person declines or dismisses the request, the
   * engine marks that call `deniedBy: 'person'`. Never shown or stored.
   */
  readonly toolId?: string;
}

export interface TurnInput {
  readonly text: string;
  readonly attachments: readonly Attachment[];
  /**
   * Nobody watches this turn (a routine's run, a watch's wake, a greeting, a
   * task from another agent): a driver may end it as failed when its tool falls
   * silent for long, so the agent's queue moves. Absent: the person's own turn.
   */
  readonly unattended?: boolean;
}

export interface DriverSession {
  /** Starts a turn. Resolves once the tool accepted it; the rest arrives as events. */
  send(input: TurnInput): Promise<void>;
  /** Adds a message to the running turn. Present only when the tool can. */
  steer?(input: TurnInput): Promise<void>;
  /** Stops the running turn. The session stays usable. */
  interrupt(): Promise<void>;
  /** Changes a control on the live session. */
  setControl(id: string, value: string): Promise<'applied' | 'nextTurn' | 'restartNeeded'>;
  /** Ends the session and its processes. Idempotent. */
  close(): Promise<void>;
  /**
   * Something the tool started goes on after the turn and would end with the session (a command
   * or a sub-agent in the background), as the tool itself reports it. Absent: it cannot say.
   */
  background?(): boolean;
  /**
   * After the person left the tool's one-time setup for later, asks it again before the next
   * message, in the tool's own words, as the first time. Never runs the setup: that stays the
   * person's choice in the question. False when there is nothing to offer (set up already, the
   * question open now, a mode that needs none). Present only on a driver that offers a setup.
   */
  offerSetupAgain?(): Promise<boolean>;
}

/**
 * A picture, clip, sound or file a tool call reported. `inline`: bytes in its
 * result (a screenshot); the engine keeps them on disk and never in the
 * database. `path`: a file it named (a picture it looked at, a file it
 * wrote). The engine also finds the file a call read or wrote by itself, so a
 * driver reports only what its tool says beyond that.
 */
export type DriverMedia =
  | { readonly type: 'inline'; readonly mime: string; readonly data: string }
  | { readonly type: 'path'; readonly path: string; readonly origin: 'seen' | 'made' };

export type DriverEvent =
  /** The tool's own id for this conversation; needed to resume. May arrive late. */
  | { readonly type: 'session'; readonly providerSessionId: string }
  | { readonly type: 'turnStarted'; readonly model: string | null }
  /** Streaming text of the answer. `id` groups deltas of one text block. */
  | { readonly type: 'text'; readonly id: string; readonly delta: string }
  | { readonly type: 'textDone'; readonly id: string; readonly text: string }
  | { readonly type: 'reasoning'; readonly id: string; readonly delta: string }
  | { readonly type: 'reasoningDone'; readonly id: string; readonly text: string | null }
  /**
   * A tool call began or changed. Same `id` updates the same call. `media`:
   * what this update brought; what earlier updates brought stays.
   */
  | {
      readonly type: 'tool';
      readonly id: string;
      readonly tool: ToolCall;
      readonly media?: readonly DriverMedia[];
    }
  | { readonly type: 'plan'; readonly steps: readonly PlanStep[] }
  | {
      readonly type: 'context';
      readonly usedTokens: number;
      readonly windowTokens: number | null;
    }
  | { readonly type: 'limits'; readonly limits: ProviderLimits }
  /**
   * Something the person should know, in the tool's words (kept whole). Also
   * how a tool says it cannot do something on this machine for its own
   * reasons (a sandbox needing a one-time setup), with the fix as `action`.
   */
  | {
      readonly type: 'notice';
      readonly level: 'info' | 'warn' | 'error';
      readonly code: string;
      readonly text: string;
      readonly resetsAt: number | null;
      readonly action?: NoticeAction | null;
    }
  | {
      readonly type: 'turnEnded';
      readonly status: 'completed' | 'interrupted' | 'failed';
      readonly model: string | null;
      readonly error: string | null;
    }
  /**
   * The tool changed a control by itself (it left plan mode, say). `value` is
   * one of the control's option ids. The engine stores it on the thread.
   */
  | { readonly type: 'control'; readonly id: string; readonly value: string }
  /**
   * The tool's own commands for this session, as it reported them; each report
   * replaces the last. Only what the tool runs the way the driver drives it:
   * leave out what the tool marks as bound to its own terminal. A tool that
   * reports no list sends nothing.
   */
  | { readonly type: 'commands'; readonly commands: readonly ToolCommand[] }
  /** The tool's process is gone. `error` is null for a clean exit. */
  | { readonly type: 'closed'; readonly error: string | null };

/** Who is signed in to a tool whose home is moved (an account the person added). */
export interface HomeAccount {
  readonly state: 'ready' | 'signedOut' | 'error';
  readonly reason: string | null;
  readonly account: { readonly label: string | null; readonly plan: string | null } | null;
}

export interface ProviderDriver {
  readonly id: ProviderId;
  /** The tool's product name, as its maker writes it. */
  readonly name: string;
  /** Is it installed, which version, who is signed in, what can it do. Cheap; cached by the engine. */
  probe(): Promise<ProviderProbe>;
  /**
   * Where its program is, from the disk alone: no program is started, nothing is asked of the tool.
   * The path `probe` reports; null when it is not found.
   */
  where?(): string | null;
  /** The tool's controls, resolved for these values. Lists come from the tool at run time. */
  controls(values: Readonly<Record<string, string>>): Promise<readonly SessionControl[]>;
  open(options: SessionOptions): Promise<DriverSession>;
  /** Plan usage, when the tool reports it outside a session. */
  limits?(): Promise<ProviderLimits | null>;
  /**
   * Who is signed in when the tool's home is moved by `env` (an account the person added in
   * Settings → Accounts), asked as `probe` asks it, with the same program. Present only on drivers
   * of tools whose makers document a home of its own for a second account.
   */
  homeAccount?(env: Readonly<Record<string, string>>): Promise<HomeAccount>;
  /**
   * Plan usage of the account in the home that `env` moves the tool to, read as `limits()`
   * reads the tool's own: never a turn, never another home's figure.
   */
  homeLimits?(env: Readonly<Record<string, string>>): Promise<ProviderLimits | null>;
  /** One-shot, tool-less writing with the tool's cheapest suitable model. */
  generate?(request: GenerateRequest): Promise<GenerateResult>;
  /**
   * The tool's own earlier sessions in `cwd`, newest first, read the tool's own way and only read:
   * never a turn, nothing written. Present on drivers whose probe can say `listsSessions`.
   */
  earlierSessions?(cwd: string): Promise<readonly EarlierSession[]>;
  /**
   * The tool is about to be updated (or just was): close what the driver keeps open between
   * sessions (a shared connection) and forget what it read from the tool (its models), so the
   * next use asks the tool again. Sessions are the engine's to close; nothing new is refused.
   * Optional: a driver that keeps nothing leaves it out.
   */
  release?(): Promise<void>;
  /**
   * The driver is done: the app is stopping. What it owes:
   *  - Idempotent: a second call returns the same promise (or an equally
   *    finished one) and does nothing new.
   *  - Stops every child the driver started — probes, version checks, model
   *    lists, generations, sessions and their processes — by the PID it
   *    started, with the whole tree. Never by name.
   *  - Each child gets at most `DISPOSE_GRACE_MS` (1.5 s) to end on its own;
   *    then its tree is stopped by force.
   *  - Resolves only when those children are gone.
   *  - From the moment it is called, every method (`probe`, `controls`,
   *    `open`, `limits`, `generate`) rejects and nothing is spawned. A call
   *    already in flight ends — resolves or rejects — without starting
   *    anything new and without leaving a process behind.
   * `drivers/lifecycle.ts` keeps this for a driver; `drivers/contract.test-suite.ts`
   * proves it for each one.
   */
  dispose(): Promise<void>;
}

/** How the engine builds a driver. One line per driver in ./index.ts (append-only). */
export type DriverFactory = (context: DriverContext) => ProviderDriver;
