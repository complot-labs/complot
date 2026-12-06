/**
 * "Ask again" on the line a tool's one-time setup left for later ("Not now"): the tool's own
 * question comes back before the thread's next message, in the tool's words and with its own
 * kinds of setup. The app never runs the setup; the person still picks it in the question.
 * Codex's Windows sandbox is the one such setup today.
 */
import type { Item } from '../../../shared/sessions';

/** The line a "Not now" leaves. */
const LEFT_FOR_LATER = 'sandboxSkipped';

/** The tool's notices about where its setup stands; the newest one is the last word. */
const SETUP_WORDS = new Set([
  LEFT_FOR_LATER,
  'sandboxOfferedAgain',
  'sandboxReady',
  'sandboxSetupFailed',
  'sandboxSetupUnknown',
]);

/**
 * The id of the line that offers the setup again: the newest "Not now" line while it is still
 * the last word on the setup, no question waits on the person, and the person has not asked
 * from it yet. `null` when there is none.
 */
export function setupAgainOffer(items: readonly Item[], asked: ReadonlySet<string>): string | null {
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index];
    if (item === undefined) continue;
    if (item.kind === 'request' && item.request.state === 'pending') return null;
    if (item.kind !== 'notice' || !SETUP_WORDS.has(item.notice.code)) continue;
    return item.notice.code === LEFT_FOR_LATER && !asked.has(item.id) ? item.id : null;
  }
  return null;
}
