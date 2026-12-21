import { describe, expect, it } from 'vitest';
import type { WatchTest } from '../../shared/watch-kinds';
import { openDatabase } from '../kernel/database';
import { runMigrations } from '../kernel/migrations';
import { silent } from '../sessions/engine/testing';
import { agentsMigrations } from './migrations';
import { FakeClock } from './testing';
import { type Reading, reading } from './watch-read';
import { type WakeEnd, type WatchNews, WatchRunner, WatchStore } from './watches';

/**
 * One wake at a time per watch (ag-flow's `heldBy`): while a wake's turn
 * works the watch does not look again, and while the conversation it woke
 * waits for the person, a change is held and told after.
 */
function rig(pace?: number, test?: WatchTest) {
  const db = openDatabase(':memory:');
  runMigrations(db, [{ domain: 'agents', migrations: agentsMigrations }], silent);
  const store = new WatchStore(db);
  const clock = new FakeClock(new Date(2026, 11, 7, 10, 0).getTime());
  const state = { now: reading('0 – 0') as Reading, waiting: false, reads: 0 };
  const woke: WatchNews[] = [];
  let finish: (() => void) | null = null;
  const runner = new WatchRunner(
    {
      store,
      app: () => null,
      paused: () => false,
      tools: async () => [],
      call: async () => {
        throw new Error('no app');
      },
      read: async () => {
        state.reads++;
        return state.now;
      },
      wake: async (_watch, news) => {
        woke.push(news);
        return {
          threadId: 'thread-1',
          done: new Promise<WakeEnd>((resolve) => {
            finish = () => resolve({ kind: 'told' });
          }),
        };
      },
      waiting: () => state.waiting,
      failure: () => ({ reason: 'other', detail: null }),
      onLook: () => undefined,
      onWatch: () => undefined,
      ...(pace === undefined ? {} : { pace }),
    },
    clock,
  );
  const watch = store.create(
    {
      agentId: 'a1',
      kind: 'address',
      name: 'Score',
      target: { kind: 'address', url: 'https://score.test/a.json', part: null },
      instruction: 'Tell me.',
      everySeconds: 10,
      ...(test === undefined ? {} : { test }),
    },
    clock.now(),
  );
  const endTurn = () => {
    const done = finish;
    finish = null;
    done?.();
  };
  return { store, clock, state, woke, runner, watch, endTurn };
}

describe('one wake at a time', () => {
  it('does not look again while its wake’s turn works', async () => {
    const { runner, watch, state, woke, endTurn, store } = rig();
    await runner.lookNow(watch.id);
    state.now = reading('1 – 0');
    const first = runner.lookNow(watch.id);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(woke).toHaveLength(1);
    expect(runner.running(watch.id)).toBe(true);
    const reads = state.reads;
    await runner.lookNow(watch.id);
    expect(state.reads).toBe(reads);
    endTurn();
    await first;
    expect(runner.running(watch.id)).toBe(false);
    expect(store.looks(watch.id, 1)[0]).toMatchObject({ outcome: 'woke', threadId: 'thread-1' });
  });

  it('holds a change while its conversation waits for the person, and tells it after', async () => {
    const { runner, watch, state, woke, endTurn, store, clock } = rig();
    await runner.lookNow(watch.id);
    state.now = reading('1 – 0');
    const first = runner.lookNow(watch.id);
    await new Promise((resolve) => setTimeout(resolve, 10));
    endTurn();
    await first;
    // The agent asked the person something in that conversation; nobody answered yet.
    state.waiting = true;
    clock.wall += 2 * 60_000;
    state.now = reading('2 – 0');
    await runner.lookNow(watch.id);
    expect(store.looks(watch.id, 1)[0]).toMatchObject({ outcome: 'held', held: 'waiting' });
    expect(woke).toHaveLength(1);
    state.waiting = false;
    clock.wall += 10_000;
    const second = runner.lookNow(watch.id);
    await new Promise((resolve) => setTimeout(resolve, 10));
    endTurn();
    await second;
    expect(woke).toHaveLength(2);
    expect(woke[1]).toMatchObject({ kind: 'changed', line: '1 – 0 → 2 – 0' });
  });
});

describe('a list nobody chose a test for', () => {
  const list = (...items: [string, string][]): Reading =>
    reading(
      items.map(([, data]) => data).join('\n'),
      items.map(([id, data]) => ({ id, data })),
    );
  const mails = list(['1', 'Ana unread'], ['2', 'Luis unread']);
  /** Looks, and lets the turn of a wake end. */
  const look = async (r: ReturnType<typeof rig>, now: Reading): Promise<void> => {
    r.state.now = now;
    r.clock.wall += 2 * 60_000;
    const done = r.runner.lookNow(r.watch.id);
    await new Promise((resolve) => setTimeout(resolve, 10));
    r.endTurn();
    await done;
  };

  it('wakes the agent for a new item, never for one that left or was read', async () => {
    const r = rig();
    await look(r, mails);
    expect(r.store.get(r.watch.id)?.test).toEqual({ kind: 'gains' });
    await look(r, list(['1', 'Ana read'], ['2', 'Luis unread']));
    await look(r, list(['2', 'Luis unread']));
    expect(r.woke).toHaveLength(0);
    await look(r, list(['3', 'Eva unread'], ['2', 'Luis unread']));
    expect(r.woke).toHaveLength(1);
  });

  it('keeps any change where the person chose it, and for anything that is no list', async () => {
    const chosen = rig(undefined, { kind: 'changes' });
    await look(chosen, mails);
    expect(chosen.store.get(chosen.watch.id)?.test).toEqual({ kind: 'changes' });
    await look(chosen, list(['2', 'Luis unread']));
    expect(chosen.woke).toHaveLength(1);

    const page = rig();
    await look(page, reading('0 – 0'));
    await look(page, reading('1 – 0'));
    expect(page.woke).toHaveLength(1);
  });
});

describe('a scripted run that cannot wait half an hour', () => {
  it('keeps every pace, faster by the factor it is given', async () => {
    const { runner, clock, state } = rig(5);
    runner.start();
    await clock.advance(0);
    expect(state.reads).toBe(1);
    // Every 10 s, five times faster: every 2 s.
    await clock.advance(1_999);
    expect(state.reads).toBe(1);
    await clock.advance(1);
    expect(state.reads).toBe(2);
    runner.stop();
  });
});

describe('the computer sleeps and wakes', () => {
  it('looks at nothing while asleep, then once per watch on waking, paced from then', async () => {
    const { runner, store, clock, state, watch } = rig();
    const other = store.create(
      {
        agentId: 'a1',
        kind: 'address',
        name: 'Table',
        target: { kind: 'address', url: 'https://score.test/t.json', part: null },
        instruction: 'Tell me.',
        everySeconds: 3600,
      },
      clock.now(),
    );
    runner.start();
    await clock.advance(1_000);
    expect(state.reads).toBe(2);
    // The system says it is going to sleep: no timer runs, nothing is read.
    runner.suspend();
    expect(clock.armed()).toBeNull();
    await clock.advance(30_000);
    expect(state.reads).toBe(2);
    // Three minutes asleep: the wall clock jumps, as the engine sees it on waking.
    clock.sleep(3 * 60_000);
    runner.resume();
    await clock.advance(0);
    // Each watch looks once, the hourly one too; the eighteen looks slept through are not made.
    expect(state.reads).toBe(4);
    expect(store.get(watch.id)?.lastLookAt).toBe(clock.now());
    expect(store.get(other.id)?.lastLookAt).toBe(clock.now());
    // And the pace runs from the wake: the next look of the 10 s watch is 10 s later.
    await clock.advance(9_000);
    expect(state.reads).toBe(4);
    await clock.advance(1_000);
    expect(state.reads).toBe(5);
    runner.stop();
  });

  it('a wake without a sleep before it changes nothing', async () => {
    const { runner, clock, state } = rig();
    runner.start();
    await clock.advance(1_000);
    runner.resume();
    await clock.advance(0);
    expect(state.reads).toBe(1);
    runner.stop();
  });
});
