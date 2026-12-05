import {
  isPageId,
  type PageId,
  parseSettingsLink,
  parseSettingsRoute,
  type SettingsTarget,
  settingsRoute,
} from '../../../shared/settings-schema';
import { createStore } from '../../lib/store';

export interface SettingsDialogState {
  readonly open: boolean;
  /** The page shown; `null` means the first one that exists. */
  readonly page: PageId | null;
  /** The row to land on: centered, focused and pulsed. */
  readonly row: string | null;
  /** Grows with every request to land on a row, so the same row can be asked for twice. */
  readonly jump: number;
}

export const settingsDialog = createStore<SettingsDialogState>({
  open: false,
  page: null,
  row: null,
  jump: 0,
});

/** Section ids of the older registry that are not page ids, and the page each one lives on. */
const ALIASES: Readonly<Record<string, PageId>> = { composer: 'general' };

function pageFrom(value: string | undefined): PageId | null {
  if (value === undefined) return null;
  if (isPageId(value)) return value;
  return ALIASES[value] ?? null;
}

/**
 * Opens Settings. `openSettings()` opens it where it was; `openSettings('git')`
 * opens a page; `openSettings('git', 'branch-prefix')` lands on a row: the
 * page scrolls to it, its control takes the focus and the row pulses twice.
 * Any feature's own gear calls this with its row.
 */
export function openSettings(page?: PageId | string, row?: string): void {
  const target = pageFrom(page);
  settingsDialog.set((previous) => ({
    open: true,
    page: target ?? previous.page,
    row: target !== null && row !== undefined ? row : null,
    jump: target !== null && row !== undefined ? previous.jump + 1 : previous.jump,
  }));
  writeRoute();
}

/** Opens what a `complot://settings/<page>/<row>` link names. False when the link is not one. */
export function openSettingsLink(link: string): boolean {
  const target = parseSettingsLink(link);
  if (target === null) return false;
  openTarget(target);
  return true;
}

function openTarget(target: SettingsTarget): void {
  if (target.page === null) openSettings();
  else if (target.row === null) openSettings(target.page);
  else openSettings(target.page, target.row);
}

export function closeSettings(): void {
  if (!settingsDialog.get().open) return;
  settingsDialog.set((previous) => ({ ...previous, open: false, row: null }));
  writeRoute();
}

export function toggleSettings(): void {
  if (settingsDialog.get().open) closeSettings();
  else openSettings();
}

/** Shows a page of the open dialog (the navigation, Ctrl+PageUp/PageDown). */
export function showSettingsPage(page: PageId): void {
  settingsDialog.set((previous) =>
    previous.page === page && previous.row === null ? previous : { ...previous, page, row: null },
  );
  writeRoute();
}

// ---------------------------------------------------------------- the route
//
// While the dialog is open the window's route is `#/settings/<page>/<row>`, so
// a reload opens it again on the same page. Development pages keep their own
// route: there the dialog's state lives in memory only.

const HOME = '#/';

function currentRoute(): string {
  return window.location.hash.replace(/^#/, '') || '/';
}

function writeRoute(): void {
  if (typeof window === 'undefined') return;
  const route = currentRoute();
  if (route.startsWith('/dev')) return;
  const state = settingsDialog.get();
  const next = state.open ? `#${settingsRoute(state.page, state.row)}` : HOME;
  if (window.location.hash === next || (!state.open && parseSettingsRoute(route) === null)) return;
  window.history.replaceState(window.history.state, '', next);
}

function readRoute(): void {
  const target = parseSettingsRoute(currentRoute());
  if (target === null) return;
  const state = settingsDialog.get();
  if (state.open && state.page === target.page && state.row === target.row) return;
  openTarget(target);
}

if (typeof window !== 'undefined') {
  window.addEventListener('hashchange', readRoute);
  readRoute();
}
