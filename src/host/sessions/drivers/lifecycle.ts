/**
 * What `dispose` owes (see ../driver.ts), kept in one place for every driver:
 * the children a driver started — tool processes, one-shot commands, sessions
 * — and the refusal of anything new once it is disposed. Children are stopped
 * by the PID the driver started, with their whole tree; never by name.
 */

import { type ChildProcess, spawn } from 'node:child_process';

/** How long children get to end on their own before their trees are stopped. */
export const DISPOSE_GRACE_MS = 1_500;
/**
 * How long a forced stop's tree kill (`taskkill`) gets before the process
 * itself is ended by its own handle anyway (its tree may then outlive it).
 * On a quiet machine the tree is gone in well under a second.
 */
export const KILL_WAIT_MS = 3_000;
/**
 * The error path of a driver's `dispose`: the engine stops waiting for a
 * driver after this long and logs it as not stopped. Normally a driver is
 * gone after its children's grace and a forced stop.
 */
export const DISPOSE_LIMIT_MS = DISPOSE_GRACE_MS + KILL_WAIT_MS + 500;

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
   * is left is stopped by force (its tree by PID, the process itself by its
   * handle). Idempotent; resolves when every child is gone, and not before:
   * no timer stands in for an exit.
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
      // Each kill resolves once its process has exited.
      await Promise.allSettled(left.map((child) => Promise.resolve().then(() => child.kill())));
    }
    this.#children.clear();
  }
}

/**
 * Stops a process this driver started and everything it started, and
 * resolves once that process has exited (no timer stands in for the exit).
 * On Windows its tree goes first, by the PID the driver started (`taskkill
 * /T`); then the process itself is ended by its own handle, whatever
 * `taskkill` managed. Not the other way round: `taskkill /T` walks the tree
 * from a process that still runs, so ending the root first leaves its
 * children running. If `taskkill` has not finished after `KILL_WAIT_MS`,
 * the process goes by its handle anyway. Never by name.
 */
export function killProcessTree(child: ChildProcess): Promise<void> {
  const pid = child.pid;
  if (pid === undefined || child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve();
  }
  const exited = new Promise<void>((resolve) => {
    child.once('exit', () => resolve());
  });
  if (process.platform !== 'win32') {
    child.kill('SIGKILL');
    return exited;
  }
  let late: ReturnType<typeof setTimeout> | undefined;
  const byHandle = (): void => {
    clearTimeout(late);
    if (child.exitCode !== null || child.signalCode !== null) return;
    try {
      child.kill();
    } catch {
      // Gone between the check and the kill.
    }
  };
  void exited.then(() => clearTimeout(late));
  try {
    const killer = spawn('taskkill.exe', ['/PID', String(pid), '/T', '/F'], {
      windowsHide: true,
      stdio: 'ignore',
    });
    killer.once('exit', byHandle);
    killer.once('error', byHandle);
    late = setTimeout(byHandle, KILL_WAIT_MS);
  } catch {
    byHandle();
  }
  return exited;
}
