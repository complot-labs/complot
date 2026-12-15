/**
 * One conversation with an agent over the Agent Client Protocol, as a
 * `DriverSession`. A session owns one agent process: it initializes it,
 * creates, resumes or forks the agent's session, applies the chosen controls
 * through the agent's own config options, and turns the agent's updates and
 * permission requests into driver events and person requests.
 *
 * What differs between agents (process arguments, `_meta` fields, extension
 * notifications, which control maps to which config option) comes in through
 * `AcpHooks`; everything here is the protocol itself.
 */

import { randomUUID } from 'node:crypto';
import type { PersonRequest, RequestChoice, ToolCommand } from '../../../../shared/sessions.ts';
import type {
  DriverEvent,
  DriverSession,
  SessionOptions,
  ToolServerRef,
  TurnInput,
} from '../../driver.ts';
import { type ContentWords, promptBlocks } from './content.ts';
import { METHOD_NOT_FOUND, RpcClosed, RpcFailure, RpcPeer } from './jsonrpc.ts';
import type { ProcessSpec, ProcessStarter, ToolProcess } from './process.ts';
import {
  type ConfigOption,
  type ConfigSelectGroup,
  type ConfigSelectOption,
  type HttpMcpServer,
  type InitializeResult,
  isRecord,
  METHODS,
  type Meta,
  type PermissionOption,
  PROTOCOL_VERSION,
  type PromptResult,
  type RequestPermissionOutcome,
  type RequestPermissionParams,
  type SessionModeState,
  type SessionNotification,
  type SessionSetup,
  type SessionUpdate,
} from './protocol.ts';
import { type SilenceTimes, silenceTimes } from './silence.ts';
import type { ToolHooks } from './tools.ts';
import { TurnStream } from './turn.ts';

/** The driver's own words this module needs, in the person's language. */
export interface AcpWords extends ContentWords {
  readonly turnRunning: string;
  readonly notRunning: string;
  readonly exited: (detail: string) => string;
  readonly startFailed: (detail: string) => string;
  readonly resumeUnsupported: string;
  readonly forkUnsupported: string;
  readonly unknownControl: (id: string) => string;
  readonly unknownOption: (control: string, value: string) => string;
  readonly refused: string;
  readonly maxTokens: string;
  readonly maxTurnRequests: string;
  /** One quiet line: the agent has sent nothing for `ms`. */
  readonly silent: (ms: number) => string;
  /** Why a turn nobody watched was ended after `ms` of silence. */
  readonly silentEnded: (ms: number) => string;
}

/** What one agent adds to the protocol. */
export interface AcpHooks extends ToolHooks {
  /** `_meta` for `session/new`, `session/load`, `session/resume` and `session/fork`. */
  sessionMeta?(
    controls: Readonly<Record<string, string>>,
    instructions: string | null,
  ): Meta | null;
  /** The app control ids this agent knows, each mapped to the agent's config option id. */
  readonly configIds: Readonly<Record<string, string>>;
  /** Controls the driver applies itself (at start through `_meta`, live through `setLocalControl`). */
  readonly localControls?: readonly string[];
  /** The app control that the agent's session modes stand for, when the agent uses modes. */
  readonly modeControl?: string;
  /** Changes one of `localControls` on a live session. */
  setLocalControl?(
    session: AcpSessionHandle,
    id: string,
    value: string,
  ): Promise<'applied' | 'nextTurn' | 'restartNeeded'>;
  /**
   * Whether this change needs a new process (the process was started for the
   * old value); the engine then restarts the session with the new one.
   */
  needsRestart?(id: string, value: string, session: AcpSessionHandle): boolean;
  /** Agent-specific notifications (methods beginning with `_`). */
  extension?(method: string, params: unknown, session: AcpSessionHandle): void;
  /** Called with the agent's reply to a prompt, before the turn ends (usage in `_meta`). */
  promptResult?(result: PromptResult, session: AcpSessionHandle): void;
  /** Agent-specific session updates the protocol does not define. */
  update?(update: Record<string, unknown>, session: AcpSessionHandle): void;
  /** The person's words for an error at start, when the agent's own message needs help. */
  describeStartError?(error: unknown): string | null;
  /**
   * One line the agent wrote to its error stream, while the session lives (a
   * tool that says a refusal only there, in its own log).
   */
  stderr?(line: string, session: AcpSessionHandle): void;
  /**
   * What an error-stream line says to the person when the agent stops: `null`
   * skips the line (its own log chatter). Without this hook a line is shown as is.
   */
  describeStderr?(line: string): string | null;
  /**
   * The person's words for a prompt the agent answered with an error (a tool that
   * says a refusal there, its kind in the error's data): the turn's error, and the
   * notice said before it. `null` keeps the agent's own message.
   */
  describePromptError?(error: RpcFailure): Refusal | null;
}

/** What hooks may do with a live session. */
export interface AcpSessionHandle {
  readonly sessionId: string;
  readonly turnRunning: boolean;
  emit(event: DriverEvent): void;
  /** Calls a method of the agent on this connection. */
  request<T>(method: string, params: unknown, timeoutMs?: number): Promise<T>;
  /** The values in effect, by app control id. */
  readonly values: Readonly<Record<string, string>>;
  setValue(id: string, value: string): void;
  /** `_meta` for a re-load of this session with these values. */
  meta(values: Readonly<Record<string, string>>): Meta | null;
  cwd(): string;
  mcpServers(): HttpMcpServer[];
  /** Whether the agent asked the person about this tool call in the running turn. */
  asked(toolCallId: string): boolean;
  /** When the running turn began (the session's clock); `null` between turns. */
  readonly turnStartedAt: number | null;
  /**
   * The agent said, outside the protocol, that it refused the running turn
   * (`error`, its reason in its own words). It may yet get past it by itself (a
   * brief limit it retries), so the turn ends only if nothing arrives for the
   * session within the grace (`silence.ts`), counted from the first such word:
   * as failed with `error`, after `notice` when given, and with the prompt
   * cancelled on the agent so the next turn starts clean. A sign of life drops
   * it; a later silence still names it. Nothing happens between turns.
   */
  refuse(error: string, notice?: Refusal['notice']): void;
}

interface Refusal {
  readonly error: string;
  readonly notice: { readonly code: string; readonly text: string } | null;
}

export interface AcpOpenOptions {
  readonly launch: ProcessSpec;
  readonly start: ProcessStarter;
  readonly hooks: AcpHooks;
  readonly words: () => AcpWords;
  readonly session: SessionOptions;
  readonly clientVersion: string;
  /** 0 stops the process tree at once; otherwise the agent gets this long to exit on its own. */
  readonly graceMs: number;
  readonly log: {
    debug(message: string, fields?: Record<string, unknown>): void;
    warn(message: string, fields?: Record<string, unknown>): void;
  };
  readonly now?: () => number;
  /** How long a turn may go without a sign of life (`silence.ts`); its defaults otherwise. */
  readonly silence?: SilenceTimes;
}

/** Order in which requested controls are applied: the model first, its options depend on it. */
const CONTROL_ORDER = ['model', 'effort'];

const CHOICE_ROLE: Readonly<Record<string, RequestChoice['role']>> = {
  allow_once: 'allow',
  allow_always: 'allowAlways',
  reject_once: 'deny',
  reject_always: 'deny',
};

export function toolServers(servers: readonly ToolServerRef[]): HttpMcpServer[] {
  return servers.map((server) => ({
    type: 'http',
    name: server.name,
    url: server.url,
    headers: Object.entries(server.headers).map(([name, value]) => ({ name, value })),
  }));
}

/** Every value a select option offers, flattened out of groups. */
export function optionValues(option: ConfigOption): ConfigSelectOption[] {
  const out: ConfigSelectOption[] = [];
  for (const entry of option.options ?? []) {
    if ('options' in entry && Array.isArray((entry as ConfigSelectGroup).options)) {
      out.push(...(entry as ConfigSelectGroup).options);
    } else out.push(entry as ConfigSelectOption);
  }
  return out;
}

export function currentValue(option: ConfigOption): string | null {
  const value = option.currentValue;
  if (typeof value === 'string') return value;
  if (isRecord(value) && typeof value.value === 'string') return value.value;
  return null;
}

/**
 * An `available_commands_update`'s list as the tool wrote it: each entry's
 * name and description. Null when the list is not one (nothing to replace).
 */
export function availableCommands(value: unknown): ToolCommand[] | null {
  if (!Array.isArray(value)) return null;
  const out: ToolCommand[] = [];
  for (const entry of value) {
    if (!isRecord(entry) || typeof entry.name !== 'string') continue;
    const description = typeof entry.description === 'string' ? entry.description : '';
    out.push({ name: entry.name, description: description.trim() === '' ? null : description });
  }
  return out;
}

export function permissionRequest(
  id: string,
  params: RequestPermissionParams,
  detail: PersonRequest['detail'],
  fallbackTitle: string,
): PersonRequest {
  const options = Array.isArray(params.options) ? params.options : [];
  const firstReject = options.find((option) => option.kind === 'reject_once');
  const choices: RequestChoice[] = options.map((option: PermissionOption) => ({
    id: option.optionId,
    label: option.name,
    role: CHOICE_ROLE[option.kind] ?? 'other',
    ...(option === firstReject ? { dismisses: true } : {}),
  }));
  const title =
    typeof params.toolCall?.title === 'string' && params.toolCall.title.trim() !== ''
      ? params.toolCall.title
      : fallbackTitle;
  return {
    id,
    type: 'approval',
    title,
    detail,
    questions: [],
    choices,
    state: 'pending',
    answeredWith: null,
  };
}

function stopStatus(reason: string, cancelled: boolean): 'completed' | 'interrupted' | 'failed' {
  if (cancelled || reason === 'cancelled') return 'interrupted';
  if (reason === 'refusal') return 'failed';
  return 'completed';
}

interface Turn {
  readonly id: number;
  readonly startedAt: number;
  readonly stream: TurnStream;
  readonly abort: AbortController;
  cancelRequested: boolean;
  ended: boolean;
  readonly done: Promise<void>;
  readonly settle: () => void;
  /** Nobody watches it: a long silence ends it. */
  readonly unattended: boolean;
  /** When the agent last sent anything for the session (the session's clock). */
  lastSign: number;
  /** The quiet line was said: once a turn. */
  saidSilent: boolean;
  silenceTimer: ReturnType<typeof setTimeout> | null;
  /** A refusal waiting out its grace. */
  held: (Refusal & { readonly timer: ReturnType<typeof setTimeout> }) | null;
  /** The last refusal the agent said in this turn, kept once it went on: a later silence names it. */
  heard: string | null;
}

function isAbort(error: unknown): boolean {
  return error instanceof Error && (error.name === 'AbortError' || error.name === 'AbortSignal');
}

export class AcpSession implements DriverSession {
  readonly sessionId: string;
  private readonly peer: RpcPeer;
  private readonly process: ToolProcess;
  private readonly options: AcpOpenOptions;
  private readonly agent: InitializeResult;
  private configOptions: ConfigOption[];
  private modes: SessionModeState | null;
  private readonly values: Record<string, string> = {};
  private readonly pending = new Set<string>();
  private turn: Turn | null = null;
  private turns = 0;
  private requests = 0;
  /** Requests to the person not answered yet: waiting on them is not silence. */
  private asking = 0;
  private readonly silence: SilenceTimes;
  private closing: Promise<void> | null = null;
  private closedEmitted = false;
  private readonly now: () => number;

  /** The agent's reply to `session/new`, `load`, `resume` or `fork`, as sent. */
  readonly setup: SessionSetup;
  /** Tool calls the agent asked the person about, so hooks can tell when it decided alone. */
  private readonly askedAbout = new Set<string>();
  /** Keeps block ids unique when the same conversation runs in a later process. */
  private readonly nonce = randomUUID().slice(0, 8);

  private constructor(
    sessionId: string,
    peer: RpcPeer,
    process: ToolProcess,
    agent: InitializeResult,
    setup: SessionSetup,
    options: AcpOpenOptions,
  ) {
    this.sessionId = sessionId;
    this.setup = setup;
    this.peer = peer;
    this.process = process;
    this.agent = agent;
    this.options = options;
    this.configOptions = [...(setup.configOptions ?? [])];
    this.modes = setup.modes ?? null;
    this.now = options.now ?? Date.now;
    this.silence = options.silence ?? silenceTimes();
  }

  /** Starts the agent and opens (or resumes, or forks) its session. */
  static async open(options: AcpOpenOptions): Promise<AcpSession> {
    const words = options.words();
    const process = options.start(options.launch);
    let session: AcpSession | null = null;
    const early: { method: string; params: unknown }[] = [];
    // The agent's error stream, once the session exists: lines before it belong to the start.
    process.onStderr?.((line) => session?.stderrLine(line));
    const peer = new RpcPeer(
      process.transport,
      {
        onNotification: (method, params) => {
          if (session) session.notification(method, params);
          else early.push({ method, params });
        },
        onRequest: async (method, params) => {
          if (method === METHODS.requestPermission && session) return session.permission(params);
          if (method === METHODS.requestPermission) return { outcome: { outcome: 'cancelled' } };
          throw new RpcFailure(method, METHOD_NOT_FOUND, `Method not found: ${method}`);
        },
      },
      options.log,
    );
    const fail = async (error: unknown): Promise<never> => {
      await process.kill();
      const described = options.hooks.describeStartError?.(error) ?? null;
      if (described) throw new Error(described);
      const detail =
        error instanceof RpcClosed
          ? lastSaid(process, options.hooks) || error.message
          : error instanceof Error
            ? error.message
            : String(error);
      throw new Error(words.startFailed(detail));
    };

    let agent: InitializeResult;
    try {
      agent = await peer.request<InitializeResult>(
        METHODS.initialize,
        {
          protocolVersion: PROTOCOL_VERSION,
          clientCapabilities: {
            fs: { readTextFile: false, writeTextFile: false },
            terminal: false,
          },
          clientInfo: { name: 'complot', title: 'Complot', version: options.clientVersion },
        },
        60_000,
      );
    } catch (error) {
      return fail(error);
    }

    const opts = options.session;
    const capabilities = agent.agentCapabilities ?? {};
    const mcpServers = capabilities.mcpCapabilities?.http ? toolServers(opts.toolServers) : [];
    const meta = options.hooks.sessionMeta?.(opts.controls, opts.instructions) ?? null;
    const base = {
      cwd: opts.cwd,
      mcpServers,
      ...(opts.additionalDirectories.length > 0
        ? { additionalDirectories: [...opts.additionalDirectories] }
        : {}),
      ...(meta ? { _meta: meta } : {}),
    };

    let sessionId: string;
    let setup: SessionSetup;
    let replay = false;
    try {
      if (opts.resume !== null && opts.fork === true) {
        if (!capabilities.sessionCapabilities?.fork) throw new Error(words.forkUnsupported);
        setup = await peer.request<SessionSetup>(
          METHODS.sessionFork,
          { ...base, sessionId: opts.resume },
          120_000,
        );
        sessionId = setup.sessionId ?? '';
        replay = true;
      } else if (opts.resume !== null) {
        sessionId = opts.resume;
        if (capabilities.sessionCapabilities?.resume) {
          setup = await peer.request<SessionSetup>(
            METHODS.sessionResume,
            { ...base, sessionId },
            120_000,
          );
        } else if (capabilities.loadSession) {
          replay = true;
          setup = await peer.request<SessionSetup>(
            METHODS.sessionLoad,
            { ...base, sessionId },
            120_000,
          );
        } else throw new Error(words.resumeUnsupported);
      } else {
        setup = await peer.request<SessionSetup>(METHODS.sessionNew, base, 120_000);
        sessionId = setup.sessionId ?? '';
      }
      if (sessionId === '') throw new Error('The agent returned no session id.');
    } catch (error) {
      if (
        error instanceof Error &&
        (error.message === words.forkUnsupported || error.message === words.resumeUnsupported)
      ) {
        await process.kill();
        throw error;
      }
      return fail(error);
    }

    session = new AcpSession(sessionId, peer, process, agent, setup ?? {}, options);
    // Notifications that arrived before the reply: replayed history is dropped, the rest kept.
    for (const entry of early) {
      if (replay && entry.method === METHODS.sessionUpdate) {
        const update = (entry.params as SessionNotification | undefined)?.update;
        if (update && !isTurnContent(update)) session.notification(entry.method, entry.params);
        continue;
      }
      session.notification(entry.method, entry.params);
    }
    peer.onClose((error) => session?.processClosed(error));
    session.emit({ type: 'session', providerSessionId: sessionId });
    await session.applyInitial(opts.controls);
    return session;
  }

  // ---------------------------------------------------------------- handle

  /** A narrow view for hooks. */
  get handle(): AcpSessionHandle {
    return {
      sessionId: this.sessionId,
      turnRunning: this.turn !== null,
      emit: (event) => this.emit(event),
      request: (method, params, timeoutMs) => this.peer.request(method, params, timeoutMs),
      values: this.values,
      setValue: (id, value) => {
        this.values[id] = value;
      },
      meta: (values) =>
        this.options.hooks.sessionMeta?.(values, this.options.session.instructions) ?? null,
      cwd: () => this.options.session.cwd,
      asked: (toolCallId) => this.askedAbout.has(toolCallId),
      turnStartedAt: this.turn === null || this.turn.ended ? null : this.turn.startedAt,
      refuse: (error, notice) => {
        const turn = this.turn;
        if (turn !== null) this.refuse(turn, { error, notice: notice ?? null });
      },
      mcpServers: () =>
        this.agent.agentCapabilities?.mcpCapabilities?.http
          ? toolServers(this.options.session.toolServers)
          : [],
    };
  }

  /** The agent's config options as last reported. */
  get config(): readonly ConfigOption[] {
    return this.configOptions;
  }

  get initializeResult(): InitializeResult {
    return this.agent;
  }

  /** The agent still runs and takes requests. */
  get running(): boolean {
    return this.closing === null && !this.peer.closed;
  }

  get pid(): number | null {
    return this.process.pid;
  }

  emit(event: DriverEvent): void {
    try {
      this.options.session.onEvent(event);
    } catch (error) {
      this.options.log.warn('acp: an event listener failed', {
        type: event.type,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  // -------------------------------------------------------------- controls

  private option(configId: string): ConfigOption | null {
    return this.configOptions.find((option) => option.id === configId) ?? null;
  }

  private syncValues(fromTool: boolean): void {
    for (const option of this.configOptions) {
      const controlId = this.controlFor(option.id);
      const value = currentValue(option);
      if (controlId === null || value === null || this.pending.has(controlId)) continue;
      if (this.values[controlId] !== value) {
        const known = this.values[controlId] !== undefined;
        this.values[controlId] = value;
        if (fromTool && known) this.emit({ type: 'control', id: controlId, value });
      }
    }
    const modeControl = this.options.hooks.modeControl;
    if (modeControl && this.modes && !this.pending.has(modeControl)) {
      const value = this.modes.currentModeId;
      if (this.values[modeControl] !== value) {
        const known = this.values[modeControl] !== undefined;
        this.values[modeControl] = value;
        if (fromTool && known) this.emit({ type: 'control', id: modeControl, value });
      }
    }
  }

  private controlFor(configId: string): string | null {
    for (const [id, mapped] of Object.entries(this.options.hooks.configIds)) {
      if (mapped === configId) return id;
    }
    return null;
  }

  private isLocal(id: string): boolean {
    return this.options.hooks.localControls?.includes(id) === true;
  }

  private async applyInitial(requested: Readonly<Record<string, string>>): Promise<void> {
    this.syncValues(false);
    const ids = Object.keys(requested).sort((a, b) => {
      const rank = (id: string) => {
        const at = CONTROL_ORDER.indexOf(id);
        return at === -1 ? CONTROL_ORDER.length : at;
      };
      return rank(a) - rank(b);
    });
    for (const id of ids) {
      const value = requested[id];
      if (value === undefined) continue;
      if (this.isLocal(id)) {
        // Local controls were already applied at start through `_meta`.
        this.values[id] = value;
        continue;
      }
      if (this.values[id] === value) continue;
      try {
        await this.setControl(id, value);
      } catch (error) {
        this.options.log.debug('acp: a requested control did not apply', {
          id,
          error: error instanceof Error ? error.message : String(error),
        });
      }
      const actual = this.values[id];
      if (actual !== undefined && actual !== value)
        this.emit({ type: 'control', id, value: actual });
    }
  }

  async setControl(id: string, value: string): Promise<'applied' | 'nextTurn' | 'restartNeeded'> {
    const words = this.options.words();
    if (this.isLocal(id) && this.options.hooks.setLocalControl) {
      return this.options.hooks.setLocalControl(this.handle, id, value);
    }
    if (this.options.hooks.needsRestart?.(id, value, this.handle)) return 'restartNeeded';
    const configId = this.options.hooks.configIds[id] ?? null;
    const option = configId === null ? null : this.option(configId);
    const timing = this.turn ? 'nextTurn' : 'applied';
    if (option) {
      if (!optionValues(option).some((entry) => entry.value === value)) {
        throw new Error(words.unknownOption(option.name, value));
      }
      if (currentValue(option) === value) return timing;
      this.pending.add(id);
      try {
        const result = await this.peer.request<{ configOptions?: ConfigOption[] } | null>(
          METHODS.sessionSetConfigOption,
          { sessionId: this.sessionId, configId: option.id, value },
          30_000,
        );
        if (result?.configOptions) this.configOptions = [...result.configOptions];
        this.values[id] = value;
      } finally {
        this.pending.delete(id);
      }
      this.syncValues(true);
      return timing;
    }
    if (this.options.hooks.modeControl === id && this.modes) {
      if (!this.modes.availableModes.some((mode) => mode.id === value)) {
        throw new Error(words.unknownOption(id, value));
      }
      await this.peer.request(
        METHODS.sessionSetMode,
        { sessionId: this.sessionId, modeId: value },
        30_000,
      );
      this.modes = { ...this.modes, currentModeId: value };
      this.values[id] = value;
      return timing;
    }
    throw new Error(words.unknownControl(id));
  }

  // ----------------------------------------------------------------- turns

  async send(input: TurnInput): Promise<void> {
    const words = this.options.words();
    if (this.closing || this.peer.closed) throw new Error(words.notRunning);
    if (this.turn) throw new Error(words.turnRunning);
    const blocks = await promptBlocks(input, {
      images: this.agent.agentCapabilities?.promptCapabilities?.image === true,
      words,
    });
    const id = ++this.turns;
    let settle: () => void = () => undefined;
    const done = new Promise<void>((resolve) => {
      settle = resolve;
    });
    const turn: Turn = {
      id,
      startedAt: this.now(),
      stream: new TurnStream(
        `${this.nonce}:${id}`,
        (event) => this.emit(event),
        this.options.hooks,
        this.now,
      ),
      abort: new AbortController(),
      cancelRequested: false,
      ended: false,
      done,
      settle,
      unattended: input.unattended === true,
      lastSign: this.now(),
      saidSilent: false,
      silenceTimer: null,
      held: null,
      heard: null,
    };
    this.turn = turn;
    this.watchSilence(turn);
    this.emit({ type: 'turnStarted', model: this.values.model ?? null });
    this.peer
      .request<PromptResult>(
        METHODS.sessionPrompt,
        { sessionId: this.sessionId, prompt: blocks },
        0,
      )
      .then(
        (result) => {
          // A turn already ended (refused, say): the agent's late reply changes nothing.
          if (turn.ended) return;
          if (result) this.options.hooks.promptResult?.(result, this.handle);
          const reason = typeof result?.stopReason === 'string' ? result.stopReason : 'end_turn';
          const status = stopStatus(reason, turn.cancelRequested);
          if (reason === 'max_tokens' || reason === 'max_turn_requests') {
            this.emit({
              type: 'notice',
              level: 'warn',
              code: reason === 'max_tokens' ? 'maxTokens' : 'maxTurnRequests',
              text: reason === 'max_tokens' ? words.maxTokens : words.maxTurnRequests,
              resetsAt: null,
            });
          }
          this.endTurn(turn, status, status === 'failed' ? words.refused : null);
        },
        (error: unknown) => {
          if (error instanceof RpcClosed) return; // processClosed ends the turn.
          const described =
            !turn.cancelRequested && error instanceof RpcFailure
              ? (this.options.hooks.describePromptError?.(error) ?? null)
              : null;
          if (described !== null) {
            if (turn.ended) return;
            if (described.notice !== null) {
              this.emit({
                type: 'notice',
                level: 'error',
                code: described.notice.code,
                text: described.notice.text,
                resetsAt: null,
              });
            }
            this.endTurn(turn, 'failed', described.error);
            return;
          }
          const message = error instanceof Error ? error.message : String(error);
          this.endTurn(
            turn,
            turn.cancelRequested ? 'interrupted' : 'failed',
            turn.cancelRequested ? null : message,
          );
        },
      );
  }

  async interrupt(): Promise<void> {
    const turn = this.turn;
    if (!turn || turn.ended) return;
    turn.cancelRequested = true;
    this.peer.notify(METHODS.sessionCancel, { sessionId: this.sessionId });
    turn.abort.abort();
    const timeout = new Promise<void>((resolve) => setTimeout(resolve, 15_000).unref?.());
    await Promise.race([turn.done, timeout]);
    if (!turn.ended) this.endTurn(turn, 'interrupted', null);
  }

  /**
   * Ends a turn the agent will not finish by itself: says `notice` first, then
   * cancels the prompt on the agent (it still holds it, and would hold the next
   * one behind it) and ends the turn as failed with `error`.
   */
  private failTurn(
    turn: Turn,
    error: string,
    notice: { readonly code: string; readonly text: string } | null,
  ): void {
    if (turn.ended) return;
    if (notice !== null) {
      this.emit({
        type: 'notice',
        level: 'error',
        code: notice.code,
        text: notice.text,
        resetsAt: null,
      });
    }
    this.peer.notify(METHODS.sessionCancel, { sessionId: this.sessionId });
    this.endTurn(turn, 'failed', error);
  }

  private refuse(turn: Turn, refusal: Refusal): void {
    if (turn.ended) return;
    turn.heard = refusal.error;
    // The grace runs from the first word: a second one does not restart it.
    if (turn.held !== null) return;
    const timer = setTimeout(() => {
      const held = turn.held;
      turn.held = null;
      if (held !== null) this.failTurn(turn, held.error, held.notice);
    }, this.silence.graceMs);
    timer.unref?.();
    turn.held = { ...refusal, timer };
  }

  /** The agent went on: a refusal it said is not the end of the turn. */
  private drop(turn: Turn): void {
    if (turn.held === null) return;
    clearTimeout(turn.held.timer);
    turn.held = null;
  }

  /** One line of the agent's error stream, for its hooks. */
  private stderrLine(line: string): void {
    if (this.closing !== null || this.options.hooks.stderr === undefined) return;
    try {
      this.options.hooks.stderr(line, this.handle);
    } catch (error) {
      this.options.log.warn('acp: an error-stream line was not read', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private endTurn(
    turn: Turn,
    status: 'completed' | 'interrupted' | 'failed',
    error: string | null,
  ): void {
    if (turn.ended) return;
    turn.ended = true;
    if (turn.silenceTimer !== null) clearTimeout(turn.silenceTimer);
    turn.silenceTimer = null;
    this.drop(turn);
    turn.abort.abort();
    turn.stream.finish(status);
    if (this.turn === turn) this.turn = null;
    this.emit({ type: 'turnEnded', status, model: this.values.model ?? null, error });
    turn.settle();
  }

  // ---------------------------------------------------------------- silence

  /** The agent sent something for the session: the running turn is alive. */
  private sign(): void {
    const turn = this.turn;
    if (turn === null || turn.ended) return;
    turn.lastSign = this.now();
    this.drop(turn);
  }

  /**
   * Arms the turn's one timer for its next deadline: the quiet line, then (for
   * a turn nobody watches) its end. A sign of life moves the deadline without
   * touching the timer; the timer finds that out when it fires.
   */
  private watchSilence(turn: Turn): void {
    if (turn.silenceTimer !== null) clearTimeout(turn.silenceTimer);
    turn.silenceTimer = null;
    if (turn.ended) return;
    const { noticeMs, endMs } = this.silence;
    const after = !turn.saidSilent ? noticeMs : turn.unattended ? endMs : null;
    if (after === null) return;
    const wait = Math.max(0, turn.lastSign + after - this.now());
    turn.silenceTimer = setTimeout(() => this.checkSilence(turn), wait);
    turn.silenceTimer.unref?.();
  }

  private checkSilence(turn: Turn): void {
    turn.silenceTimer = null;
    if (turn.ended || this.turn !== turn || this.closing !== null) return;
    const now = this.now();
    // A call in flight or a question to the person is never silence: count from now.
    if (this.asking > 0 || turn.stream.inFlight()) {
      turn.lastSign = now;
      this.watchSilence(turn);
      return;
    }
    const quiet = now - turn.lastSign;
    const words = this.options.words();
    // How long, in the app's words; then the refusal it said, in its own.
    const why = (text: string) => (turn.heard === null ? text : `${text}: ${turn.heard}`);
    if (!turn.saidSilent && quiet >= this.silence.noticeMs) {
      turn.saidSilent = true;
      this.emit({
        type: 'notice',
        level: 'info',
        code: 'silent',
        text: why(words.silent(quiet)),
        resetsAt: null,
      });
    }
    if (turn.unattended && quiet >= this.silence.endMs) {
      this.failTurn(turn, why(words.silentEnded(quiet)), null);
      return;
    }
    this.watchSilence(turn);
  }

  // --------------------------------------------------------- from the agent

  private notification(method: string, params: unknown): void {
    if (method === METHODS.sessionUpdate) {
      const note = params as SessionNotification | undefined;
      if (!note || note.sessionId !== this.sessionId || !isRecord(note.update)) return;
      this.sign();
      this.sessionUpdate(note.update);
      return;
    }
    if (method.startsWith('_')) {
      this.sign();
      this.options.hooks.extension?.(method, params, this.handle);
    }
  }

  private sessionUpdate(update: SessionUpdate): void {
    const record = update as unknown as Record<string, unknown>;
    switch (update.sessionUpdate) {
      case 'config_option_update': {
        if (Array.isArray(record.configOptions)) {
          this.configOptions = [...(record.configOptions as ConfigOption[])];
          this.syncValues(true);
        }
        return;
      }
      case 'current_mode_update': {
        if (this.modes && typeof record.currentModeId === 'string') {
          this.modes = { ...this.modes, currentModeId: record.currentModeId };
          this.syncValues(true);
        }
        return;
      }
      case 'usage_update': {
        // A zero (sent when a turn is stopped early) says nothing about the context.
        if (typeof record.used === 'number' && record.used > 0) {
          this.emit({
            type: 'context',
            usedTokens: record.used,
            windowTokens: typeof record.size === 'number' && record.size > 0 ? record.size : null,
          });
        }
        return;
      }
      case 'available_commands_update': {
        // The protocol's own list: each one runs when a prompt starts with `/name`.
        const commands = availableCommands(record.availableCommands);
        if (commands !== null) this.emit({ type: 'commands', commands });
        return;
      }
      case 'user_message_chunk':
      case 'session_info_update':
        return;
      default:
        break;
    }
    const turn = this.turn;
    if (turn && !turn.ended && turn.stream.update(update)) return;
    if (!isTurnContent(update)) this.options.hooks.update?.(record, this.handle);
  }

  private async permission(params: unknown): Promise<{ outcome: RequestPermissionOutcome }> {
    const cancelled = { outcome: { outcome: 'cancelled' } } as const;
    if (!isRecord(params)) return cancelled;
    const request = params as unknown as RequestPermissionParams;
    if (request.sessionId !== this.sessionId) return cancelled;
    const turn = this.turn;
    if (!turn || turn.ended || turn.cancelRequested) return cancelled;
    const toolCallId =
      typeof request.toolCall?.toolCallId === 'string' ? request.toolCall.toolCallId : null;
    if (toolCallId) this.askedAbout.add(toolCallId);
    const state = toolCallId ? turn.stream.tool(request.toolCall) : null;
    const id = `${this.sessionId}:p${++this.requests}`;
    const person = permissionRequest(
      id,
      request,
      state?.call.detail ?? null,
      state?.call.title ?? '',
    );
    let answer: Awaited<ReturnType<SessionOptions['onRequest']>>;
    this.sign();
    this.asking += 1;
    try {
      answer = await this.options.session.onRequest(
        toolCallId ? { ...person, toolId: toolCallId } : person,
        turn.abort.signal,
      );
    } catch (error) {
      if (!isAbort(error) && !turn.abort.signal.aborted) {
        this.options.log.warn('acp: the request was not answered', {
          error: error instanceof Error ? error.message : String(error),
        });
      }
      return cancelled;
    } finally {
      this.asking -= 1;
      this.sign();
    }
    if (turn.ended || turn.abort.signal.aborted) return cancelled;
    const chosen = (Array.isArray(request.options) ? request.options : []).find(
      (option) => option.optionId === answer.choiceId,
    );
    if (!chosen) return cancelled;
    if (toolCallId && (chosen.kind === 'reject_once' || chosen.kind === 'reject_always')) {
      turn.stream.deny(toolCallId);
    }
    return { outcome: { outcome: 'selected', optionId: chosen.optionId } };
  }

  private processClosed(error: string | null): void {
    const words = this.options.words();
    const detail = error === null ? null : lastSaid(this.process, this.options.hooks) || error;
    const turn = this.turn;
    if (turn && !turn.ended) {
      this.endTurn(
        turn,
        turn.cancelRequested || this.closing ? 'interrupted' : 'failed',
        this.closing ? null : words.exited(detail ?? 'exit'),
      );
    }
    if (this.closedEmitted) return;
    this.closedEmitted = true;
    this.emit({
      type: 'closed',
      error: this.closing || detail === null ? null : words.exited(detail),
    });
  }

  close(): Promise<void> {
    if (this.closing) return this.closing;
    this.closing = (async () => {
      const turn = this.turn;
      if (turn && !turn.ended) {
        turn.cancelRequested = true;
        turn.abort.abort();
      }
      if (this.options.graceMs > 0) await this.process.stop(this.options.graceMs);
      else await this.process.kill();
      this.processClosed(null);
    })();
    return this.closing;
  }
}

/** The last line of the agent's error stream worth showing the person, or ''. */
function lastSaid(process: ToolProcess, hooks: AcpHooks): string {
  const lines = process.stderrTail().split('\n');
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index] ?? '';
    if (line === '') continue;
    const shown = hooks.describeStderr === undefined ? line : hooks.describeStderr(line);
    if (shown !== null && shown !== '') return shown;
  }
  return '';
}

/** Updates that belong to a conversation's content (replayed on load) rather than its state. */
function isTurnContent(update: SessionUpdate): boolean {
  return (
    update.sessionUpdate === 'user_message_chunk' ||
    update.sessionUpdate === 'agent_message_chunk' ||
    update.sessionUpdate === 'agent_thought_chunk' ||
    update.sessionUpdate === 'tool_call' ||
    update.sessionUpdate === 'tool_call_update' ||
    update.sessionUpdate === 'plan'
  );
}
