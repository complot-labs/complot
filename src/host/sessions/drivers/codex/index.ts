/**
 * The driver for the installed Codex CLI, over its `app-server` protocol.
 *
 * Each session runs its own `app-server` process (its own working folder,
 * environment and tool-server tokens), stopped with its tree when the session
 * closes. A separate short-lived connection answers the cheap questions —
 * who is signed in, which models exist, how much of the plan is used — and
 * closes itself after a short idle time.
 */

import { mkdirSync } from 'node:fs';
import type {
  Capability,
  EarlierSession,
  GenerateRequest,
  GenerateResult,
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
} from '../../driver.ts';
import { toMillis } from '../../earlier.ts';
import { DISPOSE_GRACE_MS, DriverLife, KILL_WAIT_MS, settlesWithin } from '../lifecycle.ts';
import { silentMinutes, type UnattendedTimes } from '../unattended.ts';
import {
  type ClientIdentity,
  Connection,
  isMissingMethod,
  processStarter,
  type ServerStarter,
  type WireTap,
} from './connection.ts';
import { buildControls, resolveValues, type ToolDefaults } from './controls.ts';
import { replayedDriver } from './dev-replay.ts';
import { type Executable, readVersion, resolveExecutable } from './executable.ts';
import { runGenerate } from './generate.ts';
import { RpcFailure } from './jsonrpc.ts';
import { LimitsStore, planNameOf } from './limits.ts';
import type { Model, RateLimitsRead } from './protocol.ts';
import { maskSecrets } from './sanitize.ts';
import { CodexSession, type CodexSessionOptions } from './session.ts';
import { type CodexStrings, stringsFor } from './strings.ts';

export const CODEX_ID = 'codex';
export const CODEX_NAME = 'Codex';

/** Methods a session cannot work without. */
const REQUIRED = ['thread/start', 'turn/start', 'model/list', 'account/read'] as const;
/** Methods behind optional capabilities. */
const OPTIONAL = [
  'turn/steer',
  'turn/interrupt',
  'thread/resume',
  'thread/fork',
  'thread/list',
  'account/rateLimits/read',
  'windowsSandbox/readiness',
  'windowsSandbox/setupStart',
] as const;

const SERVICE_IDLE_MS = 30_000;
/** Earlier threads asked for at once: more than a picker shows. */
const EARLIER_LIMIT = 60;
const CATALOG_TTL_MS = 5 * 60_000;
/** A list read again behind that brought nothing is tried again after this, not at every call. */
const CATALOG_AGAIN_MS = 60_000;

/** The contract's context, plus what this driver can use when the engine offers it. */
export interface CodexDriverContext extends DriverContext {
  /** The app's version, sent to the tool as the client version. */
  readonly clientVersion?: string;
  /** Every wire line, for recording fixtures (the harness only). */
  readonly onWire?: WireTap;
  /** Replaces the process starter (tests replay recorded conversations through it). */
  readonly starter?: ServerStarter;
  /** Replaces the version read (tests). */
  readonly readVersion?: (executable: Executable, signal?: AbortSignal) => Promise<string | null>;
  readonly platform?: NodeJS.Platform;
  /** How long a turn nobody watches may be silent (tests shorten it). */
  readonly silence?: UnattendedTimes;
}

interface Catalog {
  readonly models: Model[];
  readonly defaults: ToolDefaults;
  readonly at: number;
}

interface AccountInfo {
  readonly label: string | null;
  readonly plan: string | null;
  readonly kind: string | null;
}

/** `unknown variant ..., expected one of `a`, `b`` → the methods this version knows. */
export function knownMethods(message: string): Set<string> | null {
  const index = message.indexOf('expected one of');
  if (index === -1) return null;
  const names = [...message.slice(index).matchAll(/`([^`]+)`/g)].map((match) => match[1] ?? '');
  const set = new Set(names.filter((name) => name !== ''));
  return set.has('initialize') ? set : null;
}

function errorText(error: unknown): string {
  return maskSecrets(error instanceof Error ? error.message : String(error));
}

/** Codex runs in a home the app made for an added account. */
function isAddedHome(env: Readonly<Record<string, string>> | undefined): boolean {
  return env?.CODEX_HOME !== undefined && env.CODEX_HOME !== '';
}

export class CodexDriver implements ProviderDriver {
  readonly id = CODEX_ID;
  readonly name = CODEX_NAME;

  private readonly context: CodexDriverContext;
  private readonly limitsStore = new LimitsStore();
  private readonly homeStores = new Map<string, LimitsStore>();
  private readonly sessions = new Set<CodexSession>();
  private executable: Executable | null = null;
  private started: { readonly path: string; readonly starter: ServerStarter } | null = null;
  private missing = new Set<string>();
  private probed: ProviderProbe | null = null;
  private account: AccountInfo | null = null;
  private service: Promise<Connection> | null = null;
  private serviceTimer: ReturnType<typeof setTimeout> | null = null;
  private serviceUsers = 0;
  private catalog: Catalog | null = null;
  private listing: Promise<Catalog> | null = null;
  /** Every process this driver started, until it is gone; refuses work after dispose. */
  private readonly life = new DriverLife('Codex');
  private disposing: Promise<void> | null = null;

  constructor(context: CodexDriverContext) {
    this.context = context;
  }

  private get strings(): CodexStrings {
    return stringsFor(this.context.language);
  }

  private get client(): ClientIdentity {
    return { name: 'complot', title: 'Complot', version: this.context.clientVersion ?? '0.0.0' };
  }

  private resolve(): Executable | null {
    this.executable = resolveExecutable({
      override: this.context.executableOverride,
      env: process.env,
      platform: this.context.platform ?? process.platform,
      arch: process.arch,
    });
    return this.executable;
  }

  private starter(executable: Executable): ServerStarter {
    if (this.context.starter) return this.held(this.context.starter);
    if (this.started?.path !== executable.path) {
      this.started = {
        path: executable.path,
        starter: processStarter(executable, this.context.log, this.context.onWire),
      };
    }
    return this.held(this.started.starter);
  }

  /** Every server process is held by the lifeline until it closes: dispose stops its tree. */
  private held(start: ServerStarter): ServerStarter {
    return (options) => {
      this.life.check();
      const server = start(options);
      const release = this.life.hold({ stop: () => server.stop(), kill: () => server.kill() });
      server.transport.onClose(() => release());
      return server;
    };
  }

  // ------------------------------------------------- service connection

  /** Runs `use` on the shared connection, opening it when needed and closing it when idle. */
  private async withService<T>(use: (connection: Connection) => Promise<T>): Promise<T> {
    this.life.check();
    const executable = this.executable ?? this.resolve();
    if (!executable) throw new Error(this.strings.notInstalled);
    if (this.serviceTimer) clearTimeout(this.serviceTimer);
    this.serviceTimer = null;
    if (!this.service) {
      mkdirSync(this.context.cacheDir, { recursive: true });
      const opening = Connection.open(this.starter(executable), {
        cwd: this.context.cacheDir,
        env: {},
        client: this.client,
        log: this.context.log,
        handlers: {
          onNotification: () => undefined,
          onRequest: async (method) => {
            throw new RpcFailure(method, -32601, `${method} is not handled here.`);
          },
        },
      });
      this.service = opening;
      opening
        .then((connection) =>
          connection.rpc.onClose(() => {
            if (this.service === opening) this.service = null;
          }),
        )
        .catch(() => {
          if (this.service === opening) this.service = null;
        });
    }
    const service = this.service;
    this.serviceUsers++;
    try {
      return await use(await service);
    } finally {
      this.serviceUsers--;
      if (this.serviceUsers === 0 && !this.life.disposed) {
        this.serviceTimer = setTimeout(() => void this.closeService(), SERVICE_IDLE_MS);
      }
    }
  }

  private async closeService(): Promise<void> {
    if (this.serviceTimer) clearTimeout(this.serviceTimer);
    this.serviceTimer = null;
    const service = this.service;
    this.service = null;
    if (service) await service.then((connection) => connection.close()).catch(() => undefined);
  }

  // --------------------------------------------------------------- probe

  where(): string | null {
    return this.resolve()?.path ?? null;
  }

  async probe(): Promise<ProviderProbe> {
    this.life.check();
    const strings = this.strings;
    const result = (
      probe: Omit<ProviderProbe, 'capabilities' | 'missing'> & Partial<ProviderProbe>,
    ) => {
      const full: ProviderProbe = { capabilities: [], missing: {}, ...probe };
      this.probed = full;
      return full;
    };
    const executable = this.resolve();
    if (!executable) {
      const override = this.context.executableOverride;
      return result({
        state: 'notInstalled',
        reason: override ? strings.overrideMissing(override) : strings.notInstalled,
        version: null,
        path: null,
        account: null,
      });
    }
    const read = this.context.readVersion ?? readVersion;
    const version = await this.life.command((signal) => read(executable, signal));
    // Stopped while it looked: what it found is not reported.
    this.life.check();
    if (!version) {
      return result({
        state: 'error',
        reason: strings.startFailed(`${executable.path} --version`),
        version: null,
        path: executable.path,
        account: null,
      });
    }
    try {
      return await this.withService(async (connection) => {
        const missing = await this.detectMethods(connection);
        this.missing = missing;
        const lacking = REQUIRED.find((method) => missing.has(method));
        if (lacking) {
          return result({
            state: 'unsupported',
            reason: strings.unsupported(version, lacking),
            version,
            path: executable.path,
            account: null,
          });
        }
        const read: { account?: unknown; requiresOpenaiAuth?: unknown } =
          await connection.rpc.request('account/read', { refreshToken: false });
        const account = read.account as {
          type?: unknown;
          email?: unknown;
          planType?: unknown;
        } | null;
        if (!account) {
          this.account = null;
          return result({
            state: read.requiresOpenaiAuth === false ? 'ready' : 'signedOut',
            reason: read.requiresOpenaiAuth === false ? null : strings.signedOut,
            version,
            path: executable.path,
            account: null,
            ...this.capabilities(missing, null),
          });
        }
        const kind = typeof account.type === 'string' ? account.type : null;
        this.account = {
          kind,
          label: typeof account.email === 'string' ? account.email : kind,
          plan: typeof account.planType === 'string' ? planNameOf(account.planType) : null,
        };
        return result({
          state: 'ready',
          reason: null,
          version,
          path: executable.path,
          account: { label: this.account.label, plan: this.account.plan },
          ...this.capabilities(missing, kind),
        });
      });
    } catch (error) {
      return result({
        state: 'error',
        reason: strings.startFailed(errorText(error)),
        version,
        path: executable.path,
        account: null,
      });
    }
  }

  /**
   * Who is signed in with Codex's home moved (`CODEX_HOME` in `env`): the same `account/read`
   * as `probe`, on a server of its own started in that home and closed after. The shared
   * connection is never used for it: it runs in the person's own home.
   */
  /** Starts Codex once in the home `env` moves it to, for `ask`, and stops it. */
  private async inHome<T>(
    executable: Executable,
    env: Readonly<Record<string, string>>,
    ask: (connection: Connection) => Promise<T>,
  ): Promise<T> {
    mkdirSync(this.context.cacheDir, { recursive: true });
    let connection: Connection | null = null;
    try {
      connection = await Connection.open(this.starter(executable), {
        cwd: this.context.cacheDir,
        env,
        client: this.client,
        log: this.context.log,
        handlers: {
          onNotification: () => undefined,
          onRequest: async (method) => {
            throw new RpcFailure(method, -32601, `${method} is not handled here.`);
          },
        },
      });
      return await ask(connection);
    } finally {
      await connection?.close().catch(() => undefined);
    }
  }

  /**
   * The plan usage of the account in an added home, from Codex started in that home alone: its
   * own `account/rateLimits/read`, never the tool's own account's figure.
   */
  async homeLimits(env: Readonly<Record<string, string>>): Promise<ProviderLimits | null> {
    this.life.check();
    const executable = this.executable ?? this.resolve();
    if (!executable) throw new Error(this.strings.notInstalled);
    if (this.missing.has('account/rateLimits/read')) {
      return {
        providerId: CODEX_ID,
        account: null,
        state: 'unknown',
        windows: [],
        updatedAt: null,
        unavailable: this.strings.missingMethod('account/rateLimits/read'),
      };
    }
    return this.inHome(executable, env, async (connection) => {
      const who: { account?: { email?: unknown; type?: unknown } | null } =
        await connection.rpc.request('account/read', { refreshToken: false });
      const label = typeof who.account?.email === 'string' ? who.account.email : null;
      if (who.account?.type !== 'chatgpt') {
        return {
          providerId: CODEX_ID,
          account: label,
          state: 'unknown',
          windows: [],
          updatedAt: null,
          unavailable: this.strings.limitsNeedPlan,
        } satisfies ProviderLimits;
      }
      const read = await connection.rpc.request<RateLimitsRead>('account/rateLimits/read', null);
      const store = this.homeLimitsStore(env);
      if (read?.rateLimits) store.applyRead(read);
      return store.toLimits(label);
    });
  }

  /** An added account's usage, apart from the tool's own (keyed by its home). */
  private homeLimitsStore(env: Readonly<Record<string, string>> | undefined): LimitsStore {
    const home = env?.CODEX_HOME;
    if (home === undefined || home === '') return this.limitsStore;
    let store = this.homeStores.get(home);
    if (store === undefined) {
      store = new LimitsStore();
      this.homeStores.set(home, store);
    }
    return store;
  }

  async homeAccount(env: Readonly<Record<string, string>>): Promise<HomeAccount> {
    this.life.check();
    const strings = this.strings;
    const executable = this.executable ?? this.resolve();
    if (!executable) return { state: 'error', reason: strings.notInstalled, account: null };
    try {
      return await this.inHome(executable, env, (connection) => this.accountIn(connection));
    } catch (error) {
      return { state: 'error', reason: strings.startFailed(errorText(error)), account: null };
    }
  }

  private async accountIn(connection: Connection): Promise<HomeAccount> {
    const strings = this.strings;
    {
      const read: { account?: unknown; requiresOpenaiAuth?: unknown } =
        await connection.rpc.request('account/read', { refreshToken: false });
      const account = read.account as {
        email?: unknown;
        planType?: unknown;
        type?: unknown;
      } | null;
      if (!account) {
        return read.requiresOpenaiAuth === false
          ? { state: 'ready', reason: null, account: null }
          : { state: 'signedOut', reason: strings.signedOut, account: null };
      }
      return {
        state: 'ready',
        reason: null,
        account: {
          label:
            typeof account.email === 'string'
              ? account.email
              : typeof account.type === 'string'
                ? account.type
                : null,
          plan: typeof account.planType === 'string' ? planNameOf(account.planType) : null,
        },
      };
    }
  }

  /** Which methods this version lacks: from the tool's own list of methods when it gives one. */
  private async detectMethods(connection: Connection): Promise<Set<string>> {
    const all = [...REQUIRED, ...OPTIONAL];
    try {
      await connection.rpc.request('complot/listMethods', null, 15_000);
    } catch (error) {
      const known = error instanceof RpcFailure ? knownMethods(error.message) : null;
      if (known) return new Set(all.filter((method) => !known.has(method)));
    }
    // No list: ask each method with a deliberately invalid request; only "unknown" means missing.
    const missing = new Set<string>();
    for (const method of all) {
      if (method === 'account/read' || method === 'model/list') continue;
      try {
        await connection.rpc.request(method, { threadId: 0 }, 15_000);
      } catch (error) {
        if (isMissingMethod(error, method)) missing.add(method);
      }
    }
    return missing;
  }

  private capabilities(
    missing: ReadonlySet<string>,
    accountKind: string | null,
  ): {
    capabilities: Capability[];
    missing: Record<string, string>;
    listsSessions: boolean;
  } {
    const strings = this.strings;
    const capabilities: Capability[] = [
      'approvals',
      'questions',
      'images',
      'tools',
      'instructions',
    ];
    const absent: Record<string, string> = {};
    const byMethod: [Capability, string][] = [
      ['interrupt', 'turn/interrupt'],
      ['steer', 'turn/steer'],
      ['resume', 'thread/resume'],
      ['fork', 'thread/fork'],
      ['limits', 'account/rateLimits/read'],
    ];
    for (const [capability, method] of byMethod) {
      if (missing.has(method)) absent[capability] = strings.missingMethod(method);
      else if (capability === 'limits' && accountKind !== 'chatgpt')
        absent.limits = strings.limitsNeedPlan;
      else capabilities.push(capability);
    }
    // Its own threads in a folder are listed by `thread/list` and continued by `thread/resume`.
    const listsSessions = !missing.has('thread/list') && !missing.has('thread/resume');
    return { capabilities, missing: absent, listsSessions };
  }

  /** The tool's own threads whose folder is `cwd`, newest first: `thread/list`, read only. */
  async earlierSessions(cwd: string): Promise<readonly EarlierSession[]> {
    const page = await this.withService((connection) =>
      connection.rpc.request<{ data?: unknown } | null>('thread/list', {
        cwd,
        limit: EARLIER_LIMIT,
        sortKey: 'updated_at',
        sortDirection: 'desc',
        archived: false,
      }),
    );
    const rows = Array.isArray(page?.data) ? page.data : [];
    const out: EarlierSession[] = [];
    for (const row of rows) {
      const thread = row as {
        id?: unknown;
        name?: unknown;
        preview?: unknown;
        updatedAt?: unknown;
      };
      if (typeof thread?.id !== 'string') continue;
      const name =
        typeof thread.name === 'string' && thread.name.trim() !== '' ? thread.name : null;
      out.push({
        id: thread.id,
        title: name ?? (typeof thread.preview === 'string' ? thread.preview : null),
        updatedAt: toMillis(thread.updatedAt),
      });
    }
    return out;
  }

  // ------------------------------------------------------------ controls

  /**
   * The models and defaults, read again every five minutes. Known, they answer at once and are
   * read behind, so nothing that starts waits for them; an update forgets them (`release`).
   */
  private async readCatalog(): Promise<Catalog> {
    const known = this.catalog;
    if (known === null) return this.listCatalog();
    if (Date.now() - known.at >= CATALOG_TTL_MS) {
      this.catalog = { ...known, at: Date.now() - CATALOG_TTL_MS + CATALOG_AGAIN_MS };
      this.listCatalog().catch(() => undefined);
    }
    return known;
  }

  private listCatalog(): Promise<Catalog> {
    this.listing ??= this.withService(async (connection) => {
      const [models, defaults] = await Promise.all([
        connection.models(),
        connection.defaults(null),
      ]);
      const catalog = { models, defaults, at: Date.now() };
      this.catalog = catalog;
      return catalog;
    }).finally(() => {
      this.listing = null;
    });
    return this.listing;
  }

  async controls(values: Readonly<Record<string, string>>): Promise<readonly SessionControl[]> {
    this.life.check();
    const catalog = await this.readCatalog();
    return buildControls(catalog.models, catalog.defaults, values, this.strings);
  }

  // ------------------------------------------------------------ sessions

  async open(options: CodexSessionOptions): Promise<DriverSession> {
    this.life.check();
    if (!this.probed) await this.probe();
    this.life.check();
    const executable = this.executable ?? this.resolve();
    if (!executable) throw new Error(this.strings.notInstalled);
    const session = new CodexSession(
      {
        starter: this.starter(executable),
        client: this.client,
        strings: this.strings,
        silentWords: (ms) => this.strings.silent(silentMinutes(ms)),
        silence: this.context.silence,
        log: this.context.log,
        // A session in an added account keeps that account's usage, apart from the tool's own.
        limits: this.homeLimitsStore(options.env),
        account: () => (isAddedHome(options.env) ? null : (this.account?.label ?? null)),
        missing: this.missing,
        platform: this.context.platform ?? process.platform,
      },
      {
        ...options,
        onEvent: (event) => {
          if (event.type === 'closed') this.sessions.delete(session);
          options.onEvent(event);
        },
      },
    );
    this.sessions.add(session);
    try {
      await session.open();
    } catch (error) {
      this.sessions.delete(session);
      throw new Error(this.strings.startFailed(errorText(error)));
    }
    return session;
  }

  // -------------------------------------------------------------- limits

  async limits(): Promise<ProviderLimits | null> {
    this.life.check();
    if (!this.probed) await this.probe();
    const label = this.account?.label ?? null;
    if (this.account?.kind !== 'chatgpt' || this.missing.has('account/rateLimits/read')) {
      return {
        providerId: CODEX_ID,
        account: label,
        state: 'unknown',
        windows: [],
        updatedAt: null,
        unavailable: this.missing.has('account/rateLimits/read')
          ? this.strings.missingMethod('account/rateLimits/read')
          : this.strings.limitsNeedPlan,
      };
    }
    const read = await this.withService((connection) =>
      connection.rpc.request<RateLimitsRead>('account/rateLimits/read', null),
    );
    if (read?.rateLimits) this.limitsStore.applyRead(read);
    return this.limitsStore.toLimits(label);
  }

  // ------------------------------------------------------------ generate

  async generate(request: GenerateRequest): Promise<GenerateResult> {
    this.life.check();
    const executable = this.executable ?? this.resolve();
    if (!executable) throw new Error(this.strings.notInstalled);
    const catalog = await this.readCatalog();
    const visible = catalog.models.filter((model) => !model.hidden);
    const model = visible.find((entry) => entry.isDefault) ?? visible[0] ?? null;
    const resolved = model
      ? resolveValues(catalog.models, { model: model.model, effort: null }, {})
      : null;
    const lowest = model?.supportedReasoningEfforts[0]?.reasoningEffort ?? resolved?.effort ?? null;
    return this.life.command((signal) =>
      runGenerate(executable, request, {
        cacheDir: this.context.cacheDir,
        model: model?.model ?? null,
        effort: lowest,
        strings: this.strings,
        signal,
      }),
    );
  }

  /** Before and after an update: the next use reads the tool again (see `ProviderDriver.release`). */
  async release(): Promise<void> {
    this.catalog = null;
    await this.closeService();
  }

  /**
   * Stops every process it started (sessions, the shared service, version
   * checks, generations) by PID tree and resolves when they are gone; nothing
   * starts afterwards. Idempotent.
   */
  dispose(): Promise<void> {
    this.disposing ??= (async () => {
      if (this.serviceTimer) clearTimeout(this.serviceTimer);
      this.serviceTimer = null;
      const sessions = [...this.sessions];
      this.sessions.clear();
      // Sessions and the service end their own way while the lifeline bounds the wait.
      const ending = Promise.allSettled([
        ...sessions.map((session) => session.close()),
        this.closeService(),
      ]);
      await Promise.all([
        this.life.dispose(),
        settlesWithin(ending, DISPOSE_GRACE_MS + KILL_WAIT_MS),
      ]);
    })();
    return this.disposing;
  }
}

export const createCodexDriver: DriverFactory = (context) => {
  // Development builds only: a recorded conversation in place of the tool (see dev-replay.ts).
  if (import.meta.env.MODE !== 'package') {
    const recording = process.env.COMPLOT_TEST_CODEX_REPLAY;
    if (recording) return replayedDriver(CodexDriver, context, recording);
  }
  return new CodexDriver(context);
};
