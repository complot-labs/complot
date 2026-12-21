/**
 * What the start of the app does not need waits here until the window has shown its first
 * picture. On a computer with few cores, a dozen programs started while the window is still
 * being read keep it away for seconds; a moment later nobody notices them. Every such piece of
 * work (the first look at the tools, folders read again, leftovers cleared) goes through this
 * one gate, so nothing starts beside the window by accident.
 */
export class Launch {
  readonly #waiting = new Set<{ readonly run: () => void; readonly afterMs: number }>();
  readonly #timers = new Set<ReturnType<typeof setTimeout>>();
  readonly #onError: (error: unknown) => void;
  #open = false;
  #stopped = false;

  constructor(onError: (error: unknown) => void) {
    this.#onError = onError;
  }

  /** The window shows: what waited runs, each after its own pause. Only the first call counts. */
  open(): void {
    if (this.#open || this.#stopped) return;
    this.#open = true;
    const waiting = [...this.#waiting];
    this.#waiting.clear();
    for (const { run, afterMs } of waiting) this.#later(run, afterMs);
  }

  /** Runs `run` that long after the window first showed, or from now when it already does. */
  after(run: () => void, afterMs = 0): void {
    if (this.#stopped) return;
    if (this.#open) this.#later(run, afterMs);
    else this.#waiting.add({ run, afterMs });
  }

  /** The host is stopping: nothing that still waits runs. */
  stop(): void {
    this.#stopped = true;
    this.#waiting.clear();
    for (const timer of this.#timers) clearTimeout(timer);
    this.#timers.clear();
  }

  #later(run: () => void, afterMs: number): void {
    const timer = setTimeout(() => {
      this.#timers.delete(timer);
      try {
        run();
      } catch (error) {
        this.#onError(error);
      }
    }, afterMs);
    this.#timers.add(timer);
  }
}
