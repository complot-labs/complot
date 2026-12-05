import { useEffect } from 'react';
import type { BrowserTab } from '../../../../shared/browser';
import { host } from '../../../lib/host';
import { createStore, useStore } from '../../../lib/store';

/**
 * The pages of the person's browser as the host reports them, kept current by
 * its events. Light on purpose: the tab strip names a browser tab from here
 * whether its body is mounted or not. An entry is `null` once the engine tab
 * is known to be gone (closed, or the app restarted since it was remembered).
 */
const pages = createStore<ReadonlyMap<string, BrowserTab | null>>(new Map());
const asked = new Set<string>();
let wired = false;

function put(tabId: string, page: BrowserTab | null): void {
  pages.set((previous) =>
    previous.get(tabId) === page && previous.has(tabId)
      ? previous
      : new Map(previous).set(tabId, page),
  );
}

/** Follows the host's events, from the first time anything asks about a page. */
function wire(): void {
  if (wired) return;
  wired = true;
  host.on('browser.tabChanged', (page) => {
    if (page.profile === 'person') put(page.id, page);
  });
  host.on('browser.tabClosed', ({ tabId }) => {
    if (pages.get().has(tabId) || asked.has(tabId)) put(tabId, null);
  });
}

function ask(tabId: string): void {
  if (asked.has(tabId) || pages.get().has(tabId)) return;
  asked.add(tabId);
  void host
    .call('browser.tab', { tabId })
    .then((page) => {
      // An event that arrived meanwhile is newer than this answer.
      if (!pages.get().has(tabId)) put(tabId, page);
    })
    .catch(() => {
      // No answer: treated as not loaded, so the tab offers to load its page again.
      if (!pages.get().has(tabId)) put(tabId, null);
    });
}

/** A page the caller just opened: known at once, without waiting for the event. */
export function putPage(page: BrowserTab): void {
  wire();
  put(page.id, page);
}

/** The page of an engine tab right now: undefined when never asked, null when gone. */
export function getPage(tabId: string): BrowserTab | null | undefined {
  return pages.get().get(tabId);
}

/** The address an engine tab shows right now; null when it is not loaded. */
export function liveUrl(tabId: string): string | null {
  return pages.get().get(tabId)?.url ?? null;
}

/** Lets go of a closed tab's entry. */
export function forgetPage(tabId: string): void {
  asked.delete(tabId);
  pages.set((previous) => {
    if (!previous.has(tabId)) return previous;
    const next = new Map(previous);
    next.delete(tabId);
    return next;
  });
}

/**
 * The page of an engine tab, kept current: `undefined` while the host is
 * being asked, `null` when there is none (no id, or the tab is gone).
 */
export function usePage(tabId: string | null): BrowserTab | null | undefined {
  wire();
  const all = useStore(pages);
  useEffect(() => {
    if (tabId !== null) ask(tabId);
  }, [tabId]);
  return tabId === null ? null : all.get(tabId);
}
