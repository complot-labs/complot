import type { SerializeAddon } from '@xterm/addon-serialize';
import type { Terminal as HeadlessTerminal } from '@xterm/headless';
import type { IPty } from 'node-pty';
import type { Logger } from '../../node/log';
import type {
  FinishedCommand,
  TerminalCommand,
  TerminalInfo,
  TerminalKind,
  TerminalOutput,
} from '../../shared/terminal';
import { PTY_PROFILE, REFLOW_CURSOR_LINE, SHELL_MARK_OSC } from '../../shared/terminal';
import { ESCAPES, holdKeys, writesNothing } from './early';
import { type Launch, msysToWindows } from './integration';
import { parseMark } from './marks';
import { killTree } from './processes';
import {
  type ProgramStatus,
  parseResume,
  parseStatus,
  RESUME_OSC,
  STATUS_ANSWER,
  STATUS_OSC,
} from './reports';
import { envValue, type ShellSpec } from './shells';
import { LocalUrlDetector } from './urls';

/** The lazily loaded pieces a session needs (kept off the host's startup path). */
export interface PtyModules {
  readonly spawn: typeof import('node-pty').spawn;
  readonly Terminal: typeof import('@xterm/headless').Terminal;
  readonly SerializeAddon: typeof import('@xterm/addon-serialize').SerializeAddon;
}

/** What the program in a terminal says about itself, as it arrives (`reports.ts`). */
export type ProgramSignal =
  /** The window title it set, as it wrote it. */
  | { readonly type: 'title'; readonly title: string }
  | { readonly type: 'status'; readonly status: ProgramStatus }
  /** The command that brings its conversation back; null: nothing to come back to. */
  | { readonly type: 'resume'; readonly argv: readonly string[] | null }
  /** The person pressed Enter in it. */
  | { readonly type: 'entered' }
  /** It wrote its first words: said once. */
  | { readonly type: 'up' }
  /** It drew something: at most once every `DRAWN_MS`, only for a program that asked for it. */
  | { readonly type: 'drawn' };

export interface SessionHooks {
  readonly log: Logger;
  output(chunk: TerminalOutput): void;
  changed(info: TerminalInfo): void;
  exited(id: string, exitCode: number | null): void;
  /** Each line of output once it ended, as kept in the recent lines. */
  line?(id: string, text: string): void;
  signal?(id: string, signal: ProgramSignal): void;
  /** Holds the busy tracker while a foreground command runs; returns the release. */
  holdBusy(label: string): () => void;
  started(pid: number, startedAt: number): void;
  ended(pid: number): void;
}

export interface SessionOptions {
  readonly id: string;
  readonly shell: ShellSpec;
  readonly launch: Launch;
  readonly cwd: string;
  readonly cols: number;
  readonly rows: number;
  readonly title: string | null;
  readonly owner: string | null;
  readonly kind: TerminalKind;
  readonly task: string | null;
  /** Typed into the shell once it shows its first prompt. */
  readonly command: string | null;
  readonly scrollback: number;
  /** The token its program signs what it says of its conversation with; null: none was given. */
  readonly resumeToken?: string | null;
  /** Say when it drew (`drawn`): for a program whose state is read from its screen. */
  readonly tellsDrawing?: boolean;
  /** What is typed before its program reads is held until `letKeys` (`early.ts`). */
  readonly holdsKeys?: boolean;
}

/** Most characters in one `output` event. */
export const MAX_CHUNK = 64 * 1024;
/** Output is sent to windows at most this often. */
export const FLUSH_MS = 16;
/** Flow control, in characters: pause the shell above HIGH, resume below LOW. */
export const PEER_HIGH = 512 * 1024;
export const PEER_LOW = 128 * 1024;
export const HEADLESS_HIGH = 1024 * 1024;
export const HEADLESS_LOW = 256 * 1024;
/** A window that does not acknowledge for this long while the shell waits on it stops holding the shell. */
export const STALE_PEER_MS = 10_000;
/** Lines of output kept as plain text for a caller that reads a command's own words. */
export const RECENT_LINES = 80;
/** A program that draws is told of at most this often. */
export const DRAWN_MS = 250;

interface PeerState {
  ackSeq: number;
  lastAckAt: number;
  /**
   * It stopped reading while the shell waited on it. It no longer counts for flow control,
   * output is still sent to it, and its next acknowledgement puts it back under control.
   */
  stale: boolean;
}

type ShellState = 'starting' | 'prompt' | 'input' | 'running';

/**
 * node-pty keeps a worker thread and two pipes per Windows terminal and only
 * frees them from `kill()`, which also starts a helper process through
 * `fork()` (it would start the app itself in a packaged build). The host never
 * calls `kill()`: it ends the tree by PID and frees these itself. Tied to the
 * pinned node-pty version.
 */
function ptyAgent(pty: IPty): Record<string, unknown> | undefined {
  return (pty as unknown as { _agent?: Record<string, unknown> })._agent;
}

function callMethod(target: unknown, method: string): void {
  const fn = (target as Record<string, unknown> | undefined)?.[method];
  if (typeof fn === 'function') {
    try {
      fn.call(target);
    } catch {
      // already gone
    }
  }
}

/**
 * The output worker pipes into a socket of this thread; if that socket closes
 * first, the worker fails with EPIPE, and a worker error nobody listens to
 * ends the whole host. Listen to it from the start.
 */
function guardPty(pty: IPty, log: Logger, id: string): void {
  const connection = ptyAgent(pty)?._conoutSocketWorker as Record<string, unknown> | undefined;
  const worker = connection?._worker as {
    on?: (event: string, fn: (error: unknown) => void) => void;
  };
  worker?.on?.('error', (error) => log.debug('terminal output worker ended', { id, error }));
  // Without a second listener node-pty rethrows output socket errors.
  const terminal = pty as unknown as { on?: (event: string, fn: (error: unknown) => void) => void };
  terminal.on?.('error', (error) => log.debug('terminal output socket error', { id, error }));
  // Nobody listens to its input socket: a write that meets a program just gone (`EAGAIN`,
  // `EPIPE`) would end the whole host.
  const input = ptyAgent(pty)?._inSocket as typeof terminal | undefined;
  input?.on?.('error', (error) => log.debug('terminal input socket error', { id, error }));
}

function releasePty(pty: IPty): void {
  const agent = ptyAgent(pty);
  if (agent === undefined) return;
  // The worker ends after its own short drain; the output socket closes with it.
  callMethod(agent._conoutSocketWorker, 'dispose');
  callMethod(agent._inSocket, 'destroy');
  const out = agent._outSocket;
  setTimeout(() => callMethod(out, 'destroy'), 1500).unref();
}

export class TerminalSession {
  readonly id: string;
  readonly shell: ShellSpec;
  readonly cwd: string;
  readonly owner: string | null;
  readonly kind: TerminalKind;
  readonly task: string | null;
  readonly createdAt = Date.now();
  readonly #hooks: SessionHooks;
  readonly #launch: Launch;
  readonly #term: HeadlessTerminal;
  readonly #serialize: SerializeAddon;
  readonly #modules: PtyModules;
  readonly #urls = new LocalUrlDetector();
  /** The last lines the screen ended, as plain text (the Device tab reads a server's words). */
  readonly #recent: string[] = [];
  readonly #peers = new Map<string, PeerState>();
  #pty: IPty | undefined;
  #pid = 0;
  #title: string | null;
  #cols: number;
  #rows: number;
  #scrollback: number;
  #currentCwd: string | null = null;
  #integration = false;
  #state: ShellState = 'starting';
  #sawExec = false;
  #inputAt: { x: number; y: number } | null = null;
  /** Enter was typed at a shell that does not report its command line: read it once echoed. */
  #echoAt: { x: number; y: number } | null = null;
  /** The running command was inferred from Enter, not reported by the shell. */
  #guessed = false;
  #command: TerminalCommand | null = null;
  #lastCommand: FinishedCommand | null = null;
  #releaseBusy: (() => void) | null = null;
  #initialCommand: string | null;
  #seq = 0;
  #parsedSeq = 0;
  #sentSeq = 0;
  #pending: string[] = [];
  #pendingLength = 0;
  #lastFlushAt = 0;
  #flushTimer: ReturnType<typeof setTimeout> | undefined;
  #paused = false;
  #pausedAt = 0;
  #staleTimer: ReturnType<typeof setInterval> | undefined;
  #changedQueued = false;
  #exited = false;
  #exitCode: number | null = null;
  #disposed = false;
  readonly #tellsDrawing: boolean;
  #up = false;
  /** The line typed before its program reads; null: every key goes straight to it. */
  #held: string | null;
  #drawnTimer: ReturnType<typeof setTimeout> | undefined;
  readonly #exitWaiters: (() => void)[] = [];

  constructor(options: SessionOptions, modules: PtyModules, hooks: SessionHooks) {
    this.id = options.id;
    this.shell = options.shell;
    this.cwd = options.cwd;
    this.owner = options.owner;
    this.kind = options.kind;
    this.task = options.task;
    this.#title = options.title;
    this.#cols = options.cols;
    this.#rows = options.rows;
    this.#scrollback = options.scrollback;
    this.#launch = options.launch;
    this.#initialCommand = options.command;
    this.#modules = modules;
    this.#hooks = hooks;
    this.#term = new modules.Terminal({
      cols: options.cols,
      rows: options.rows,
      scrollback: options.scrollback,
      allowProposedApi: true,
      windowsPty: { ...PTY_PROFILE },
      reflowCursorLine: REFLOW_CURSOR_LINE,
    });
    this.#serialize = new modules.SerializeAddon();
    this.#term.loadAddon(this.#serialize);
    this.#term.parser.registerOscHandler(SHELL_MARK_OSC, (payload) => {
      this.#onMark(payload);
      return true;
    });
    this.#tellsDrawing = options.tellsDrawing === true;
    this.#held = options.holdsKeys === true ? '' : null;
    this.#term.parser.registerOscHandler(STATUS_OSC, (payload) => {
      const status = parseStatus(payload);
      if (status === 'query') this.#pty?.write(STATUS_ANSWER);
      else if (status !== null) this.#signal({ type: 'status', status });
      return true;
    });
    const token = options.resumeToken ?? null;
    this.#term.parser.registerOscHandler(RESUME_OSC, (payload) => {
      const resume = token === null ? null : parseResume(payload, token);
      if (resume !== null) this.#signal({ type: 'resume', argv: resume.argv });
      return true;
    });
    this.#term.onTitleChange((title) => this.#signal({ type: 'title', title }));
    this.#term.onLineFeed(() => this.#scanLine());
    // The host's emulator answers the shell's queries (device attributes,
    // cursor position), so a shell gets its answer even with no window open.
    this.#term.onData((answer) => this.#pty?.write(answer));
  }

  /** Starts the shell. Throws when Windows refuses to start it. */
  start(): void {
    const pty = this.#modules.spawn(this.#launch.file, this.#launch.args, {
      name: 'xterm-256color',
      cols: this.#cols,
      rows: this.#rows,
      cwd: this.cwd,
      env: this.#launch.env,
      useConpty: true,
      // The ConPTY that ships with node-pty, not the system one: it passes the
      // shell's output through in order, so a command's marks never arrive
      // before the text they follow, and it is the same on every Windows build.
      useConptyDll: true,
    });
    this.#pty = pty;
    this.#pid = pty.pid;
    guardPty(pty, this.#hooks.log, this.id);
    this.#hooks.started(pty.pid, Date.now());
    pty.onData((data) => this.#onData(data));
    pty.onExit(({ exitCode }) => this.#onExit(exitCode));
    if (!this.#launch.integration && this.#initialCommand !== null) {
      // No prompt mark will come: type the command once the shell has started.
      const command = this.#initialCommand;
      this.#initialCommand = null;
      setTimeout(() => this.write(`${command}\r`), 600);
    }
  }

  get exited(): boolean {
    return this.#exited;
  }

  get pid(): number {
    return this.#pid;
  }

  /** The last lines of output that ended, oldest first (at most {@link RECENT_LINES}). */
  recentLines(): readonly string[] {
    return [...this.#recent];
  }

  /**
   * The screen's rows as plain text, top to bottom, once everything received is on it (what a
   * program that ended left there too).
   */
  screen(): Promise<readonly string[]> {
    if (this.#disposed) return Promise.resolve([]);
    return new Promise((resolve) => {
      this.#term.write('', () => {
        const buffer = this.#term.buffer.active;
        const rows: string[] = [];
        for (let y = 0; y < this.#term.rows; y++) {
          rows.push(buffer.getLine(buffer.baseY + y)?.translateToString(true) ?? '');
        }
        resolve(rows);
      });
    });
  }

  get info(): TerminalInfo {
    return {
      id: this.id,
      title: this.#title ?? this.task ?? this.shell.label,
      shellId: this.shell.id,
      kind: this.kind,
      task: this.task,
      owner: this.owner,
      cwd: this.cwd,
      currentCwd: this.#currentCwd,
      pid: this.#pid,
      cols: this.#cols,
      rows: this.#rows,
      status: this.#exited ? 'exited' : 'running',
      exitCode: this.#exitCode,
      integration: this.#integration,
      command: this.#command,
      lastCommand: this.#lastCommand,
      urls: this.#urls.urls,
      createdAt: this.createdAt,
    };
  }

  /** Output characters received so far (for tests and diagnostics). */
  get seq(): number {
    return this.#seq;
  }

  get paused(): boolean {
    return this.#paused;
  }

  rename(title: string): void {
    this.#title = title.trim() === '' ? null : title.trim();
    this.#queueChanged();
  }

  /**
   * Forgets the kept lines above the line the cursor is on. It waits for the
   * output already received, so what a window cleared is what is forgotten.
   */
  clear(): void {
    this.#term.write('', () => this.#term.clear());
  }

  setScrollback(lines: number): void {
    this.#scrollback = lines;
    this.#term.options.scrollback = lines;
  }

  write(data: string): void {
    if (this.#exited || this.#pty === undefined) return;
    if (this.#held !== null && this.#holds(data)) return;
    if (this.#state === 'input' && !this.#sawExec && data.includes('\r')) {
      // The shell echoes what was typed after this write: the text is read from the screen then.
      // Only for one that does not say its commands: read halfway through the echo, it is cut.
      if (this.shell.kind === 'cmd') this.#echoAt = this.#inputAt;
      this.#startCommand('');
    } else if (data.includes('\u0003') && this.#guessed && this.#command?.text === null) {
      // Stopped before the shell said it took the line: it may have thrown the line away and be
      // at the same prompt still. A command that does run is told by its own mark.
      this.#echoAt = null;
      this.#dropCommand();
      this.#state = 'input';
    }
    if (data.includes('\r')) this.#signal({ type: 'entered' });
    this.#pty.write(data);
  }

  /**
   * Whether a key waits for the program. Once the program shows something, whoever has written
   * nothing yet can answer it (a question it asks before it starts); Ctrl+C always reaches it.
   */
  #holds(data: string): boolean {
    if (data.includes('\u0003')) {
      this.#held = '';
      return false;
    }
    if (this.#up && (this.#held === '' || writesNothing(data))) return false;
    this.#held = holdKeys(this.#held ?? '', data);
    return true;
  }

  /** Its program reads: it gets the line typed before, as text at its prompt, and every key from now on. */
  letKeys(): void {
    const line = this.#held;
    this.#held = null;
    if (line === null || line === '' || this.#exited) return;
    this.#pty?.write(this.#term.modes.bracketedPasteMode ? `\u001b[200~${line}\u001b[201~` : line);
  }

  /** Applies a size; repeated sizes are not sent to the shell again. */
  resize(cols: number, rows: number): { cols: number; rows: number } {
    if (cols === this.#cols && rows === this.#rows) return { cols, rows };
    if (!this.#exited && this.#pty !== undefined) {
      try {
        this.#pty.resize(cols, rows);
      } catch (error) {
        this.#hooks.log.warn('resize refused', { id: this.id, error });
        return { cols: this.#cols, rows: this.#rows };
      }
    }
    this.#term.resize(cols, rows);
    this.#cols = cols;
    this.#rows = rows;
    this.#queueChanged();
    return { cols, rows };
  }

  /**
   * Starts streaming to a window. The snapshot is taken exactly at `seq`: the
   * window drops any live chunk data at or before it.
   */
  attach(peerId: string): Promise<{ snapshot: string; seq: number }> {
    this.#flush();
    const barrier = this.#seq;
    this.#sentSeq = barrier;
    this.#peers.set(peerId, { ackSeq: barrier, lastAckAt: Date.now(), stale: false });
    return new Promise((resolve) => {
      // Runs right after everything written so far is parsed, before anything newer.
      this.#term.write('', () => {
        resolve({
          snapshot: this.#serialize.serialize({ scrollback: this.#scrollback }),
          seq: barrier,
        });
      });
    });
  }

  detach(peerId: string): void {
    if (this.#peers.delete(peerId)) this.#checkFlow();
    if (this.#peers.size === 0) {
      this.#pending = [];
      this.#pendingLength = 0;
      this.#sentSeq = this.#seq;
    }
  }

  ack(peerId: string, seq: number): void {
    const peer = this.#peers.get(peerId);
    if (peer === undefined) return;
    peer.ackSeq = Math.max(peer.ackSeq, Math.min(seq, this.#sentSeq));
    peer.lastAckAt = Date.now();
    peer.stale = false;
    this.#checkFlow();
  }

  get attachedPeers(): number {
    return this.#peers.size;
  }

  /** Ends the shell and its whole process tree. */
  async kill(): Promise<void> {
    if (this.#exited || this.#pty === undefined) {
      if (!this.#exited) this.#onExit(null);
      return;
    }
    if (this.#paused) this.#resume();
    const exited = new Promise<void>((resolve) => this.#exitWaiters.push(resolve));
    await killTree(this.#pid);
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      exited,
      new Promise<void>((resolve) => (timer = setTimeout(resolve, 4000))),
    ]);
    clearTimeout(timer);
    if (!this.#exited) {
      this.#hooks.log.warn('shell did not report its exit; releasing it', { id: this.id });
      releasePty(this.#pty);
      this.#onExit(null);
    }
  }

  /** Frees everything. Kill first if it may still run. */
  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    clearTimeout(this.#flushTimer);
    clearInterval(this.#staleTimer);
    clearTimeout(this.#drawnTimer);
    this.#peers.clear();
    if (this.#pty !== undefined && !this.#exited) releasePty(this.#pty);
    this.#term.dispose();
  }

  #signal(signal: ProgramSignal): void {
    if (!this.#exited && !this.#disposed) this.#hooks.signal?.(this.id, signal);
  }

  #onData(data: string): void {
    this.#seq += data.length;
    const end = this.#seq;
    if (!this.#up && data.replace(ESCAPES, '').trim() !== '') {
      this.#up = true;
      this.#signal({ type: 'up' });
    }
    if (this.#tellsDrawing && this.#drawnTimer === undefined) {
      this.#drawnTimer = setTimeout(() => {
        this.#drawnTimer = undefined;
        this.#signal({ type: 'drawn' });
      }, DRAWN_MS);
    }
    this.#term.write(data, () => {
      this.#parsedSeq = end;
      if (this.#echoAt !== null) this.#readEcho(false);
      if (this.#paused) this.#checkFlow();
    });
    if (this.#peers.size === 0) {
      this.#sentSeq = this.#seq;
    } else {
      this.#pending.push(data);
      this.#pendingLength += data.length;
      this.#scheduleFlush();
    }
    this.#checkFlow();
  }

  #scheduleFlush(): void {
    if (this.#flushTimer !== undefined) return;
    const wait = this.#lastFlushAt + FLUSH_MS - performance.now();
    if (wait <= 0) {
      this.#flush();
      return;
    }
    this.#flushTimer = setTimeout(() => {
      this.#flushTimer = undefined;
      this.#flush();
    }, wait);
  }

  #flush(): void {
    clearTimeout(this.#flushTimer);
    this.#flushTimer = undefined;
    if (this.#pendingLength === 0) return;
    const text = this.#pending.length === 1 ? (this.#pending[0] ?? '') : this.#pending.join('');
    this.#pending = [];
    this.#pendingLength = 0;
    this.#lastFlushAt = performance.now();
    let offset = this.#seq - text.length;
    for (let index = 0; index < text.length; index += MAX_CHUNK) {
      const piece = text.slice(index, index + MAX_CHUNK);
      offset += piece.length;
      this.#hooks.output({ id: this.id, data: piece, seq: offset });
    }
    this.#sentSeq = this.#seq;
    this.#checkFlow();
  }

  #checkFlow(): void {
    if (this.#exited) return;
    const headlessBehind = this.#seq - this.#parsedSeq;
    let peerBehind = 0;
    for (const peer of this.#peers.values()) {
      if (!peer.stale) peerBehind = Math.max(peerBehind, this.#sentSeq - peer.ackSeq);
    }
    if (!this.#paused) {
      if (headlessBehind > HEADLESS_HIGH || peerBehind > PEER_HIGH) this.#pause();
    } else if (headlessBehind <= HEADLESS_LOW && peerBehind <= PEER_LOW) {
      this.#resume();
    }
  }

  #pause(): void {
    this.#paused = true;
    this.#pausedAt = Date.now();
    this.#pty?.pause();
    this.#staleTimer = setInterval(() => this.#releaseStalePeers(), 1000);
  }

  #resume(): void {
    this.#paused = false;
    clearInterval(this.#staleTimer);
    this.#staleTimer = undefined;
    this.#pty?.resume();
  }

  /**
   * A window that stopped acknowledging (stalled, reloaded, crashed) must not hold the shell
   * forever. The wait counts from the pause or from its last acknowledgement, whichever is
   * later: a window that had nothing to acknowledge before the flood is not behind yet. The
   * window stays attached, so it keeps receiving and is back under control once it reads again.
   */
  #releaseStalePeers(): void {
    const now = Date.now();
    for (const [peerId, peer] of this.#peers) {
      if (peer.stale || this.#sentSeq - peer.ackSeq <= PEER_LOW) continue;
      if (now - Math.max(peer.lastAckAt, this.#pausedAt) <= STALE_PEER_MS) continue;
      peer.stale = true;
      this.#hooks.log.warn('a window stopped reading; the shell no longer waits for it', {
        id: this.id,
        peer: peerId,
      });
    }
    this.#checkFlow();
  }

  #onMark(payload: string): void {
    const mark = parseMark(payload);
    if (mark === undefined) return;
    if (!this.#integration) {
      this.#integration = true;
      this.#queueChanged();
    }
    switch (mark.kind) {
      case 'prompt':
        this.#state = 'prompt';
        return;
      case 'input': {
        this.#state = 'input';
        const buffer = this.#term.buffer.active;
        this.#inputAt = { x: buffer.cursorX, y: buffer.baseY + buffer.cursorY };
        if (this.#initialCommand !== null) {
          const command = this.#initialCommand;
          this.#initialCommand = null;
          queueMicrotask(() => this.write(`${command}\r`));
        }
        return;
      }
      case 'exec':
        this.#sawExec = true;
        this.#echoAt = null;
        if (this.#command === null) this.#startCommand(mark.text);
        else {
          this.#guessed = false;
          this.#command = { ...this.#command, text: mark.text };
          this.#queueChanged();
        }
        return;
      case 'done':
        if (this.#echoAt !== null) this.#readEcho(true);
        if (this.#command !== null) {
          // Enter on an empty line is no command.
          if (this.#command.text === null && this.#guessed) this.#dropCommand();
          else this.#finishCommand(mark.exitCode);
        }
        this.#state = 'prompt';
        return;
      case 'cwd': {
        const path =
          this.shell.kind === 'gitbash'
            ? msysToWindows(mark.path, this.shell.gitRoot, envValue(this.#launch.env, 'TEMP'))
            : mark.path;
        if (path !== this.#currentCwd) {
          this.#currentCwd = path;
          this.#queueChanged();
        }
        return;
      }
    }
  }

  /**
   * A line just ended on the screen: look for local addresses in it, unless it
   * is the command line being typed (its address is not running yet, and the
   * shell redraws it on every key).
   */
  #scanLine(): void {
    const buffer = this.#term.buffer.active;
    const end = buffer.baseY + buffer.cursorY - 1;
    if (end < 0) return;
    let start = end;
    while (start > 0 && buffer.getLine(start)?.isWrapped === true) start--;
    const typed =
      this.#echoAt ?? (this.#state === 'prompt' || this.#state === 'input' ? this.#inputAt : null);
    if (typed !== null && typed.y >= start && typed.y <= end) return;
    let text = '';
    for (let y = start; y <= end; y++) text += buffer.getLine(y)?.translateToString(true) ?? '';
    if (text.trim() !== '') {
      this.#recent.push(text.trimEnd());
      if (this.#recent.length > RECENT_LINES) this.#recent.shift();
      this.#hooks.line?.(this.id, text.trimEnd());
    }
    if (this.#urls.feedLine(text)) this.#queueChanged();
  }

  /**
   * The command line typed after the prompt, for shells that do not report it
   * (Command Prompt). Read once the shell has echoed it and moved past it, or
   * at the latest when the command ends.
   */
  #readEcho(final: boolean): void {
    const at = this.#echoAt;
    if (at === null) return;
    const buffer = this.#term.buffer.active;
    let last = at.y;
    while (buffer.getLine(last + 1)?.isWrapped === true) last++;
    if (!final && buffer.baseY + buffer.cursorY <= last) return;
    this.#echoAt = null;
    let text = '';
    for (let y = at.y; y <= last; y++) {
      text += buffer.getLine(y)?.translateToString(true, y === at.y ? at.x : 0) ?? '';
    }
    text = text.trim();
    const command = this.#command;
    if (text !== '' && command !== null && command.text === null) {
      this.#command = { ...command, text };
      this.#queueChanged();
    }
  }

  #startCommand(text: string): void {
    this.#state = 'running';
    this.#guessed = text === '';
    this.#command = { text: text === '' ? null : text, startedAt: Date.now() };
    this.#releaseBusy ??= this.#hooks.holdBusy('terminal');
    this.#queueChanged();
  }

  #dropCommand(): void {
    this.#command = null;
    this.#releaseBusy?.();
    this.#releaseBusy = null;
    this.#queueChanged();
  }

  #finishCommand(exitCode: number | null): void {
    const command = this.#command;
    if (command === null) return;
    this.#command = null;
    this.#lastCommand = {
      text: command.text,
      exitCode,
      startedAt: command.startedAt,
      endedAt: Date.now(),
    };
    this.#releaseBusy?.();
    this.#releaseBusy = null;
    this.#queueChanged();
  }

  #onExit(exitCode: number | null): void {
    if (this.#exited) return;
    this.#flush();
    this.#exited = true;
    this.#exitCode = exitCode;
    if (this.#paused) {
      this.#paused = false;
      clearInterval(this.#staleTimer);
      this.#staleTimer = undefined;
    }
    if (this.#command !== null) this.#finishCommand(null);
    this.#releaseBusy?.();
    this.#releaseBusy = null;
    if (this.#pty !== undefined) {
      releasePty(this.#pty);
      this.#hooks.ended(this.#pid);
    }
    this.#hooks.exited(this.id, exitCode);
    this.#queueChanged();
    for (const resolve of this.#exitWaiters.splice(0)) resolve();
  }

  #queueChanged(): void {
    if (this.#changedQueued) return;
    this.#changedQueued = true;
    queueMicrotask(() => {
      this.#changedQueued = false;
      if (this.#disposed) return;
      // Output that came before a mark reaches windows before the change it caused.
      this.#flush();
      this.#hooks.changed(this.info);
    });
  }
}
