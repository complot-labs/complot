/**
 * The reveal buffer: text arrives from a tool in pieces, the thread shows it as an even flow.
 *
 * A real model hands over some forty characters every 126 ms, and one gap in ten is over a third
 * of a second. Shown as fast as they come, each piece is on screen before the next one is there
 * and the text stands still in between: it stutters however often it is drawn. So a piece has a
 * moment it must be on screen by, `spreadMs` after it came, and the text goes at the slowest
 * even speed that keeps every one of those moments: what waits is the reserve that carries it
 * over the next gap, and it is never more than a piece's own spread behind.
 *
 * The spread follows the tool: its usual gap, and how far it strays from it. One that writes
 * evenly every few milliseconds needs next to none and gets `leastMs`; one that hands over a
 * line now and then gets up to `mostMs`, and so does a piece much bigger than its usual ones,
 * which raises the speed softly and never lands at once. A tool that stops leaves nothing
 * behind: its last piece is all there within the same spread, at the speed it had. When the turn
 * ends, or the person stops it, what is left is flushed within `flushMs`.
 *
 * Pure: time comes in as an argument, lengths go out. The hook in Prose.tsx steps it on the
 * window's one pace while text is waiting, sixty-four times a second (`MOTION.textBeat`), and
 * draws only the beats that show a word more: with that model some twenty-seven a second.
 */
export interface RevealOptions {
  /** A piece is on screen this long after it came at the soonest… */
  readonly leastMs: number;
  /** …and this long after it at the latest, by the tool's own pace. */
  readonly mostMs: number;
  /** Before two pieces have said how far apart they come. */
  readonly firstMs: number;
  /** The spread: this many of the usual gap… */
  readonly gaps: number;
  /** …and this many times how far the gaps stray from it. */
  readonly strays: number;
  /** The speed rises to a higher one with this time constant; to a lower one it goes at once. */
  readonly riseMs: number;
  /** Whatever happened to the beats, no character waits longer than this. */
  readonly maxLagMs: number;
  /** After the stream ends, everything is on screen within this. */
  readonly flushMs: number;
}

/**
 * Chosen on the recording of a real answer (`stream.test.ts` holds what it gives): the text
 * changes in twenty-seven pictures a second, six characters at a time; nine waits in a hundred
 * are over 50 ms and four over 100, where the model itself had nothing to give; and a character
 * is a quarter of a second behind the tool on average.
 */
export const REVEAL: RevealOptions = {
  leastMs: 90,
  mostMs: 350,
  firstMs: 250,
  gaps: 1.5,
  strays: 3,
  riseMs: 60,
  maxLagMs: 400,
  flushMs: 120,
};

/** A beat never counts for more than this, so a stalled one does not dump the backlog at once. */
const MAX_STEP_MS = 50;
/** The first beat of a burst counts as half a beat, so a burst starts gently. */
const FIRST_STEP_MS = 8;
/** What is due now still takes a beat: speed is counted over at least this. */
const LEAST_LEFT_MS = 16;
/** How fast the followed gap and its straying move to new ones, and the longest wait that is a gap. */
const GAP_FOLLOW = 0.125;
const STRAY_FOLLOW = 0.25;
const SIZE_FOLLOW = 0.125;
const GAP_MOST_MS = 500;

interface Arrival {
  readonly at: number;
  readonly total: number;
  /** How many of the usual pieces it is worth, one at least: it gets that much more time. */
  readonly worth: number;
}

export class RevealBuffer {
  readonly #options: RevealOptions;
  #total = 0;
  #shown = 0;
  #arrivals: Arrival[] = [];
  #endedAt: number | null = null;
  #lastTick: number | null = null;
  #lastArrival: number | null = null;
  /** The time between two pieces, followed, and how far they stray from it. */
  #gap: number | null = null;
  #stray = 0;
  /** The characters of a piece, followed. */
  #size: number | null = null;
  /** Characters a millisecond, now. */
  #speed = 0;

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

  /** How long after it came a piece is all on screen, by the pace of the tool so far. */
  get spreadMs(): number {
    const { leastMs, mostMs, firstMs, gaps, strays } = this.#options;
    if (this.#gap === null) return firstMs;
    return Math.min(mostMs, Math.max(leastMs, this.#gap * gaps + this.#stray * strays));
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
      // What is left of it comes now: with no moment of its own it would wait for the next piece.
      this.#arrivals = total > this.#shown ? [{ at: now, total, worth: 1 }] : [];
    }
    if (total > this.#total) {
      const size = total - this.#total;
      const worth = Math.max(1, size / (this.#size ?? size));
      this.#size = this.#size === null ? size : this.#size + (size - this.#size) * SIZE_FOLLOW;
      this.#arrivals.push({ at: now, total, worth });
      if (this.#lastArrival !== null) this.#follow(now - this.#lastArrival);
      this.#lastArrival = now;
    }
    this.#total = total;
    if (this.#endedAt !== null && total > this.shown) this.#endedAt = now;
  }

  #follow(waited: number): void {
    const gap = Math.min(Math.max(0, waited), GAP_MOST_MS);
    if (this.#gap === null) {
      this.#gap = gap;
      this.#stray = gap / 2;
      return;
    }
    this.#stray += (Math.abs(gap - this.#gap) - this.#stray) * STRAY_FOLLOW;
    this.#gap += (gap - this.#gap) * GAP_FOLLOW;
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
    const backlog = this.#total - this.#shown;
    if (backlog <= 0) {
      this.#arrivals = [];
      // At rest: the beat that shows the next burst is that burst's first.
      this.#lastTick = null;
      this.#speed = 0;
      return this.shown;
    }
    this.#lastTick = now;
    const elapsed = last === null ? FIRST_STEP_MS : Math.max(0, now - last);
    const step = Math.min(elapsed, MAX_STEP_MS);
    if (this.#endedAt !== null) {
      const left = this.#options.flushMs - (now - this.#endedAt);
      this.#shown = Math.min(
        this.#total,
        this.#shown + (left <= step ? backlog : (backlog * step) / left),
      );
      return this.shown;
    }
    const { overdue, speed } = this.#needed(now);
    const rises = this.#speed > 0 && speed > this.#speed;
    this.#speed = rises
      ? this.#speed + (speed - this.#speed) * (1 - Math.exp(-step / this.#options.riseMs))
      : speed;
    // What came longer ago than anything may wait is on screen now, so beats that stopped for a
    // while (a hidden window) catch up in one.
    this.#shown = Math.min(this.#total, Math.max(overdue, this.#shown + this.#speed * step));
    return this.shown;
  }

  /** The slowest even speed that has every waiting piece on screen by its moment. */
  #needed(now: number): { readonly overdue: number; readonly speed: number } {
    const spread = this.spreadMs;
    let past = 0;
    while ((this.#arrivals[past]?.total ?? Number.POSITIVE_INFINITY) <= this.#shown) past++;
    this.#arrivals.splice(0, past);
    let speed = 0;
    let overdue = 0;
    let by = 0;
    for (const { at, total, worth } of this.#arrivals) {
      // Never before the one it follows, which may be a bigger one with more time.
      by = Math.max(by, at + Math.min(this.#options.mostMs, spread * worth));
      const left = Math.max(LEAST_LEFT_MS, by - now);
      speed = Math.max(speed, (total - this.#shown) / left);
      if (at + this.#options.maxLagMs <= now) overdue = total;
    }
    return { overdue, speed };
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
 * Which words of a block are still coming in, and how far each has come. A word that has just
 * come stands in a lighter ink, then in one nearly full, then it is plain text: a colour by its
 * age and nothing that runs. A running animation, however small, asks the page for a picture in
 * every frame of the display; here a word's ink changes only in a picture the answer draws
 * anyway, or in the two that settle its last words. And it is read off the clock at every
 * drawing, by the word's place: a block that is parsed anew, its words in new elements, has the
 * same words in the same ink, so nothing starts again and nothing flashes.
 */
export class WordAges {
  readonly #inkMs: number;
  #seen: { at: number; words: number }[] = [];

  constructor(inkMs: number) {
    this.#inkMs = inkMs;
  }

  /** How many words were there by `time`. */
  #by(time: number): number {
    let words = 0;
    for (const drawing of this.#seen) {
      if (drawing.at > time) break;
      words = drawing.words;
    }
    return words;
  }

  /**
   * Where each ink begins at `now`: words from the first number on have just come, words from
   * the second on are nearly in, every word before both is plain text.
   */
  inks(now: number): readonly [number, number] {
    const seen = this.#seen;
    const plain = now - 2 * this.#inkMs;
    while (seen.length > 1 && (seen[1] as { at: number }).at <= plain) seen.shift();
    return [this.#by(now - this.#inkMs), this.#by(plain)];
  }

  /** Every word drawn so far is plain text at `now`. */
  settled(now: number): boolean {
    const last = this.#seen.at(-1);
    return last === undefined || last.at <= now - 2 * this.#inkMs;
  }

  /** A drawing at `now` had `words` words. `-Infinity` for words that were there from the start. */
  note(now: number, words: number): void {
    const last = this.#seen.at(-1);
    if (last !== undefined && last.words === words && last.at <= now) return;
    this.#seen.push({ at: now, words });
  }
}

/** A beat that comes this much before its point of the grid still stands for it. */
const EARLY_MS = 5;

/**
 * When an answer that is being written needs a new picture: when it shows a word more, and,
 * while its newest words are coming in and no other comes, each time their ink changes.
 */
export class TextPictures {
  readonly #inkMs: number;
  #shown: number;
  #grewAt = Number.NEGATIVE_INFINITY;
  #drawnAt = Number.NEGATIVE_INFINITY;
  /** Its words were drawn as plain text, and none came since: there is nothing to draw. */
  #rests = true;

  constructor(shown: number, inkMs: number) {
    this.#shown = shown;
    this.#inkMs = inkMs;
  }

  /** At `now` the answer has `shown` characters: whether to draw, and whether its words are all in. */
  at(now: number, shown: number): { readonly draw: boolean; readonly settled: boolean } {
    const grew = shown !== this.#shown;
    if (grew) {
      this.#shown = shown;
      this.#grewAt = now;
      this.#rests = false;
    }
    const settled = now - this.#grewAt >= 2 * this.#inkMs - EARLY_MS;
    const turns = settled || now - this.#drawnAt >= this.#inkMs - EARLY_MS;
    const draw = grew || (!this.#rests && turns);
    if (draw) this.#drawnAt = now;
    this.#rests = settled;
    return { draw, settled };
  }
}
