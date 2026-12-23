/**
 * The Grok driver: the installed `grok` CLI as an Agent Client Protocol agent
 * (`grok agent --no-leader stdio`). `--no-leader` keeps it from attaching to
 * or starting its shared background service, so nothing outlives the app.
 *
 * One agent process per session. Controls come from what Grok reports at run
 * time. The permission mode goes out as both of Grok's `_meta` flags on every
 * open, so always-approve is never on unless chosen. The flags cannot turn
 * Auto-review off when Grok's own settings start a session in it (Grok 1.0.96
 * seeds it from another tool's default mode); a call Grok then approves
 * without asking is reported once per session as a notice.
 */

import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type {
  Capability,
  EarlierSession,
  ProviderLimits,
  SessionControl,
} from '../../../../shared/sessions.ts';
import type {
  DriverContext,
  DriverFactory,
  DriverSession,
  HomeAccount,
  ProviderDriver,
  ProviderProbe,
  SessionOptions,
} from '../../driver.ts';
import { listEarlierSessions, listsSessions } from '../acp/earlier.ts';
import { onPath, resolveExecutable } from '../acp/executable.ts';
import { handshake } from '../acp/handshake.ts';
import { RpcFailure } from '../acp/jsonrpc.ts';
import {
  type CommandRunner,
  heldRunner,
  heldStarter,
  type ProcessStarter,
  runCommand,
  startProcess,
} from '../acp/process.ts';
import { type ConfigOption, type InitializeResult, isRecord } from '../acp/protocol.ts';
import { type AcpHooks, AcpSession } from '../acp/session.ts';
import { acpWords } from '../acp/strings.ts';
import { DriverLife } from '../lifecycle.ts';
import {
  buildControls,
  CONFIG_IDS,
  CONTROL,
  type GrokCatalog,
  isPermissionMode,
  modeMeta,
  parseModelState,
  resolveValues,
} from './controls.ts';
import { grokLimits, grokPlan, usageMethods } from './limits.ts';
import { isUnifiedGrok, offersCachedSignIn, WHOAMI_ARGS, whoamiSignedIn } from './signin.ts';
import { grokWords } from './strings.ts';
import { grokToolHooks } from './tools.ts';

export const GROK_ARGS = ['agent', '--no-leader', 'stdio'] as const;

/**
 * Grok's own per-process switch for its updater. Its docs (1.0.106): the stdio agent
 * updates itself in the background when it runs from its managed install
 * (`~/.grok/bin`), which is where the app finds it; agent hosts set this. An update
 * is the person's to start, from Tools.
 */
export const GROK_ENV: Readonly<Record<string, string>> = { GROK_DISABLE_AUTOUPDATER: '1' };

/**
 * The arguments for a session: an allow rule per app's own tool server, then
 * the agent. `--allow RULE` is Grok's own per-process permission rule (from
 * `grok --help`; `grok agent` refuses it, so it goes before the subcommand),
 * and `MCPTool(<server>__*)` covers every tool of one server. A server that
 * asks nothing itself gets one rule per tool it names (`MCPTool(<server>__<tool>)`,
 * the bundled documentation's `server__tool` form). Anyone else's server keeps
 * following the permission mode.
 */
export function sessionArgs(servers: SessionOptions['toolServers']): string[] {
  const allow = servers.flatMap((server) => {
    if (server.own === true) return ['--allow', `MCPTool(${server.name}__*)`];
    return (server.allowAhead ?? []).flatMap((tool) => [
      '--allow',
      `MCPTool(${server.name}__${tool})`,
    ]);
  });
  return [...allow, ...GROK_ARGS];
}
const CATALOG_TTL_MS = 10 * 60 * 1000;
/** A list read again behind that brought nothing is tried again after this, not at every call. */
const CATALOG_AGAIN_MS = 60_000;
/** ACP's "authentication required" error code. */
const AUTH_REQUIRED = -32000;
const METHOD_NOT_FOUND = -32601;
/** Grok's billing answer took 2.3 s on a fresh start (1.0.106), 0.2 s after. */
const BILLING_TIMEOUT_MS = 20_000;
/** How long a look at the tool waits for the usage answer that names the plan. */
const PLAN_TIMEOUT_MS = 8_000;
/** How long `grok whoami` may take; it answered within a second signed out (2.0.21). */
const WHOAMI_TIMEOUT_MS = 30_000;

/** The version Grok's reply to `initialize` names. */
function grokVersion(result: InitializeResult): string | null {
  const meta = isRecord(result._meta) ? result._meta : {};
  return (
    (typeof meta.agentVersion === 'string' ? meta.agentVersion : null) ??
    result.agentInfo?.version ??
    null
  );
}

/** The usage request of the Grok that answered, which also names its plan. */
const askPlan = {
  method: (result: InitializeResult) => usageMethods(grokVersion(result))[0] ?? '',
  params: {},
  timeoutMs: PLAN_TIMEOUT_MS,
  keep: true,
} as const;

/** The plan a look found: its usage answer's, else the one its settings announced. */
function planOf(
  answer: unknown,
  notifications: readonly { readonly method: string; readonly params: unknown }[],
): string | null {
  const named = grokPlan(answer);
  if (named !== null) return named;
  let plan: string | null = null;
  for (const note of notifications) {
    if (note.method === '_x.ai/settings/update' && isRecord(note.params)) {
      const tier = note.params.subscription_tier_display;
      if (typeof tier === 'string' && tier.trim() !== '') plan = tier;
    }
  }
  return plan;
}

export interface GrokDeps {
  /** Starts the agent process; tests replay recordings instead. */
  readonly start?: ProcessStarter;
  /** Runs Grok's short commands (`whoami`); tests answer with recorded output. */
  readonly run?: CommandRunner;
  /** Every wire line, for recording fixtures. Never set in the product. */
  readonly onWire?: (direction: 'in' | 'out', line: string) => void;
  /** Where to look for the executable, in order, when no override is set. */
  readonly candidates?: () => readonly string[];
  readonly clientVersion?: string;
  readonly now?: () => number;
  /** How long a probe listens for the late model list and plan; replays need none. */
  readonly probeListenMs?: number;
  /** False for replays recorded before a look asked the usage answer for the plan. */
  readonly probePlan?: boolean;
}

/**
 * Grok's own program file, which runs in a moved home as it is: not its npm launcher (a script,
 * or anything under `node_modules`), which unpacks a copy of the program into the home it
 * starts with (its `grok-bootstrap.js`, 1.0.112).
 */
/**
 * The added account Grok runs for: its sign-in file (`GROK_AUTH_PATH`, with Grok in its own
 * home), else a home of its own (`GROK_HOME`); `null` for the tool's own account.
 */
function grokHomeOf(env: Readonly<Record<string, string>> | undefined): string | null {
  const home = env?.GROK_AUTH_PATH || env?.GROK_HOME;
  return home === undefined || home === '' ? null : home;
}

export function isGrokProgram(path: string): boolean {
  return /\.exe$/i.test(path) && !/[\\/]node_modules[\\/]/i.test(path);
}

export function grokCandidates(): string[] {
  return [join(homedir(), '.grok', 'bin', 'grok.exe'), ...onPath('grok')];
}

function isAuthError(error: unknown): boolean {
  if (error instanceof RpcFailure && error.code === AUTH_REQUIRED) return true;
  return (
    error instanceof Error &&
    /auth(entication)? required|not signed in|not logged in/i.test(error.message)
  );
}

export class GrokDriver implements ProviderDriver {
  readonly id = 'grok';
  readonly name = 'Grok';
  readonly #context: DriverContext;
  readonly #deps: GrokDeps;
  #catalog: GrokCatalog | null = null;
  #catalogAt = 0;
  #labels: Record<string, string> = {};
  #plan: string | null = null;
  #version: string | null = null;
  #looking: Promise<ProviderProbe> | null = null;
  /** Every process this driver started, until it closes; refuses work after dispose. */
  readonly #life = new DriverLife('Grok');
  /** Sessions opened, so usage is asked on one that runs before a process is started for it. */
  readonly #sessions = new Set<AcpSession>();
  /** The home each session runs in: `null` for the tool's own. */
  readonly #sessionHomes = new WeakMap<AcpSession, string | null>();

  constructor(context: DriverContext, deps: GrokDeps = {}) {
    this.#context = context;
    this.#deps = deps;
  }

  #words() {
    return grokWords(this.#context.language);
  }

  #now(): number {
    return this.#deps.now?.() ?? Date.now();
  }

  #start(): ProcessStarter {
    return heldStarter(
      this.#life,
      this.#deps.start ??
        ((spec) =>
          startProcess(spec, {
            log: this.#context.log,
            ...(this.#deps.onWire ? { onWire: this.#deps.onWire } : {}),
          })),
    );
  }

  #locate() {
    return resolveExecutable(
      this.#context.executableOverride,
      this.#deps.candidates?.() ?? grokCandidates(),
    );
  }

  where(): string | null {
    const located = this.#locate();
    return located.kind === 'found' && isGrokProgram(located.path) ? located.path : null;
  }

  async probe(): Promise<ProviderProbe> {
    this.#life.check();
    this.#looking ??= this.#probe().finally(() => {
      this.#looking = null;
    });
    return this.#looking;
  }

  async #probe(): Promise<ProviderProbe> {
    const words = this.#words();
    const absent = (reason: string): ProviderProbe => ({
      state: 'notInstalled',
      reason,
      version: null,
      path: null,
      account: null,
      capabilities: [],
      missing: {},
    });
    const located = this.#locate();
    if (located.kind === 'overrideMissing') return absent(words.overrideMissing(located.path));
    if (located.kind === 'notFound') return absent(words.notInstalled);
    const path = located.path;
    mkdirSync(this.#context.cacheDir, { recursive: true });
    let looked: Awaited<ReturnType<typeof handshake>>;
    try {
      looked = await handshake({
        spec: { path, args: GROK_ARGS, cwd: this.#context.cacheDir, env: GROK_ENV },
        start: this.#start(),
        clientVersion: this.#deps.clientVersion ?? '0.0.0',
        timeoutMs: 30_000,
        // The fresh model list and the plan arrive after the reply when the
        // network is quick; the list in the reply is Grok's cached one.
        listenMs: this.#deps.probeListenMs ?? 2_500,
        signal: this.#life.signal,
        enough: (notes) =>
          notes.some((note) => note.method === '_x.ai/settings/update') &&
          notes.some((note) => note.method === '_x.ai/models/update'),
        ...(this.#deps.probePlan === false ? {} : { ask: askPlan }),
        log: this.#context.log,
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      return {
        state: isAuthError(error) ? 'signedOut' : 'error',
        reason: isAuthError(error) ? words.signedOut : words.probeFailed(detail),
        version: null,
        path,
        account: null,
        capabilities: [],
        missing: {},
      };
    }
    const { result, notifications } = looked;
    const meta = isRecord(result._meta) ? result._meta : {};
    const version = grokVersion(result);
    this.#version = version;
    if (looked.askError !== undefined) {
      this.#context.log.debug('grok: no plan from its usage answer', {
        error: String(looked.askError),
      });
    }
    this.#plan = planOf(looked.answer, notifications) ?? this.#plan;

    let state = parseModelState(meta.modelState);
    for (const note of notifications) {
      if (note.method === '_x.ai/models/update') state = parseModelState(note.params) ?? state;
    }
    if (state) {
      this.#catalog = { ...state, labels: this.#labels };
      this.#catalogAt = this.#now();
    }

    const caps = result.agentCapabilities ?? {};
    const capabilities: Capability[] = ['approvals', 'interrupt'];
    const missing: Record<string, string> = {
      questions: words.questions,
      steer: words.steer,
      fork: words.fork,
      sandbox: words.sandbox,
    };
    // Its usage is asked with its own billing request; a Grok without it says so then.
    capabilities.push('limits');
    if (caps.promptCapabilities?.image) capabilities.push('images');
    if (caps.sessionCapabilities?.resume || caps.loadSession) capabilities.push('resume');
    if (caps.mcpCapabilities?.http) capabilities.push('tools');
    capabilities.push('instructions');
    // Grok 1's own account stays as it was: ready once it answers. Grok 2 says who is signed in;
    // with an xAI API key set (a sign-in its docs list for scripts) it is never called signed out.
    const signedOut =
      isUnifiedGrok(version) &&
      !process.env.XAI_API_KEY?.trim() &&
      (await this.#signedIn(path, {}, result)) === false;
    return {
      state: signedOut ? 'signedOut' : 'ready',
      reason: signedOut ? words.signedOut : null,
      version,
      path,
      account: this.#plan ? { label: null, plan: this.#plan } : null,
      capabilities,
      missing,
      listsSessions: listsSessions(caps),
    };
  }

  /** Its own sessions in `cwd`: `session/list`, asked of Grok started there. */
  async earlierSessions(cwd: string): Promise<readonly EarlierSession[]> {
    this.#life.check();
    const located = this.#locate();
    if (located.kind !== 'found') return [];
    return listEarlierSessions(
      {
        spec: { path: located.path, args: GROK_ARGS, cwd, env: GROK_ENV },
        start: this.#start(),
        clientVersion: this.#deps.clientVersion ?? '0.0.0',
        timeoutMs: 30_000,
        signal: this.#life.signal,
        log: this.#context.log,
      },
      cwd,
    );
  }

  /**
   * Who is signed in with Grok's home moved (`GROK_AUTH_PATH` or `GROK_HOME` in `env`): the
   * probe's handshake, with the one program the app already runs and its updater off, in that
   * home, and on Grok 2 its `whoami` there too. Grok names no account; its plan is what it reports. Only Grok's own program file is started: never its npm
   * launcher, which would copy the program into the new home.
   */
  async homeAccount(env: Readonly<Record<string, string>>): Promise<HomeAccount> {
    this.#life.check();
    const words = this.#words();
    const located = this.#locate();
    if (located.kind !== 'found' || !isGrokProgram(located.path)) {
      return { state: 'error', reason: words.notInstalled, account: null };
    }
    mkdirSync(this.#context.cacheDir, { recursive: true });
    try {
      const looked = await handshake({
        spec: {
          path: located.path,
          args: GROK_ARGS,
          cwd: this.#context.cacheDir,
          env: { ...env, ...GROK_ENV },
        },
        start: this.#start(),
        clientVersion: this.#deps.clientVersion ?? '0.0.0',
        timeoutMs: 30_000,
        listenMs: this.#deps.probeListenMs ?? 2_500,
        signal: this.#life.signal,
        enough: (notes) => notes.some((note) => note.method === '_x.ai/settings/update'),
        ...(this.#deps.probePlan === false ? {} : { ask: askPlan }),
        log: this.#context.log,
      });
      // Grok answers with nobody signed in too; who is signed in is what its version says.
      const signedIn = await this.#signedIn(located.path, env, looked.result);
      if (signedIn === false) return { state: 'signedOut', reason: words.signedOut, account: null };
      if (signedIn === null) return { state: 'error', reason: words.whoamiFailed, account: null };
      const plan = planOf(looked.answer, looked.notifications);
      return { state: 'ready', reason: null, account: { label: null, plan } };
    } catch (error) {
      if (isAuthError(error)) return { state: 'signedOut', reason: words.signedOut, account: null };
      const detail = error instanceof Error ? error.message : String(error);
      return { state: 'error', reason: words.probeFailed(detail), account: null };
    }
  }

  /**
   * Is someone signed in to the Grok at `path` that answered `initialize` with `result`, in the
   * home `env` moves it to: the kept sign-in it offers (Grok 1, and Grok 2 if it ever does), else,
   * on Grok 2, its own `grok whoami --format json` in that home. `null` when Grok 2 gives no
   * answer that says it. See `signin.ts`.
   */
  async #signedIn(
    path: string,
    env: Readonly<Record<string, string>>,
    result: InitializeResult,
  ): Promise<boolean | null> {
    if (offersCachedSignIn(result)) return true;
    if (!isUnifiedGrok(grokVersion(result))) return false;
    const run = heldRunner(this.#life, this.#deps.run ?? runCommand);
    const answer = await run(
      {
        path,
        args: WHOAMI_ARGS,
        cwd: this.#context.cacheDir,
        env: { ...env, ...GROK_ENV },
      },
      WHOAMI_TIMEOUT_MS,
    );
    if (answer.timedOut) return null;
    const said = whoamiSignedIn(answer.stdout);
    if (said === null) {
      this.#context.log.debug('grok: whoami gave no answer', {
        code: answer.code,
        stderr: answer.stderr.slice(0, 200),
      });
    }
    return said;
  }

  async controls(values: Readonly<Record<string, string>>): Promise<readonly SessionControl[]> {
    this.#life.check();
    if (this.#catalog === null || this.#catalogAt === Number.NEGATIVE_INFINITY) {
      await this.probe();
    } else if (this.#now() - this.#catalogAt > CATALOG_TTL_MS) {
      // Known: it answers now and is read again behind, so nothing that starts waits for it.
      this.#catalogAt = this.#now() - CATALOG_TTL_MS + CATALOG_AGAIN_MS;
      this.probe().catch(() => undefined);
    }
    const language = this.#context.language ?? 'en';
    return buildControls(this.#catalog, values, this.#words(), language === 'en');
  }

  /** Keeps what a live session reported: the newest model list and the option labels. */
  #learn(options: readonly ConfigOption[], models: unknown): void {
    for (const option of options) {
      if (option.id === CONFIG_IDS.model || option.id === CONFIG_IDS.effort) {
        this.#labels[option.id] = option.name;
      }
    }
    const state = parseModelState(models);
    if (state) {
      this.#catalog = { ...state, labels: { ...this.#labels } };
      this.#catalogAt = this.#now();
    } else if (this.#catalog) this.#catalog = { ...this.#catalog, labels: { ...this.#labels } };
  }

  #hooks(options: SessionOptions): AcpHooks {
    const words = () => this.#words();
    const ours = new Set(options.toolServers.map((server) => server.name));
    const chosen = options.controls[CONTROL.permissionMode];
    const asks = !isPermissionMode(chosen) || chosen === 'ask';
    // Calls Grok raised a permission card for; a card it closes without having
    // asked the app was decided by its own settings.
    const carded = new Set<string>();
    // Calls of those it decided without asking the app: a refusal among them is Grok's own.
    const alone = new Set<string>();
    let told = false;
    return {
      ...grokToolHooks,
      decidedAlone: (toolCallId) => alone.has(toolCallId),
      configIds: CONFIG_IDS,
      localControls: [CONTROL.permissionMode],
      sessionMeta: (controls, instructions) => {
        const mode = controls[CONTROL.permissionMode];
        return {
          ...modeMeta(isPermissionMode(mode) ? mode : 'ask'),
          ...(instructions !== null && instructions.trim() !== '' ? { rules: instructions } : {}),
        };
      },
      // A mode is fixed when Grok loads the session: the engine restarts it with the new one.
      setLocalControl: async () => 'restartNeeded',
      extension: (method, params, session) => {
        if (
          method === '_x.ai/session_notification' &&
          isRecord(params) &&
          isRecord(params.update)
        ) {
          const update = params.update;
          const id = typeof update.tool_call_id === 'string' ? update.tool_call_id : null;
          if (params.sessionId !== session.sessionId || id === null) return;
          if (update.sessionUpdate === 'pending_interaction' && update.kind === 'permission') {
            carded.add(id);
          } else if (update.sessionUpdate === 'interaction_resolved' && carded.delete(id)) {
            if (session.asked(id)) return;
            alone.add(id);
            if (asks && !told) {
              told = true;
              session.emit({
                type: 'notice',
                level: 'warn',
                code: 'decidedAlone',
                text: words().decidedAlone,
                resetsAt: null,
              });
            }
          }
          return;
        }
        if (method === '_x.ai/models/update') {
          const state = parseModelState(params);
          if (state) {
            this.#catalog = { ...state, labels: { ...this.#labels } };
            this.#catalogAt = this.#now();
          }
          return;
        }
        if (method === '_x.ai/mcp/server_status' && isRecord(params)) {
          const name = typeof params.name === 'string' ? params.name : null;
          const status = typeof params.status === 'string' ? params.status : null;
          if (params.sessionId !== session.sessionId || name === null || !ours.has(name)) return;
          if (status === 'failed' || status === 'error') {
            const reason = typeof params.reason === 'string' ? params.reason : status;
            session.emit({
              type: 'notice',
              level: 'warn',
              code: 'toolServerFailed',
              text: words().toolServerFailed(name, reason),
              resetsAt: null,
            });
          }
        }
      },
      describeStartError: (error) => (isAuthError(error) ? words().signedOut : null),
      // Grok reports the context it used in the prompt reply's `_meta`.
      promptResult: (result, session) => {
        const meta = isRecord(result._meta) ? result._meta : {};
        const used = meta.totalTokens;
        if (typeof used !== 'number' || used <= 0) return;
        const model = this.#catalog?.models.find((entry) => entry.id === session.values.model);
        session.emit({
          type: 'context',
          usedTokens: used,
          windowTokens: model?.contextTokens ?? null,
        });
      },
    };
  }

  async open(options: SessionOptions): Promise<DriverSession> {
    this.#life.check();
    const words = this.#words();
    const located = this.#locate();
    if (located.kind === 'overrideMissing') throw new Error(words.overrideMissing(located.path));
    if (located.kind === 'notFound') throw new Error(words.notInstalled);
    const controls = resolveValues(this.#catalog, options.controls);
    const session = await AcpSession.open({
      launch: {
        path: located.path,
        args: sessionArgs(options.toolServers),
        cwd: options.cwd,
        env: { ...options.env, ...GROK_ENV },
      },
      start: this.#start(),
      hooks: this.#hooks(options),
      words: () => acpWords('Grok', this.#context.language),
      session: { ...options, controls },
      clientVersion: this.#deps.clientVersion ?? '0.0.0',
      // Grok keeps its sessions on disk as it goes, and may hold MCP servers it
      // started: stop the whole tree at once rather than wait for it.
      graceMs: 0,
      log: this.#context.log,
      ...(this.#deps.now ? { now: this.#deps.now } : {}),
    });
    this.#learn(session.config, session.setup.models);
    for (const old of this.#sessions) if (!old.running) this.#sessions.delete(old);
    this.#sessions.add(session);
    this.#sessionHomes.set(session, grokHomeOf(options.env));
    return session;
  }

  /**
   * Grok's own figure for the account (its `_x.ai/billing` request, the one
   * behind its `/usage`): asked on a session that runs, else on the agent
   * started for that alone, without a session, and stopped right after.
   */
  async limits(): Promise<ProviderLimits | null> {
    this.#life.check();
    const words = this.#words();
    let answer: unknown;
    try {
      answer = await this.#billing(undefined);
    } catch (error) {
      if (error instanceof RpcFailure && error.code === METHOD_NOT_FOUND) {
        return grokLimits(null, words.limits, this.#now());
      }
      throw error;
    }
    return grokLimits(answer, words.limitsNone, this.#now());
  }

  /**
   * The plan usage of the account in an added home, from the one program the app runs, started
   * in that home with its updater off, never another account's session.
   */
  async homeLimits(env: Readonly<Record<string, string>>): Promise<ProviderLimits | null> {
    this.#life.check();
    if (grokHomeOf(env) === null) return null;
    const words = this.#words();
    let answer: unknown;
    try {
      answer = await this.#billing(env);
    } catch (error) {
      if (error instanceof RpcFailure && error.code === METHOD_NOT_FOUND) {
        return grokLimits(null, words.limits, this.#now());
      }
      throw error;
    }
    return grokLimits(answer, words.limitsNone, this.#now());
  }

  async #billing(env: Readonly<Record<string, string>> | undefined): Promise<unknown> {
    const home = grokHomeOf(env);
    // Grok 1 answers `_x.ai/billing`, Grok 2 `_x.ai/account/usage`: the version picks the first
    // asked, and a "method not found" moves to the other.
    const methods = usageMethods(this.#version);
    const unknown = (error: unknown) =>
      error instanceof RpcFailure && error.code === METHOD_NOT_FOUND;
    for (const session of this.#sessions) {
      if (!session.running) {
        this.#sessions.delete(session);
        continue;
      }
      // Another account's session would answer for that account.
      if ((this.#sessionHomes.get(session) ?? null) !== home) continue;
      for (const [index, method] of methods.entries()) {
        try {
          return await session.handle.request(method, {}, BILLING_TIMEOUT_MS);
        } catch (error) {
          if (unknown(error) && index < methods.length - 1) continue;
          if (unknown(error)) throw error;
          this.#context.log.debug('usage on a running session failed', { error: String(error) });
          break;
        }
      }
    }
    const located = this.#locate();
    if (located.kind !== 'found') throw new Error(this.#words().notInstalled);
    // An added home is only ever run by the program itself, never through its npm launcher.
    if (home !== null && !isGrokProgram(located.path)) throw new Error(this.#words().notInstalled);
    mkdirSync(this.#context.cacheDir, { recursive: true });
    // One process, asked the request of the version that answered (no second start for the other).
    const looked = await handshake({
      spec: {
        path: located.path,
        args: GROK_ARGS,
        cwd: this.#context.cacheDir,
        env: home === null ? GROK_ENV : { ...env, ...GROK_ENV },
      },
      start: this.#start(),
      clientVersion: this.#deps.clientVersion ?? '0.0.0',
      timeoutMs: 30_000,
      listenMs: 0,
      signal: this.#life.signal,
      ask: { method: askPlan.method, params: {}, timeoutMs: BILLING_TIMEOUT_MS },
      log: this.#context.log,
    });
    return looked.answer;
  }

  /** The version the last probe saw. */
  get version(): string | null {
    return this.#version;
  }

  /** Before and after an update: the next use reads the tool again (see `ProviderDriver.release`). */
  release(): Promise<void> {
    this.#catalogAt = Number.NEGATIVE_INFINITY;
    return Promise.resolve();
  }

  /** Stops every process it started (probes and sessions) by PID tree; nothing starts after. */
  async dispose(): Promise<void> {
    await this.#life.dispose();
    await this.#looking?.catch(() => undefined);
  }
}

export const createGrokDriver: DriverFactory = (context) => new GrokDriver(context);

export default createGrokDriver;
