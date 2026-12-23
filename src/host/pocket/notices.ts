import { createHash } from 'node:crypto';
import type { NotifyKind, NotifyRequest, NotifyTarget } from '../../shared/notify';
import { targetKey } from '../../shared/notify';
import type { PocketNotice, PocketPhoneKind } from '../../shared/pocket';
import type { PushMessage, Sent } from './push';

/**
 * Which of the app's notifications go on to the phone. The settings are the computer's: only what
 * the person lets reach the desktop. Nothing goes while they are at the window, nor to a phone
 * whose page is open; what waits for them is looked at once more when they leave either, and goes
 * then if it still waits.
 */

/** The window with the focus and nobody pressing anything for this long: they are not there. */
const AWAY_MS = 3 * 60_000;
/** A page that closed with the phone's screen says so within this; until then it may be open. */
const HERE_MS = 15_000;
/** The same thing is not said twice in this long. */
const AGAIN_MS = 30_000;
/**
 * Taking a notification back is a message that shows nothing. An iPhone ends a page's
 * notifications after three of those, so it gets none; Android allows a few a day.
 */
const TAKEN_BACK_A_DAY = 5;
const DAY_MS = 24 * 60 * 60_000;

export interface Listener {
  readonly keyHash: string;
  readonly phoneId: string;
  readonly kind: PocketPhoneKind;
}

export interface NoticesOptions {
  readonly listeners: () => readonly Listener[];
  readonly here: (phoneId: string) => boolean;
  readonly attendedAt: () => number | null;
  readonly waits: (target: NotifyTarget) => boolean;
  /** Who and what kind, in the person's language. */
  readonly words: (
    request: NotifyRequest,
  ) => Promise<{ readonly title: string; readonly body: string }>;
  /** The message as that phone's system reads it. */
  readonly write: (to: Listener, notice: PocketNotice) => string;
  readonly send: (to: Listener, message: PushMessage) => Promise<Sent>;
  readonly gone: (to: Listener) => void;
  readonly now?: () => number;
}

interface Shown {
  readonly at: number;
  readonly kind: NotifyKind;
  readonly target: NotifyTarget | null;
}

/** Whether it is known when this stops waiting: a pull request that needs them is not in that list. */
const followed = (tag: string): boolean => /^(?:thread|agent|desk):/.test(tag);

export const topicOf = (tag: string): string =>
  createHash('sha256').update(tag).digest('base64url').slice(0, 32);

export class Notices {
  readonly #o: NoticesOptions;
  readonly #now: () => number;
  /** What a phone shows, by phone's key and tag. */
  readonly #shown = new Map<string, Map<string, Shown>>();
  /** What waits for the person to leave the window, or the page. */
  readonly #held = new Map<string, NotifyRequest>();
  readonly #taken = new Map<string, number[]>();
  #timer: ReturnType<typeof setTimeout> | undefined;
  #stopped = false;

  constructor(options: NoticesOptions) {
    this.#o = options;
    this.#now = options.now ?? Date.now;
  }

  raise(request: NotifyRequest): void {
    if (this.#stopped || this.#o.listeners().length === 0) return;
    const tag = targetKey(request.target);
    if (this.#leaves() > 0) {
      this.#held.set(tag, request);
      this.#later();
      return;
    }
    this.#tell(tag, request);
  }

  /** What waits for the person changed: what they answered goes from the phone. */
  settled(waiting: ReadonlySet<string>): void {
    for (const [tag, request] of this.#held) {
      if (request.kind === 'needsYou' && followed(tag) && !waiting.has(tag)) {
        this.#held.delete(tag);
      }
    }
    for (const to of this.#o.listeners()) {
      const shown = this.#shown.get(to.keyHash);
      if (shown === undefined) continue;
      for (const [tag, one] of shown) {
        if (one.kind !== 'needsYou' || !followed(tag) || waiting.has(tag)) continue;
        shown.delete(tag);
        if (to.kind !== 'iphone' && !this.#o.here(to.phoneId) && this.#mayTakeBack(to.keyHash)) {
          void this.#send(to, tag, { title: '', body: '', target: null, over: true }, 'info');
        }
      }
    }
  }

  /** The phone's page is open: it takes down what it shows by itself. */
  opened(keyHash: string): void {
    this.#shown.delete(keyHash);
  }

  stop(): void {
    this.#stopped = true;
    clearTimeout(this.#timer);
    this.#held.clear();
  }

  /** How long until the person counts as away from the window; 0: they are. */
  #leaves(): number {
    const at = this.#o.attendedAt();
    return at === null ? 0 : Math.max(0, at + AWAY_MS - this.#now());
  }

  #later(after = Math.max(this.#leaves(), 1000)): void {
    if (this.#timer !== undefined || this.#stopped) return;
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      this.#look();
    }, after);
    this.#timer.unref();
  }

  /** What was held goes when nobody is there any more, if it still says something. */
  #look(): void {
    if (this.#leaves() > 0) {
      this.#later();
      return;
    }
    const held = [...this.#held];
    this.#held.clear();
    for (const [tag, request] of held) {
      // A turn that ended before their eyes was seen; what waits for them still does.
      const { kind, target } = request;
      if (kind === 'needsYou' && target !== null && this.#o.waits(target)) this.#tell(tag, request);
    }
  }

  #tell(tag: string, request: NotifyRequest): void {
    for (const to of this.#o.listeners()) {
      if (!this.#o.here(to.phoneId)) {
        this.#show(to, tag, request);
        continue;
      }
      // Its page is open, or was a moment ago: the phone may have been put away just now.
      setTimeout(() => {
        const answered =
          request.kind === 'needsYou' && request.target !== null && !this.#o.waits(request.target);
        if (!this.#stopped && !answered && !this.#o.here(to.phoneId)) this.#show(to, tag, request);
      }, HERE_MS).unref();
    }
  }

  #show(to: Listener, tag: string, request: NotifyRequest): void {
    const shown = this.#shown.get(to.keyHash) ?? new Map<string, Shown>();
    this.#shown.set(to.keyHash, shown);
    const now = this.#now();
    const before = shown.get(tag);
    if (before?.kind === request.kind && now - before.at < AGAIN_MS) return;
    shown.set(tag, { at: now, kind: request.kind, target: request.target });
    void this.#o
      .words(request)
      .then((words) =>
        this.#send(to, tag, { ...words, target: request.target, over: false }, request.kind),
      );
  }

  async #send(
    to: Listener,
    tag: string,
    notice: Omit<PocketNotice, 'tag'>,
    kind: NotifyKind,
  ): Promise<void> {
    const urgent = kind === 'needsYou' || kind === 'failed';
    const sent = await this.#o.send(to, {
      plain: this.#o.write(to, { tag, ...notice }),
      urgent,
      topic: topicOf(tag),
      ttlSeconds: urgent ? 12 * 3600 : 4 * 3600,
    });
    if (sent === 'gone') this.#o.gone(to);
  }

  #mayTakeBack(keyHash: string): boolean {
    const now = this.#now();
    const lately = (this.#taken.get(keyHash) ?? []).filter((at) => now - at < DAY_MS);
    this.#taken.set(keyHash, lately);
    if (lately.length >= TAKEN_BACK_A_DAY) return false;
    lately.push(now);
    return true;
  }
}
