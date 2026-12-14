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

  /** Keeps an ask (`needsYou`) that was held back because its target was in sight. */
  hold(request: NotifyRequest, now: number): void {
    if (request.kind !== 'needsYou' || request.target === null) return;
    this.#held.set(targetKey(request.target), { request, at: now });
  }

  /**
   * The asks to say now: held back a moment ago, their target out of sight in `presence`, and
   * still waiting. Each is given once; the ones whose moment passed are let go.
   */
  release(
    presence: Presence,
    now: number,
    waits: (target: NotifyTarget) => boolean,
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
      if (waits(target)) due.push(held.request);
    }
    return due;
  }
}
