/**
 * Which watch a page of the agent's belongs to. A page watch keeps one page of its own open in
 * the agent's browser; the page carries no name of its own, so its tab is named after the watch
 * whose address it shows (or the one page watch there is, when the page moved on, as a
 * sign-in page does).
 */

import type { Watch } from '../../../../shared/agents';
import type { BrowserTab } from '../../../../shared/browser';

function placeOf(url: string): string | null {
  try {
    const parsed = new URL(url);
    return `${parsed.origin}${parsed.pathname.replace(/\/+$/u, '')}${parsed.search}`;
  } catch {
    return null;
  }
}

export function watchOfTab(
  tab: Pick<BrowserTab, 'url' | 'openedBy'>,
  watches: readonly Watch[],
): Watch | null {
  if (tab.openedBy !== 'watch') return null;
  const pages = watches.filter((watch) => watch.target?.kind === 'page' && watch.ended === null);
  const place = placeOf(tab.url);
  const same = pages.filter(
    (watch) =>
      place !== null && watch.target?.kind === 'page' && placeOf(watch.target.url) === place,
  );
  if (same.length === 1) return same[0] ?? null;
  return pages.length === 1 ? (pages[0] ?? null) : null;
}
