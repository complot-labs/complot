import { isPageId, type PageId } from './types';

/**
 * Addresses of Settings. A page or a row has one address in three spellings:
 * the link another app or a notification can open, the route the window keeps
 * while the dialog is open (so it survives a reload), and the pair
 * `openSettings(page, row)` takes.
 *
 *   complot://settings/appearance/theme
 *   #/settings/appearance/theme
 */

export const SETTINGS_LINK = 'complot://settings';
export const SETTINGS_ROUTE = '/settings';

export interface SettingsTarget {
  readonly page: PageId | null;
  readonly row: string | null;
}

/** Row ids: schema rows are lowercase with dashes; live rows may carry a tool or command id. */
const ROW = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$/;

export function isRowId(value: unknown): value is string {
  return typeof value === 'string' && ROW.test(value);
}

function targetOf(segments: readonly string[]): SettingsTarget | null {
  const [page, row, ...rest] = segments.filter((segment) => segment !== '');
  if (rest.length > 0) return null;
  if (page === undefined) return { page: null, row: null };
  if (!isPageId(page)) return null;
  if (row === undefined) return { page, row: null };
  let decoded: string;
  try {
    decoded = decodeURIComponent(row);
  } catch {
    return null;
  }
  return isRowId(decoded) ? { page, row: decoded } : null;
}

/** Reads `complot://settings[/page[/row]]`. Anything else is `null`. */
export function parseSettingsLink(link: string): SettingsTarget | null {
  const text = link.trim();
  if (text.length > 512) return null;
  const match = /^complot:\/\/settings(?:\/([^?#]*))?\/?(?:[?#].*)?$/i.exec(text);
  if (match === null) return null;
  return targetOf((match[1] ?? '').split('/'));
}

/** Reads the window's route (`/settings/appearance/theme`, with or without `#`). */
export function parseSettingsRoute(route: string): SettingsTarget | null {
  const path = route.replace(/^#/, '');
  if (path !== SETTINGS_ROUTE && !path.startsWith(`${SETTINGS_ROUTE}/`)) return null;
  return targetOf(path.slice(SETTINGS_ROUTE.length).split('/'));
}

function tail(page: PageId | null, row: string | null): string {
  if (page === null) return '';
  return row === null ? `/${page}` : `/${page}/${encodeURIComponent(row)}`;
}

export function settingsLink(page: PageId | null = null, row: string | null = null): string {
  return `${SETTINGS_LINK}${tail(page, row)}`;
}

export function settingsRoute(page: PageId | null = null, row: string | null = null): string {
  return `${SETTINGS_ROUTE}${tail(page, row)}`;
}
