/**
 * The Cursor driver: Cursor's command-line agent as an Agent Client Protocol
 * agent (`agent acp`), one process per session.
 *
 * The agent installs itself outside PATH, as a Node program in a folder per
 * version (`%LOCALAPPDATA%\cursor-agent\versions\<date>-<commit>\`), reached
 * through a `.cmd` that starts PowerShell. The driver starts the version's own
 * `node.exe` on its `index.js` directly, as that launcher does, picking the
 * newest version the same way (by the date in its name), and always with
 * `--disable-auto-update`: the app never updates a tool.
 *
 * Read from the installed version (2026.09.02-c22c1a3): it loads a
 * conversation by id (`loadSession`), takes the app's tool servers over HTTP,
 * takes pictures in a prompt, asks for approval with "Allow once", "Allow
 * always", "Reject", and refuses a session until signed in (`agent login`).
 * It takes no extra instructions per session: it reads its own rule files.
 */

import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { basename, dirname, extname, join } from 'node:path';
import type { Capability, EarlierSession, SessionControl } from '../../../../shared/sessions.ts';
import type {
  DriverContext,
  DriverFactory,
  DriverSession,
  ProviderDriver,
  ProviderProbe,
  SessionOptions,
} from '../../driver.ts';
import { listEarlierSessions, listsSessions } from '../acp/earlier.ts';
import { npmShimDirs, resolveExecutable } from '../acp/executable.ts';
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
import { type AcpHooks, AcpSession } from '../acp/session.ts';
import { acpWords } from '../acp/strings.ts';
import { DriverLife } from '../lifecycle.ts';
import { accountOfStatus } from './account.ts';
import {
  buildControls,
  CONFIG_IDS,
  CONTROL,
  type CursorCatalog,
  launchArgs,
  learnModes,
  parseModels,
  resolveValues,
} from './controls.ts';
import { cursorWords } from './strings.ts';

/** Keeps the agent from updating itself: the app never updates a tool. */
export const NO_UPDATE = '--disable-auto-update';
const CATALOG_TTL_MS = 10 * 60 * 1000;
/** A list read again behind that brought nothing is tried again after this, not at every call. */
const CATALOG_AGAIN_MS = 60_000;
/** The error code Cursor answers a session with while signed out. */
const AUTH_REQUIRED = -32000;
/** A version folder as Cursor's launcher accepts it: `2026.09.02-c22c1a3`, or with a build time. */
const VERSION_DIR = /^(\d{4})\.(\d{1,2})\.(\d{1,2})(?:-\d{2}-\d{2}-\d{2})?-[a-f0-9]+$/;

export interface CursorDeps {
  readonly start?: ProcessStarter;
  readonly run?: CommandRunner;
  readonly onWire?: (direction: 'in' | 'out', line: string) => void;
  /** Install folders (the ones holding `versions`), in order, when no override is set. */
  readonly roots?: () => readonly string[];
  readonly clientVersion?: string;
  readonly now?: () => number;
}

/** The environment of every agent process: its launcher's, so its messages name `agent`. */
function agentEnv(): Record<string, string> {
  const local = process.env.LOCALAPPDATA;
  return {
    CURSOR_INVOKED_AS: 'agent',
    ...(process.env.NODE_COMPILE_CACHE === undefined && local
      ? { NODE_COMPILE_CACHE: join(local, 'cursor-compile-cache') }
      : {}),
  };
}

/** Where Cursor's installer puts the agent, then any install whose launcher is on PATH. */
export function cursorRoots(): string[] {
  const local = process.env.LOCALAPPDATA;
  const roots = local ? [join(local, 'cursor-agent')] : [];
  for (const name of ['agent', 'cursor-agent']) {
    for (const dir of npmShimDirs(name)) {
      if (!roots.includes(dir) && existsSync(join(dir, 'versions'))) roots.push(dir);
    }
  }
  return roots;
}

/** The newest version folder under `<root>\versions`, as Cursor's launcher picks it: by its date. */
export function newestVersion(root: string): string | null {
  let names: string[];
  try {
    names = readdirSync(join(root, 'versions'), { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && VERSION_DIR.test(entry.name))
      .map((entry) => entry.name);
  } catch {
    return null;
  }
  const day = (name: string): number => {
    const parts = VERSION_DIR.exec(name);
    if (!parts) return 0;
    return Number(`${parts[1]}${parts[2]?.padStart(2, '0')}${parts[3]?.padStart(2, '0')}`);
  };
  const newest = names.sort((a, b) => day(b) - day(a) || b.localeCompare(a))[0];
  return newest === undefined ? null : join(root, 'versions', newest);
}

/** A version's `node.exe` for every install folder, newest version first. */
export function cursorCandidates(roots: readonly string[] = cursorRoots()): string[] {
  return roots.flatMap((root) => {
    const version = newestVersion(root);
    return version === null ? [] : [join(version, 'node.exe')];
  });
}

/**
 * The program and script for a found path: a version's `node.exe` runs the
 * `index.js` beside it; a launcher (`agent.cmd`, `cursor-agent.ps1`) stands for
 * the newest version in its folder. Null when the path is neither.
 */
export function entryOf(path: string): { node: string; script: string; version: string | null } {
  const ext = extname(path).toLowerCase();
  let node = path;
  if (ext === '.cmd' || ext === '.ps1') {
    const version = newestVersion(dirname(path));
    node = version === null ? join(dirname(path), 'node.exe') : join(version, 'node.exe');
  }
  const folder = dirname(node);
  const name = basename(folder);
  return {
    node,
    script: join(folder, 'index.js'),
    version: VERSION_DIR.test(name) ? name : null,
  };
}

/** Cursor's answer to a session while signed out: code -32000, "Authentication required". */
/**
 * The tool servers Cursor gets: all but those whose looking tools must be let through by
 * name. Cursor's permissions are allow lists in its own configuration files, and its
 * per-session flag approves whole servers (`--approve-mcps`, 2026.12.15): neither names one
 * tool of one session, so such a server would ask before every look.
 */
export function withoutAhead(
  servers: SessionOptions['toolServers'],
): SessionOptions['toolServers'] {
  return servers.filter((server) => server.allowAhead === undefined);
}

function isAuthError(error: unknown): boolean {
  if (!(error instanceof Error) || !/authentication required/i.test(error.message)) return false;
  return !(error instanceof RpcFailure) || error.code === AUTH_REQUIRED;
}

export class CursorDriver implements ProviderDriver {
  readonly id = 'cursor';
  readonly name = 'Cursor';
  readonly #context: DriverContext;
  readonly #deps: CursorDeps;
  #catalog: CursorCatalog | null = null;
  #catalogAt = 0;
  #looking: Promise<ProviderProbe> | null = null;
  /** Every process and command this driver started, until it ends; refuses work after dispose. */
  readonly #life = new DriverLife('Cursor');

  constructor(context: DriverContext, deps: CursorDeps = {}) {
    this.#context = context;
    this.#deps = deps;
  }

  #words() {
    return cursorWords(this.#context.language);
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
    const located = resolveExecutable(
      this.#context.executableOverride,
      cursorCandidates(this.#deps.roots?.() ?? cursorRoots()),
    );
    if (located.kind !== 'found') return located;
    const entry = entryOf(located.path);
    if (!existsSync(entry.node) || !existsSync(entry.script)) {
      return this.#context.executableOverride
        ? { kind: 'overrideMissing' as const, path: located.path }
        : { kind: 'notFound' as const };
    }
    return { kind: 'found' as const, path: located.path, ...entry };
  }

  /** `agent models`: the account's models, or that it is not signed in. */
  async #listModels(entry: { node: string; script: string }) {
    const run = heldRunner(this.#life, this.#deps.run ?? runCommand);
    mkdirSync(this.#context.cacheDir, { recursive: true });
    const result = await run(
      {
        path: entry.node,
        args: [entry.script, NO_UPDATE, 'models'],
        cwd: this.#context.cacheDir,
        env: agentEnv(),
      },
      60_000,
    );
    return parseModels(result.stdout, result.stderr, result.code ?? 1);
  }

  /** Who is signed in, from `agent status --format json`; nothing when it cannot say. */
  async #account(entry: { node: string; script: string }) {
    const run = heldRunner(this.#life, this.#deps.run ?? runCommand);
    const result = await run(
      {
        path: entry.node,
        args: [entry.script, NO_UPDATE, 'status', '--format', 'json'],
        cwd: this.#context.cacheDir,
        env: agentEnv(),
      },
      30_000,
    );
    return result.code === 0 ? accountOfStatus(result.stdout) : null;
  }

  where(): string | null {
    const located = this.#locate();
    return located.kind === 'found' ? located.node : null;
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
    const base = { version: null, account: null, capabilities: [], missing: {} };
    const located = this.#locate();
    if (located.kind === 'overrideMissing') {
      return {
        ...base,
        state: 'notInstalled',
        reason: words.overrideMissing(located.path),
        path: null,
      };
    }
    if (located.kind === 'notFound') {
      return { ...base, state: 'notInstalled', reason: words.notInstalled, path: null };
    }
    const { node, script, version } = located;
    mkdirSync(this.#context.cacheDir, { recursive: true });
    let result: Awaited<ReturnType<typeof handshake>>['result'];
    try {
      const shaken = await handshake({
        spec: {
          path: node,
          args: [script, NO_UPDATE, 'acp'],
          cwd: this.#context.cacheDir,
          env: agentEnv(),
        },
        start: this.#start(),
        clientVersion: this.#deps.clientVersion ?? '0.0.0',
        timeoutMs: 30_000,
        listenMs: 0,
        signal: this.#life.signal,
        log: this.#context.log,
      });
      result = shaken.result;
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      return { ...base, version, state: 'error', reason: words.probeFailed(detail), path: node };
    }
    const listing = await this.#listModels({ node, script }).catch((error: unknown) => ({
      kind: 'failed' as const,
      detail: error instanceof Error ? error.message : String(error),
    }));
    if (listing.kind === 'signedOut') {
      return { ...base, version, state: 'signedOut', reason: words.signedOut, path: node };
    }
    if (listing.kind === 'models') {
      this.#catalog = { models: listing.models, modeLabels: this.#catalog?.modeLabels ?? {} };
      this.#catalogAt = this.#now();
    }
    const account = await this.#account({ node, script }).catch(() => null);
    const caps = result.agentCapabilities ?? {};
    const capabilities: Capability[] = ['approvals', 'interrupt'];
    if (caps.promptCapabilities?.image) capabilities.push('images');
    if (caps.sessionCapabilities?.resume || caps.loadSession) capabilities.push('resume');
    if (caps.mcpCapabilities?.http) capabilities.push('tools');
    return {
      state: 'ready',
      reason: null,
      version: result.agentInfo?.version ?? version,
      path: node,
      account: account === null ? null : { label: account.label, plan: null },
      capabilities,
      missing: {
        questions: words.questions,
        steer: words.steer,
        fork: words.fork,
        limits: words.limits,
        instructions: words.instructions,
        look: words.look,
      },
      listsSessions: listsSessions(caps),
    };
  }

  /** Its own chats in `cwd`: `session/list`, asked of its agent started there. */
  async earlierSessions(cwd: string): Promise<readonly EarlierSession[]> {
    this.#life.check();
    const located = this.#locate();
    if (located.kind !== 'found') return [];
    return listEarlierSessions(
      {
        spec: {
          path: located.node,
          args: [located.script, NO_UPDATE, 'acp'],
          cwd,
          env: agentEnv(),
        },
        start: this.#start(),
        clientVersion: this.#deps.clientVersion ?? '0.0.0',
        timeoutMs: 30_000,
        signal: this.#life.signal,
        log: this.#context.log,
      },
      cwd,
    );
  }

  async controls(values: Readonly<Record<string, string>>): Promise<readonly SessionControl[]> {
    this.#life.check();
    if (this.#catalog === null || this.#catalogAt === Number.NEGATIVE_INFINITY) {
      await this.#refresh();
    } else if (this.#now() - this.#catalogAt > CATALOG_TTL_MS) {
      // Known: it answers now and is read again behind, so nothing that starts waits for it.
      this.#catalogAt = this.#now() - CATALOG_TTL_MS + CATALOG_AGAIN_MS;
      void this.#refresh();
    }
    return buildControls(this.#catalog, values, this.#words());
  }

  /** The models from Cursor's own command; what is known stays when it gives none. */
  async #refresh(): Promise<void> {
    const located = this.#locate();
    if (located.kind !== 'found') return;
    const listing = await this.#listModels(located).catch(() => null);
    if (listing?.kind !== 'models') return;
    this.#catalog = { models: listing.models, modeLabels: this.#catalog?.modeLabels ?? {} };
    this.#catalogAt = this.#now();
  }

  #hooks(): AcpHooks {
    return {
      configIds: CONFIG_IDS,
      // Fixed for a process (`--model`, `--force`): a change starts a new one.
      localControls: [CONTROL.model, CONTROL.permissionMode],
      setLocalControl: async (session, id, value) =>
        session.values[id] === value ? 'applied' : 'restartNeeded',
      describeStartError: (error) => (isAuthError(error) ? this.#words().signedOut : null),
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
        path: located.node,
        args: [located.script, NO_UPDATE, ...launchArgs(controls), 'acp'],
        cwd: options.cwd,
        env: { ...options.env, ...agentEnv() },
      },
      start: this.#start(),
      hooks: this.#hooks(),
      words: () => acpWords('Cursor', this.#context.language),
      // A server that asks nothing itself needs its looking tools let through by name, and
      // Cursor has no per-session way to do that (`missing.look`): it is left out.
      session: { ...options, controls, toolServers: withoutAhead(options.toolServers) },
      clientVersion: this.#deps.clientVersion ?? '0.0.0',
      graceMs: 2_000,
      log: this.#context.log,
      ...(this.#deps.now ? { now: this.#deps.now } : {}),
    });
    this.#catalog = learnModes(this.#catalog, session.config);
    return session;
  }

  /** Before and after an update: the next use reads the tool again (see `ProviderDriver.release`). */
  release(): Promise<void> {
    this.#catalogAt = Number.NEGATIVE_INFINITY;
    return Promise.resolve();
  }

  /** Stops every process and command it started by PID tree; nothing starts after. */
  async dispose(): Promise<void> {
    await this.#life.dispose();
    await this.#looking?.catch(() => undefined);
  }
}

export const createCursorDriver: DriverFactory = (context) => new CursorDriver(context);

export default createCursorDriver;
