/**
 * Thumbnails of agents' pages, for the cards of an agent's Browser tab.
 *
 * A page is captured only while a card that shows it is on screen, and again
 * only after it changed (a load, a new title, an action of the agent): the
 * first change waits a moment for the page to paint, and a page is never
 * captured more than once every few seconds. The last picture of each page is
 * kept, a handful at most, so a card that comes back on screen shows it at
 * once without a new capture. Nothing here runs while no card is watching.
 */

/** One picture of a page: a JPEG, base64, and its size in pixels. */
export interface Shot {
  readonly data: string;
  readonly width: number;
  readonly height: number;
  /** Its pixels per on-screen pixel of the page: where the agent's pointer is drawn over it. */
  readonly scale: number;
}

/** Where a picture goes: the card that asked for it. */
export type ThumbSink = (thumbId: string, tabId: string, shot: Shot) => void;

export interface ThumbsOptions {
  /** Captures a page, no larger than `width` × `height`; `null` when it has nothing to show. */
  readonly capture: (tabId: string, width: number, height: number) => Promise<Shot | null>;
  /** How long after a change the page is captured: it paints first. */
  readonly settleMs?: number;
  /** The least time between two captures of one page. */
  readonly gapMs?: number;
  /** Pages whose last picture is kept. */
  readonly kept?: number;
  readonly now?: () => number;
}

interface Watcher {
  readonly id: string;
  readonly tabId: string;
  readonly sink: ThumbSink;
  width: number;
  height: number;
}

interface Page {
  readonly tabId: string;
  /** It changed since its last picture. */
  dirty: boolean;
  /** When it was last captured (or tried). */
  lastAt: number;
  timer: ReturnType<typeof setTimeout> | null;
  /** A capture is on its way. */
  busy: boolean;
  shot: Shot | null;
  /** When a card last asked for it: the least used picture goes first. */
  usedAt: number;
}

export const THUMB_SETTLE_MS = 500;
export const THUMB_GAP_MS = 2500;
export const THUMBS_KEPT = 12;
/**
 * A kept picture smaller than a card asks for, by more than this many device pixels, is taken
 * again: a card that grows (its panel widened) is filled, never shown a picture enlarged.
 */
const TOO_SMALL_PX = 2;

export class Thumbs {
  readonly #capture: ThumbsOptions['capture'];
  readonly #settleMs: number;
  readonly #gapMs: number;
  readonly #kept: number;
  readonly #now: () => number;
  readonly #watchers = new Map<string, Watcher>();
  readonly #pages = new Map<string, Page>();

  constructor(options: ThumbsOptions) {
    this.#capture = options.capture;
    this.#settleMs = options.settleMs ?? THUMB_SETTLE_MS;
    this.#gapMs = options.gapMs ?? THUMB_GAP_MS;
    this.#kept = options.kept ?? THUMBS_KEPT;
    this.#now = options.now ?? Date.now;
  }

  /** A card shows `tabId` on screen, with room for `width` × `height` device pixels. */
  watch(id: string, tabId: string, width: number, height: number, sink: ThumbSink): void {
    const before = this.#watchers.get(id);
    if (before !== undefined && (before.tabId !== tabId || before.sink !== sink)) this.unwatch(id);
    const watcher = this.#watchers.get(id) ?? { id, tabId, sink, width, height };
    watcher.width = width;
    watcher.height = height;
    this.#watchers.set(id, watcher);
    const page = this.#page(tabId);
    page.usedAt = this.#now();
    const shot = page.shot;
    if (shot !== null) sink(id, tabId, shot);
    const small =
      shot !== null && (shot.width < width - TOO_SMALL_PX || shot.height < height - TOO_SMALL_PX);
    if (shot === null || page.dirty || small) {
      page.dirty = true;
      // A card with nothing to show yet does not wait for the page to settle.
      this.#schedule(page, shot === null);
    }
  }

  /** The card left the screen (or the window hid): its page is no longer captured for it. */
  unwatch(id: string): void {
    const watcher = this.#watchers.get(id);
    if (watcher === undefined) return;
    this.#watchers.delete(id);
    const page = this.#pages.get(watcher.tabId);
    if (page !== undefined && !this.#watched(page.tabId) && page.timer !== null) {
      clearTimeout(page.timer);
      page.timer = null;
    }
    this.#trim();
  }

  /** Stops every card a closed port was watching for. */
  unwatchAll(sink: ThumbSink): void {
    for (const watcher of [...this.#watchers.values()]) {
      if (watcher.sink === sink) this.unwatch(watcher.id);
    }
  }

  /** The page changed: a card on screen gets a new picture once it settles. */
  changed(tabId: string): void {
    const page = this.#pages.get(tabId);
    if (page === undefined) return;
    page.dirty = true;
    if (this.#watched(tabId)) this.#schedule(page, false);
  }

  /** The page is gone, and so is its picture. */
  closed(tabId: string): void {
    const page = this.#pages.get(tabId);
    if (page === undefined) return;
    if (page.timer !== null) clearTimeout(page.timer);
    this.#pages.delete(tabId);
  }

  /** How many pages keep a picture. */
  get keptCount(): number {
    let count = 0;
    for (const page of this.#pages.values()) if (page.shot !== null) count++;
    return count;
  }

  /** Whether a capture of the page is waiting to run. */
  pending(tabId: string): boolean {
    return this.#pages.get(tabId)?.timer != null;
  }

  stop(): void {
    for (const page of this.#pages.values()) if (page.timer !== null) clearTimeout(page.timer);
    this.#pages.clear();
    this.#watchers.clear();
  }

  // ------------------------------------------------------------ internals

  #page(tabId: string): Page {
    let page = this.#pages.get(tabId);
    if (page === undefined) {
      page = {
        tabId,
        dirty: false,
        lastAt: Number.NEGATIVE_INFINITY,
        timer: null,
        busy: false,
        shot: null,
        usedAt: this.#now(),
      };
      this.#pages.set(tabId, page);
    }
    return page;
  }

  #watched(tabId: string): boolean {
    for (const watcher of this.#watchers.values()) if (watcher.tabId === tabId) return true;
    return false;
  }

  #schedule(page: Page, soon: boolean): void {
    // One capture at a time per page; one that arrives meanwhile is taken after it.
    if (page.timer !== null || page.busy) return;
    const now = this.#now();
    const wait = Math.max(soon ? 0 : this.#settleMs, page.lastAt + this.#gapMs - now);
    page.timer = setTimeout(() => {
      page.timer = null;
      void this.#run(page);
    }, wait);
  }

  async #run(page: Page): Promise<void> {
    let width = 0;
    let height = 0;
    for (const watcher of this.#watchers.values()) {
      if (watcher.tabId !== page.tabId) continue;
      width = Math.max(width, watcher.width);
      height = Math.max(height, watcher.height);
    }
    // Nobody looks any more: the change waits for the next card that does.
    if (width === 0 || this.#pages.get(page.tabId) !== page) return;
    page.dirty = false;
    page.busy = true;
    page.lastAt = this.#now();
    let shot: Shot | null = null;
    try {
      shot = await this.#capture(page.tabId, width, height);
    } catch {
      shot = null;
    }
    page.busy = false;
    if (this.#pages.get(page.tabId) !== page) return;
    if (shot !== null) {
      page.shot = shot;
      for (const watcher of this.#watchers.values()) {
        if (watcher.tabId === page.tabId) watcher.sink(watcher.id, page.tabId, shot);
      }
      this.#trim();
    }
    if (page.dirty && this.#watched(page.tabId)) this.#schedule(page, false);
  }

  /** Keeps the last picture of a handful of pages: those a card looked at most recently. */
  #trim(): void {
    const kept = [...this.#pages.values()].filter((page) => page.shot !== null);
    if (kept.length <= this.#kept) return;
    const idle = kept
      .filter((page) => !this.#watched(page.tabId))
      .sort((a, b) => a.usedAt - b.usedAt);
    for (const page of idle.slice(0, kept.length - this.#kept)) {
      page.shot = null;
      if (page.timer === null && !page.busy) this.#pages.delete(page.tabId);
    }
  }
}
