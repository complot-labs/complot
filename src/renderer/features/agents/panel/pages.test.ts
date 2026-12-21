import { describe, expect, it } from 'vitest';
import type { BrowserTab } from '../../../../shared/browser';
import { splitMiddle } from '../../../ui/truncate';
import {
  computerCard,
  computerPage,
  hostOf,
  nameOf,
  nameTail,
  pageCards,
  sortedTabs,
  titleOf,
  usedAfter,
  usedIn,
  withoutTab,
  withTab,
} from './pages';

function tab(id: string, createdAt: number, patch: Partial<BrowserTab> = {}): BrowserTab {
  return {
    id,
    profile: 'agent:writer',
    url: 'about:blank',
    title: '',
    favicon: null,
    loading: false,
    canGoBack: false,
    canGoForward: false,
    zoom: 1,
    crashed: false,
    asleep: false,
    error: null,
    find: null,
    openerId: null,
    openedBy: 'agent',
    createdAt,
    held: false,
    request: null,
    agent: null,
    ...patch,
  };
}

const acting = { sessionKey: 'thread:1', label: 'Writer', action: 'Click', unrestricted: false };

describe('the cards of an agent’s browser', () => {
  it('a page opened gets a card, in the order the pages were opened', () => {
    let tabs = withTab([], tab('b', 20));
    tabs = withTab(tabs, tab('a', 10));
    expect(pageCards(tabs, null).map((card) => card.id)).toEqual(['a', 'b']);
    expect(sortedTabs([tab('b', 20), tab('a', 10)]).map((entry) => entry.id)).toEqual(['a', 'b']);
  });

  it('a page that navigates keeps its card, with its new host and title', () => {
    let tabs = withTab([], tab('a', 10, { url: 'https://example.com/', loading: true }));
    let [card] = pageCards(tabs, null);
    expect(card).toMatchObject({ host: 'example.com', title: null, state: 'loading' });
    tabs = withTab(
      tabs,
      tab('a', 10, { url: 'https://www.news.example.org/today?x=1', title: 'Today’s news' }),
    );
    expect(tabs).toHaveLength(1);
    [card] = pageCards(tabs, null);
    expect(card).toMatchObject({
      title: 'Today’s news',
      host: 'news.example.org',
      address: 'https://www.news.example.org/today?x=1',
      state: 'ready',
    });
  });

  it('a page with no title of its own has none: its address is not a title', () => {
    const [blank, bare] = pageCards(
      [
        tab('a', 1),
        tab('b', 2, { url: 'http://127.0.0.1:5173/', title: 'http://127.0.0.1:5173/' }),
      ],
      null,
    );
    expect(blank).toMatchObject({ title: null, host: '', address: '' });
    expect(bare).toMatchObject({ title: null, host: '127.0.0.1:5173' });
  });

  it('a page that failed is named by nothing but its title: its host in the tab is not one', () => {
    const failed = tab('c', 3, {
      url: 'http://127.0.0.1:5174/',
      title: '127.0.0.1:5174',
      error: { code: -102, description: 'ERR_CONNECTION_REFUSED', url: 'http://127.0.0.1:5174/' },
    });
    expect(titleOf(failed)).toBeNull();
    // The card and the tab over the page large read the same name.
    expect(pageCards([failed], null)[0]?.title).toBe(titleOf(failed));
    expect(titleOf(tab('d', 4, { url: 'https://example.com/', title: ' Shop ' }))).toBe('Shop');
  });

  it('a page with no title of its own is called by its site, never "Untitled page" twice', () => {
    const failed = tab('c', 3, {
      url: 'about:blank',
      error: {
        code: -102,
        description: 'ERR_CONNECTION_REFUSED',
        url: 'http://www.tide.test:5174/x',
      },
    });
    const loading = tab('e', 5, { url: 'https://ferry.test/times', title: '', loading: true });
    expect(nameOf(failed)).toBe('tide.test:5174');
    expect(nameOf(loading)).toBe('ferry.test');
    expect(nameOf(tab('d', 4, { url: 'https://example.com/', title: 'Shop' }))).toBe('Shop');
    // An empty page has no site: it is said in words where it is drawn.
    expect(nameOf(tab('f', 6))).toBeNull();
  });

  it('two pages on one site are told apart by the last part of their path', () => {
    const plan = tab('a', 1, { url: 'http://127.0.0.1:6123/plan.html' });
    const notes = tab('b', 2, { url: 'http://127.0.0.1:6123/docs/week/notes.html' });
    const root = tab('c', 3, { url: 'http://127.0.0.1:6123/' });
    const titled = tab('d', 4, { url: 'http://127.0.0.1:6123/shop.html', title: 'Garden tools' });
    const elsewhere = tab('e', 5, { url: 'https://ferry.test/times' });
    const tabs = [plan, notes, root, titled, elsewhere];
    expect(nameOf(plan, tabs)).toBe('127.0.0.1:6123/plan.html');
    // Deeper, the folders between are not written as if the page were at the top.
    expect(nameOf(notes, tabs)).toBe('127.0.0.1:6123/…/notes.html');
    expect(nameOf(root, tabs)).toBe('127.0.0.1:6123');
    expect(nameOf(titled, tabs)).toBe('Garden tools');
    // Alone on its site, the site is enough.
    expect(nameOf(elsewhere, tabs)).toBe('ferry.test');
    expect(nameOf(plan, [plan, elsewhere])).toBe('127.0.0.1:6123');
    // The card says the same as the tab.
    expect(pageCards(tabs, null).map((card) => card.name)).toEqual([
      '127.0.0.1:6123/plan.html',
      '127.0.0.1:6123/…/notes.html',
      '127.0.0.1:6123',
      'Garden tools',
      'ferry.test',
    ]);
  });

  it('a name made of an address is cut in the middle, the part that tells it apart kept', () => {
    const cut = (name: string) => splitMiddle(name, nameTail(name));
    // The last part of the path, from its slash.
    expect(cut('127.0.0.1:6123/plan.html')).toEqual(['127.0.0.1:6123', '/plan.html']);
    expect(cut('127.0.0.1:6123/…/notes.html')).toEqual(['127.0.0.1:6123/…', '/notes.html']);
    // A site alone: its port and what is just before it.
    expect(cut('127.0.0.1:6123')).toEqual(['127.0.0.', '1:6123']);
  });

  it('a card says what its page asks, in the agent’s words', () => {
    const asks = tab('a', 1, {
      url: 'https://ferry.test/times',
      request: { reason: '  Sign in to see the timetable ', at: 1 },
    });
    const [card, quiet] = pageCards([asks, tab('b', 2, { request: { reason: ' ', at: 1 } })], null);
    expect(card?.reason).toBe('Sign in to see the timetable');
    expect(quiet?.reason).toBeNull();
  });

  it('a page that closed loses its card', () => {
    const tabs = [tab('a', 1), tab('b', 2)];
    expect(withoutTab(tabs, 'a').map((entry) => entry.id)).toEqual(['b']);
    expect(withoutTab(tabs, 'z')).toBe(tabs);
  });

  it('marks the page the agent is driving, and only that one', () => {
    const cards = pageCards([tab('a', 1), tab('b', 2, { agent: acting })], 'b');
    expect(cards.map((card) => card.driven)).toEqual([false, true]);
    expect(pageCards([tab('a', 1), tab('b', 2)], null).some((card) => card.driven)).toBe(false);
    // A page the person holds is theirs: the agent waits.
    const [held] = pageCards([tab('a', 1, { agent: acting, held: true })], 'a');
    expect(held).toMatchObject({ driven: false, state: 'held' });
  });

  it('says what a page is: failed, crashed, asleep, asked for', () => {
    const error = { code: -102, description: 'ERR_CONNECTION_REFUSED', url: 'http://localhost:9/' };
    const cards = pageCards(
      [
        tab('a', 1, { error, url: 'about:blank' }),
        tab('b', 2, { crashed: true }),
        tab('c', 3, { asleep: true, url: 'https://example.com/' }),
        tab('d', 4, { request: { reason: 'Sign in', at: 5 } }),
      ],
      null,
    );
    expect(cards.map((card) => card.state)).toEqual(['failed', 'crashed', 'asleep', 'asks']);
    // A page that failed is named by the address it could not open.
    expect(cards[0]).toMatchObject({ host: 'localhost:9', address: 'http://localhost:9/', error });
  });

  it('host of an address', () => {
    expect(hostOf('https://www.example.com/a')).toBe('example.com');
    expect(hostOf('http://localhost:3000/x')).toBe('localhost:3000');
    expect(hostOf('about:blank')).toBe('');
    expect(hostOf('not a url')).toBe('not a url');
  });
});

describe('the agent’s computer, one card however many pages are open', () => {
  const five = [tab('a', 1), tab('b', 2), tab('c', 3), tab('d', 4), tab('e', 5)];
  const shown = (
    tabs: readonly BrowserTab[],
    actingId: string | null = null,
    lastUsed: string | null = null,
  ): string | null => computerPage(tabs, actingId, lastUsed)?.id ?? null;

  it('has no card with no page open', () => {
    expect(computerPage([], null, null)).toBeNull();
    expect(computerCard([], null, null)).toBeNull();
  });

  it('shows the newest page when nothing else says which, and counts the rest', () => {
    expect(shown(five)).toBe('e');
    expect(computerCard(five, null, null)).toMatchObject({ page: { id: 'e' }, more: 4 });
    expect(computerCard([tab('a', 1)], null, null)?.more).toBe(0);
  });

  it('follows the agent to the page it acts on', () => {
    const tabs = five.map((entry) => (entry.id === 'b' ? { ...entry, agent: acting } : entry));
    expect(shown(tabs, 'b')).toBe('b');
    expect(computerCard(tabs, 'b', null)?.page).toMatchObject({ id: 'b', driven: true });
    // Between two actions the page of its turn is still the one shown.
    expect(shown(five, 'c')).toBe('c');
  });

  it('stays on the page the agent used last once its turn is over', () => {
    expect(shown(five, null, 'b')).toBe('b');
    // One that closed is forgotten: the newest again.
    expect(shown(five, null, 'z')).toBe('e');
  });

  it('a page is used when the agent acts on it or opens it, not when a page or the person does', () => {
    const known = five.slice(0, 4);
    expect(usedAfter('a', known, { ...five[1], agent: acting } as BrowserTab)).toBe('b');
    expect(usedAfter('a', known, tab('f', 6, { openedBy: 'agent' }))).toBe('f');
    expect(usedAfter('a', known, tab('f', 6, { openedBy: 'page' }))).toBe('a');
    expect(usedAfter('a', known, tab('f', 6, { openedBy: 'person' }))).toBe('a');
    // A page it opened earlier that only changes (a title, a load) is not used again.
    expect(usedAfter('a', known, tab('c', 3, { openedBy: 'agent', title: 'New' }))).toBe('a');
  });

  it('a page still marked from an action that is over does not take the card back', () => {
    const marked = { ...five[1], agent: acting } as BrowserTab;
    const known = [five[0] as BrowserTab, marked, ...five.slice(2, 4)];
    // The action ends (its marker fades a moment later): not a new use.
    const done = { ...marked, agent: { ...acting, action: null } } as BrowserTab;
    expect(usedAfter('f', known, done)).toBe('f');
    // Something else changes on it meanwhile (a title, a load, handed back): not a use either.
    expect(usedAfter('f', known, { ...marked, title: 'Later' } as BrowserTab)).toBe('f');
    // Another action on it is.
    const next = { ...marked, agent: { ...acting, action: 'Reading the page' } } as BrowserTab;
    expect(usedAfter('f', known, next)).toBe('b');
    // Asking the person to take a page over is using it.
    const asks = { ...five[3], request: { reason: 'Sign in', at: 1 } } as BrowserTab;
    expect(usedAfter('f', known, asks)).toBe('d');
    expect(usedAfter('f', [...known.slice(0, 3), asks], { ...asks, title: 'Later' })).toBe('f');
    // A marker that starts with no action yet (the agent switched to the page) is.
    const switched = { ...five[2], agent: { ...acting, action: null } } as BrowserTab;
    expect(usedAfter('f', known, switched)).toBe('c');
  });

  it('read all at once: the page it acts on, else the one kept, else the last it opened', () => {
    const opened = [
      tab('a', 1, { openedBy: 'agent' }),
      tab('b', 2, { openedBy: 'agent' }),
      tab('c', 3, { openedBy: 'page' }),
    ];
    expect(usedIn(opened, null)).toBe('b');
    expect(usedIn(opened, 'a')).toBe('a');
    expect(usedIn(opened, 'gone')).toBe('b');
    expect(
      usedIn([...opened.slice(0, 2), { ...opened[2], agent: acting } as BrowserTab], 'a'),
    ).toBe('c');
    expect(usedIn([tab('p', 1, { openedBy: 'person' })], null)).toBeNull();
    // The mark of an action already over, still fading: the page kept wins; with none kept, it.
    const fading = { ...opened[2], agent: { ...acting, action: null } } as BrowserTab;
    expect(usedIn([...opened.slice(0, 2), fading], 'a')).toBe('a');
    expect(usedIn([...opened.slice(0, 2), fading], null)).toBe('c');
  });

  it('read after a quit: the page that was in front, not the last it opened', () => {
    const kept = [
      tab('a', 1, { openedBy: 'agent', asleep: true, front: true }),
      tab('b', 2, { openedBy: 'agent', asleep: true }),
    ];
    expect(usedIn(kept, null)).toBe('a');
    expect(computerCard(kept, null, usedIn(kept, null))?.page.id).toBe('a');
  });

  it('shows a page that asks the person first, then one the person holds', () => {
    const asks = five.map((entry) =>
      entry.id === 'a' ? { ...entry, request: { reason: 'Sign in', at: 1 } } : entry,
    );
    expect(shown(asks, 'b', 'c')).toBe('a');
    expect(computerCard(asks, 'b', 'c')?.page.state).toBe('asks');
    const held = five.map((entry) => (entry.id === 'd' ? { ...entry, held: true } : entry));
    expect(shown(held, null, 'b')).toBe('d');
    // The agent acting on another page leads: the card follows the agent.
    expect(shown(held, 'b')).toBe('b');
    expect(computerCard(held, null, null)?.page.state).toBe('held');
  });

  it('says a page that failed, and a page that loads', () => {
    const error = { code: -102, description: 'ERR_CONNECTION_REFUSED', url: 'http://localhost:9/' };
    expect(computerCard([tab('a', 1, { error })], null, null)?.page.state).toBe('failed');
    const loading = computerCard([tab('a', 1, { loading: true })], null, null);
    expect(loading).toMatchObject({ loading: true, page: { state: 'loading' } });
  });
});

describe('a watch’s own page on the agent’s computer', () => {
  const watched = tab('w', 9, { openedBy: 'watch', title: 'Live score' });

  it('is said as watched, not among its pages, and not shown while the agent has one', () => {
    const card = computerCard([tab('a', 1, { title: 'Board' }), watched], null, null);
    expect(card).toMatchObject({ page: { id: 'a', watched: false }, more: 0, watching: 1 });
    expect(computerCard([tab('a', 1), tab('b', 2), watched], null, null)).toMatchObject({
      more: 1,
      watching: 1,
    });
    // Newer than the agent's own page, it still does not lead.
    expect(computerPage([tab('a', 1), watched, tab('b', 3)], null, null)?.id).toBe('b');
  });

  it('is shown, said as watched, when it is the only page open', () => {
    expect(computerCard([watched], null, null)).toMatchObject({
      page: { id: 'w', watched: true },
      more: 0,
      watching: 0,
    });
  });
});
