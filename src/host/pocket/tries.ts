/**
 * How often a code may be wrong. Codes are long and random, so what holds a guess back is their
 * length; this keeps one that guesses from being answered for ever. Whoever was wrong too often is
 * no longer read, and once everyone together was, nobody gets a second try. Someone who was never
 * wrong always gets the first: the address a request says it comes from is only a word, and a
 * program that writes a new one each time must not be able to lock the person out.
 */
export const TRIES = { each: 6, all: 30, windowMs: 10 * 60_000, kept: 1000 } as const;

export class Tries {
  readonly #wrong = new Map<string, number[]>();
  readonly #now: () => number;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  /** Whether one more may be read from there. */
  allows(who: string): boolean {
    this.#forget();
    const own = this.#wrong.get(who)?.length ?? 0;
    return own < TRIES.each && (own === 0 || !this.spent());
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
    this.#wrong.delete(who);
    this.#wrong.set(who, times);
    if (this.#wrong.size > TRIES.kept)
      this.#wrong.delete(this.#wrong.keys().next().value as string);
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
