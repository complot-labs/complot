/**
 * The pages of an agent's browser as the Browser tab shows them: one card per
 * page, oldest first, kept current by the host's tab events. Pure: the store
 * that applies the events and the cards that draw them both read from here.
 */
import type { BrowserTab, LoadError } from '../../../../shared/browser';

const byAge = (a: BrowserTab, b: BrowserTab): number => a.createdAt - b.createdAt;

/** The list after a page opened or changed (navigated, titled, loaded, asleep). */
export function withTab(tabs: readonly BrowserTab[], tab: BrowserTab): readonly BrowserTab[] {
  const known = tabs.some((entry) => entry.id === tab.id);
  return known
    ? tabs.map((entry) => (entry.id === tab.id ? tab : entry))
    : [...tabs, tab].sort(byAge);
}

/** The list after a page closed. */
export function withoutTab(tabs: readonly BrowserTab[], tabId: string): readonly BrowserTab[] {
  return tabs.some((entry) => entry.id === tabId)
    ? tabs.filter((entry) => entry.id !== tabId)
    : tabs;
}

/** The pages as the host listed them, oldest first. */
export function sortedTabs(tabs: readonly BrowserTab[]): readonly BrowserTab[] {
  return [...tabs].sort(byAge);
}

/** `example.com` of an address; the address itself when it has no host (`about:blank` gives ''). */
export function hostOf(url: string): string {
  if (url === '' || url === 'about:blank') return '';
  try {
    const parsed = new URL(url);
    if (parsed.host !== '') return parsed.host.replace(/^www\./, '');
    return url;
  } catch {
    return url;
  }
}

/** What a page is, as its card says it. */
export type PageState =
  /** The person holds it. */
  | 'held'
  /** The agent asked the person to take it. */
  | 'asks'
  | 'crashed'
  | 'failed'
  | 'asleep'
  | 'loading'
  | 'ready';

export interface PageCard {
  readonly id: string;
  /** The page's own title; `null` when it has none. */
  readonly title: string | null;
  /** Where it is: `example.com`; '' for an empty page. */
  readonly host: string;
  /** The whole address, for the page opened large. */
  readonly address: string;
  /** The agent acts on it now: the one page it is driving. */
  readonly driven: boolean;
  readonly state: PageState;
  /** Why it could not be opened, when it failed. */
  readonly error: LoadError | null;
}

function stateOf(tab: BrowserTab): PageState {
  if (tab.held) return 'held';
  if (tab.request !== null) return 'asks';
  if (tab.crashed) return 'crashed';
  if (tab.error !== null && !tab.loading) return 'failed';
  if (tab.asleep) return 'asleep';
  return tab.loading ? 'loading' : 'ready';
}

/** One card per page, in the order the pages were opened. */
export function pageCards(tabs: readonly BrowserTab[]): readonly PageCard[] {
  return tabs.map((tab) => {
    const title = tab.title.trim();
    const address = tab.error !== null && tab.url === 'about:blank' ? tab.error.url : tab.url;
    return {
      id: tab.id,
      // A page that has not said its title yet shows its address in the tab: that is not a title.
      title: title === '' || title === address || title === tab.url ? null : title,
      host: hostOf(address),
      address: address === 'about:blank' ? '' : address,
      driven: tab.agent !== null && !tab.held,
      state: stateOf(tab),
      error: tab.error,
    };
  });
}

/**
 * The page the Browser tab shows large, if any: the one the person holds
 * (nothing else can be shown while they do), else the one the agent asks
 * them to take, unless they went back to the cards since it asked, else the
 * one they opened, while it is open.
 */
export function pageInFront(
  tabs: readonly BrowserTab[],
  opened: string | null,
  /** The moment of the request the person went back from, if any. */
  leftRequestAt: number | null,
): BrowserTab | null {
  const held = tabs.find((tab) => tab.held);
  if (held !== undefined) return held;
  const asks = tabs.find((tab) => tab.request !== null && tab.request.at !== leftRequestAt);
  if (asks !== undefined) return asks;
  return tabs.find((tab) => tab.id === opened) ?? null;
}
