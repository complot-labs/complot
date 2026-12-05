/**
 * The reveal buffer: text arrives from a tool in bursts, the thread shows it
 * as an even flow. Each tick reveals a share of what is waiting, so a burst is
 * spread over a few frames, while no character waits longer than `maxLagMs`.
 * When the stream ends, what is left is flushed within `flushMs`.
 *
 * Pure: time comes in as an argument, lengths go out. The hook in Prose.tsx
 * ticks it on the window's pace, sixteen times a second: each tick is one
 * picture, and a picture costs about the same however little changed in it.
 */
export interface RevealOptions {
  /** The share of the backlog revealed per tick follows this time constant. */
  readonly shareMs: number;
  /** No character stays hidden longer than this while the stream runs. */
  readonly maxLagMs: number;
  /** After the stream ends, everything is on screen within this. */
  readonly flushMs: number;
}

export const REVEAL: RevealOptions = { shareMs: 90, maxLagMs: 250, flushMs: 200 };

/** A tick never counts for more than this, so a stalled frame does not dump the backlog at once. */
const MAX_STEP_MS = 50;
/**
 * One tick of the reveal: sixteen a second. It divides the working indicator's
 * and the shimmer's steps (and the second), so on the window's pace their
 * pictures are the text's pictures.
 */
export const TICK_MS = 1000 / 16;
/** The first tick of a burst counts as one display frame, so a burst starts gently. */
const FIRST_STEP_MS = 16;

interface Arrival {
  readonly at: number;
  readonly total: number;
}

export class RevealBuffer {
  readonly #options: RevealOptions;
  #total = 0;
  #shown = 0;
  #arrivals: Arrival[] = [];
  #endedAt: number | null = null;
  #lastTick: number | null = null;

  constructor(options: RevealOptions = REVEAL) {
    this.#options = options;
  }

  /** Characters received so far. */
  get total(): number {
    return this.#total;
  }

  /** Characters on screen. */
  get shown(): number {
    return Math.min(this.#total, Math.ceil(this.#shown));
  }

  /** Something still waits to be shown. */
  get pending(): boolean {
    return this.shown < this.#total;
  }

  /** Everything received so far is shown at once (text that was already there when the thread opened). */
  showAll(): void {
    this.#shown = this.#total;
    this.#arrivals = [];
  }

  /** The text is now `total` characters long. A shorter text (it was replaced) pulls the shown count back. */
  push(total: number, now: number): void {
    if (total < this.#total) {
      this.#shown = Math.min(this.#shown, total);
      this.#arrivals = [];
    }
    if (total > this.#total) this.#arrivals.push({ at: now, total });
    this.#total = total;
    if (this.#endedAt !== null && total > this.shown) this.#endedAt = now;
  }

  /** The stream ended: flush what is left. */
  end(now: number): void {
    if (this.#endedAt === null) this.#endedAt = now;
  }

  /** The stream is running again (the same item streams once more). */
  resume(): void {
    this.#endedAt = null;
  }

  /** Advances to `now` and returns how many characters are on screen. */
  tick(now: number): number {
    const last = this.#lastTick;
    this.#lastTick = now;
    const backlog = this.#total - this.#shown;
    if (backlog <= 0) {
      this.#arrivals = [];
      return this.shown;
    }
    const elapsed = last === null ? FIRST_STEP_MS : Math.max(0, now - last);
    const step = Math.min(elapsed, MAX_STEP_MS);
    let next = this.#shown;
    if (this.#endedAt !== null) {
      const left = this.#options.flushMs - (now - this.#endedAt);
      next += left <= step ? backlog : (backlog * step) / left;
    } else {
      next += Math.max(1, backlog * (1 - Math.exp(-step / this.#options.shareMs)));
    }
    // Whatever arrived more than the allowed lag ago is on screen now.
    const deadline = now - this.#options.maxLagMs;
    let due = 0;
    while (due < this.#arrivals.length && (this.#arrivals[due] as Arrival).at <= deadline) due++;
    if (due > 0) {
      next = Math.max(next, (this.#arrivals[due - 1] as Arrival).total);
      this.#arrivals.splice(0, due);
    }
    this.#shown = Math.min(this.#total, next);
    return this.shown;
  }
}

/**
 * Words appear whole: when the cut falls inside a word and the rest of that
 * word has already arrived, the cut moves to the word's end.
 */
export function snapToWord(text: string, shown: number, reach = 20): number {
  if (shown >= text.length) return text.length;
  if (shown <= 0) return 0;
  const limit = Math.min(text.length, shown + reach);
  for (let index = shown; index < limit; index++) {
    const code = text.charCodeAt(index);
    if (code === 32 || code === 10 || code === 9 || code === 13) return index;
  }
  return limit === text.length ? text.length : shown;
}

/**
 * How far a word that appeared `age` ms ago has faded in: an ease-out over
 * `fadeMs`, one step per tick. A word is already part way in on the tick it
 * appears (it never spends a tick invisible) and fully in on the last tick of
 * the fade. Ages are counted in whole ticks, so a draw a little early or late
 * gives the same picture.
 */
export function wordOpacity(age: number, fadeMs: number, tickMs = TICK_MS): number {
  const steps = Math.max(1, Math.ceil(fadeMs / tickMs));
  const ticks = Math.max(0, Math.round(age / tickMs));
  if (age >= fadeMs || ticks + 1 >= steps) return 1;
  const progress = (ticks + 1) / steps;
  return Math.round((1 - (1 - progress) ** 2) * 100) / 100;
}
