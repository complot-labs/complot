/**
 * How wide a picture a road can carry while the person acts on a page. On a quick one, as wide as
 * it is seen; on a slow one narrower, so that what they did is seen soon, and sharp once they rest.
 */

/** An act that takes longer than this to be seen is slow: a lighter picture is asked for. */
const SLOW_MS = 600;
const QUICK_MS = 280;
/** What an act should take to be seen. */
const AIM_MS = 450;
/** The narrowest: under this part of the width what is written cannot be read. */
const LEAST = 0.62;
/** After the last act the picture is made sharp; later where a sharp one is long on its way. */
const REST_MS = 700;
const SLOW_REST_MS = 1600;

const between = (value: number, low: number, high: number): number =>
  Math.min(high, Math.max(low, value));

export class Pace {
  /** Of the width it is seen at, how much is asked for while the person acts. */
  #part = 1;
  #actedAt: number | null = null;
  #heard = false;

  get slow(): boolean {
    return this.#part < 1;
  }
  get restMs(): number {
    return this.slow ? SLOW_REST_MS : REST_MS;
  }
  /** The width to ask for while the person acts. */
  width(full: number, least: number): number {
    return Math.max(least, Math.ceil((full * this.#part) / 80) * 80);
  }

  acted(now: number): void {
    this.#actedAt ??= now;
  }
  /** The computer did it: a picture that comes from here on is of after it. */
  heard(): void {
    if (this.#actedAt !== null) this.#heard = true;
  }
  /** A picture came. One that was on its way before the act was heard says nothing of it. */
  came(now: number): void {
    if (this.#actedAt === null || !this.#heard) return;
    const took = now - this.#actedAt;
    this.#actedAt = null;
    this.#heard = false;
    // What a picture weighs goes with its surface: half the time is not half the width.
    if (took > SLOW_MS) this.#part = between(this.#part * Math.sqrt(AIM_MS / took), LEAST, 1);
    else if (took < QUICK_MS) this.#part = Math.min(1, this.#part * 1.25);
  }
}
