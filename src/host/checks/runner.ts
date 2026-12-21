/**
 * Runs one check: the project's command in the thread's folder, hidden, below normal priority,
 * with a time limit.
 *
 * On Windows the command goes through `cmd.exe /d /s /c` (it is the person's line, or
 * `<manager> run <script>`, and a package manager is a `.cmd` launcher). Its output is piped and
 * its input is the null device, so Windows gives the tree one console with no window and
 * nothing of it shows; a question it asks gets an empty answer at once. The process is set below
 * normal priority the moment it exists, before `cmd.exe` has started anything: on Windows a
 * process started by a below-normal one is below normal too, so the whole tree stays out of the
 * way of the person's work. Stopped with everything it started, by the PID this module started.
 */
import { type ChildProcess, spawn } from 'node:child_process';
import { constants, setPriority } from 'node:os';
import { killProcessTree } from '../sessions/drivers/lifecycle';

/** What is kept of the start of the output: the first errors are there. */
export const HEAD_LIMIT = 16 * 1024;
/** What is kept of its end. */
export const TAIL_LIMIT = 32 * 1024;
/** After the program exits, what it printed last still has this long to arrive. */
const DRAIN_MS = 250;

/** The start and the end of a long text, the middle dropped as it arrives. */
export class HeadTail {
  #head = '';
  #tail = '';
  #dropped = 0;
  readonly #headLimit: number;
  readonly #tailLimit: number;

  constructor(headLimit = HEAD_LIMIT, tailLimit = TAIL_LIMIT) {
    this.#headLimit = headLimit;
    this.#tailLimit = tailLimit;
  }

  push(chunk: string): void {
    if (this.#head.length < this.#headLimit && this.#tail === '' && this.#dropped === 0) {
      const room = this.#headLimit - this.#head.length;
      this.#head += chunk.slice(0, room);
      chunk = chunk.slice(room);
      if (chunk === '') return;
    }
    this.#tail += chunk;
    if (this.#tail.length > this.#tailLimit * 2) {
      const cut = this.#tail.length - this.#tailLimit;
      this.#dropped += cut;
      this.#tail = this.#tail.slice(cut);
    }
  }

  /** Characters dropped from the middle. */
  get dropped(): number {
    const extra = Math.max(0, this.#tail.length - this.#tailLimit);
    return this.#dropped + extra;
  }

  get head(): string {
    return this.#head;
  }

  get tail(): string {
    return this.#tail.length > this.#tailLimit
      ? this.#tail.slice(this.#tail.length - this.#tailLimit)
      : this.#tail;
  }

  /** The whole text when nothing was dropped; otherwise the start, a line that says so, the end. */
  text(marker: (dropped: number) => string = (n) => `\n[… ${n} characters …]\n`): string {
    const dropped = this.dropped;
    return dropped === 0 ? this.#head + this.#tail : this.#head + marker(dropped) + this.tail;
  }
}

export interface CheckEnd {
  /**
   * `exit`: it ended by itself (`code` says how). `slow`: stopped at its time limit.
   * `stopped`: stopped because the thread moved on. `notStarted`: it could not be started.
   */
  readonly how: 'exit' | 'slow' | 'stopped' | 'notStarted';
  readonly code: number | null;
  readonly ms: number;
  readonly error: string | null;
}

export interface CheckProcess {
  readonly pid: number | null;
  readonly ended: Promise<CheckEnd>;
  /** What it printed so far (both streams, as they came), colours kept. */
  readonly output: HeadTail;
  /** Stops it with everything it started; resolves once it is gone. */
  stop(): Promise<void>;
}

export interface CheckOptions {
  readonly cwd: string;
  readonly limitMs: number;
  readonly env?: Readonly<Record<string, string>>;
  readonly now?: () => number;
}

/**
 * The environment a check runs in: the app's own, without its switches (`COMPLOT_*`) or a
 * setting that would turn a program into another one, with colours asked for (output is piped,
 * and the detail shows them; the message to the agent drops them).
 */
export function checkEnvironment(base: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(base)) {
    if (value === undefined) continue;
    const upper = key.toUpperCase();
    if (upper.startsWith('COMPLOT_') || upper === 'ELECTRON_RUN_AS_NODE') continue;
    env[key] = value;
  }
  env.FORCE_COLOR = '1';
  return env;
}

/** Starts a check. Never throws: one that cannot start ends at once as `notStarted`. */
export function startCheck(command: string, options: CheckOptions): CheckProcess {
  const now = options.now ?? Date.now;
  const started = now();
  const output = new HeadTail();
  let child: ChildProcess;
  try {
    child = spawn(command, {
      cwd: options.cwd,
      env: options.env ?? checkEnvironment(),
      shell: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      pid: null,
      ended: Promise.resolve({ how: 'notStarted', code: null, ms: 0, error: message }),
      output,
      stop: () => Promise.resolve(),
    };
  }
  if (child.pid !== undefined) {
    try {
      setPriority(child.pid, constants.priority.PRIORITY_BELOW_NORMAL);
    } catch {
      // Already gone, or not ours to change: it runs at the normal priority.
    }
  }

  let stoppedAs: CheckEnd['how'] | null = null;
  let limit: ReturnType<typeof setTimeout> | undefined;
  const stopAs = (how: CheckEnd['how']): Promise<void> => {
    stoppedAs ??= how;
    clearTimeout(limit);
    return killProcessTree(child);
  };
  const take = (chunk: Buffer): void => output.push(chunk.toString('utf8'));
  child.stdout?.on('data', take);
  child.stderr?.on('data', take);
  limit = setTimeout(() => void stopAs('slow'), options.limitMs);

  const ended = new Promise<CheckEnd>((resolve) => {
    let settled = false;
    const settle = (end: CheckEnd): void => {
      if (settled) return;
      settled = true;
      clearTimeout(limit);
      resolve(end);
    };
    child.once('error', (error) => {
      settle({ how: 'notStarted', code: null, ms: now() - started, error: error.message });
    });
    child.once('exit', (code) => {
      const ms = now() - started;
      // What it printed last may still be on its way; a child that kept the pipes open does
      // not hold the end.
      const finish = (): void =>
        settle(
          stoppedAs === null
            ? { how: 'exit', code, ms, error: null }
            : { how: stoppedAs, code: null, ms, error: null },
        );
      child.once('close', finish);
      setTimeout(finish, DRAIN_MS);
    });
  });

  return {
    pid: child.pid ?? null,
    ended,
    output,
    stop: () => stopAs('stopped'),
  };
}
