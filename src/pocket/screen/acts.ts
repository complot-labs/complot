/**
 * What the person does to a page, in the order they did it: each act leaves when the one before was
 * heard. Letters and moves that wait meanwhile are joined, so a slow road carries fewer and larger
 * ones, and never a row of late ones.
 */
import type { PocketField, PocketKey } from '../../shared/pocket';
import type { Point } from './glass';
import { joined, NOTHING, parted, type Typed } from './typing';

/** The calls themselves, each for the page that was in front when it was made. */
export interface Hands {
  readonly tap: (at: Point) => Promise<PocketField | null>;
  readonly scroll: (at: Point, by: Point) => Promise<void>;
  readonly type: (typed: Typed) => Promise<void>;
  readonly key: (key: PocketKey) => Promise<PocketField | null>;
}

export interface ActsOptions {
  /** What one message may carry. */
  readonly most: { readonly text: number; readonly remove: number };
  /** Moves leave this far apart at least. */
  readonly everyMs: number;
  readonly onError: (error: unknown) => void;
}

const wait = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

export class Acts {
  readonly #hands: Hands;
  readonly #o: ActsOptions;
  #last: Promise<unknown> = Promise.resolve();
  /** Letters that may still be joined; any other act closes them. */
  #letters: { typed: Typed } | null = null;
  #sweep: { readonly at: Point; x: number; y: number } | null = null;
  #sweptAt = Number.NEGATIVE_INFINITY;

  constructor(hands: Hands, options: ActsOptions) {
    this.#hands = hands;
    this.#o = options;
  }

  tap(at: Point): Promise<PocketField | null> {
    return this.#other(() => this.#hands.tap(at));
  }

  key(key: PocketKey): Promise<PocketField | null> {
    return this.#other(() => this.#hands.key(key));
  }

  type(typed: Typed): void {
    if (typed.remove === 0 && typed.text === '') return;
    this.#sweep = null;
    if (this.#letters !== null) {
      this.#letters.typed = joined(this.#letters.typed, typed);
      return;
    }
    const letters = { typed };
    this.#letters = letters;
    void this.#next(async () => {
      while (letters.typed.remove > 0 || letters.typed.text !== '') {
        const [now, later] = parted(letters.typed, this.#o.most);
        letters.typed = later;
        await this.#hands.type(now);
      }
      if (this.#letters === letters) this.#letters = null;
    }).catch(() => {
      letters.typed = NOTHING;
      if (this.#letters === letters) this.#letters = null;
    });
  }

  /** `by` over 0 shows what is further down, or to the right. */
  scroll(at: Point, by: Point): void {
    this.#letters = null;
    if (this.#sweep !== null) {
      this.#sweep.x += by.x;
      this.#sweep.y += by.y;
      return;
    }
    const sweep = { at, ...by };
    this.#sweep = sweep;
    void this.#next(async () => {
      for (;;) {
        const early = this.#sweptAt + this.#o.everyMs - performance.now();
        if (early > 0) await wait(early);
        // Whole points leave; what is less than one waits for the next.
        const now = { x: Math.round(sweep.x), y: Math.round(sweep.y) };
        if (now.x === 0 && now.y === 0) break;
        sweep.x -= now.x;
        sweep.y -= now.y;
        this.#sweptAt = performance.now();
        await this.#hands.scroll(sweep.at, now);
      }
      if (this.#sweep === sweep) this.#sweep = null;
    }).catch(() => {
      if (this.#sweep === sweep) this.#sweep = null;
    });
  }

  #other<T>(act: () => Promise<T>): Promise<T | null> {
    this.#letters = null;
    this.#sweep = null;
    return this.#next(act).catch(() => null);
  }

  #next<T>(act: () => Promise<T>): Promise<T> {
    const mine = this.#last.then(act);
    this.#last = mine.catch((error: unknown) => this.#o.onError(error));
    return mine;
  }
}
