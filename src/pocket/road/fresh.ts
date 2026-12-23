/**
 * The page of today's app. A phone keeps a page in its memory for days, and the app on the computer
 * is updated meanwhile: when the way opens again, the computer is asked which page it serves now,
 * and another one is read at once. What was being written, and the screen it was on, come back with
 * it (`Box.tsx`, `nav.ts`).
 */
import { road } from './road';

const AGAIN = 'complot.read-again';
const SETTLED_MS = 10_000;
const ENTRY = /\/assets\/index-[\w-]+\.js/;

/** The page's own first file, by its name: another build has another one. */
const mine = (): string | null =>
  [...document.scripts].map((script) => ENTRY.exec(script.src)?.[0] ?? null).find(Boolean) ?? null;

async function look(): Promise<void> {
  const own = mine();
  if (own === null) return;
  const answer = await fetch('/', { cache: 'no-store', credentials: 'same-origin' });
  const served = answer.ok ? ENTRY.exec(await answer.text())?.[0] : undefined;
  if (served !== undefined && served !== own) location.reload();
}

export function stayFresh(): void {
  // This one opened: a part that goes missing later is worth another reading.
  setTimeout(() => sessionStorage.removeItem(AGAIN), SETTLED_MS);
  let opened = false;
  let was = road.status;
  road.onStatus((status) => {
    const now = status === 'open' && was !== 'open';
    was = status;
    if (!now) return;
    // The first opening is of the page that was just read.
    if (opened) look().catch(() => undefined);
    opened = true;
  });
}

/** A part of the page that is no longer there: the page is of an older app. Read again, once. */
export function readAgain(error: unknown): never {
  if (sessionStorage.getItem(AGAIN) === null) {
    sessionStorage.setItem(AGAIN, '1');
    location.reload();
  }
  throw error;
}
