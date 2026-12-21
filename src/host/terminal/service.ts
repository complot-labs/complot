import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Logger } from '../../node/log';
import type { RunScript } from '../../shared/projects';
import { RpcError } from '../../shared/rpc/errors';
import type {
  CreateTerminal,
  RunScriptParams,
  ShellInfo,
  TerminalDomain,
  TerminalInfo,
  TerminalKind,
  TerminalSnapshot,
} from '../../shared/terminal';
import { TERMINAL_ENV_NAMES } from '../../shared/terminal';
import type { BusyTracker } from '../kernel/busy';
import { detectRunScripts } from '../projects/service';
import { applyEnvLines, BASH_HOOK, buildLaunch, cleanEnv, splitArgs } from './integration';
import { cleanOrphans, killTree, type LedgerState, PidLedger } from './processes';
import { type PtyModules, TerminalSession } from './session';
import { detectShells, pickShell, type ShellSpec } from './shells';

type Events = TerminalDomain['events'];

export interface TerminalSettingsView {
  shell(): string;
  shellArgs(): string;
  env(): string;
  scrollback(): number;
}

export interface TerminalServiceOptions {
  readonly dataDir: string;
  readonly log: Logger;
  readonly busy: BusyTracker;
  readonly settings: TerminalSettingsView;
  readonly emit: <E extends keyof Events & string>(event: E, payload: Events[E]) => void;
  /** A project's scripts (its own list or the detected one); null when the folder is no project. */
  readonly projectScripts?: (root: string) => Promise<readonly RunScript[] | null>;
}

export interface CreateOptions extends CreateTerminal {
  readonly kind?: TerminalKind;
  readonly task?: string;
}

export const DEFAULT_COLS = 100;
export const DEFAULT_ROWS = 30;
/** Running sessions at once; a runaway caller gets an error instead of a hundred shells. */
const MAX_RUNNING = 48;
/** Exited sessions kept (with their scrollback) until closed; older ones are dropped. */
const MAX_EXITED = 24;

let modulesPromise: Promise<PtyModules> | null = null;

/**
 * In a packaged app node-pty sits in app.asar and is also unpacked beside it
 * (see `asarUnpack`). It is imported from the unpacked copy, so its native
 * modules, the console host they start and its output worker script are all
 * real files: a worker thread cannot start a script inside the archive.
 * Returns null in development and tests, where it loads normally.
 */
export function unpackedPtyEntry(resolved?: string): string | null {
  let entry = resolved;
  if (entry === undefined) {
    try {
      entry = createRequire(import.meta.url).resolve('node-pty');
    } catch {
      return null;
    }
  }
  const marker = `${sep}app.asar${sep}`;
  const at = entry.lastIndexOf(marker);
  if (at === -1) return null;
  const unpacked = `${entry.slice(0, at)}${sep}app.asar.unpacked${sep}${entry.slice(at + marker.length)}`;
  return existsSync(unpacked) ? pathToFileURL(unpacked).href : null;
}

/** node-pty and the headless emulator load on the first terminal, never at host startup. */
export function loadPtyModules(): Promise<PtyModules> {
  modulesPromise ??= (async () => {
    const unpacked = unpackedPtyEntry();
    const [pty, headless, serialize] = await Promise.all([
      unpacked === null
        ? import('node-pty')
        : (import(/* @vite-ignore */ unpacked) as Promise<typeof import('node-pty')>),
      import('@xterm/headless'),
      import('@xterm/addon-serialize'),
    ]);
    const spawn = pty.spawn ?? (pty as unknown as { default: typeof pty }).default.spawn;
    const Terminal =
      headless.Terminal ?? (headless as unknown as { default: typeof headless }).default.Terminal;
    const SerializeAddon =
      serialize.SerializeAddon ??
      (serialize as unknown as { default: typeof serialize }).default.SerializeAddon;
    return { spawn, Terminal, SerializeAddon };
  })();
  modulesPromise.catch(() => {
    modulesPromise = null;
  });
  return modulesPromise;
}

/**
 * Owns every terminal session of the host. Provided to other host domains as
 * the `terminal` service (create, write, kill, run a project script, follow
 * changes and exits) and behind the `terminal.*` RPC methods.
 */
export class TerminalService {
  readonly #options: TerminalServiceOptions;
  readonly #log: Logger;
  readonly #sessions = new Map<string, TerminalSession>();
  readonly #ledger: PidLedger;
  /** What a crashed earlier run left, read at startup. */
  #previous: LedgerState;
  readonly #bashHookFile: string;
  readonly #changeListeners = new Set<(info: TerminalInfo) => void>();
  readonly #exitListeners = new Set<(id: string, exitCode: number | null) => void>();
  readonly #lineListeners = new Set<(id: string, text: string) => void>();
  #shells: { at: number; list: Promise<ShellSpec[]> } | null = null;
  #bashHookWritten = false;
  #stopping = false;

  constructor(options: TerminalServiceOptions) {
    this.#options = options;
    this.#log = options.log;
    const folder = join(options.dataDir, 'terminal');
    this.#ledger = new PidLedger(join(folder, 'pids.json'));
    // Read now, before this run's first shell rewrites the file.
    this.#previous = this.#ledger.readPrevious();
    this.#bashHookFile = join(folder, 'bash-hook.sh');
  }

  /** Ends what a crashed earlier host left running (only PIDs whose start time matches). */
  async cleanLeftovers(): Promise<number[]> {
    const previous = this.#previous;
    this.#previous = { entries: [], aliveAt: 0 };
    if (previous.entries.length === 0) return [];
    try {
      return await cleanOrphans(previous, this.#log);
    } catch (error) {
      this.#log.warn('could not clean leftover terminals', { error });
      return [];
    }
  }

  async shells(): Promise<{ shells: ShellInfo[]; defaultId: string | null }> {
    const list = await this.#shellList();
    const chosen = pickShell(list, undefined, this.#options.settings.shell());
    return {
      shells: list.map(({ id, kind, label, path, integration }) => ({
        id,
        kind,
        label,
        path,
        integration,
      })),
      defaultId: chosen?.id ?? null,
    };
  }

  #shellList(): Promise<ShellSpec[]> {
    if (this.#shells === null || Date.now() - this.#shells.at > 30_000) {
      this.#shells = { at: Date.now(), list: detectShells() };
    }
    return this.#shells.list;
  }

  #bashHook(): string {
    if (!this.#bashHookWritten) {
      mkdirSync(join(this.#options.dataDir, 'terminal'), { recursive: true });
      writeFileSync(this.#bashHookFile, BASH_HOOK, { encoding: 'utf8' });
      this.#bashHookWritten = true;
    }
    return this.#bashHookFile;
  }

  async create(params: CreateOptions): Promise<TerminalInfo> {
    if (this.#stopping) throw new RpcError('terminal.stopping', 'The app is quitting');
    const cwd = params.cwd ?? homedir();
    let isFolder = false;
    try {
      isFolder = statSync(cwd).isDirectory();
    } catch {
      isFolder = false;
    }
    if (!isFolder) {
      throw new RpcError('terminal.invalid_cwd', 'The folder does not exist', { cwd });
    }
    const running = [...this.#sessions.values()].filter((session) => !session.exited).length;
    if (running >= MAX_RUNNING) {
      throw new RpcError('terminal.too_many', 'Too many terminals are open; close some first');
    }
    const shells = await this.#shellList();
    const shell = pickShell(shells, params.shellId, this.#options.settings.shell());
    if (shell === undefined) {
      throw params.shellId === undefined
        ? new RpcError('terminal.no_shell', 'No shell was found on this computer')
        : new RpcError('terminal.unknown_shell', 'This shell is not installed', {
            shellId: params.shellId,
          });
    }
    const modules = await loadPtyModules();
    const env = cleanEnv(process.env);
    applyEnvLines(env, this.#options.settings.env());
    for (const [name, value] of Object.entries(params.env ?? {})) {
      if (TERMINAL_ENV_NAMES.includes(name)) env[name] = value;
    }
    const launch = buildLaunch(shell, {
      extraArgs: splitArgs(this.#options.settings.shellArgs()),
      env,
      bashHookFile: shell.kind === 'gitbash' ? this.#bashHook() : this.#bashHookFile,
    });
    const id = randomUUID();
    const session = new TerminalSession(
      {
        id,
        shell,
        launch,
        cwd,
        cols: params.cols ?? DEFAULT_COLS,
        rows: params.rows ?? DEFAULT_ROWS,
        title: params.title?.trim() || null,
        owner: params.owner ?? null,
        kind: params.kind ?? 'shell',
        task: params.task ?? null,
        command: params.command?.trim() || null,
        scrollback: this.#options.settings.scrollback(),
      },
      modules,
      {
        log: this.#log,
        output: (chunk) => this.#options.emit('output', chunk),
        changed: (info) => {
          this.#options.emit('changed', info);
          for (const listener of [...this.#changeListeners]) listener(info);
        },
        exited: (sessionId, exitCode) => {
          this.#options.emit('exited', { id: sessionId, exitCode });
          for (const listener of [...this.#exitListeners]) listener(sessionId, exitCode);
          this.#trimExited();
        },
        line: (sessionId, text) => {
          for (const listener of this.#lineListeners) listener(sessionId, text);
        },
        holdBusy: (label) => this.#options.busy.hold(label),
        started: (pid, startedAt) => this.#ledger.add({ pid, startedAt }),
        ended: (pid) => this.#ledger.remove(pid),
      },
    );
    try {
      session.start();
    } catch (error) {
      session.dispose();
      this.#log.warn('shell did not start', { shell: shell.id, error });
      throw new RpcError('terminal.spawn_failed', 'The shell could not be started', {
        shellId: shell.id,
      });
    }
    this.#sessions.set(id, session);
    const info = session.info;
    this.#options.emit('changed', info);
    for (const listener of [...this.#changeListeners]) listener(info);
    return info;
  }

  #get(id: string): TerminalSession {
    const session = this.#sessions.get(id);
    if (session === undefined)
      throw new RpcError('terminal.not_found', 'The terminal does not exist', { id });
    return session;
  }

  /** For tests and diagnostics. */
  session(id: string): TerminalSession | undefined {
    return this.#sessions.get(id);
  }

  get(id: string): TerminalInfo {
    return this.#get(id).info;
  }

  /** A session's last lines of output as plain text, oldest first; empty for one not known. */
  recentLines(id: string): readonly string[] {
    return this.#sessions.get(id)?.recentLines() ?? [];
  }

  list(owner?: string): TerminalInfo[] {
    return [...this.#sessions.values()]
      .filter((session) => owner === undefined || session.owner === owner)
      .map((session) => session.info);
  }

  async attach(id: string, peerId: string): Promise<TerminalSnapshot> {
    const session = this.#get(id);
    const { snapshot, seq } = await session.attach(peerId);
    return { info: session.info, snapshot, seq };
  }

  detach(id: string, peerId: string): void {
    this.#sessions.get(id)?.detach(peerId);
  }

  write(id: string, data: string): void {
    this.#get(id).write(data);
  }

  resize(id: string, cols: number, rows: number): { cols: number; rows: number } {
    return this.#get(id).resize(cols, rows);
  }

  ack(id: string, peerId: string, seq: number): void {
    this.#sessions.get(id)?.ack(peerId, seq);
  }

  rename(id: string, title: string): TerminalInfo {
    const session = this.#get(id);
    session.rename(title);
    return session.info;
  }

  clear(id: string): void {
    this.#get(id).clear();
  }

  async kill(id: string): Promise<void> {
    await this.#get(id).kill();
  }

  async close(id: string): Promise<void> {
    const session = this.#sessions.get(id);
    if (session === undefined) return;
    if (!session.exited) await session.kill();
    session.dispose();
    this.#sessions.delete(id);
    this.#options.emit('removed', { id });
  }

  async scripts(root: string): Promise<readonly RunScript[]> {
    const own =
      this.#options.projectScripts === undefined ? null : await this.#options.projectScripts(root);
    return own ?? (await detectRunScripts(root));
  }

  async runScript(params: RunScriptParams): Promise<TerminalInfo> {
    const script = (await this.scripts(params.root)).find((item) => item.name === params.name);
    if (script === undefined) {
      throw new RpcError('terminal.unknown_script', 'The project has no script with this name', {
        name: params.name,
      });
    }
    return this.create({
      cwd: params.root,
      cols: params.cols,
      rows: params.rows,
      owner: params.owner,
      env: params.env,
      command: script.command,
      title: script.name,
      kind: 'task',
      task: script.name,
    });
  }

  onChange(listener: (info: TerminalInfo) => void): () => void {
    this.#changeListeners.add(listener);
    return () => this.#changeListeners.delete(listener);
  }

  onExit(listener: (id: string, exitCode: number | null) => void): () => void {
    this.#exitListeners.add(listener);
    return () => this.#exitListeners.delete(listener);
  }

  /**
   * Every line of output of every terminal once it ended. A listener is called on the output's
   * path: it must be quick (a test of the line, no work).
   */
  onLine(listener: (id: string, text: string) => void): () => void {
    this.#lineListeners.add(listener);
    return () => this.#lineListeners.delete(listener);
  }

  setScrollback(lines: number): void {
    for (const session of this.#sessions.values()) session.setScrollback(lines);
  }

  /** Quit: every shell and everything it started is ended, quickly. */
  async stop(): Promise<void> {
    this.#stopping = true;
    const sessions = [...this.#sessions.values()];
    await Promise.all(
      sessions.filter((session) => !session.exited).map((session) => killTree(session.pid)),
    );
    for (const session of sessions) session.dispose();
    this.#sessions.clear();
    this.#ledger.clear();
  }

  #trimExited(): void {
    const exited = [...this.#sessions.values()].filter((session) => session.exited);
    for (const session of exited.slice(0, Math.max(0, exited.length - MAX_EXITED))) {
      session.dispose();
      this.#sessions.delete(session.id);
      this.#options.emit('removed', { id: session.id });
    }
  }
}
