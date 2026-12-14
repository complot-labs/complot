/**
 * Where Settings › Apps stands: the search, the part shown (everything, one
 * group, or the form for any server), and the page open over it: a listed
 * service's entry, or an app the person added. A page replaces the list in
 * the same pane; its way back returns to the list as it was.
 */
import type { AppKind } from '../../../../shared/app-catalog';
import { createStore } from '../../../lib/store';

export type AppsOpen = { readonly entry: string } | { readonly app: string };

export interface AppsView {
  readonly query: string;
  /** `all`, one group's every service, or the form for any server. */
  readonly show: 'all' | 'custom' | AppKind;
  /** A page open over the list, or none. */
  readonly open: AppsOpen | null;
}

export const appsView = createStore<AppsView>({ query: '', show: 'all', open: null });

/** Opens a listed service's page. */
export function openEntry(id: string): void {
  appsView.set((before) => ({ ...before, open: { entry: id } }));
}

/** Opens the page of an app the person added by its address. */
export function openAddedApp(id: string): void {
  appsView.set((before) => ({ ...before, open: { app: id } }));
}

/** Back from a page to the list it was opened from. */
export function closePage(): void {
  appsView.set((before) => ({ ...before, open: null }));
}
