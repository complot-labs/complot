/**
 * An agent's page on its way to a phone (`src/host/browser/screens.ts` asks, the phone's own
 * socket carries it). Each look follows the page while it changes with the browser's own quick
 * pictures, and once it rests with one good still of it. Nothing leaves until the phone drew the
 * one before (`ready`), and then only the newest: a slow phone gets fewer, never late ones. With
 * no look open nothing here runs.
 */

export interface CastPicture {
  readonly tabId: string;
  /** A JPEG, base64. */
  readonly data: string;
  /** What it shows, in the page's own pixels. */
  readonly width: number;
  readonly height: number;
}

export interface PhoneCastsOptions {
  /** The quick pictures of a page, each acknowledged by whoever makes them. */
  readonly follow: (
    id: string,
    tabId: string,
    width: number,
    onFrame: (data: string, width: number, height: number) => void,
  ) => void;
  readonly unfollow: (id: string) => void;
  /** One good picture of the page as it is now, no wider than that; null when there is none. */
  readonly still: (tabId: string, width: number) => Promise<CastPicture | null>;
  readonly send: (id: string, picture: CastPicture) => void;
  readonly perSecond: number;
}

/** A page that did not change for this long rests. */
export const REST_MS = 300;

interface Cast {
  readonly id: string;
  readonly tabId: string;
  width: number;
  /** The phone drew what it had. */
  ready: boolean;
  /** The newest picture not sent yet. */
  next: CastPicture | null;
  /** The last quick picture, as it came: the same one again is no change. */
  seen: string;
  /** Not before this may another leave. */
  notBefore: number;
  gap: ReturnType<typeof setTimeout> | undefined;
  rest: ReturnType<typeof setTimeout> | undefined;
}

export class PhoneCasts {
  readonly #o: PhoneCastsOptions;
  readonly #casts = new Map<string, Cast>();

  constructor(options: PhoneCastsOptions) {
    this.#o = options;
  }

  /** Follows a page for a look, or follows it at another width. */
  start(id: string, tabId: string, width: number): void {
    const before = this.#casts.get(id);
    if (before !== undefined && before.tabId === tabId && before.width === width) return;
    const ready = before?.ready ?? false;
    this.stop(id);
    const cast: Cast = {
      id,
      tabId,
      width,
      ready,
      next: null,
      seen: '',
      notBefore: before?.notBefore ?? 0,
      gap: undefined,
      rest: undefined,
    };
    this.#casts.set(id, cast);
    this.#o.follow(id, tabId, width, (data, wide, height) => {
      if (this.#casts.get(id) !== cast || data === cast.seen) return;
      cast.seen = data;
      cast.next = { tabId, data, width: wide, height };
      this.#leave(cast);
      this.#rests(cast);
    });
    // A page that rests may give no quick picture at all.
    this.#rests(cast);
  }

  ready(id: string): void {
    const cast = this.#casts.get(id);
    if (cast === undefined) return;
    cast.ready = true;
    this.#leave(cast);
  }

  stop(id: string): void {
    const cast = this.#casts.get(id);
    if (cast === undefined) return;
    this.#casts.delete(id);
    clearTimeout(cast.gap);
    clearTimeout(cast.rest);
    this.#o.unfollow(id);
  }

  stopAll(): void {
    for (const id of [...this.#casts.keys()]) this.stop(id);
  }

  /** The tabs some phone looks at. */
  watches(tabId: string): boolean {
    for (const cast of this.#casts.values()) if (cast.tabId === tabId) return true;
    return false;
  }

  #rests(cast: Cast): void {
    clearTimeout(cast.rest);
    cast.rest = setTimeout(() => {
      const { seen } = cast;
      void this.#o.still(cast.tabId, cast.width).then(
        (still) => {
          // It moved meanwhile: the picture of that is newer, and another rest follows it.
          if (still === null || this.#casts.get(cast.id) !== cast || cast.seen !== seen) return;
          cast.next = still;
          this.#leave(cast);
        },
        () => undefined,
      );
    }, REST_MS);
  }

  #leave(cast: Cast): void {
    if (!cast.ready || cast.next === null) return;
    const wait = cast.notBefore - Date.now();
    if (wait > 0) {
      cast.gap ??= setTimeout(() => {
        cast.gap = undefined;
        this.#leave(cast);
      }, wait);
      return;
    }
    const { next } = cast;
    cast.next = null;
    cast.ready = false;
    cast.notBefore = Date.now() + 1000 / this.#o.perSecond;
    this.#o.send(cast.id, next);
  }
}
