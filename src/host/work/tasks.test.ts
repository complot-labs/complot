import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { StartedThread, StartThreadParams, ThreadWorkspace } from '../../shared/code';
import type { ProviderLimits, Thread } from '../../shared/sessions';
import type { StartListParams, TaskList } from '../../shared/work';
import { silent } from '../git/testing/sandbox';
import { type Database, openDatabase } from '../kernel/database';
import { runMigrations } from '../kernel/migrations';
import { workMigrations } from './migrations';
import { issueFor, limitOf, TaskQueue, TaskStore } from './tasks';

const closes: (() => void)[] = [];
afterEach(() => {
  for (const close of closes.splice(0)) close();
});

function database(): Database {
  const dir = mkdtempSync(join(tmpdir(), 'complot-tasks-'));
  const db = openDatabase(join(dir, 'app.db'));
  runMigrations(db, [{ domain: 'work', migrations: workMigrations }], silent);
  closes.push(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return db;
}

function world(db = database(), together = 2) {
  const threads = new Map<string, Thread>();
  const started: StartThreadParams[] = [];
  const told: TaskList[] = [];
  const state = { ready: true, together, now: 1_000_000, refuse: false, others: 0, freed: 0 };
  const limits: ProviderLimits[] = [];
  const queue = new TaskQueue({
    store: new TaskStore(db),
    log: silent,
    emit: (list) => told.push(list),
    together: () => state.together,
    others: () => ({ atWork: state.others, wants: false }),
    freed: () => {
      state.freed += 1;
    },
    startThread: async (params) => {
      if (state.refuse) throw new Error('no folder');
      started.push(params);
      const id = `thread-${started.length}`;
      const thread = {
        id,
        state: 'running',
        preview: null,
        archivedAt: null,
      } as unknown as Thread;
      threads.set(id, thread);
      return { thread, workspace: {} } as unknown as StartedThread;
    },
    thread: (id) => threads.get(id) ?? null,
    workspace: () => ({ state: 'ready' }) as ThreadWorkspace,
    isReady: () => state.ready,
    limits: () => limits,
    now: () => state.now,
  });
  closes.unshift(() => queue.stop());
  const settle = async (): Promise<void> => {
    for (let turn = 0; turn < 20; turn++) await Promise.resolve();
  };
  const end = async (id: string, change: Partial<Thread>): Promise<void> => {
    threads.set(id, { ...(threads.get(id) as Thread), ...change });
    queue.pump();
    await settle();
  };
  return { queue, threads, started, told, state, limits, settle, end };
}

const list = (count: number): StartListParams => ({
  projectId: 'p',
  baseRef: 'main',
  providerId: 'demo',
  controls: { model: 'x' },
  tasks: Array.from({ length: count }, (_, at) => ({ text: `Do ${at + 1}`, title: `${at + 1}` })),
});
const names = (w: ReturnType<typeof world>): string[] =>
  w.queue.list().waiting.map((task) => task.title);

describe('a list of tasks', () => {
  it('starts as many as may work together and the next as each one ends', async () => {
    const w = world();
    w.queue.add(list(4));
    await w.settle();
    expect(w.started.map((params) => params.firstMessage)).toEqual(['Do 1', 'Do 2']);
    expect(w.started[0]).toMatchObject({ workspace: 'worktree', baseRef: 'main' });
    expect(names(w)).toEqual(['3', '4']);
    // One that asks the person keeps its place: it goes on the moment they answer.
    await w.end('thread-1', { state: 'waiting' });
    expect(w.started).toHaveLength(2);
    await w.end('thread-2', { state: 'idle', preview: 'Done' });
    expect(w.started).toHaveLength(3);
    // Its later turns are the person's own and take no place of the list.
    await w.end('thread-2', { state: 'running' });
    await w.end('thread-1', { state: 'idle', preview: 'Done' });
    expect(w.started).toHaveLength(4);
    expect(w.told.at(-1)).toEqual({ waiting: [], hold: null });
  });

  it('shares its ceiling with the threads of plans, and says when it gives a place back', async () => {
    const w = world(database(), 3);
    w.state.others = 2;
    w.queue.add(list(2));
    await w.settle();
    expect(w.started).toHaveLength(1);
    // The plan's threads end: whoever counts them wakes the list.
    w.state.others = 0;
    w.queue.pump();
    await w.settle();
    expect(w.started).toHaveLength(2);
    expect(w.state.freed).toBe(0);
    // Nothing of the list waits, and the plan is told all the same.
    await w.end('thread-1', { state: 'idle', preview: 'Done' });
    expect(w.state.freed).toBe(1);
    expect(w.queue.atWork()).toBe(1);
  });

  it('remembers the issue each thread was started for, once the task itself is gone', async () => {
    const db = database();
    const w = world(db, 1);
    const [first, second] = list(2).tasks;
    w.queue.add({ ...list(2), tasks: [{ ...first, issue: 7 }, second] as never }, 'Acme/Shop');
    await w.settle();
    await w.end('thread-1', { state: 'idle', preview: 'Done' });
    expect(w.started).toHaveLength(2);
    const kept = new TaskStore(db).issues();
    // The second is no issue, and a task that waits has no thread to speak for.
    expect(kept).toEqual([{ thread_id: 'thread-1', issue: 'Acme/Shop#7' }]);
    const of = (repo: string, thread: string) => issueFor(kept, repo, (id) => id === thread);
    expect(of('acme/shop', 'thread-1')).toBe(7);
    expect(of('acme/shop-two', 'thread-1')).toBeNull();
    expect(of('acme/shop', 'thread-2')).toBeNull();
  });

  it('keeps what waits, and what is going, across a start of the app', async () => {
    const db = database();
    const before = world(db);
    before.queue.add(list(4));
    await before.settle();
    before.queue.stop();
    const after = world(db);
    for (const [id, thread] of before.threads) after.threads.set(id, thread);
    after.queue.pump();
    await after.settle();
    expect(after.started).toHaveLength(0);
    expect(names(after)).toEqual(['3', '4']);
    await after.end('thread-1', { state: 'idle', preview: 'Done' });
    expect(after.started.map((params) => params.firstMessage)).toEqual(['Do 3']);
  });

  it('starts nothing at the plan’s limit or while the tool is not ready', async () => {
    const w = world();
    w.limits.push({
      providerId: 'demo',
      state: 'reached',
      windows: [{ id: 'a', label: 'a', usedPercent: 100, resetsAt: 5_000_000 }],
    } as unknown as ProviderLimits);
    w.queue.add(list(2));
    await w.settle();
    expect(w.started).toHaveLength(0);
    expect(w.queue.list().hold).toEqual({
      kind: 'limit',
      providerId: 'demo',
      resetsAt: 5_000_000,
    });
    w.limits.length = 0;
    w.state.ready = false;
    w.queue.pump();
    await w.settle();
    expect(w.queue.list().hold).toEqual({ kind: 'notReady', providerId: 'demo' });
    w.state.ready = true;
    w.queue.pump();
    await w.settle();
    expect(w.started).toHaveLength(2);
  });

  it('stops after two that failed at once, and goes on at the person’s word', async () => {
    const w = world(database(), 1);
    w.queue.add(list(4));
    await w.settle();
    await w.end('thread-1', { state: 'failed' });
    expect(w.started).toHaveLength(2);
    await w.end('thread-2', { state: 'failed' });
    expect(w.started).toHaveLength(2);
    expect(w.queue.list()).toMatchObject({ hold: { kind: 'failures' } });
    expect(names(w)).toEqual(['3', '4']);
    w.queue.resume();
    await w.settle();
    expect(w.started).toHaveLength(3);
    // A failure after real work is no sign that the next would fail too.
    w.state.now += 10 * 60_000;
    await w.end('thread-3', { state: 'failed' });
    expect(w.started).toHaveLength(4);
  });

  it('holds a task that cannot start, and takes off only what still waits', async () => {
    const w = world();
    w.state.refuse = true;
    w.queue.add(list(2));
    await w.settle();
    expect(w.queue.list()).toMatchObject({ hold: { kind: 'failures' } });
    const [first] = w.queue.list().waiting;
    w.queue.drop([first?.id ?? '', 'unknown']);
    expect(names(w)).toEqual(['2']);
    w.queue.dropProject('p');
    expect(names(w)).toEqual([]);
  });

  it('reads a limit from the windows that are full, or from the tool’s refusal', () => {
    const entry = (rest: object): ProviderLimits[] => [
      { providerId: 'demo', state: 'ok', windows: [], ...rest } as unknown as ProviderLimits,
    ];
    expect(limitOf('demo', entry({}))).toBeUndefined();
    expect(limitOf('other', entry({ state: 'reached' }))).toBeUndefined();
    expect(limitOf('demo', entry({ refusal: { text: 'Limit', at: 1 } }))).toBeNull();
    const windows = [
      { usedPercent: 100, resetsAt: 10 },
      { usedPercent: 100, resetsAt: 30 },
      { usedPercent: 40, resetsAt: 90 },
    ];
    expect(limitOf('demo', entry({ state: 'reached', windows }))).toBe(30);
  });
});
