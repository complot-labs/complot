/**
 * The rules a notification passes through, in order. Pure: everything the
 * decision depends on is in its input, so the tests can walk every case.
 *
 *   1. off          the person turned this kind off                → nothing
 *   2. onScreen     its target is on screen in the focused window  → nothing
 *   3. typing       the person is typing in its target             → nothing
 *   4. rateLimited  the same target spoke a moment ago, or too many
 *                   spoke this minute                              → badge and tray only
 *   5. inApp        the window is in front (target elsewhere), or
 *                   the person chose "in app" for this kind        → one line in the window
 *   6. desktop      the window is behind other windows, in the tray
 *                   or minimized, and the kind is set to desktop   → a desktop notification
 *
 * Sound: only with sounds on, never for `info`, never while Windows is quiet
 * (focus assist, full screen), never while the person is typing, and at most
 * one every few seconds. Flash: once, for `needsYou` shown on the desktop.
 */
import type {
  DecisionReason,
  Delivery,
  DeliveryChoice,
  NotifyKind,
  NotifyRequest,
  NotifyTarget,
  Presence,
} from '../../shared/notify';
import { targetKey } from '../../shared/notify';

/** Typing this recently counts as typing. */
export const TYPING_MS = 6000;
/** The same target speaks at most once in this long, unless it says something more urgent. */
export const SAME_TARGET_MS = 20_000;
/** At most this many notifications reach the person in a minute. */
export const PER_MINUTE = 5;
/** Two sounds are at least this far apart. */
export const SOUND_GAP_MS = 3000;

const URGENCY: Readonly<Record<NotifyKind, number>> = {
  needsYou: 3,
  failed: 3,
  done: 2,
  routine: 2,
  info: 1,
};

export interface RuleInput {
  readonly request: NotifyRequest;
  /** The person's choice for this kind. */
  readonly choice: DeliveryChoice;
  readonly presence: Presence;
  readonly sounds: boolean;
  readonly taskbar: boolean;
  /** Windows holds notifications back (focus assist, full screen, presentation). */
  readonly quiet: boolean;
  readonly now: number;
}

export interface RuleOutcome {
  readonly reason: DecisionReason;
  /** `null` when it does not reach the person. */
  readonly delivery: Delivery | null;
  readonly sound: boolean;
  readonly flash: boolean;
}

/** Whether the person can see the target right now. */
export function onScreen(target: NotifyTarget | null, presence: Presence): boolean {
  if (target === null || !presence.visible || !presence.focused) return false;
  return looksAt(target, presence);
}

function looksAt(target: NotifyTarget, presence: Presence): boolean {
  switch (target.kind) {
    case 'thread':
    case 'pullRequest':
      return presence.threadId === target.threadId;
    case 'desk':
      return presence.deskIds?.includes(target.id) === true;
    case 'agent':
      // An answer in a room is seen where it arrives: in the room on screen.
      // An agent on the chief's task is seen in the chief's conversation, on the task's card.
      return (
        presence.agentId === target.agentId ||
        (target.roomId != null && presence.roomId === target.roomId) ||
        (target.chiefId != null && presence.agentId === target.chiefId && presence.roomId == null)
      );
  }
}

/**
 * Whether a notification about `target` is held back by what the person sees: on screen in the
 * focused window, or the person typing in it (rules 2 and 3).
 */
export function heldBack(target: NotifyTarget, presence: Presence, now: number): boolean {
  return onScreen(target, presence) || (typing(presence, now) && looksAt(target, presence));
}

/** Nobody types in a window that is in the tray or minimized, however recent the last key. */
function typing(presence: Presence, now: number): boolean {
  return presence.visible && presence.typedAt !== null && now - presence.typedAt < TYPING_MS;
}

/** What was let through lately, to keep notifications from piling up. */
export class Pace {
  readonly #byTarget = new Map<string, { at: number; urgency: number }>();
  #recent: number[] = [];
  #lastSound = Number.NEGATIVE_INFINITY;

  /** Whether one more may reach the person now. */
  allows(request: NotifyRequest, now: number): boolean {
    this.#recent = this.#recent.filter((at) => now - at < 60_000);
    if (this.#recent.length >= PER_MINUTE) return false;
    const last = this.#byTarget.get(targetKey(request.target));
    if (last === undefined || now - last.at >= SAME_TARGET_MS) return true;
    return URGENCY[request.kind] > last.urgency;
  }

  record(request: NotifyRequest, now: number): void {
    this.#recent.push(now);
    this.#byTarget.set(targetKey(request.target), { at: now, urgency: URGENCY[request.kind] });
    if (this.#byTarget.size > 500) {
      for (const [key, value] of this.#byTarget) {
        if (now - value.at >= SAME_TARGET_MS) this.#byTarget.delete(key);
      }
    }
  }

  soundAllowed(now: number): boolean {
    return now - this.#lastSound >= SOUND_GAP_MS;
  }

  recordSound(now: number): void {
    this.#lastSound = now;
  }
}

/** Decides, and records what it let through in `pace`. */
export function decide(input: RuleInput, pace: Pace): RuleOutcome {
  const { request, presence, now } = input;
  const none = (reason: DecisionReason): RuleOutcome => ({
    reason,
    delivery: null,
    sound: false,
    flash: false,
  });
  if (input.choice === 'off') return none('off');
  if (onScreen(request.target, presence)) return none('onScreen');
  if (request.target !== null && typing(presence, now) && looksAt(request.target, presence)) {
    return none('typing');
  }
  if (!pace.allows(request, now)) return none('rateLimited');
  pace.record(request, now);

  const inFront = presence.visible && presence.focused;
  const delivery: Delivery = inFront || input.choice === 'inApp' ? 'inApp' : 'desktop';
  const sound =
    input.sounds &&
    request.kind !== 'info' &&
    !input.quiet &&
    !(inFront && typing(presence, now)) &&
    pace.soundAllowed(now);
  if (sound) pace.recordSound(now);
  const flash =
    request.kind === 'needsYou' && delivery === 'desktop' && input.taskbar && !input.quiet;
  return { reason: delivery, delivery, sound, flash };
}
