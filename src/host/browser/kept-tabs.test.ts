/**
 * An agent's browser kept across a quit: written as it changes (never at quit only), brought
 * back asleep in its order with the page in front where it was, nothing loaded at launch; an
 * address with a one-time secret comes back at its site's plain address; a removed agent's tabs
 * and a blocked site's pages never come back.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { BrowserTab, EngineTab, KeptTab, ProfileId } from '../../shared/browser';
import { type Database, openDatabase } from '../kernel/database';
import { runMigrations } from '../kernel/migrations';
import { BrowserCore } from './core';
import type { EngineClient } from './engine-link';
import { KeptTabs, keptAddress, keptHistory, oneTimeStep } from './kept-tabs';
import { browserMigrations, SiteRules } from './sites';

const silent = {
  child: () => silent,
  debug() {},
  info() {},
  warn() {},
  error() {},
} as never;
const AGENT: ProfileId = 'agent:scout';
const open: Database[] = [];

afterEach(() => {
  for (const db of open.splice(0)) db.close();
});

function database(): Database {
  const db = openDatabase(':memory:');
  open.push(db);
  runMigrations(db, [{ domain: 'browser', migrations: browserMigrations }], silent);
  return db;
}

const settle = (ms = 30): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** A page of the engine: what it shows and its history. */
interface Page {
  id: string;
  profile: ProfileId;
  createdAt: number;
  openedBy: 'person' | 'agent' | 'page';
  entries: { url: string; title: string }[];
  index: number;
  asleep: boolean;
}

function snapshot(page: Page): EngineTab {
  const shown = page.entries[page.index] ?? { url: 'about:blank', title: '' };
  return {
    id: page.id,
    profile: page.profile,
    url: shown.url,
    title: shown.title,
    favicon: null,
    loading: false,
    canGoBack: page.index > 0,
    canGoForward: page.index < page.entries.length - 1,
    zoom: 1,
    crashed: false,
    asleep: page.asleep,
    error: null,
    find: null,
    openerId: null,
    openedBy: page.openedBy,
    createdAt: page.createdAt,
  };
}

/** The engine in main, in memory: its pages, the calls it got, and its events. */
function engine(live: Page[] = []) {
  const pages = new Map(live.map((page) => [page.id, page]));
  const calls: { method: string; params: unknown }[] = [];
  const handlers = new Map<string, (payload: unknown) => void>();
  let status: ((status: string) => void) | null = null;
  const client = {
    on: (topic: string, handler: (payload: unknown) => void) => {
      handlers.set(topic, handler);
      return () => undefined;
    },
    onStatus: (listener: (status: string) => void) => {
      status = listener;
      return () => undefined;
    },
    call: async (method: string, params?: unknown) => {
      calls.push({ method, params });
      switch (method) {
        case 'engine.tabs':
          return [...pages.values()].map(snapshot);
        case 'engine.rules':
          return undefined;
        case 'engine.restore':
          return (params as { tabs: KeptTab[] }).tabs.map((tab) => {
            const page: Page = { ...tab, entries: [...tab.entries], asleep: true };
            pages.set(page.id, page);
            return snapshot(page);
          });
        case 'engine.kept':
          return (params as { tabIds: string[] }).tabIds.flatMap((id) => {
            const page = pages.get(id);
            if (page === undefined) return [];
            const shown = page.entries[page.index];
            return [
              {
                id,
                profile: page.profile,
                openedBy: page.openedBy,
                openerId: null,
                createdAt: page.createdAt,
                title: shown?.title ?? '',
                favicon: null,
                entries: page.entries,
                index: page.index,
                front: false,
              } satisfies KeptTab,
            ];
          });
        default:
          throw new Error(`nothing loads at launch: ${method}`);
      }
    },
  };
  return {
    client: client as unknown as EngineClient,
    calls,
    pages,
    connect: () => status?.('connected'),
    /** A page changed in main (a navigation, a title). */
    changed: (page: Page) => {
      pages.set(page.id, page);
      handlers.get('engine.tab')?.(snapshot(page));
    },
    closed: (id: string) => {
      const page = pages.get(id);
      pages.delete(id);
      if (page !== undefined) handlers.get('engine.closed')?.({ tabId: id, profile: page.profile });
    },
  };
}

/** The browser as the domain wires it: the core, the store of kept tabs, and site rules. */
function browser(db: Database, live: Page[] = []) {
  const fake = engine(live);
  const sites = new SiteRules(db);
  let core: BrowserCore | null = null;
  const kept = new KeptTabs({
    db,
    log: silent,
    read: (tabIds) => (core as BrowserCore).call('kept', { tabIds }),
    front: (profile) => (core as BrowserCore).front(profile),
    open: (tabId) => (core as BrowserCore).engineTab(tabId) !== null,
    blocked: (profile, origin) => sites.rule(profile, origin) === 'deny',
    allowed: (profile, origin) => sites.rule(profile, origin) === 'allow',
    delayMs: 1,
  });
  core = new BrowserCore({
    engine: fake.client,
    sites,
    log: silent,
    kept: { toRestore: (ids) => kept.toRestore(ids), started: () => kept.start() },
    emit: (event, payload) => {
      if (event === 'tabChanged') {
        const tab = payload as BrowserTab;
        kept.observe(tab.id, tab.profile, tab);
      } else if (event === 'tabClosed') {
        const { tabId, profile } = payload as { tabId: string; profile: ProfileId };
        kept.observe(tabId, profile, null);
      }
    },
  });
  return { core, kept, sites, ...fake };
}

interface KeptRow {
  tab_id: string;
  title: string;
  entries: string;
  entry_index: number;
  front: number;
}

const rows = (db: Database): KeptRow[] =>
  db
    .prepare(
      'SELECT tab_id, title, entries, entry_index, front FROM browser_kept_tabs ORDER BY created_at',
    )
    .all() as unknown as KeptRow[];

const page = (id: string, createdAt: number, ...urls: string[]): Page => ({
  id,
  profile: AGENT,
  createdAt,
  openedBy: 'agent',
  entries: urls.map((url) => ({ url, title: `Title of ${url}` })),
  index: urls.length - 1,
  asleep: false,
});

describe('one-time steps', () => {
  it('are addresses with a secret, or the steps of a sign-in or a payment', () => {
    for (const url of [
      'https://app.example/callback?code=4/0Ab&state=xyz',
      'https://app.example/#access_token=ya29.a0&token_type=Bearer',
      'https://app.example/#/done?id_token=abc',
      'https://files.example/report.pdf?X-Amz-Signature=deadbeef&X-Amz-Expires=300',
      'https://app.example/reset?reset_token=t0k3n',
      'https://app.example/verify?login_code=123456',
      'https://app.example/welcome?next=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2ln',
      'https://user:secret@app.example/',
      'https://shop.example/checkout/step-2',
      'https://login.example/oauth2/authorize?client_id=1',
    ]) {
      expect(oneTimeStep(url), url).toBe(true);
    }
    for (const url of [
      'https://mail.example/mail/u/0/#inbox',
      'https://search.example/search?q=weather&authuser=0',
      'https://shop.example/products/42?color=red',
      'https://news.example/paypal-story',
    ]) {
      expect(oneTimeStep(url), url).toBe(false);
    }
  });

  it('come back at their site’s plain address; other pages at their own', () => {
    expect(keptAddress('https://app.example/callback?code=4/0Ab&state=xyz')).toBe(
      'https://app.example/',
    );
    expect(keptAddress('https://news.example/a?page=2#top')).toBe(
      'https://news.example/a?page=2#top',
    );
    expect(keptAddress('file:///C:/secret.txt')).toBeNull();
  });

  it('are left out of back and forward, and the page shown is cut to its site', () => {
    const history = keptHistory(
      [
        { url: 'https://app.example/', title: 'App' },
        { url: 'https://login.example/oauth2/authorize?client_id=1', title: 'Sign in' },
        { url: 'https://app.example/callback?code=abc', title: 'Signing in…' },
      ],
      2,
      () => false,
    );
    expect(history).toEqual({ entries: [{ url: 'https://app.example/', title: '' }], index: 0 });
  });
});

describe('an agent’s tabs kept across a quit', () => {
  it('are written as they change, not at quit, and a closed tab is forgotten', async () => {
    const db = database();
    const b = browser(db);
    b.connect();
    await b.core.whenSynced();
    b.changed(page('t1', 1, 'https://news.example/'));
    await settle();
    expect(rows(db).map((row) => row.tab_id)).toEqual(['t1']);

    b.changed(page('t1', 1, 'https://news.example/', 'https://news.example/story'));
    await settle();
    const [row] = rows(db);
    expect(JSON.parse(row?.entries ?? '[]')).toEqual([
      { url: 'https://news.example/', title: 'Title of https://news.example/' },
      { url: 'https://news.example/story', title: 'Title of https://news.example/story' },
    ]);
    expect(row?.entry_index).toBe(1);

    b.closed('t1');
    expect(rows(db)).toEqual([]);
  });

  it('keep an address with a one-time secret only as its site', async () => {
    const db = database();
    const b = browser(db);
    b.connect();
    await b.core.whenSynced();
    b.changed(page('t1', 1, 'https://app.example/', 'https://app.example/callback?code=s3cr3t'));
    await settle();
    const [row] = rows(db);
    expect(row?.entries).not.toContain('s3cr3t');
    expect(JSON.parse(row?.entries ?? '[]')).toEqual([{ url: 'https://app.example/', title: '' }]);
    expect(row?.title).toBe('');
  });

  it('come back asleep, in their order, with the page in front, and nothing loads', async () => {
    const db = database();
    const before = browser(db);
    before.connect();
    await before.core.whenSynced();
    before.changed(page('old', 1, 'https://docs.example/'));
    before.changed(page('new', 2, 'https://shop.example/', 'https://shop.example/cart'));
    // The agent goes back to the older page: it is the one in front.
    before.core.agentActing('old', { sessionKey: 's', label: 'Scout', unrestricted: false }, null);
    await settle();
    expect(rows(db).find((row) => row.front === 1)?.tab_id).toBe('old');

    // A new launch: the list waits for the engine and has every kept tab at once.
    const after = browser(db);
    const listed = after.core.list(AGENT);
    after.connect();
    const tabs = await listed;
    expect(tabs.map((tab) => tab.id)).toEqual(['old', 'new']);
    expect(tabs.every((tab) => tab.asleep)).toBe(true);
    expect(tabs.find((tab) => tab.front)?.id).toBe('old');
    expect(tabs[1]).toMatchObject({ url: 'https://shop.example/cart', canGoBack: true });
    expect(after.core.front(AGENT)).toBe('old');
    expect(after.calls.map((call) => call.method)).not.toContain('engine.navigate');
    expect(after.calls.map((call) => call.method)).not.toContain('engine.wake');
    expect(after.calls.map((call) => call.method)).not.toContain('engine.open');
  });

  it('do not come back twice when the host restarts while the pages are open', async () => {
    const db = database();
    const live = page('t1', 1, 'https://news.example/');
    const first = browser(db, [live]);
    first.connect();
    await first.core.whenSynced();
    const later = page('t1', 1, 'https://news.example/', 'https://news.example/b');
    first.changed(later);
    await settle();
    expect(rows(db).map((row) => row.tab_id)).toEqual(['t1']);
    const again = browser(db, [later]);
    again.connect();
    await again.core.whenSynced();
    const restore = again.calls.find((call) => call.method === 'engine.restore');
    expect(restore).toBeUndefined();
    expect((await again.core.list(AGENT)).map((tab) => tab.id)).toEqual(['t1']);
  });

  it('go with a removed agent', async () => {
    const db = database();
    const b = browser(db);
    b.connect();
    await b.core.whenSynced();
    b.changed(page('t1', 1, 'https://news.example/'));
    b.changed({ ...page('t2', 2, 'https://other.example/'), profile: 'agent:other' });
    await settle();
    b.kept.forget(AGENT);
    expect(rows(db).map((row) => row.tab_id)).toEqual(['t2']);
    // A change heard as the agent goes, its tabs still open a moment: not written back.
    b.changed(page('t1', 1, 'https://news.example/', 'https://news.example/late'));
    await settle();
    expect(rows(db).map((row) => row.tab_id)).toEqual(['t2']);
  });

  it('leave out a site the person blocked since', async () => {
    const db = database();
    const b = browser(db);
    b.connect();
    await b.core.whenSynced();
    b.changed(page('t1', 1, 'https://news.example/'));
    b.changed(page('t2', 2, 'https://blocked.example/'));
    await settle();
    b.sites.set(AGENT, 'https://blocked.example', 'deny');
    const after = browser(db);
    after.connect();
    expect((await after.core.list(AGENT)).map((tab) => tab.id)).toEqual(['t1']);
    expect(rows(db).map((row) => row.tab_id)).toEqual(['t1']);
  });

  it('are not written before the tabs from before are back, nor after the host stops', async () => {
    const db = database();
    const b = browser(db);
    b.changed(page('t1', 1, 'https://news.example/'));
    await settle();
    expect(rows(db)).toEqual([]);
    b.connect();
    await b.core.whenSynced();
    await b.kept.stop();
    b.changed(page('t1', 1, 'https://news.example/', 'https://news.example/later'));
    await settle();
    expect(rows(db)).toEqual([]);
  });
});

describe('the browser’s tables', () => {
  it('migrate onto a database from before kept tabs, keeping its site rules', () => {
    const db = openDatabase(':memory:');
    open.push(db);
    const [first] = browserMigrations;
    if (first === undefined) throw new Error('no migrations');
    runMigrations(db, [{ domain: 'browser', migrations: [first] }], silent);
    new SiteRules(db).set(AGENT, 'https://news.example', 'allow');
    runMigrations(db, [{ domain: 'browser', migrations: browserMigrations }], silent);
    expect(new SiteRules(db).list(AGENT).map((rule) => rule.origin)).toEqual([
      'https://news.example',
    ]);
    expect(rows(db)).toEqual([]);
  });
});
