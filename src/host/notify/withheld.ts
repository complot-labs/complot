/**
 * An ask held back because the person could see it, kept for a moment. A notification is
 * decided against the last thing the window reported, and the window's report that it went to
 * the tray, was minimized or lost the focus reaches the host a moment after the fact: an ask
 * decided in that gap reads as seen. An ask also raises one notification only, so one held back
 * wrongly was never said: the person who put the window away as the card appeared heard nothing.
 *
 * Kept here, an ask whose target leaves the screen within `HELD_MS` of being held back, and
 * that still waits, is said then, once. Later than that the person had it in front of them.
 */
import type { NotifyRequest, NotifyTarget, Presence } from '../../shared/notify';
import { targetKey } from '../../shared/notify';
import { heldBack } from './rules';

/** How long after an ask was held back it is still said when its target leaves the screen. */
export const HELD_MS = 2000;

export class Withheld {
  readonly #held = new Map<string, { readonly request: NotifyRequest; readonly at: number }>();

  /** Keeps an ask, or a watch that stopped (`needsYou`), held back because its target was in sight. */
  hold(request: NotifyRequest, now: number): void {
    if (request.kind !== 'needsYou' || request.target === null) return;
    this.#held.set(keyOf(request), { request, at: now });
  }

  /**
   * The asks to say now: held back a moment ago, their target out of sight in `presence`, and
   * still waiting. Each is given once; the ones whose moment passed are let go.
   */
  release(
    presence: Presence,
    now: number,
    waits: (request: NotifyRequest) => boolean,
  ): NotifyRequest[] {
    const due: NotifyRequest[] = [];
    for (const [key, held] of this.#held) {
      const target = held.request.target;
      if (target === null || now - held.at > HELD_MS) {
        this.#held.delete(key);
        continue;
      }
      if (heldBack(target, presence, now)) continue;
      this.#held.delete(key);
      if (waits(held.request)) due.push(held.request);
    }
    return due;
  }
}

/** One held per thing: a watch's stop and an ask of the same agent are kept apart. */
function keyOf(request: NotifyRequest): string {
  return request.about !== undefined ? `watch:${request.about.id}` : targetKey(request.target);
}

/** What a held notification is about, looked up where it lives. */
export interface StillThere {
  /** The agent or the thread still waits for the person (an ask not answered). */
  waits(target: NotifyTarget): boolean;
  /** When the watch stopped, while it still is; `null` once it looks again or ended. */
  watchStopped(id: string): number | null;
}

/**
 * Whether a held notification still needs the person, said now. A watch's stop does while the
 * watch is still stopped by that same stop: nobody turned it on in the moment it was in sight.
 */
export function stillDue(request: NotifyRequest, there: StillThere): boolean {
  if (request.about?.kind === 'watch') {
    return there.watchStopped(request.about.id) === request.about.stoppedAt;
  }
  return request.target !== null && there.waits(request.target);
}
