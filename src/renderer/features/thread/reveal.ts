/**
 * The reveal buffer: text arrives from a tool in pieces, the thread shows it as an even flow.
 * Each frame shows a share of what is waiting, so a piece is spread over the frames until the
 * next one comes. How long that is, the tool says itself: the time between its pieces is
 * followed, and the flow's time constant is a part of it. A tool that writes a little every
 * few frames is shown within a few frames; one that hands over a line at a time, some eight
 * times a second, has each line spread over the wait for the next, which is what keeps it from
 * reading as eight pictures a second. No character waits longer than `maxLagMs`, and when the
 * stream ends what is left is flushed within `flushMs`.
 *
 * Pure: time comes in as an argument, lengths go out. The hook in Prose.tsx steps it in every
 * frame of the display while text is waiting (`lib/frames.ts`), so on a fast display the text
 * grows in every picture: stepped a few times a second, the same text reads as a low frame
 * rate however fast the rest of the window draws.
 */
export interface RevealOptions {
  /** The flow's time constant is this part of the time between two pieces… */
  readonly gapShare: number;
  /** …and stays within these. */
  readonly minShareMs: number;
  readonly maxShareMs: number;
  /** No character stays hidden longer than this while the stream runs. */
  readonly maxLagMs: number;
  /** After the stream ends, everything is on screen within this. */
  readonly flushMs: number;
}

/**
 * Measured on a real turn (a free model: a piece of some forty characters every 130 ms, with
 * waits of a third of a second now and then) and on a tool that writes every few
 * milliseconds: the first is on screen 80 ms after it came on average, the second 27 ms,
 * and in both a word follows the one before within 50 ms nineteen times in twenty.
 */
export const REVEAL: RevealOptions = {
  gapShare: 0.65,
  minShareMs: 24,
  maxShareMs: 90,
  maxLagMs: 250,
  flushMs: 120,
};

/** A frame never counts for more than this, so a stalled frame does not dump the backlog at once. */
const MAX_STEP_MS = 50;
/** The first frame of a burst counts as one frame of a fast display, so a burst starts gently. */
const FIRST_STEP_MS = 8;
/**
 * What is waiting leaves at least this fast, in characters a millisecond: the share alone
 * would take the last few characters of a burst ever more slowly.
 */
const MIN_RATE = 0.12;
/** The time constant before two pieces have said how far apart they come. */
const FIRST_SHARE_MS = 45;
/** How fast the followed gap moves to a new one, and the longest wait that counts as a gap. */
const GAP_FOLLOW = 0.25;
const GAP_MOST_MS = 400;
/**
 * A piece is all on screen within this many time constants: by then a twentieth of it is
 * left, and the share alone would take that ever more slowly.
 */
const LAG_SHARES = 3;
const LAG_LEAST_MS = 60;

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
  #lastArrival: number | null = null;
  /** The time between two pieces, followed. */
  #gap: number | null = null;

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

  /** The flow's time constant now. */
  get shareMs(): number {
    const { gapShare, minShareMs, maxShareMs } = this.#options;
    if (this.#gap === null) return Math.min(maxShareMs, Math.max(minShareMs, FIRST_SHARE_MS));
    return Math.min(maxShareMs, Math.max(minShareMs, this.#gap * gapShare));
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
    if (total > this.#total) {
      this.#arrivals.push({ at: now, total });
      if (this.#lastArrival !== null) {
        const gap = Math.min(Math.max(0, now - this.#lastArrival), GAP_MOST_MS);
        this.#gap = this.#gap === null ? gap : this.#gap + (gap - this.#gap) * GAP_FOLLOW;
      }
      this.#lastArrival = now;
    }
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
    const backlog = this.#total - this.#shown;
    if (backlog <= 0) {
      this.#arrivals = [];
      // At rest: the frame that shows the next burst is that burst's first.
      this.#lastTick = null;
      return this.shown;
    }
    this.#lastTick = now;
    const share = this.shareMs;
    // Whatever arrived more than the allowed lag ago is on screen now: read before the step,
    // so frames that stopped for a while (a hidden window) catch up in one.
    const lag = Math.min(this.#options.maxLagMs, Math.max(LAG_LEAST_MS, share * LAG_SHARES));
    const deadline = now - lag;
    let due = 0;
    while (due < this.#arrivals.length && (this.#arrivals[due] as Arrival).at <= deadline) due++;
    const elapsed = last === null ? FIRST_STEP_MS : Math.max(0, now - last);
    const step = Math.min(elapsed, MAX_STEP_MS);
    let next = this.#shown;
    if (this.#endedAt !== null) {
      const left = this.#options.flushMs - (now - this.#endedAt);
      next += left <= step ? backlog : (backlog * step) / left;
    } else {
      next += Math.max(step * MIN_RATE, backlog * (1 - Math.exp(-step / share)));
    }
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
 * Which words of a block are still fading in. A block is drawn again whenever more of it is
 * shown; each drawing notes how many words it had and when. Words past the count of the last
 * drawing older than the fade are the new ones: they are drawn as spans whose fade the style
 * sheet runs (`.th-word`), one per word, kept by the word's place so a span lives through the
 * drawings that follow and its fade is never started twice.
 */
export class WordAges {
  readonly #fadeMs: number;
  #seen: { at: number; words: number }[] = [];

  constructor(fadeMs: number) {
    this.#fadeMs = fadeMs;
  }

  /** The first word still fading in at `now`; every word before it is plain text. */
  fadeFrom(now: number): number {
    const seen = this.#seen;
    const settledBefore = now - this.#fadeMs;
    while (seen.length > 1 && (seen[1] as { at: number }).at <= settledBefore) seen.shift();
    const first = seen[0];
    return first !== undefined && first.at <= settledBefore ? first.words : 0;
  }

  /** A drawing at `now` had `words` words. `-Infinity` for words that were there from the start. */
  note(now: number, words: number): void {
    const last = this.#seen.at(-1);
    if (last !== undefined && last.words === words && last.at <= now) return;
    this.#seen.push({ at: now, words });
  }
}
