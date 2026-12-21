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

/**
 * A page's own title, or `null` when it has none: one name wherever the page is
 * shown (its card, its tab over the page large). A page that has not said its
 * title yet, or failed, shows its address in the tab: that is not a title.
 */
export function titleOf(tab: BrowserTab): string | null {
  const title = tab.title.trim();
  const address = addressOf(tab);
  return title === '' || title === address || title === tab.url || title === hostOf(address)
    ? null
    : title;
}

/** The last part of an address's path (`notes.html` of `/docs/notes.html`); '' at a site's root. */
function lastPartOf(url: string): string {
  try {
    const parts = new URL(url).pathname.split('/').filter((part) => part !== '');
    const last = parts.at(-1) ?? '';
    return parts.length > 1 ? `…/${decodeURIComponent(last)}` : decodeURIComponent(last);
  } catch {
    return '';
  }
}

/**
 * What a page is called on its card and on its tab: its own title; else its site, and the last
 * part of its path too when another of the pages is on the same site (`127.0.0.1:6123/notes.html`
 * beside `127.0.0.1:6123/plan.html`), so two pages never read alike; `null` for an empty page.
 */
export function nameOf(tab: BrowserTab, tabs: readonly BrowserTab[] = []): string | null {
  const title = titleOf(tab);
  if (title !== null) return title;
  const address = addressOf(tab);
  const host = hostOf(address);
  if (host === '') return null;
  const shared = tabs.some((other) => other.id !== tab.id && hostOf(addressOf(other)) === host);
  const last = shared ? lastPartOf(address) : '';
  return last === '' ? host : `${host}/${last}`;
}

/**
 * How much of a page's name a cut keeps at its end (`MiddleTruncate`'s `keep`): the part that
 * tells it from a page on the same site, after the last `/`, or the port and what is just before
 * it. A title is cut at its end instead: this is for a name made of an address.
 */
export function nameTail(name: string): number {
  const slash = name.lastIndexOf('/');
  return slash > 0 ? Math.ceil((name.length - slash) / 2) : 6;
}

/** Where the page is, or where it tried to go when it failed before it got there. */
function addressOf(tab: BrowserTab): string {
  return tab.error !== null && tab.url === 'about:blank' ? tab.error.url : tab.url;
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
  /** What it is called, the same as on its tab (`nameOf`); `null` for an empty page. */
  readonly name: string | null;
  /** What the agent asks of the person on it, in its words; `null` when it asks nothing. */
  readonly reason: string | null;
  /** Where it is: `example.com`; '' for an empty page. */
  readonly host: string;
  /** The whole address, for the page opened large. */
  readonly address: string;
  /** The page the agent acts on in its turn: the one page it is driving. */
  readonly driven: boolean;
  readonly state: PageState;
  /** Why it could not be opened, when it failed. */
  readonly error: LoadError | null;
  /** A watch keeps it open to look at it: the agent did not leave it there. */
  readonly watched: boolean;
}

function stateOf(tab: BrowserTab): PageState {
  if (tab.held) return 'held';
  if (tab.request !== null) return 'asks';
  if (tab.crashed) return 'crashed';
  if (tab.error !== null && !tab.loading) return 'failed';
  if (tab.asleep) return 'asleep';
  return tab.loading ? 'loading' : 'ready';
}

/**
 * One card per page, in the order the pages were opened. `acting` is the page
 * the agent acts on in its turn (see `actingPage`).
 */
export function pageCards(tabs: readonly BrowserTab[], acting: string | null): readonly PageCard[] {
  return tabs.map((tab) => {
    const address = addressOf(tab);
    const reason = tab.request?.reason.trim() ?? '';
    return {
      id: tab.id,
      title: titleOf(tab),
      name: nameOf(tab, tabs),
      reason: reason === '' ? null : reason,
      host: hostOf(address),
      address: address === 'about:blank' ? '' : address,
      // The page it acts on in its turn: a page it used earlier and still holds is not marked.
      driven: tab.id === acting && !tab.held,
      state: stateOf(tab),
      error: tab.error,
      watched: tab.openedBy === 'watch',
    };
  });
}

/**
 * The page the agent used last, once one page changed: the one an action of
 * the agent starts on, one it asks the person to take over, or one it just
 * opened. A page another page opened, or the person, is not one the agent
 * used; nor is a page that only changes while the mark of an action already
 * over is still on it (the mark fades a moment after the action, and the
 * agent may have moved on meanwhile).
 */
export function usedAfter(
  lastUsed: string | null,
  known: readonly BrowserTab[],
  tab: BrowserTab,
): string | null {
  const before = known.find((entry) => entry.id === tab.id);
  if (before === undefined)
    return tab.agent != null || tab.openedBy === 'agent' ? tab.id : lastUsed;
  // Asking the person to take the page over is using it.
  if (tab.request != null && before.request == null) return tab.id;
  const agent = tab.agent;
  if (agent == null) return lastUsed;
  const starts =
    before.agent == null || (agent.action !== null && agent.action !== before.agent.action);
  return starts ? tab.id : lastUsed;
}

/**
 * The page the agent used last among pages read all at once (oldest first): one
 * an action runs on now; else the one kept from before, still open; else one
 * still marked from an action just over; else the page in front of its browser
 * (the host's word, kept across a quit); else the last the agent opened.
 */
export function usedIn(tabs: readonly BrowserTab[], kept: string | null): string | null {
  return (
    tabs.find((tab) => tab.agent != null && tab.agent.action !== null)?.id ??
    (tabs.some((tab) => tab.id === kept) ? kept : null) ??
    tabs.find((tab) => tab.agent != null)?.id ??
    tabs.find((tab) => tab.front === true)?.id ??
    tabs.findLast((tab) => tab.openedBy === 'agent')?.id ??
    null
  );
}

/**
 * The page the agent's computer shows on its one card: the page that asks the
 * person for something; else the one the agent acts on in its turn; else the
 * one the person holds; else the one the agent used last (`lastUsed`); else
 * the newest. A watch's own page is counted, not shown, while any other page
 * is open. `null` with no page open.
 */
export function computerPage(
  tabs: readonly BrowserTab[],
  acting: string | null,
  lastUsed: string | null,
): BrowserTab | null {
  return (
    tabs.find((tab) => tab.request !== null && !tab.held) ??
    (acting === null ? undefined : tabs.find((tab) => tab.id === acting)) ??
    tabs.find((tab) => tab.held) ??
    (lastUsed === null ? undefined : tabs.find((tab) => tab.id === lastUsed)) ??
    tabs.findLast((tab) => tab.openedBy !== 'watch') ??
    tabs.at(-1) ??
    null
  );
}

/** The agent's computer as its one card says it: the page it shows, and how many more are open. */
export interface ComputerCard {
  readonly page: PageCard;
  /** The agent's own pages open besides the one shown. */
  readonly more: number;
  /** Pages its watches keep open besides the one shown: said as watched, not as its pages. */
  readonly watching: number;
  readonly favicon: string | null;
  readonly loading: boolean;
}

export function computerCard(
  tabs: readonly BrowserTab[],
  acting: string | null,
  lastUsed: string | null,
): ComputerCard | null {
  const shown = computerPage(tabs, acting, lastUsed);
  if (shown === null) return null;
  const [page] = pageCards([shown], acting);
  if (page === undefined) return null;
  return {
    page,
    more: tabs.filter((tab) => tab.id !== shown.id && tab.openedBy !== 'watch').length,
    watching: tabs.filter((tab) => tab.id !== shown.id && tab.openedBy === 'watch').length,
    favicon: shown.favicon,
    loading: shown.loading && page.state === 'loading',
  };
}
