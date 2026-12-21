/** Delay before each consecutive restart of the host. */
const BACKOFF_MS = [250, 1000, 2000, 5000, 10_000, 30_000];
/** A host that lived this long resets the count. */
const HEALTHY_AFTER_MS = 60_000;

/**
 * When a host that died is started again, and when it no longer is: after the last pause it is
 * not tried for ever behind the person's back, the window says so and offers another try.
 */
export class Restarts {
  #failures = 0;

  /** Which start this is in a row, from 1. */
  get attempt(): number {
    return this.#failures + 1;
  }

  /** The host died after living `livedMs`: how long to wait before the next start, or null. */
  after(livedMs: number): number | null {
    if (livedMs > HEALTHY_AFTER_MS) this.#failures = 0;
    return BACKOFF_MS[this.#failures++] ?? null;
  }

  /** Someone asked for the next start: the count begins again. */
  reset(): void {
    this.#failures = 0;
  }
}
