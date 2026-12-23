/**
 * How often a code may be wrong: by whoever asks, and by everyone together. The second is what
 * holds against someone with many addresses; once it is reached nobody is let in for a while, and
 * the code of the QR on the screen is thrown away.
 */
export const TRIES = { each: 6, all: 30, windowMs: 10 * 60_000 } as const;

export class Tries {
  readonly #wrong = new Map<string, number[]>();
  readonly #now: () => number;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  /** Whether one more may be read from there. */
  allows(who: string): boolean {
    this.#forget();
    return (this.#wrong.get(who)?.length ?? 0) < TRIES.each && !this.spent();
  }

  /** Everyone's together are used up. */
  spent(): boolean {
    let all = 0;
    for (const times of this.#wrong.values()) all += times.length;
    return all >= TRIES.all;
  }

  wrong(who: string): void {
    this.#forget();
    const times = this.#wrong.get(who) ?? [];
    times.push(this.#now());
    this.#wrong.set(who, times);
  }

  right(who: string): void {
    this.#wrong.delete(who);
  }

  #forget(): void {
    const from = this.#now() - TRIES.windowMs;
    for (const [who, times] of this.#wrong) {
      const kept = times.filter((at) => at > from);
      if (kept.length === 0) this.#wrong.delete(who);
      else this.#wrong.set(who, kept);
    }
  }
}
