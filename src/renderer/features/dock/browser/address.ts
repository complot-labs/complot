import { normalizeAddress } from '../../../../shared/browser';
import { type HistoryEntry, searchEngine, searchUrl } from '../../../../shared/dock';

/**
 * The address bar as plain data: what a browser tab remembers, what Enter
 * does with typed text, how an address reads at rest, and the list that
 * completes it. Nothing here knows React or the host.
 */

export type Device = 'desktop' | 'tablet' | 'phone';

/** The width a page is given for each device; `desktop` fills what there is. */
export const DEVICE_WIDTHS: Readonly<Record<Exclude<Device, 'desktop'>, number>> = {
  tablet: 768,
  phone: 390,
};
export const DEVICES: readonly Device[] = ['desktop', 'tablet', 'phone'];

/** The longest address and title a tab keeps (a tab's whole state has a size limit). */
const MAX_URL = 2000;
const MAX_TITLE = 200;

/** What a browser tab of the side panel remembers. */
export interface BrowserTabState {
  /** The engine tab that holds the page; null when none was opened (or the app restarted since). */
  readonly tabId: string | null;
  readonly url: string | null;
  readonly title: string | null;
  readonly device: Device;
}

const text = (value: unknown): string | null =>
  typeof value === 'string' && value !== '' ? value : null;

export function readState(state: Readonly<Record<string, unknown>>): BrowserTabState {
  const device = state.device;
  return {
    tabId: text(state.tabId),
    url: text(state.url),
    title: text(state.title),
    device: device === 'tablet' || device === 'phone' ? device : 'desktop',
  };
}

/**
 * What a tab should remember of its page now, or null when it already does.
 * The address follows the page at once; the title waits until the page has
 * finished loading, and an address that moved drops the title of the old one.
 */
export function memoryOf(
  state: BrowserTabState,
  page: { readonly url: string; readonly title: string; readonly loading: boolean },
): Readonly<Record<string, unknown>> | null {
  if (page.url === '' || page.url === 'about:blank' || page.url.length > MAX_URL) return null;
  const moved = page.url !== state.url;
  const title = page.title.trim().slice(0, MAX_TITLE);
  if (page.loading || title === '') return moved ? { url: page.url, title: undefined } : null;
  return moved || title !== state.title ? { url: page.url, title } : null;
}

/** Where Enter goes: an address as typed, or a search for the words. */
export type Destination =
  | { readonly kind: 'navigate'; readonly url: string }
  | { readonly kind: 'search'; readonly url: string; readonly query: string };

/** What Enter does with typed text; null when there is nothing to do. */
export function destinationOf(typed: string, engineId: string): Destination | null {
  const query = typed.trim();
  if (query === '') return null;
  const url = normalizeAddress(query);
  if (url !== null) return { kind: 'navigate', url };
  return { kind: 'search', url: searchUrl(searchEngine(engineId), query), query };
}

/** An address at rest: without its scheme, and without the lone slash of a bare site. */
export function shownAddress(url: string): string {
  if (url === '' || url === 'about:blank') return '';
  const bare = url.replace(/^https?:\/\//i, '');
  const slash = bare.indexOf('/');
  return slash === bare.length - 1 ? bare.slice(0, -1) : bare;
}

/** `example.test:8080` of an address, or '' when it has none. */
export function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
}

/** The name of a page: its title, else its host, else the fallback. */
export function pageName(title: string | null, url: string | null, fallback: string): string {
  const named = (title ?? '').trim();
  if (named !== '') return named;
  const host = url === null ? '' : hostOf(url);
  return host === '' ? fallback : host;
}

/** Two addresses that open the same page, however they were typed. */
export function sameAddress(a: string, b: string): boolean {
  const left = normalizeAddress(a) ?? a.trim();
  const right = normalizeAddress(b) ?? b.trim();
  return left !== '' && left === right;
}

/** One row of the list under the address field. */
export type Suggestion =
  | { readonly kind: 'page'; readonly url: string; readonly title: string }
  | { readonly kind: 'search'; readonly query: string };

/**
 * The rows for what is typed: visited pages that match (best first, as the
 * host ranked them), then a search for the words when they are not an address.
 */
export function suggestionsOf(
  typed: string,
  history: readonly HistoryEntry[],
  limit = 6,
): Suggestion[] {
  const query = typed.trim();
  if (query === '') return [];
  const rows: Suggestion[] = history
    .slice(0, limit)
    .map((entry) => ({ kind: 'page', url: entry.url, title: entry.title }));
  if (normalizeAddress(query) === null) rows.push({ kind: 'search', query });
  return rows;
}

/**
 * The row the arrow keys land on. -1 is the field itself (Enter then does
 * what was typed); the keys go around through it.
 */
export function moveHighlight(
  current: number,
  count: number,
  key: 'ArrowDown' | 'ArrowUp',
): number {
  if (count <= 0) return -1;
  const at = Math.max(-1, Math.min(count - 1, current));
  if (key === 'ArrowDown') return at + 1 >= count ? -1 : at + 1;
  return at <= -1 ? count - 1 : at - 1;
}

/** Where Enter goes with the list open: the highlighted row, else what was typed. */
export function chosenDestination(
  typed: string,
  rows: readonly Suggestion[],
  highlighted: number,
  engineId: string,
): Destination | null {
  const row = rows[highlighted];
  if (row === undefined) return destinationOf(typed, engineId);
  if (row.kind === 'page') return { kind: 'navigate', url: row.url };
  return destinationOf(row.query, engineId);
}

/** The page box for a device in the room there is: `width: null` fills it. */
export function deviceBox(
  device: Device,
  available: number,
): { readonly width: number | null; readonly wanted: number | null; readonly clamped: boolean } {
  if (device === 'desktop') return { width: null, wanted: null, clamped: false };
  const wanted = DEVICE_WIDTHS[device];
  if (!(available > 0)) return { width: wanted, wanted, clamped: false };
  const width = Math.min(wanted, Math.floor(available));
  return { width, wanted, clamped: width < wanted };
}
