import { constants, getPriority, setPriority } from 'node:os';

const { PRIORITY_ABOVE_NORMAL, PRIORITY_NORMAL } = constants.priority;

/** The browser engine sets the page's priority as its process begins, and may again. */
const ASSERT_MS = 100;

export interface Priorities {
  readonly get: (pid: number) => number;
  readonly set: (pid: number, priority: number) => void;
}

/**
 * The browser engine gives a page whose window is not on screen the lowest priority there is
 * (Idle): it runs only when nothing else on the computer wants to. On the way in, the app's own
 * window is exactly that, so whatever else was at work (the host starting beside it, a build)
 * kept the window away for as long as it lasted. No option of the engine changes it.
 *
 * Until the window shows, the processes that bring it are put a step above the ordinary, and
 * then back to it. From then on the page's priority is the engine's again: ordinary on screen,
 * the lowest in the tray.
 */
export class LaunchPriority {
  readonly #pids: readonly (() => number | undefined)[];
  readonly #system: Priorities;
  #timer: ReturnType<typeof setInterval> | undefined;

  constructor(
    pids: readonly (() => number | undefined)[],
    system: Priorities = { get: getPriority, set: setPriority },
  ) {
    this.#pids = pids;
    this.#system = system;
  }

  /** Raises them now, and each as it comes to exist, until `settle`. */
  raise(): void {
    this.#all(PRIORITY_ABOVE_NORMAL);
    this.#timer ??= setInterval(() => this.#all(PRIORITY_ABOVE_NORMAL), ASSERT_MS);
  }

  /** The window shows: every one of them is ordinary again. */
  settle(): void {
    clearInterval(this.#timer);
    this.#timer = undefined;
    this.#all(PRIORITY_NORMAL);
  }

  #all(priority: number): void {
    for (const pidOf of this.#pids) {
      const pid = pidOf();
      if (pid === undefined || pid <= 0) continue;
      try {
        if (this.#system.get(pid) !== priority) this.#system.set(pid, priority);
      } catch {
        // It ended meanwhile, or the system refuses: the launch is only slower.
      }
    }
  }
}
