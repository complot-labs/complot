import { describe, expect, it } from 'vitest';
import type { BrowserTab } from '../../../../shared/browser';
import { hostOf, pageCards, pageInFront, sortedTabs, withoutTab, withTab } from './pages';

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
    expect(pageCards(tabs).map((card) => card.id)).toEqual(['a', 'b']);
    expect(sortedTabs([tab('b', 20), tab('a', 10)]).map((entry) => entry.id)).toEqual(['a', 'b']);
  });

  it('a page that navigates keeps its card, with its new host and title', () => {
    let tabs = withTab([], tab('a', 10, { url: 'https://example.com/', loading: true }));
    let [card] = pageCards(tabs);
    expect(card).toMatchObject({ host: 'example.com', title: null, state: 'loading' });
    tabs = withTab(
      tabs,
      tab('a', 10, { url: 'https://www.news.example.org/today?x=1', title: 'Today’s news' }),
    );
    expect(tabs).toHaveLength(1);
    [card] = pageCards(tabs);
    expect(card).toMatchObject({
      title: 'Today’s news',
      host: 'news.example.org',
      address: 'https://www.news.example.org/today?x=1',
      state: 'ready',
    });
  });

  it('a page with no title of its own has none: its address is not a title', () => {
    const [blank, bare] = pageCards([
      tab('a', 1),
      tab('b', 2, { url: 'http://127.0.0.1:5173/', title: 'http://127.0.0.1:5173/' }),
    ]);
    expect(blank).toMatchObject({ title: null, host: '', address: '' });
    expect(bare).toMatchObject({ title: null, host: '127.0.0.1:5173' });
  });

  it('a page that closed loses its card', () => {
    const tabs = [tab('a', 1), tab('b', 2)];
    expect(withoutTab(tabs, 'a').map((entry) => entry.id)).toEqual(['b']);
    expect(withoutTab(tabs, 'z')).toBe(tabs);
  });

  it('marks the page the agent is driving, and only that one', () => {
    const cards = pageCards([tab('a', 1), tab('b', 2, { agent: acting })]);
    expect(cards.map((card) => card.driven)).toEqual([false, true]);
    // A page the person holds is theirs: the agent waits.
    const [held] = pageCards([tab('a', 1, { agent: acting, held: true })]);
    expect(held).toMatchObject({ driven: false, state: 'held' });
  });

  it('says what a page is: failed, crashed, asleep, asked for', () => {
    const error = { code: -102, description: 'ERR_CONNECTION_REFUSED', url: 'http://localhost:9/' };
    const cards = pageCards([
      tab('a', 1, { error, url: 'about:blank' }),
      tab('b', 2, { crashed: true }),
      tab('c', 3, { asleep: true, url: 'https://example.com/' }),
      tab('d', 4, { request: { reason: 'Sign in', at: 5 } }),
    ]);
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

describe('the page shown large', () => {
  const asked = tab('b', 2, { request: { reason: 'Sign in', at: 50 } });

  it('is none until a card is opened, then that page while it is open', () => {
    const tabs = [tab('a', 1), tab('c', 3)];
    expect(pageInFront(tabs, null, null)).toBeNull();
    expect(pageInFront(tabs, 'c', null)?.id).toBe('c');
    expect(pageInFront(withoutTab(tabs, 'c'), 'c', null)).toBeNull();
  });

  it('is the page the agent asks the person to take, until they go back from it', () => {
    const tabs = [tab('a', 1), asked];
    expect(pageInFront(tabs, 'a', null)?.id).toBe('b');
    expect(pageInFront(tabs, 'a', 50)?.id).toBe('a');
    // A new request brings it to the front again.
    const again = withTab(tabs, { ...asked, request: { reason: 'Again', at: 90 } });
    expect(pageInFront(again, 'a', 50)?.id).toBe('b');
  });

  it('is always the page the person holds', () => {
    const tabs = [tab('a', 1, { held: true }), asked];
    expect(pageInFront(tabs, 'b', 50)?.id).toBe('a');
  });
});
