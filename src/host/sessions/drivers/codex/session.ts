/**
 * One conversation with the tool: one `app-server` process, one thread.
 *
 * The session starts (or resumes, or forks) the tool's thread, runs turns,
 * steers and interrupts them, and turns everything the tool reports into
 * `DriverEvent`s and `PersonRequest`s. It knows nothing about the engine's
 * threads or storage.
 */

import { statSync } from 'node:fs';
import { selectionText } from '../../../../shared/line-notes.ts';
import type { PersonRequest, RequestAnswer } from '../../../../shared/sessions.ts';
import type { DriverEvent, DriverSession, SessionOptions, TurnInput } from '../../driver.ts';
import { type UnattendedTimes, UnattendedTurn } from '../unattended.ts';
import { CodexAgents } from './agents.ts';
import {
  type ClientIdentity,
  Connection,
  type ConnectionLog,
  isMissingMethod,
  type ServerStarter,
} from './connection.ts';
import {
  CONTROL,
  PERSISTENT,
  pickableModels,
  type ResolvedValues,
  resolveValues,
  type ToolDefaults,
} from './controls.ts';
import { METHOD_NOT_FOUND, NO_REPLY, RpcFailure } from './jsonrpc.ts';
import type { LimitsStore } from './limits.ts';
import type {
  ApprovalPolicy,
  CommandApprovalParams,
  ElicitationParams,
  FileChangeApprovalParams,
  FileUpdateChange,
  Model,
  PermissionsApprovalParams,
  RateLimitSnapshot,
  RateLimitsRead,
  RequestId,
  SandboxMode,
  SandboxPolicy,
  ThreadItem,
  Turn,
  UserInput,
  UserInputParams,
} from './protocol.ts';
import {
  commandApproval,
  elicitation,
  fileChangeApproval,
  type MappedRequest,
  permissionsApproval,
  userInput,
} from './requests.ts';
import { maskSecrets } from './sanitize.ts';
import type { CodexStrings } from './strings.ts';
import { changeStats, OutputTail, readItem, toolsFromItem } from './tools.ts';

/** The contract's session options, plus a fork request (see the lane report). */
export interface CodexSessionOptions extends SessionOptions {
  /** With `resume`: start a new conversation that copies the resumed one. */
  readonly fork?: boolean;
}

export interface SessionDeps {
  readonly starter: ServerStarter;
  readonly client: ClientIdentity;
  readonly strings: CodexStrings;
  readonly log: ConnectionLog;
  readonly limits: LimitsStore;
  /** Who is signed in, for the limits the session reports. */
  readonly account: () => string | null;
  /** Methods this version of the tool lacks, from the probe. */
  readonly missing: ReadonlySet<string>;
  readonly platform: NodeJS.Platform;
  /** Why a turn nobody watches ended, after the tool said nothing for `ms`. */
  readonly silentWords: (ms: number) => string;
  /** How long such a turn may be silent; the driver's own times otherwise. */
  readonly silence?: UnattendedTimes | undefined;
}

const TOOL_FLUSH_MS = 120;
/** Items that are the model's own words: while they are open, silence is silence. */
const SPOKEN: ReadonlySet<string> = new Set(['agentMessage', 'reasoning', 'userMessage', 'plan']);

interface Tracked {
  item: ThreadItem;
  readonly startedAt: number;
  endedAt: number | null;
  readonly output: OutputTail | null;
}

interface OpenText {
  text: string;
  emitted: boolean;
  /** Reasoning only: the last summary part seen. */
  part: number;
}

interface PendingRequest {
  readonly controller: AbortController;
  readonly mapped: MappedRequest;
  /** The tool settled it on its own (`serverRequest/resolved`): no reply is owed. */
  settledByTool: boolean;
}

function sandboxMode(policy: SandboxPolicy | null): SandboxMode | null {
  switch (policy?.type) {
    case 'readOnly':
      return 'read-only';
    case 'workspaceWrite':
      return 'workspace-write';
    case 'dangerFullAccess':
      return 'danger-full-access';
    default:
      return null;
  }
}

/** The tool's sandbox policy for a mode; keeps the thread's own policy when the mode is the same. */
export function sandboxPolicyFor(
  mode: SandboxMode,
  writableRoots: readonly string[],
  current: SandboxPolicy | null,
): SandboxPolicy {
  if (current && sandboxMode(current) === mode) return current;
  switch (mode) {
    case 'read-only':
      return { type: 'readOnly', networkAccess: false };
    case 'workspace-write':
      return {
        type: 'workspaceWrite',
        writableRoots: [...writableRoots],
        networkAccess: false,
        excludeTmpdirEnvVar: false,
        excludeSlashTmp: false,
      };
    case 'danger-full-access':
      return { type: 'dangerFullAccess' };
  }
}

function isFolder(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** The person's message as the tool's input: text first, then local images. */
export function buildInput(input: TurnInput): UserInput[] {
  const parts: string[] = [];
  if (input.text.trim() !== '') parts.push(input.text);
  const images: UserInput[] = [];
  for (const attachment of input.attachments) {
    if (attachment.kind === 'image') {
      images.push({ type: 'localImage', path: attachment.path });
    } else if (attachment.kind === 'file') {
      parts.push(`Attached file: ${attachment.path}`);
    } else {
      parts.push(selectionText(attachment));
    }
  }
  const out: UserInput[] = [];
  if (parts.length > 0) out.push({ type: 'text', text: parts.join('\n\n'), text_elements: [] });
  return [...out, ...images];
}

/**
 * How long a call to one of the app's tool servers may take, in seconds
 * (`mcp_servers.<name>.tool_timeout_sec`, a field of the installed tool's own
 * server config, read from 0.172.0). Such a call may wait on the person (an
 * approval), and the tool's default of 60 s would cut it off.
 */
export const TOOL_SERVER_TIMEOUT_SEC = 3_600;

/** The tool's own value for "run this server's tools without asking". */
export const OWN_SERVER_APPROVAL = 'approve';

/** Session configuration overrides: extra writable folders and the app's tool servers. */
export function sessionConfig(options: SessionOptions): {
  config: Record<string, unknown>;
  env: Record<string, string>;
} {
  const config: Record<string, unknown> = {};
  const env: Record<string, string> = {};
  if (options.additionalDirectories.length > 0) {
    config['sandbox_workspace_write.writable_roots'] = [...options.additionalDirectories];
  }
  options.toolServers.forEach((server, index) => {
    const name = server.name.replace(/[^A-Za-z0-9_-]/g, '_');
    const entry: Record<string, unknown> = { url: server.url };
    const headers: Record<string, string> = {};
    let header = 0;
    for (const [key, value] of Object.entries(server.headers)) {
      const bearer = /^bearer\s+(.+)$/i.exec(value);
      if (key.toLowerCase() === 'authorization' && bearer?.[1]) {
        const variable = `COMPLOT_TOOL_SERVER_${index}_TOKEN`;
        env[variable] = bearer[1];
        entry.bearer_token_env_var = variable;
      } else {
        const variable = `COMPLOT_TOOL_SERVER_${index}_HEADER_${header++}`;
        env[variable] = value;
        headers[key] = variable;
      }
    }
    if (Object.keys(headers).length > 0) entry.env_http_headers = headers;
    entry.tool_timeout_sec = TOOL_SERVER_TIMEOUT_SEC;
    // The app's own servers ask the person themselves when a call deserves it:
    // the tool lets their calls through (`default_tools_approval_mode`, a field
    // of the installed tool's server config with the values auto, prompt,
    // writes, approve). Anyone else's server keeps the approval policy.
    if (server.own === true) entry.default_tools_approval_mode = OWN_SERVER_APPROVAL;
    // A server that asks nothing itself: only the tools it names go through, each by its
    // own entry (`mcp_servers.<name>.tools.<tool>.approval_mode`, the installed tool's
    // per-tool server config); the rest keep the approval policy.
    else if (server.allowAhead !== undefined && server.allowAhead.length > 0) {
      entry.tools = Object.fromEntries(
        server.allowAhead.map((tool) => [tool, { approval_mode: OWN_SERVER_APPROVAL }]),
      );
    }
    config[`mcp_servers.${name}`] = entry;
  });
  return { config, env };
}

/**
 * Codex's own names for the two kinds of Windows sandbox it sets up, as its
 * terminal offers them (Codex 0.172.0). They are Codex's words: never translated.
 */
export const SETUP_ELEVATED = 'Set up default sandbox (requires Administrator permissions)';
export const SETUP_UNELEVATED = 'Use non-admin sandbox (higher risk if prompt injected)';
/** A goal's states in which the tool stopped working on it before reaching it. */
const GOAL_STOPPED: ReadonlySet<string> = new Set(['blocked', 'usageLimited', 'budgetLimited']);
/** How much of a goal's objective its line shows. */
const GOAL_SHOWN = 120;
/** The default kind waits on Windows' administrator prompt: the person may take a while. */
const SANDBOX_SETUP_WAIT_MS = 10 * 60_000;

export class CodexSession implements DriverSession {
  private readonly deps: SessionDeps;
  private readonly options: CodexSessionOptions;
  private connection: Connection | null = null;
  private threadId: string | null = null;
  private models: Model[] = [];
  private defaults: ToolDefaults = { model: null, effort: null };
  private wanted: ResolvedValues | null = null;
  private applied: {
    model: string | null;
    effort: string | null;
    approvalPolicy: ApprovalPolicy | null;
    sandbox: SandboxPolicy | null;
  } = { model: null, effort: null, approvalPolicy: null, sandbox: null };
  private activeTurn: string | null = null;
  private lastEndedTurn: string | null = null;
  private turnModel: string | null = null;
  private starting: Promise<unknown> | null = null;
  private lastError: string | null = null;
  private readonly early: [string, unknown][] = [];
  private readonly tracked = new Map<string, Tracked>();
  /** Sub-agents the turn started: their starting calls stay open while they work. */
  private readonly agents = new CodexAgents();
  private readonly texts = new Map<string, OpenText>();
  private readonly reasoning = new Map<string, OpenText>();
  private readonly dirty = new Set<string>();
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly pending = new Map<string, PendingRequest>();
  private readonly warned = new Set<string>();
  /** The state of the thread's goal as last said in the thread. */
  private goalSaid: string | null = null;
  private readingLimits = false;
  private closing: Promise<void> | null = null;
  private closedEmitted = false;
  /** Work in progress, by item: a command, a call, a compaction, a rest between two checks. */
  private readonly working = new Set<string>();
  /** The end of a turn nobody watches whose tool fell silent (`../unattended`). */
  private readonly unattended: UnattendedTurn;
  /** Set when that end came: why, in words. */
  private silenced: string | null = null;
  /** Codex's Windows sandbox readiness, read once when the session opens; null when not asked. */
  private sandboxStatus: Promise<string | null> = Promise.resolve(null);
  /** The setup is offered once per session: a "not now" is not asked again. */
  private sandboxOffered = false;
  /** The setup question or the setup itself, while one is open. */
  private sandboxWait: AbortController | null = null;
  private sandboxDone: ((result: { success: boolean; error: string | null }) => void) | null = null;

  constructor(deps: SessionDeps, options: CodexSessionOptions) {
    this.deps = deps;
    this.options = options;
    this.unattended = new UnattendedTurn({
      times: deps.silence,
      open: () => {
        if (this.pending.size > 0) return 'person';
        return this.working.size > 0 || this.agents.working ? 'work' : null;
      },
      end: (ms) => this.fellSilent(ms),
    });
    if (deps.missing.has('turn/steer')) {
      (this as { steer?: unknown }).steer = undefined;
    }
  }

  /** The tool's id for this conversation. */
  get providerSessionId(): string | null {
    return this.threadId;
  }

  private emit(event: DriverEvent): void {
    try {
      this.options.onEvent(event);
    } catch (error) {
      this.deps.log.warn('codex: the engine failed on an event', {
        type: event.type,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  /** Starts the process, reads the tool's lists, and starts or resumes the thread. */
  async open(): Promise<void> {
    if (!isFolder(this.options.cwd)) throw new Error(this.deps.strings.noFolder(this.options.cwd));
    const { config, env } = sessionConfig(this.options);
    const connection = await Connection.open(this.deps.starter, {
      cwd: this.options.cwd,
      env: { ...this.options.env, ...env },
      client: this.deps.client,
      log: this.deps.log,
      handlers: {
        onNotification: (method, params) => this.notification(method, params),
        onRequest: (method, params, id) => this.serverRequest(method, params, id),
      },
    });
    this.connection = connection;
    connection.rpc.onClose((reason) => this.processGone(reason));
    try {
      [this.models, this.defaults] = await Promise.all([
        connection.models(),
        connection.defaults(this.options.cwd),
      ]);
      this.wanted = resolveValues(this.models, this.defaults, this.options.controls);
      const wanted = this.wanted;
      if (wanted?.effort) config.model_reasoning_effort = wanted.effort;
      const common = {
        cwd: this.options.cwd,
        model: wanted?.model ?? null,
        approvalPolicy: wanted?.approvalPolicy ?? 'untrusted',
        sandbox: wanted?.sandbox ?? 'workspace-write',
        config: Object.keys(config).length > 0 ? config : null,
        developerInstructions: this.options.instructions,
      };
      const reply: {
        thread?: { id?: unknown };
        model?: unknown;
        reasoningEffort?: unknown;
        approvalPolicy?: unknown;
        sandbox?: unknown;
      } = this.options.resume
        ? await connection.rpc.request(this.options.fork ? 'thread/fork' : 'thread/resume', {
            ...common,
            threadId: this.options.resume,
            excludeTurns: true,
          })
        : await connection.rpc.request('thread/start', common);
      const threadId = reply.thread?.id;
      if (typeof threadId !== 'string') throw new Error('The tool returned no thread id.');
      this.threadId = threadId;
      this.applied = {
        model: typeof reply.model === 'string' ? reply.model : null,
        effort: typeof reply.reasoningEffort === 'string' ? reply.reasoningEffort : null,
        approvalPolicy:
          typeof reply.approvalPolicy === 'string'
            ? (reply.approvalPolicy as ApprovalPolicy)
            : null,
        sandbox:
          typeof reply.sandbox === 'object' && reply.sandbox !== null
            ? (reply.sandbox as SandboxPolicy)
            : null,
      };
      this.emit({ type: 'session', providerSessionId: threadId });
      // The thread had Persistent on, and the tool does not offer it with its model now (another
      // version, another account's list): its control goes to the level, and a line says so.
      if (this.options.controls[CONTROL.effort] === PERSISTENT && wanted?.effort) {
        if (wanted.effort !== PERSISTENT) {
          this.emit({ type: 'control', id: CONTROL.effort, value: wanted.effort });
          this.say('warn', 'persistentUnavailable', this.deps.strings.persistentUnavailable);
        }
      }
      for (const [method, params] of this.early.splice(0)) this.notification(method, params);
      this.sandboxStatus = this.checkSandbox();
    } catch (error) {
      await this.close();
      throw error;
    }
  }

  // ------------------------------------------------------------- turns

  private input(input: TurnInput): UserInput[] {
    const model = this.models.find((entry) => entry.model === (this.wanted?.model ?? ''));
    if (model === undefined || model.inputModalities.includes('image')) return buildInput(input);
    // A model that looks at no pictures still gets them: as paths, like any other file.
    const attachments = input.attachments.map((attachment) =>
      attachment.kind === 'image' ? { ...attachment, kind: 'file' as const } : attachment,
    );
    return buildInput({ ...input, attachments });
  }

  private rpc() {
    const connection = this.connection;
    if (!connection || connection.rpc.closed || !this.threadId) {
      throw new Error(this.deps.strings.exited('closed'));
    }
    return { rpc: connection.rpc, threadId: this.threadId };
  }

  async send(input: TurnInput): Promise<void> {
    this.rpc();
    if (this.activeTurn || this.starting) throw new Error(this.deps.strings.turnRunning);
    if (!(await this.offerSandboxSetup())) {
      // Stopped while the person was asked: the turn ends without reaching the tool.
      this.emit({ type: 'turnEnded', status: 'interrupted', model: null, error: null });
      return;
    }
    const { rpc, threadId } = this.rpc();
    const wanted = this.wanted;
    const params: Record<string, unknown> = { threadId, input: this.input(input) };
    if (wanted) {
      if (wanted.model !== this.applied.model) params.model = wanted.model;
      if (wanted.effort !== null && wanted.effort !== this.applied.effort)
        params.effort = wanted.effort;
      if (wanted.approvalPolicy !== this.applied.approvalPolicy) {
        params.approvalPolicy = wanted.approvalPolicy;
      }
      if (wanted.sandbox !== sandboxMode(this.applied.sandbox)) {
        params.sandboxPolicy = sandboxPolicyFor(
          wanted.sandbox,
          this.options.additionalDirectories,
          this.applied.sandbox,
        );
      }
    }
    this.lastError = null;
    this.turnModel = wanted?.model ?? this.applied.model;
    if (input.unattended === true) this.unattended.start();
    else this.unattended.stop();
    const starting = rpc.request<{ turn?: Turn }>('turn/start', params);
    this.starting = starting;
    try {
      const reply = await starting;
      const id = reply.turn?.id;
      if (id && reply.turn?.status === 'inProgress' && id !== this.lastEndedTurn)
        this.activeTurn ??= id;
      this.applied = {
        model: (params.model as string | undefined) ?? this.applied.model,
        effort: (params.effort as string | undefined) ?? this.applied.effort,
        approvalPolicy:
          (params.approvalPolicy as ApprovalPolicy | undefined) ?? this.applied.approvalPolicy,
        sandbox: (params.sandboxPolicy as SandboxPolicy | undefined) ?? this.applied.sandbox,
      };
    } catch (error) {
      // No turn began: there is no silence to end.
      this.unattended.stop();
      throw error;
    } finally {
      this.starting = null;
    }
  }

  async steer(input: TurnInput): Promise<void> {
    const { rpc, threadId } = this.rpc();
    if (this.starting) await this.starting.catch(() => undefined);
    const turnId = this.activeTurn;
    if (!turnId) throw new Error(this.deps.strings.noTurn);
    this.unattended.sign();
    await rpc.request('turn/steer', { threadId, input: this.input(input), expectedTurnId: turnId });
  }

  async interrupt(): Promise<void> {
    this.sandboxWait?.abort();
    if (this.starting) await this.starting.catch(() => undefined);
    const turnId = this.activeTurn;
    const connection = this.connection;
    if (!turnId || !connection || connection.rpc.closed || !this.threadId) return;
    try {
      await connection.rpc.request('turn/interrupt', { threadId: this.threadId, turnId }, 15_000);
    } catch (error) {
      this.deps.log.debug('codex: interrupt was refused', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
    for (const entry of this.pending.values()) entry.controller.abort();
  }

  async setControl(id: string, value: string): Promise<'applied' | 'nextTurn' | 'restartNeeded'> {
    const current: Record<string, string> = {};
    const wanted = this.wanted;
    if (wanted) {
      current[CONTROL.model] = wanted.model;
      if (wanted.effort) current[CONTROL.effort] = wanted.effort;
      current[CONTROL.approvalPolicy] = wanted.approvalPolicy;
      current[CONTROL.sandbox] = wanted.sandbox;
    }
    const strings = this.deps.strings;
    switch (id) {
      case CONTROL.model: {
        const model = pickableModels(this.models, this.defaults).find(
          (entry) => entry.model === value,
        );
        if (!model) throw new Error(strings.unknownOption(id, value));
        current[CONTROL.model] = value;
        break;
      }
      case CONTROL.effort: {
        // A level the model lists, or Persistent where the tool offers it with the model.
        const next = resolveValues(this.models, this.defaults, { ...current, [id]: value });
        if (next?.effort !== value) throw new Error(strings.unknownOption(id, value));
        current[CONTROL.effort] = value;
        break;
      }
      case CONTROL.approvalPolicy:
      case CONTROL.sandbox: {
        const next = resolveValues(this.models, this.defaults, { ...current, [id]: value });
        const accepted = id === CONTROL.sandbox ? next?.sandbox : next?.approvalPolicy;
        if (accepted !== value) throw new Error(strings.unknownOption(id, value));
        current[id] = value;
        break;
      }
      default:
        throw new Error(strings.unknownControl(id));
    }
    this.wanted = resolveValues(this.models, this.defaults, current);
    return 'nextTurn';
  }

  close(): Promise<void> {
    if (this.closing) return this.closing;
    this.closing = (async () => {
      this.sandboxWait?.abort();
      for (const entry of this.pending.values()) entry.controller.abort();
      if (this.flushTimer) clearTimeout(this.flushTimer);
      this.flushTimer = null;
      if (this.connection) await this.connection.close();
      this.processGone(null);
    })();
    return this.closing;
  }

  /**
   * The turn is over although the tool never said so: its process holds it, and would hold the
   * next message behind it, so it is stopped. The conversation goes on in a new one.
   */
  private fellSilent(ms: number): void {
    if (this.closing || this.closedEmitted) return;
    this.deps.log.warn('codex: a turn nobody watches fell silent', { ms });
    this.silenced = this.deps.silentWords(ms);
    void this.close();
  }

  private processGone(reason: string | null): void {
    if (this.closedEmitted) return;
    this.closedEmitted = true;
    this.unattended.stop();
    for (const entry of this.pending.values()) entry.controller.abort();
    const tail = this.connection?.server.stderrTail() ?? '';
    const error =
      this.silenced ??
      (reason === null ? null : this.deps.strings.exited(tail ? `${reason}: ${tail}` : reason));
    if (this.activeTurn || (this.silenced !== null && this.starting !== null)) {
      this.endOpenItems();
      this.emit({
        type: 'turnEnded',
        status: this.closing && this.silenced === null ? 'interrupted' : 'failed',
        model: this.turnModel,
        error,
      });
      this.activeTurn = null;
    }
    this.emit({ type: 'closed', error });
  }

  /**
   * Codex's Windows sandbox, as Codex reports it (`windowsSandbox/readiness`:
   * `ready`, `notConfigured`, `updateRequired`). Until it is ready, Codex runs
   * no command in it: a turn that needs one waits on approvals and writes
   * nothing. The notice says so as soon as the session opens.
   */
  private async checkSandbox(): Promise<string | null> {
    if (this.deps.platform !== 'win32' || this.wanted?.sandbox === 'danger-full-access') {
      return null;
    }
    if (this.deps.missing.has('windowsSandbox/readiness')) return null;
    const connection = this.connection;
    if (!connection) return null;
    try {
      const reply: { status?: unknown } = await connection.rpc.request(
        'windowsSandbox/readiness',
        null,
      );
      if (typeof reply.status !== 'string') return null;
      if (reply.status !== 'ready') {
        this.emit({
          type: 'notice',
          level: 'warn',
          code: 'sandboxNotReady',
          text: this.deps.strings.sandboxNotReady(reply.status),
          resetsAt: null,
        });
      }
      return reply.status;
    } catch (error) {
      if (!isMissingMethod(error, 'windowsSandbox/readiness')) {
        this.deps.log.debug('codex: sandbox readiness unknown', {
          error: error instanceof Error ? error.message : String(error),
        });
      }
      return null;
    }
  }

  /**
   * Before the first message of a session whose sandbox is not ready, offers
   * Codex's own way out, in its own words: its setup (`windowsSandbox/setupStart`,
   * the same two kinds Codex offers in its terminal: the default one, which
   * asks Windows for administrator rights, or the non-admin one). Asked once per
   * session; "Not now" lets the message go as it is. Resolves false when the
   * person stopped the turn while asked.
   */
  private async offerSandboxSetup(): Promise<boolean> {
    if (this.sandboxOffered) return true;
    const status = await this.sandboxStatus;
    if (status === null || status === 'ready') return true;
    if (this.deps.missing.has('windowsSandbox/setupStart')) return true;
    if (this.wanted?.sandbox === 'danger-full-access') return true;
    this.sandboxOffered = true;
    const strings = this.deps.strings;
    const wait = new AbortController();
    this.sandboxWait = wait;
    try {
      const answer = await this.options.onRequest(
        {
          id: `sandbox-${this.threadId ?? 'new'}`,
          type: 'question',
          title: strings.sandboxSetup(status),
          detail: null,
          questions: [],
          choices: [
            { id: 'elevated', label: SETUP_ELEVATED, role: 'allow' },
            { id: 'unelevated', label: SETUP_UNELEVATED, role: 'other' },
            // The way out, not a denial: nothing typed with it would reach Codex.
            { id: 'later', label: strings.sandboxLater, role: 'other', dismisses: true },
          ],
          state: 'pending',
          answeredWith: null,
        },
        wait.signal,
      );
      const mode = answer.choiceId;
      if (mode !== 'elevated' && mode !== 'unelevated') {
        this.notice('warn', 'sandboxSkipped', strings.sandboxSkipped);
        return true;
      }
      const result = await this.setUpSandbox(mode, wait.signal);
      if (result === null) return !wait.signal.aborted;
      if (result.success) {
        this.sandboxStatus = Promise.resolve('ready');
        this.notice('info', 'sandboxReady', strings.sandboxReady);
      } else this.notice('error', 'sandboxSetupFailed', strings.sandboxFailed(result.error ?? ''));
      return true;
    } catch (error) {
      if (wait.signal.aborted) return false;
      this.deps.log.warn('codex: sandbox setup was not offered', {
        error: maskSecrets(error instanceof Error ? error.message : String(error)),
      });
      return true;
    } finally {
      this.sandboxWait = null;
      this.sandboxDone = null;
    }
  }

  /**
   * "Ask again" after "Not now": the same question comes back before the next message, from the
   * readiness this session knows (a setup it ran makes it ready). Runs nothing itself.
   */
  async offerSetupAgain(): Promise<boolean> {
    if (this.sandboxWait !== null) return false;
    if (this.deps.missing.has('windowsSandbox/setupStart')) return false;
    if (this.wanted?.sandbox === 'danger-full-access') return false;
    const status = await this.sandboxStatus;
    if (status === null || status === 'ready') return false;
    this.sandboxOffered = false;
    this.notice('info', 'sandboxOfferedAgain', this.deps.strings.sandboxAgain);
    return true;
  }

  /**
   * Runs Codex's setup and waits for `windowsSandbox/setupCompleted`. The
   * default kind waits on the person at Windows' administrator prompt, so the
   * wait is long; null when stopped or when Codex never said.
   */
  private async setUpSandbox(
    mode: 'elevated' | 'unelevated',
    signal: AbortSignal,
  ): Promise<{ success: boolean; error: string | null } | null> {
    const connection = this.connection;
    if (!connection) return null;
    const completed = new Promise<{ success: boolean; error: string | null } | null>((resolve) => {
      const timer = setTimeout(() => {
        this.notice('warn', 'sandboxSetupUnknown', this.deps.strings.sandboxNoAnswer);
        resolve(null);
      }, SANDBOX_SETUP_WAIT_MS);
      timer.unref?.();
      signal.addEventListener('abort', () => {
        clearTimeout(timer);
        resolve(null);
      });
      this.sandboxDone = (result) => {
        clearTimeout(timer);
        resolve(result);
      };
    });
    const started: { started?: unknown } = await connection.rpc.request(
      'windowsSandbox/setupStart',
      { mode, cwd: this.options.cwd },
    );
    if (started.started === false) {
      // Codex said no setup started: it reports why in its completion, or not at all.
      this.sandboxDone?.({ success: false, error: null });
    }
    return completed;
  }

  // ----------------------------------------------------- notifications

  private notification(method: string, raw: unknown): void {
    // Also what a sub-agent's thread says, and an error the tool is about to try again after.
    this.unattended.sign();
    const params = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
    const thread = params.threadId;
    if (typeof thread === 'string') {
      if (this.threadId === null) {
        this.early.push([method, raw]);
        return;
      }
      if (thread !== this.threadId) return;
    }
    const strings = this.deps.strings;
    switch (method) {
      case 'turn/started': {
        const turn = params.turn as Turn | undefined;
        if (turn?.id) this.activeTurn = turn.id;
        this.emit({ type: 'turnStarted', model: this.turnModel ?? this.applied.model });
        return;
      }
      case 'turn/completed':
        this.turnCompleted(params.turn as Turn | undefined);
        return;
      case 'item/started':
      case 'item/completed':
        this.item(method === 'item/completed', params);
        return;
      case 'item/agentMessage/delta':
        this.textDelta(this.texts, 'text', params.itemId, params.delta, null);
        return;
      case 'item/reasoning/summaryTextDelta':
        this.textDelta(
          this.reasoning,
          'reasoning',
          params.itemId,
          params.delta,
          params.summaryIndex,
        );
        return;
      case 'item/commandExecution/outputDelta': {
        const tracked =
          typeof params.itemId === 'string' ? this.tracked.get(params.itemId) : undefined;
        if (tracked?.output && typeof params.delta === 'string') {
          tracked.output.append(params.delta);
          this.markDirty(tracked.item.id);
        }
        return;
      }
      case 'item/fileChange/patchUpdated': {
        const tracked =
          typeof params.itemId === 'string' ? this.tracked.get(params.itemId) : undefined;
        if (tracked && tracked.item.type === 'fileChange' && Array.isArray(params.changes)) {
          tracked.item = { ...tracked.item, changes: params.changes as FileUpdateChange[] };
          this.markDirty(tracked.item.id);
        }
        return;
      }
      case 'turn/plan/updated': {
        const plan = Array.isArray(params.plan) ? params.plan : [];
        this.emit({
          type: 'plan',
          steps: plan
            .filter(
              (step): step is { step: string; status: string } => typeof step?.step === 'string',
            )
            .map((step) => ({
              text: step.step,
              status:
                step.status === 'completed'
                  ? 'done'
                  : step.status === 'inProgress'
                    ? 'active'
                    : 'pending',
            })),
        });
        return;
      }
      case 'thread/tokenUsage/updated': {
        const usage = params.tokenUsage as
          | { last?: { totalTokens?: unknown }; modelContextWindow?: unknown }
          | undefined;
        const used = usage?.last?.totalTokens;
        if (typeof used === 'number') {
          this.emit({
            type: 'context',
            usedTokens: used,
            windowTokens:
              typeof usage?.modelContextWindow === 'number' ? usage.modelContextWindow : null,
          });
        }
        return;
      }
      case 'account/rateLimits/updated': {
        const snapshot = params.rateLimits as RateLimitSnapshot | undefined;
        if (!snapshot) return;
        this.deps.limits.applyUpdate(snapshot);
        this.emit({ type: 'limits', limits: this.deps.limits.toLimits(this.deps.account()) });
        if (!this.deps.limits.hasFullRead && !this.readingLimits) void this.readLimits();
        return;
      }
      case 'model/rerouted': {
        const from = String(params.fromModel ?? '');
        const to = String(params.toModel ?? '');
        if (to) this.turnModel = to;
        this.notice(
          'warn',
          'modelRerouted',
          strings.rerouted(from, to, String(params.reason ?? '')),
        );
        return;
      }
      case 'error': {
        const error = params.error as { message?: unknown; codexErrorInfo?: unknown } | undefined;
        const message = typeof error?.message === 'string' ? error.message : '';
        if (params.willRetry === true) {
          this.notice('warn', 'retrying', message);
          return;
        }
        this.lastError = message || this.lastError;
        if (error?.codexErrorInfo === 'usageLimitExceeded') {
          this.emit({
            type: 'notice',
            level: 'error',
            code: 'limitReached',
            text: message,
            resetsAt: this.deps.limits.reachedResetAt(),
          });
        }
        return;
      }
      case 'warning':
      case 'guardianWarning':
        if (typeof params.message === 'string') this.notice('warn', method, params.message);
        return;
      case 'configWarning':
      case 'deprecationNotice': {
        const summary = typeof params.summary === 'string' ? params.summary : '';
        const details = typeof params.details === 'string' ? params.details : '';
        if (summary)
          this.notice(
            method === 'configWarning' ? 'warn' : 'info',
            method,
            [summary, details].filter(Boolean).join('\n'),
          );
        return;
      }
      case 'windowsSandbox/setupCompleted': {
        this.sandboxDone?.({
          success: params.success === true,
          error: typeof params.error === 'string' ? maskSecrets(params.error) : null,
        });
        return;
      }
      case 'windows/worldWritableWarning': {
        if (params.failedScan === true) {
          this.notice('warn', 'worldWritable', strings.worldWritableScanFailed);
          return;
        }
        const paths = Array.isArray(params.samplePaths) ? params.samplePaths.map(String) : [];
        const more = typeof params.extraCount === 'number' ? params.extraCount : 0;
        if (paths.length > 0)
          this.notice('warn', 'worldWritable', strings.worldWritable(paths.join(', '), more));
        return;
      }
      case 'mcpServer/startupStatus/updated': {
        const name = String(params.name ?? '');
        const ours = this.options.toolServers.some(
          (server) => server.name.replace(/[^A-Za-z0-9_-]/g, '_') === name,
        );
        if (ours && params.status === 'failed') {
          const error =
            typeof params.error === 'string' ? params.error : String(params.failureReason ?? '');
          this.notice('warn', 'toolServerFailed', strings.toolServerFailed(name, error));
        }
        return;
      }
      case 'thread/settings/updated': {
        const settings = params.threadSettings as { effort?: unknown } | undefined;
        if (settings !== undefined && 'effort' in settings) this.persistentHeld(settings.effort);
        return;
      }
      case 'thread/goal/updated': {
        const goal = params.goal as { status?: unknown; objective?: unknown } | undefined;
        if (typeof goal?.status !== 'string') return;
        this.goalChanged(goal.status, typeof goal.objective === 'string' ? goal.objective : '');
        return;
      }
      case 'thread/goal/cleared':
        this.goalChanged('cleared', '');
        return;
      case 'serverRequest/resolved': {
        const id = params.requestId;
        const entry = this.pending.get(this.requestKey(id as RequestId));
        if (entry) {
          entry.settledByTool = true;
          entry.controller.abort();
        }
        return;
      }
      default:
        return;
    }
  }

  private notice(level: 'info' | 'warn' | 'error', code: string, text: string): void {
    if (text === '') return;
    if (level !== 'error') {
      if (this.warned.has(text)) return;
      this.warned.add(text);
    }
    this.emit({ type: 'notice', level, code, text, resetsAt: null });
  }

  /**
   * The tool's own account of the effort the thread runs with. One thing is read from it:
   * Persistent that the tool had taken and no longer holds. Its catalogue stopped listing the
   * mode for the model, and the tool put the model's level in its place (`normalize` in
   * codex-rs/core/src/session/model_catalog_settings.rs, tag rust-v0.179.0). The thread's
   * control goes to that level and a line says why. A report that arrives before the tool has
   * taken the mode says nothing about it and is left alone.
   */
  private persistentHeld(reported: unknown): void {
    const wanted = this.wanted;
    if (wanted?.effort !== PERSISTENT || this.applied.effort !== PERSISTENT) return;
    // A level, or none: the tool then runs the model at its own.
    const effort = typeof reported === 'string' ? reported : reported === null ? null : undefined;
    if (effort === undefined || effort === PERSISTENT) return;
    this.applied = { ...this.applied, effort };
    this.wanted = resolveValues(this.models, this.defaults, {
      [CONTROL.model]: wanted.model,
      ...(effort === null ? {} : { [CONTROL.effort]: effort }),
      [CONTROL.approvalPolicy]: wanted.approvalPolicy,
      [CONTROL.sandbox]: wanted.sandbox,
    });
    const level = this.wanted?.effort ?? null;
    if (level !== null) this.emit({ type: 'control', id: CONTROL.effort, value: level });
    this.say('warn', 'persistentUnavailable', this.deps.strings.persistentUnavailable);
  }

  /** A line each time it happens; `notice` says a same text once in a session. */
  private say(level: 'info' | 'warn', code: string, text: string): void {
    this.emit({ type: 'notice', level, code, text, resetsAt: null });
  }

  /**
   * The thread's goal, as the tool reports it (`thread/goal/updated`, `thread/goal/cleared`).
   * It reports the goal's counters often and its state seldom: a line is written when the state
   * or the objective changes, each time it does.
   */
  private goalChanged(status: string, objective: string): void {
    const state = `${status}\n${objective}`;
    if (state === this.goalSaid) return;
    this.goalSaid = state;
    const text = this.deps.strings.goal(status, objective.trim().slice(0, GOAL_SHOWN));
    this.say(GOAL_STOPPED.has(status) ? 'warn' : 'info', `goal.${status}`, text);
  }

  private async readLimits(): Promise<void> {
    const connection = this.connection;
    if (!connection || this.deps.missing.has('account/rateLimits/read')) return;
    // Several sparse updates can arrive in one chunk before the read answers.
    this.readingLimits = true;
    try {
      const read: RateLimitsRead = await connection.rpc.request('account/rateLimits/read', null);
      if (read?.rateLimits) {
        this.deps.limits.applyRead(read);
        this.emit({ type: 'limits', limits: this.deps.limits.toLimits(this.deps.account()) });
      }
    } catch {
      // The sparse update already went out; a later read will complete it.
    } finally {
      this.readingLimits = false;
    }
  }

  private textDelta(
    store: Map<string, OpenText>,
    type: 'text' | 'reasoning',
    itemId: unknown,
    delta: unknown,
    part: unknown,
  ): void {
    if (typeof itemId !== 'string' || typeof delta !== 'string' || delta === '') return;
    let open = store.get(itemId);
    if (!open) {
      open = { text: '', emitted: false, part: 0 };
      store.set(itemId, open);
    }
    let piece = delta;
    if (typeof part === 'number' && part > open.part) {
      if (open.text !== '') piece = `\n\n${piece}`;
      open.part = part;
    }
    open.text += piece;
    open.emitted = true;
    this.emit({ type, id: itemId, delta: piece });
  }

  private closeText(
    store: Map<string, OpenText>,
    kind: 'text' | 'reasoning',
    id: string,
    finalText: string | null,
  ): void {
    const open = store.get(id);
    store.delete(id);
    const text = finalText ?? open?.text ?? null;
    if (!open?.emitted) {
      if (!text) return;
      this.emit({ type: kind, id, delta: text });
    }
    if (kind === 'text') this.emit({ type: 'textDone', id, text: text ?? '' });
    else this.emit({ type: 'reasoningDone', id, text });
  }

  private item(completed: boolean, params: Record<string, unknown>): void {
    const item = readItem(params.item);
    if (!item) return;
    if (completed) this.working.delete(item.id);
    else if (!SPOKEN.has(item.type)) this.working.add(item.id);
    const raw = params.item as { startedAtMs?: unknown; completedAtMs?: unknown };
    const at = (value: unknown, fallback: number) => (typeof value === 'number' ? value : fallback);
    switch (item.type) {
      case 'agentMessage':
        if (completed) this.closeText(this.texts, 'text', item.id, item.text ?? null);
        return;
      case 'reasoning': {
        if (!completed) return;
        const summary = (item.summary ?? []).filter((part) => part !== '').join('\n\n');
        const content = (item.content ?? []).filter((part) => part !== '').join('\n\n');
        this.closeText(
          this.reasoning,
          'reasoning',
          item.id,
          summary || this.reasoning.get(item.id)?.text || content || null,
        );
        return;
      }
      case 'contextCompaction':
        if (completed) this.notice('info', 'compacted', this.deps.strings.compacted);
        return;
      case 'sleep':
        // Said once when it begins: the tool waits, then checks the work again by itself.
        if (!completed && typeof item.durationMs === 'number') {
          const minutes = Math.max(1, Math.round(item.durationMs / 60_000));
          this.say('info', 'resting', this.deps.strings.resting(minutes));
        }
        return;
      case 'userMessage':
      case 'plan':
      case 'other':
        return;
      default:
        break;
    }
    const now = Date.now();
    let tracked = this.tracked.get(item.id);
    if (!tracked) {
      tracked = {
        item,
        startedAt: at(raw.startedAtMs, at(params.startedAtMs, now)),
        endedAt: null,
        output: item.type === 'commandExecution' ? new OutputTail() : null,
      };
      this.tracked.set(item.id, tracked);
    }
    tracked.item = item;
    if (completed) {
      tracked.endedAt = at(raw.completedAtMs, at(params.completedAtMs, now));
      if (item.type === 'commandExecution' && item.aggregatedOutput && tracked.output) {
        tracked.output.set(item.aggregatedOutput);
      }
      this.dirty.delete(item.id);
      this.emitTool(tracked);
      this.tracked.delete(item.id);
      return;
    }
    this.emitTool(tracked);
  }

  private emitTool(tracked: Tracked): void {
    const own = toolsFromItem(
      tracked.item,
      { startedAt: tracked.startedAt, endedAt: tracked.endedAt },
      tracked.output,
    );
    const events =
      tracked.item.type === 'collabAgentToolCall'
        ? this.agents.events(tracked.item, own, Date.now())
        : own;
    for (const event of events) {
      this.emit({
        type: 'tool',
        id: event.id,
        tool: event.tool,
        ...(event.media === undefined ? {} : { media: event.media }),
      });
    }
  }

  private markDirty(id: string): void {
    this.dirty.add(id);
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      this.flush();
    }, TOOL_FLUSH_MS);
  }

  private flush(): void {
    for (const id of this.dirty) {
      const tracked = this.tracked.get(id);
      if (tracked) this.emitTool(tracked);
    }
    this.dirty.clear();
  }

  private endOpenItems(): void {
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = null;
    this.flush();
    for (const id of [...this.texts.keys()]) this.closeText(this.texts, 'text', id, null);
    for (const id of [...this.reasoning.keys()])
      this.closeText(this.reasoning, 'reasoning', id, null);
    this.tracked.clear();
  }

  private turnCompleted(turn: Turn | undefined): void {
    if (turn?.id && this.activeTurn && turn.id !== this.activeTurn) return;
    this.unattended.stop();
    this.working.clear();
    this.endOpenItems();
    for (const entry of this.pending.values()) entry.controller.abort();
    const status =
      turn?.status === 'interrupted' || turn?.status === 'failed' ? turn.status : 'completed';
    const wireError = turn?.error
      ? [turn.error.message, turn.error.additionalDetails].filter(Boolean).join('\n')
      : null;
    this.emit({
      type: 'turnEnded',
      status,
      model: this.turnModel ?? this.applied.model,
      error: status === 'failed' ? (wireError ?? this.lastError) : null,
    });
    this.lastEndedTurn = turn?.id ?? this.activeTurn;
    this.activeTurn = null;
    this.lastError = null;
  }

  // ------------------------------------------------------------ requests

  private requestKey(id: RequestId): string {
    return `${this.threadId ?? 'thread'}:${String(id)}`;
  }

  private mapRequest(method: string, params: unknown, key: string): MappedRequest | null {
    if (typeof params !== 'object' || params === null) return null;
    switch (method) {
      case 'item/commandExecution/requestApproval':
        return commandApproval(key, params as CommandApprovalParams, this.deps.strings);
      case 'item/fileChange/requestApproval': {
        const request = params as FileChangeApprovalParams;
        const tracked = this.tracked.get(request.itemId);
        const changes = tracked?.item.type === 'fileChange' ? tracked.item.changes : [];
        const first = changes[0];
        const detail = first
          ? (() => {
              const { added, removed, patch } = changeStats(first);
              return { type: 'edit' as const, path: first.path, added, removed, patch };
            })()
          : null;
        return fileChangeApproval(
          key,
          request,
          detail,
          changes.map((change) => change.path),
          this.deps.strings,
        );
      }
      case 'item/permissions/requestApproval':
        return permissionsApproval(key, params as PermissionsApprovalParams, this.deps.strings);
      case 'item/tool/requestUserInput':
        return userInput(key, params as UserInputParams);
      case 'mcpServer/elicitation/request': {
        const request = params as ElicitationParams;
        return request.mode === 'form' || request.mode === 'url'
          ? elicitation(key, request, this.deps.strings)
          : null;
      }
      default:
        return null;
    }
  }

  private async serverRequest(method: string, params: unknown, id: RequestId): Promise<unknown> {
    const thread = (params as { threadId?: unknown } | null)?.threadId;
    if (typeof thread === 'string' && this.threadId !== null && thread !== this.threadId) {
      throw new RpcFailure(method, METHOD_NOT_FOUND, `${method} is not handled for other threads.`);
    }
    const key = this.requestKey(id);
    const mapped = this.mapRequest(method, params, key);
    if (!mapped) throw new RpcFailure(method, METHOD_NOT_FOUND, `${method} is not supported.`);
    const entry: PendingRequest = {
      controller: new AbortController(),
      mapped,
      settledByTool: false,
    };
    this.pending.set(key, entry);
    // An approval names the item it is about: a decline marks that call as the person's refusal.
    const itemId = (params as { itemId?: unknown } | null)?.itemId;
    try {
      const answer: RequestAnswer = await this.options.onRequest(
        typeof itemId === 'string'
          ? { ...(mapped.request satisfies PersonRequest), toolId: itemId }
          : mapped.request,
        entry.controller.signal,
      );
      if (entry.settledByTool) return NO_REPLY;
      return mapped.reply(answer);
    } catch (error) {
      if (entry.settledByTool) return NO_REPLY;
      if (!entry.controller.signal.aborted) {
        this.deps.log.warn('codex: a request could not be answered', {
          method,
          error: maskSecrets(error instanceof Error ? error.message : String(error)),
        });
      }
      return mapped.cancelled();
    } finally {
      this.pending.delete(key);
      this.unattended.sign();
    }
  }
}
