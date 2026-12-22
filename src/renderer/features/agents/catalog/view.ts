/**
 * Where Settings › Apps stands: the search, the part shown (everything, one
 * group, or the form for any server), and the page open over it: a listed
 * service's entry, an app the person added, or a connector found in the public
 * registry. A page replaces the list in the same pane; its way back returns to
 * the list as it was.
 */
import type { FoundConnector } from '../../../../shared/agents';
import type { AppKind } from '../../../../shared/app-catalog';
import { createStore } from '../../../lib/store';

export type AppsOpen =
  | { readonly entry: string }
  | { readonly app: string }
  | { readonly found: FoundConnector };

export interface AppsView {
  readonly query: string;
  /** `all`, one group's every service, or the form for any server. */
  readonly show: 'all' | 'custom' | AppKind;
  /** A page open over the list, or none. */
  readonly open: AppsOpen | null;
  /**
   * The person asked for the public registry: searches go there too until they
   * leave the page. Off, nothing typed here leaves this computer.
   */
  readonly registry: boolean;
}

export const appsView = createStore<AppsView>({
  query: '',
  show: 'all',
  open: null,
  registry: false,
});

/** Opens a listed service's page. */
export function openEntry(id: string): void {
  appsView.set((before) => ({ ...before, open: { entry: id } }));
}

/** Opens the page of an app the person added by its address. */
export function openAddedApp(id: string): void {
  appsView.set((before) => ({ ...before, open: { app: id } }));
}

/** Opens a connector of the public registry, before it is connected. */
export function openFound(found: FoundConnector): void {
  appsView.set((before) => ({ ...before, open: { found } }));
}

/** Leaves the page as it was found: its list, and nothing sent to the registry. */
export function leavePage(): void {
  appsView.set((before) => ({ ...before, open: null, registry: false }));
}

/** Back from a page to the list it was opened from. */
export function closePage(): void {
  appsView.set((before) => ({ ...before, open: null }));
}
