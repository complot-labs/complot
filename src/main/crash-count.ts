/** How many times something may end in how long before it is no longer started again by itself. */
export class CrashCount {
  readonly #limit: number;
  readonly #withinMs: number;
  #at: number[] = [];

  constructor(limit = 3, withinMs = 60_000) {
    this.#limit = limit;
    this.#withinMs = withinMs;
  }

  /** One more, now. True once there were `limit` of them within the time. */
  tooMany(now = Date.now()): boolean {
    this.#at = this.#at.filter((at) => now - at < this.#withinMs);
    this.#at.push(now);
    return this.#at.length >= this.#limit;
  }

  /** The person asked for another try: the count begins again. */
  reset(): void {
    this.#at = [];
  }
}
