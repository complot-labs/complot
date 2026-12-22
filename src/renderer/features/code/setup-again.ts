/**
 * "Ask again" on the line a tool's one-time setup left to do ("Not now", or a setup that failed):
 * the tool's own question comes back before the thread's next message, in the tool's words and
 * with its own kinds of setup. The app never runs the setup; the person still picks it in the
 * question.
 * Codex's Windows sandbox is the one such setup today.
 */
import { type Item, requestStands } from '../../../shared/sessions';

/**
 * The lines that leave the setup to be done: a "Not now", a setup that failed (cancelled at
 * Windows' prompt, say) and one the tool never answered about. Each offers it again.
 */
const LEFT_TO_DO = new Set(['sandboxSkipped', 'sandboxSetupFailed', 'sandboxSetupUnknown']);

/** The tool's notices about where its setup stands; the newest one is the last word. */
const SETUP_WORDS = new Set([...LEFT_TO_DO, 'sandboxOfferedAgain', 'sandboxReady']);

/**
 * The id of the line that offers the setup again: the newest line that left it to do while it is
 * still the last word on the setup, no question waits on the person, and the person has not
 * asked from it yet. `null` when there is none.
 */
export function setupAgainOffer(items: readonly Item[], asked: ReadonlySet<string>): string | null {
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index];
    if (item === undefined) continue;
    if (item.kind === 'request' && requestStands(item.request)) return null;
    if (item.kind !== 'notice' || !SETUP_WORDS.has(item.notice.code)) continue;
    return LEFT_TO_DO.has(item.notice.code) && !asked.has(item.id) ? item.id : null;
  }
  return null;
}
