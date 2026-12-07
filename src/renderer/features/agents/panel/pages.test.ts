import { describe, expect, it } from 'vitest';
import type { BrowserTab } from '../../../../shared/browser';
import { hostOf, pageCards, sortedTabs, titleOf, withoutTab, withTab } from './pages';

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
