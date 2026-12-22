import { afterEach, describe, expect, it } from 'vitest';
import type { EngineTab, ProfileId } from '../../shared/browser';
import { type Database, openDatabase } from '../kernel/database';
import { runMigrations } from '../kernel/migrations';
import { BrowserCore } from './core';
import type { EngineClient } from './engine-link';
import { KeptAsks } from './kept-asks';
import type { LapsedPage } from './service';
import { browserMigrations, SiteRules } from './sites';

/* A page an agent asked the person to take over, kept until they answer (`kept-asks.ts`). */

const silent = { child: () => silent, debug() {}, info() {}, warn() {}, error() {} } as never;
const AGENT: ProfileId = 'agent:scout';
const open: Database[] = [];
afterEach(() => {
  for (const db of open.splice(0)) db.close();
});

const page = (id: string): EngineTab => ({
  id,
  profile: AGENT,
  url: 'https://shop.example/login',
  title: 'Sign in',
  favicon: null,
  loading: false,
  canGoBack: false,
  canGoForward: false,
  zoom: 1,
  crashed: false,
  asleep: true,
  error: null,
  find: null,
  openerId: null,
  openedBy: 'agent',
  createdAt: 1,
});

function database(): Database {
  const db = openDatabase(':memory:');
  open.push(db);
  runMigrations(db, [{ domain: 'browser', migrations: browserMigrations }], silent);
  return db;
}

/** The browser of one run of the app, with these pages open in main. */
async function browser(db: Database, ids: readonly string[]) {
  const asks = new KeptAsks(db);
  const settled: LapsedPage[] = [];
  const handlers = new Map<string, (payload: unknown) => void>();
  let connect: ((status: string) => void) | null = null;
  const core = new BrowserCore({
    engine: {
      on: (topic: string, handler: (payload: unknown) => void) => handlers.set(topic, handler),
      onStatus: (listener: (status: string) => void) => {
        connect = listener;
      },
      call: async (method: string) => (method === 'engine.tabs' ? ids.map(page) : undefined),
    } as unknown as EngineClient,
    sites: new SiteRules(db),
    log: silent,
    emit: () => undefined,
    asks: {
      list: () => asks.list(),
      add: (ask) => asks.add(ask),
      remove: (tabId) => asks.remove(tabId),
    },
    lapsedSettled: (entry) => settled.push(entry),
  });
  const before = core.lapsedPageOf('t1');
  (connect as ((status: string) => void) | null)?.('connected');
  await core.whenSynced();
  return {
    core,
    asks,
    settled,
    before,
    closed: (tabId: string) => handlers.get('engine.closed')?.({ tabId, profile: AGENT }),
  };
}

/** An agent asks for the page, and the app closes while the person has not answered. */
async function askedThenClosed(db: Database): Promise<void> {
  const run = await browser(db, ['p1']);
  const stop = new AbortController();
  const outcome = run.core.askPerson('p1', 'Sign in for me', stop.signal, true, 't1').then(
    (value) => value.kind,
    () => 'aborted',
  );
  // The browser stops first, then the sessions end the call.
  run.core.stop();
  stop.abort();
  expect(await outcome).toBe('closed');
}

describe('a page to take over when the app closed', () => {
  it('comes back with its ask, and the conversation hears it when handed back', async () => {
    const db = database();
    await askedThenClosed(db);
    const { core, before, settled, asks } = await browser(db, ['p1']);
    // Known before the pages are back, so nothing that waits on it starts at launch.
    expect(before).not.toBeNull();
    expect(core.get('p1')).toMatchObject({
      held: false,
      signIn: true,
      request: { reason: 'Sign in for me', lapsed: true },
    });
    core.takeOver('p1');
    expect(core.get('p1')).toMatchObject({ held: true, request: null });
    // In the person's hands it is still owed to the agent, also across another quit.
    expect(asks.list()).toHaveLength(1);
    expect(settled).toEqual([]);
    core.handBack('p1', 'Signed in');
    expect(settled).toEqual([
      {
        tabId: 'p1',
        profile: AGENT,
        threadId: 't1',
        reason: 'Sign in for me',
        outcome: 'handedBack',
        note: 'Signed in',
      },
    ]);
    expect(asks.list()).toEqual([]);
    expect(core.lapsedPageOf('t1')).toBeNull();
    core.handBack('p1', null);
    expect(settled).toHaveLength(1);
  });

  it('let go, or on a page that did not come back, it is gone and nothing is handed back', async () => {
    const db = database();
    await askedThenClosed(db);
    const run = await browser(db, ['p1']);
    run.core.dismissRequest('p1');
    expect(run.settled.map((entry) => entry.outcome)).toEqual(['dismissed']);
    expect(run.core.get('p1')?.request).toBeNull();
    expect(run.asks.list()).toEqual([]);

    const other = database();
    await askedThenClosed(other);
    const gone = await browser(other, []);
    expect(gone.settled.map((entry) => entry.outcome)).toEqual(['closed']);
    expect(gone.asks.list()).toEqual([]);
  });

  it('goes when the conversation goes on by another way, but not from the person’s hands', async () => {
    const db = database();
    await askedThenClosed(db);
    const { core, asks, settled } = await browser(db, ['p1']);
    core.passLapsedPages('t2');
    expect(core.get('p1')?.request).not.toBeNull();
    core.takeOver('p1');
    core.passLapsedPages('t1');
    expect(core.get('p1')?.held).toBe(true);
    core.handBack('p1', null);
    expect(settled).toHaveLength(1);

    await askedThenClosed(db);
    const next = await browser(db, ['p1']);
    next.core.passLapsedPages('t1');
    expect(next.core.get('p1')?.request).toBeNull();
    expect(next.settled).toEqual([]);
    expect(asks.list()).toEqual([]);
  });

  it('asked while the app runs, it is answered as before and nothing is kept', async () => {
    const db = database();
    const { core, asks, settled, closed } = await browser(db, ['p1', 'p2']);
    const asked = (tabId: string, signal: AbortSignal) =>
      core.askPerson(tabId, 'Choose one', signal, false, 't1').then(
        (value) => value.kind,
        () => 'aborted',
      );
    const live = new AbortController();
    const first = asked('p1', live.signal);
    expect(asks.list()).toHaveLength(1);
    expect(core.get('p1')?.request?.lapsed).toBeUndefined();
    core.takeOver('p1');
    core.handBack('p1', null);
    expect(await first).toBe('handedBack');
    // The person stops the turn that asked: the ask goes with it.
    const stop = new AbortController();
    const second = asked('p1', stop.signal);
    stop.abort();
    expect(await second).toBe('aborted');
    expect(core.get('p1')?.request).toBeNull();
    const third = asked('p2', live.signal);
    closed('p2');
    expect(await third).toBe('closed');
    expect(asks.list()).toEqual([]);
    expect(settled).toEqual([]);
  });
});
