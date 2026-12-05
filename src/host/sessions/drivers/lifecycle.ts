/**
 * What `dispose` owes (see ../driver.ts), kept in one place for every driver:
 * the children a driver started — tool processes, one-shot commands, sessions
 * — and the refusal of anything new once it is disposed. Children are stopped
 * by the PID the driver started, with their whole tree; never by name.
 */

import { type ChildProcess, spawn } from 'node:child_process';

/** How long children get to end on their own before their trees are stopped. */
export const DISPOSE_GRACE_MS = 1_500;
/** How long a forced stop may take to be confirmed before `dispose` gives up waiting. */
export const KILL_WAIT_MS = 800;

/** What every entry point of a disposed driver rejects with. */
export class DriverDisposedError extends Error {
  constructor(driver: string) {
    super(`${driver} is stopped: nothing new starts after the app stops.`);
    this.name = 'DriverDisposedError';
  }
}

/** One thing a driver started and must see gone before `dispose` resolves. */
export interface Child {
  /** Ends it the gentle way. Resolves once it is gone. */
  stop(): Promise<void>;
  /** Stops its whole process tree now, by the PID the driver started. Resolves once it is gone. */
  kill(): Promise<void>;
}

const noop = () => undefined;

/** True when `work` settles within `ms`. */
export async function settlesWithin(work: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), ms);
  });
  try {
    return await Promise.race([
      work.then(
        () => true as const,
        () => true as const,
      ),
      late,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** `work`, or a rejection as soon as `signal` aborts (the driver stopped while it waited). */
export function untilAborted<T>(work: Promise<T>, signal: AbortSignal, what: string): Promise<T> {
  if (signal.aborted) return Promise.reject(new Error(`${what} was stopped`));
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(new Error(`${what} was stopped`));
    signal.addEventListener('abort', stop, { once: true });
    work.then(
      (value) => {
        signal.removeEventListener('abort', stop);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', stop);
        reject(error);
      },
    );
  });
}

/**
 * A driver's lifeline: the children it holds, a signal its one-shot work
 * listens to, and the refusal after `dispose`. One per driver.
 */
export class DriverLife {
  readonly #name: string;
  readonly #graceMs: number;
  readonly #abort = new AbortController();
  readonly #children = new Set<Child>();
  #disposing: Promise<void> | null = null;

  constructor(name: string, options: { readonly graceMs?: number } = {}) {
    this.#name = name;
    this.#graceMs = options.graceMs ?? DISPOSE_GRACE_MS;
  }

  /** Aborts when the driver is disposed. */
  get signal(): AbortSignal {
    return this.#abort.signal;
  }

  get disposed(): boolean {
    return this.#disposing !== null;
  }

  /** How many children are held right now. */
  get held(): number {
    return this.#children.size;
  }

  /** Throws once the driver is disposed. Every entry point calls it before it starts anything. */
  check(): void {
    if (this.#disposing !== null) throw new DriverDisposedError(this.#name);
  }

  /**
   * Holds a child until the returned release is called (when it is gone). A
   * child that arrives after `dispose` began is stopped at once and refused.
   */
  hold(child: Child): () => void {
    if (this.#disposing !== null) {
      void Promise.resolve()
        .then(() => child.kill())
        .catch(noop);
      throw new DriverDisposedError(this.#name);
    }
    this.#children.add(child);
    return () => {
      this.#children.delete(child);
    };
  }

  /**
   * Runs a one-shot command (a version check, a list, a generation): refused
   * after `dispose`, and stopped by it. `run` must stop its process tree when
   * its signal aborts and settle only once that process is gone.
   */
  async command<T>(run: (signal: AbortSignal) => Promise<T>): Promise<T> {
    this.check();
    const controller = new AbortController();
    const running = run(controller.signal);
    const settled = running.then(noop, noop);
    const stop = () => {
      controller.abort();
      return settled;
    };
    const release = this.hold({ stop, kill: stop });
    try {
      return await running;
    } finally {
      release();
    }
  }

  /**
   * Stops every child: each gets the grace to end on its own, then whatever
   * is left has its tree stopped by PID. Idempotent; resolves when they are
   * gone (or the forced stop could not be confirmed in time).
   */
  dispose(): Promise<void> {
    this.#disposing ??= this.#dispose();
    return this.#disposing;
  }

  async #dispose(): Promise<void> {
    this.#abort.abort();
    const all = [...this.#children];
    const gentle = Promise.allSettled(
      all.map((child) => Promise.resolve().then(() => child.stop())),
    );
    if (!(await settlesWithin(gentle, this.#graceMs))) {
      const left = all.filter((child) => this.#children.has(child));
      const forced = Promise.allSettled(
        left.map((child) => Promise.resolve().then(() => child.kill())),
      );
      await settlesWithin(forced, KILL_WAIT_MS);
    }
    this.#children.clear();
  }
}

/** The time a forced stop waits for the process to be reported gone. */
const EXIT_WAIT_MS = 1_500;

/**
 * Stops a process this driver started and everything it started, by its PID
 * (never by name), and resolves once it has exited (or after a short bound).
 */
export function killProcessTree(child: ChildProcess): Promise<void> {
  const pid = child.pid;
  if (pid === undefined || child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve();
  }
  const exited = new Promise<void>((resolve) => {
    child.once('exit', () => resolve());
    child.once('error', () => resolve());
  });
  const killed =
    process.platform !== 'win32'
      ? Promise.resolve().then(() => {
          child.kill('SIGKILL');
        })
      : new Promise<void>((resolve) => {
          const killer = spawn('taskkill.exe', ['/PID', String(pid), '/T', '/F'], {
            windowsHide: true,
            stdio: 'ignore',
          });
          killer.once('exit', () => resolve());
          killer.once('error', () => {
            child.kill();
            resolve();
          });
        });
  return killed.then(() => settlesWithin(exited, EXIT_WAIT_MS)).then(noop);
}
