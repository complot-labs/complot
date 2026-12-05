import { normalizeAddress } from '../../../../shared/browser';
import type { DockTab } from '../../../../shared/dock';
import { readState, sameAddress } from './address';

/** Which tab answers a request: one that is open, or what a new one starts with. */
export type Routed =
  | { readonly tabId: string }
  | { readonly state: Readonly<Record<string, unknown>> };

/**
 * Picks the browser tab for a request.
 *
 * With an address: the tab already showing it; else the browser tab in front
 * when it is empty; else a new tab that starts with the address. Without one:
 * the browser tab in front, or a new empty tab when the thread has none.
 *
 * `tabs` are the thread's browser tabs in strip order, `frontId` the tab in
 * front of the panel (of any kind), and `liveUrl` the address an engine tab
 * shows right now (null when it is not loaded).
 */
export function routeBrowser(
  url: string | null,
  tabs: readonly DockTab[],
  frontId: string | null,
  liveUrl: (engineTabId: string) => string | null,
): Routed {
  const front = tabs.find((tab) => tab.id === frontId) ?? tabs[0];
  const addressOf = (tab: DockTab): string => {
    const state = readState(tab.state);
    const live = state.tabId === null ? null : liveUrl(state.tabId);
    const address = live !== null && live !== '' ? live : (state.url ?? '');
    return address === 'about:blank' ? '' : address;
  };
  const wanted = url === null ? '' : url.trim();
  if (wanted === '') return front === undefined ? { state: {} } : { tabId: front.id };

  const showing = (tab: DockTab): boolean => sameAddress(addressOf(tab), wanted);
  if (front !== undefined && showing(front)) return { tabId: front.id };
  const other = tabs.find(showing);
  if (other !== undefined) return { tabId: other.id };
  if (front !== undefined && addressOf(front) === '') return { tabId: front.id };
  // Words that are not an address start an empty tab: its body searches for them, and it never
  // remembers them as if they were a page.
  const address = normalizeAddress(wanted);
  return { state: address === null ? {} : { url: address } };
}

/** The address a `browser` request carries, if any. */
export function requestUrl(request: { readonly [detail: string]: unknown }): string | null {
  const url = request.url;
  return typeof url === 'string' && url.trim() !== '' ? url.trim() : null;
}
