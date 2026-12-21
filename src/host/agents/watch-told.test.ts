import { describe, expect, it } from 'vitest';
import type { ConnectedApp, ToolWait, WatchDraft } from '../../shared/agents';
import { openDatabase } from '../kernel/database';
import { runMigrations } from '../kernel/migrations';
import { silent } from '../sessions/engine/testing';
import type { RemoteTool } from '../tools/remote';
import { agentsMigrations } from './migrations';
import type { CallResult } from './remote-client';
import { FakeClock } from './testing';
import { type Reading, reading } from './watch-read';
import { type WakeEnd, type WatchNews, type WatchRecord, WatchRunner, WatchStore } from './watches';

/**
 * What a watch saw is told when the turn it started completed, not when its message was sent:
 * a limit, a sign-out, a failed turn, a dropped message or a closed app never lose it, and it is
 * never told twice.
 */

const TOLD: WakeEnd = { kind: 'told' };
const HOUR = 60 * 60_000;
const pause = () => new Promise((resolve) => setTimeout(resolve, 5));

const MAIL: ConnectedApp = {
  id: 'mail',
  name: 'Mail',
  transport: { kind: 'account', url: 'https://mail.test/mcp' },
  signIn: { state: 'connected' },
  grants: [],
} as unknown as ConnectedApp;
const LISTER = {
  name: 'list_messages',
  description: '',
  inputSchema: { type: 'object', properties: {} },
  annotations: { readOnlyHint: true },
} as unknown as RemoteTool;

function rig() {
  const db = openDatabase(':memory:');
  runMigrations(db, [{ domain: 'agents', migrations: agentsMigrations }], silent);
  const store = new WatchStore(db);
  const clock = new FakeClock(new Date(2026, 11, 7, 10, 0).getTime());
  const state = {
    now: reading('0 – 0') as Reading,
    fails: false,
    wait: null as ToolWait | null,
    mails: [] as string[],
  };
  const woke: WatchNews[] = [];
  const stopped: WatchRecord[] = [];
  const ended: WatchRecord[] = [];
  let finish: ((end: WakeEnd) => void) | null = null;
  const make = () =>
    new WatchRunner(
      {
        store,
        app: () => MAIL,
        paused: () => false,
        tools: async () => [LISTER],
        call: async (): Promise<CallResult> =>
          ({
            content: [],
            structured: { messages: state.mails.map((id) => ({ id, subject: `About ${id}` })) },
          }) as unknown as CallResult,
        read: async () => {
          if (state.fails) throw new Error('gone');
          return state.now;
        },
        wake: async (_watch, news) => {
          woke.push(news);
          return {
            threadId: 'thread-1',
            done: new Promise<WakeEnd>((resolve) => {
              finish = resolve;
            }),
          };
        },
        waits: () => state.wait,
        failure: () => ({ reason: 'gone', detail: null }),
        onLook: () => undefined,
        onWatch: () => undefined,
        onStopped: (watch) => stopped.push(watch),
        onEnded: (watch) => ended.push(watch),
      },
      clock,
    );
  const runner = make();
  const add = (draft: Partial<WatchDraft> = {}) =>
    store.create(
      {
        agentId: 'a1',
        kind: 'address',
        target: { kind: 'address', url: 'https://score.test/a.json', part: null },
        instruction: 'Tell me.',
        everySeconds: 10,
        ...draft,
        name: 'Score',
      },
      clock.now(),
    );
  /** A look, and the end of the turn it woke the agent with, if it did. */
  const look = async (watch: { id: string }, end: WakeEnd = TOLD, by = runner) => {
    clock.wall += 60_000;
    const looking = by.lookNow(watch.id);
    await pause();
    const done = finish;
    finish = null;
    done?.(end);
    await looking;
    return store.get(watch.id) as WatchRecord;
  };
  return { store, clock, state, woke, stopped, ended, runner, make, add, look };
}

const lines = (woke: readonly WatchNews[]) =>
  woke.map((news) => (news.kind === 'changed' ? news.line : news.found.map((item) => item.id)));

describe('a change is told once its turn completed', () => {
  it('tells it again after a turn that failed, and never again once told', async () => {
    const { add, look, state, woke, store } = rig();
    const watch = add();
    await look(watch);
    state.now = reading('1 – 0');
    const failed = await look(watch, { kind: 'failed', detail: 'The tool closed' });
    expect(failed.untold?.tries).toBe(1);
    // The log says the wake did not tell it, on the same entry.
    expect(store.looks(watch.id, 5)[0]).toMatchObject({ outcome: 'failed', reason: 'turn' });
    const told = await look(watch);
    expect(lines(woke)).toEqual(['0 – 0 → 1 – 0', '0 – 0 → 1 – 0']);
    expect(told.untold).toBeNull();
    await look(watch);
    expect(woke).toHaveLength(2);
  });

  it('a "tell me when" ends when it told, not when its message was sent', async () => {
    const { add, look, state, ended } = rig();
    const watch = add({ life: { kind: 'once' } });
    await look(watch);
    state.now = reading('1 – 0');
    expect((await look(watch, { kind: 'failed', detail: null })).ended).toBeNull();
    expect(ended).toHaveLength(0);
    expect((await look(watch)).ended).toMatchObject({ by: 'ran' });
    expect(ended).toHaveLength(1);
  });

  it('tells a change that went back while it could not be told', async () => {
    const { add, look, state, woke } = rig();
    const watch = add();
    await look(watch);
    state.now = reading('1 – 0');
    await look(watch, { kind: 'failed', detail: null });
    state.now = reading('0 – 0');
    await look(watch);
    expect(lines(woke)).toEqual(['0 – 0 → 1 – 0', '0 – 0 → 1 – 0']);
    await look(watch);
    expect(woke).toHaveLength(2);
  });

  it('tells what it saw even when what it reads is gone', async () => {
    const { add, look, state, woke } = rig();
    const watch = add({ life: { kind: 'once' } });
    await look(watch);
    state.now = reading('Delivered');
    await look(watch, { kind: 'failed', detail: null });
    state.fails = true;
    expect((await look(watch)).ended).toMatchObject({ by: 'ran' });
    expect(lines(woke)).toEqual(['0 – 0 → Delivered', '0 – 0 → Delivered']);
  });

  it('stops after three turns that failed, says so once, and tells it when turned on', async () => {
    const { add, look, state, woke, stopped, store, clock } = rig();
    const watch = add();
    await look(watch);
    state.now = reading('1 – 0');
    for (let index = 0; index < 3; index++) await look(watch, { kind: 'failed', detail: 'no' });
    expect(stopped).toHaveLength(1);
    expect(store.get(watch.id)).toMatchObject({ active: false, stopped: { reason: 'turns' } });
    store.setActive(watch.id, true, clock.now());
    expect((await look(watch)).untold).toBeNull();
    expect(woke).toHaveLength(4);
  });

  it('switched off by the person, it forgets it', async () => {
    const { add, look, state, store, clock } = rig();
    const watch = add();
    await look(watch);
    state.now = reading('1 – 0');
    await look(watch, { kind: 'again' });
    expect(store.setActive(watch.id, false, clock.now()).untold).toBeNull();
  });
});

describe('at a limit or signed out', () => {
  it('spends no turn, and tells it as soon as the tool can take one, whatever its pace', async () => {
    const { add, look, state, woke, store, clock, runner } = rig();
    const watch = add({ everySeconds: 24 * 60 * 60, life: { kind: 'once' } });
    await look(watch);
    state.now = reading('1 – 0');
    state.wait = { for: 'limit', until: clock.now() + 3 * HOUR };
    await look(watch);
    expect(woke).toHaveLength(0);
    expect(store.looks(watch.id, 1)[0]).toMatchObject({ outcome: 'held', held: 'limit' });
    runner.start();
    await clock.advance(2 * HOUR);
    expect(woke).toHaveLength(0);
    state.wait = null;
    await clock.advance(60_000);
    expect(lines(woke)).toEqual(['0 – 0 → 1 – 0']);
    runner.stop();
  });

  it('a limit met in the turn itself keeps it too, and counts no failure', async () => {
    const { add, look, state, store } = rig();
    const watch = add();
    await look(watch);
    state.now = reading('1 – 0');
    const wait: ToolWait = { for: 'signIn', until: null };
    for (let index = 0; index < 4; index++) await look(watch, { kind: 'waits', wait });
    expect(store.get(watch.id)).toMatchObject({
      active: true,
      untold: { tries: 0, wait: 'signIn' },
    });
    expect(store.looks(watch.id, 1)[0]).toMatchObject({ outcome: 'held', held: 'signIn' });
  });

  it('keeps every mail that arrived, also those the app lists no more', async () => {
    const { add, look, state, woke, clock } = rig();
    const watch = add({ kind: 'app', appId: 'mail', target: null });
    state.mails = ['m1'];
    await look(watch);
    state.wait = { for: 'limit', until: clock.now() + 3 * HOUR };
    state.mails = ['m2', 'm1'];
    await look(watch);
    state.mails = ['m4', 'm3'];
    await look(watch);
    state.wait = null;
    await look(watch);
    expect(lines(woke)).toEqual([['m4', 'm3', 'm2']]);
    await look(watch);
    expect(woke).toHaveLength(1);
  });

  it('its end date does not take what it saw before it', async () => {
    const { add, look, state, woke, store, clock, runner } = rig();
    const watch = add({ everySeconds: 600, life: { kind: 'until', at: '2026-12-07T11:00' } });
    await look(watch);
    state.now = reading('1 – 0');
    state.wait = { for: 'limit', until: clock.now() + 3 * HOUR };
    await look(watch);
    runner.start();
    await clock.advance(2 * HOUR);
    expect(store.get(watch.id)?.ended).toBeNull();
    state.wait = null;
    await clock.advance(60_000);
    // Past its date it only tells what it saw: nothing is read any more.
    expect(lines(woke)).toEqual(['0 – 0 → 1 – 0']);
    runner.stop();
  });
});

describe('the app closes in the middle', () => {
  it('tells at the next start what no completed turn told, at once', async () => {
    const { add, look, state, woke, store, clock, runner, make } = rig();
    const watch = add({ everySeconds: 24 * 60 * 60 });
    await look(watch);
    state.now = reading('1 – 0');
    const looking = runner.lookNow(watch.id);
    await pause();
    expect(woke).toHaveLength(1);
    // The turn ends with the app: stopped, never told.
    runner.stop();
    expect(store.get(watch.id)?.untold).not.toBeNull();
    void looking;
    clock.wall += 30_000;
    const next = make();
    next.start();
    await clock.advance(0);
    expect(lines(woke)).toEqual(['0 – 0 → 1 – 0', '0 – 0 → 1 – 0']);
    next.stop();
  });

  it('a turn that ends as the app closes tells nothing', async () => {
    const { add, look, state, store, runner } = rig();
    const watch = add();
    await look(watch);
    state.now = reading('1 – 0');
    runner.stop();
    expect((await look(watch)).untold).not.toBeNull();
    expect(store.get(watch.id)?.baseline?.text).toBe('0 – 0');
  });
});
