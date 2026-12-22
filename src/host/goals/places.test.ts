/**
 * Lists of tasks (`work`) and the chief's plans set threads of Code to work under one ceiling
 * (`work.together`). Here both run for real over the same threads, wired as the two domains wire
 * them, and everything that can happen to a thread happens in an order nobody chose: together
 * they never pass the ceiling, and neither keeps the other waiting for ever.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { Agent, ToolWait } from '../../shared/agents';
import type { ThreadWorkspace } from '../../shared/code';
import type { Goal } from '../../shared/goals';
import type { Thread, ThreadState } from '../../shared/sessions';
import type { StartListParams } from '../../shared/work';
import { FakeClock, flush } from '../agents/testing';
import { openDatabase } from '../kernel/database';
import { runMigrations } from '../kernel/migrations';
import type { SessionsEvent, TurnOutcome } from '../sessions/engine/service';
import { silent } from '../sessions/engine/testing';
import { workMigrations } from '../work/migrations';
import { TaskQueue, TaskStore, yieldsPlace } from '../work/tasks';
import { CodeWorks } from './code-work';
import { GoalRunner } from './runner';
import { CodeWorkStore, GoalStore, goalsMigrations } from './store';
import type { TaskDraft } from './tasks';
import type { TeamPort } from './team';

const HOUR = 3_600_000;
const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const task of cleanup.splice(0)) task();
});

/** The same order of events every time a seed is given. */
function dice(seed: number): (below: number) => number {
  let state = seed;
  return (below) => {
    state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296;
    return Math.floor((state / 4_294_967_296) * below);
  };
}

const chief = { id: 'Vera', name: 'Vera', primary: true, paused: false } as Agent;

function world(options: { together: number; db?: ReturnType<typeof openDatabase> }) {
  const db = options.db ?? openDatabase(':memory:');
  if (options.db === undefined) {
    runMigrations(
      db,
      [
        { domain: 'work', migrations: workMigrations },
        { domain: 'goals', migrations: goalsMigrations },
      ],
      silent,
    );
  }
  const clock = new FakeClock(Date.parse('2026-12-21T09:00:00Z'));
  const state = { together: options.together, joined: true, refuse: false, starting: 0 };
  const threads = new Map<string, Thread>();
  const owners = new Map<string, 'list' | 'plan'>();
  const goals = new Map<string, Goal>();
  const waits = new Map<string, ToolWait>();
  const listeners: ((event: SessionsEvent) => void)[] = [];
  const say = (event: SessionsEvent): void => {
    for (const listener of [...listeners]) listener(event);
  };
  const put = (id: string, next: ThreadState, more: Partial<Thread> = {}): void => {
    const thread = { ...(threads.get(id) as Thread), state: next, ...more };
    threads.set(id, thread);
    say({ type: 'threadChanged', thread });
  };
  /** A thread takes a while to be made, and other things happen meanwhile. */
  const make = async (by: 'list' | 'plan'): Promise<{ thread: Thread; workspace: never }> => {
    state.starting += 1;
    await flush();
    state.starting -= 1;
    if (state.refuse) throw new Error('The folder is gone');
    const id = `${by}-${threads.size + 1}`;
    threads.set(id, {
      id,
      state: 'running',
      queued: [],
      preview: null,
      archivedAt: null,
      lapsed: null,
      pendingRequestId: null,
      providerId: 'demo',
      scope: { kind: 'project', projectId: 'shop' },
    } as unknown as Thread);
    owners.set(id, by);
    return { thread: threads.get(id) as Thread, workspace: {} as never };
  };

  /** As `WorkService.places` answers it. */
  const placeFor = (whose: 'lists' | 'other'): boolean => {
    const mine = queue.atWork();
    const other = runner.threadsAtWork();
    if (mine + other >= state.together) return false;
    const lists = yieldsPlace('plan', other, { atWork: mine, wants: queue.wants() });
    return whose === 'lists' ? lists : !lists;
  };
  const claim = () => ({ atWork: runner.threadsAtWork(), wants: runner.wantsPlace() });
  const queue: TaskQueue = new TaskQueue({
    store: new TaskStore(db),
    log: silent,
    emit: () => undefined,
    together: () => state.together,
    others: () => (state.joined ? claim() : null),
    freed: () => runner.toolsChanged(),
    startThread: () => make('list'),
    thread: (id) => threads.get(id) ?? null,
    workspace: () => ({ state: 'ready' }) as ThreadWorkspace,
    isReady: () => true,
    limits: () => [],
    now: () => clock.now(),
  });
  // The work domain starts first, so it hears of a thread first.
  listeners.push(() => queue.pump());

  const works: CodeWorks = new CodeWorks({
    clock,
    log: silent,
    store: new CodeWorkStore(db),
    sessions: {
      thread: ({ id }) => threads.get(id) ?? null,
      send: async ({ threadId }) => {
        put(threadId, 'running');
        return { turnId: 'next', queuedId: null };
      },
      interrupt: async () => undefined,
      items: () => ({ items: [], hasMore: false }) as never,
      subscribe: (listener) => {
        listeners.push(listener as (event: SessionsEvent) => void);
        return () => undefined;
      },
    },
    code: {
      startThread: () => make('plan'),
      carry: async () => null,
      workspace: () => null,
      changed: () => ({ added: 0, removed: 0 }),
    },
    checks: () => null,
    hosting: () => null,
    waitOn: (thread) => waits.get(thread.id) ?? null,
    waitAfter: (_thread, outcome) => outcome.waitsFor ?? null,
    hasPlace: (work) => work.goalId === null || runner.hasPlace(),
    moved: (work) => runner.workMoved(work),
    ended: (work, code) => runner.workEnded(work, code),
  });
  const team: TeamPort = {
    agents: () => [chief],
    get: (id) => (id === chief.id ? chief : null),
    status: () => null,
    waitOf: () => null,
    waitOn: () => null,
    waitAfter: () => null,
    handOut: async () => {
      throw new Error('No agent has a task here');
    },
    takeBack: async () => undefined,
    delegation: () => null,
    levelNow: async () => 'guided',
    askedAt: () => undefined,
  };
  const runner: GoalRunner = new GoalRunner({
    clock,
    log: silent,
    store: new GoalStore(db),
    team,
    works,
    sessions: {
      thread: () => ({ state: 'idle', queued: [], lapsed: null }) as never,
      note: () => 'item',
      items: () => ({ items: [], hasMore: false }) as never,
      sendAndWait: async ({ threadId }) => {
        await flush();
        return { threadId, turnId: 'read', status: 'completed', text: '', error: null };
      },
    },
    atOnce: () => 12,
    mayTake: () => placeFor('other'),
    passed: () => {
      if (placeFor('lists')) queue.pump();
    },
    mayStart: () => true,
    codeTool: async () => ({ providerId: 'demo', controls: {} }),
    widerThan: async () => false,
    project: (id) => ({ id, name: id }),
    changed: (goal) => {
      goals.set(goal.id, goal);
      queue.pump();
    },
    removed: () => queue.pump(),
    asksToAllow: () => undefined,
    asksChanged: () => undefined,
  });
  cleanup.push(() => {
    runner.stop();
    works.stop();
    queue.stop();
  });

  const ends = (id: string, more: Partial<TurnOutcome> = {}): void => {
    const status = more.status ?? 'completed';
    put(id, status === 'failed' ? 'failed' : 'idle', { preview: 'Done' });
    const outcome: TurnOutcome = {
      threadId: id,
      turnId: `${id}-${clock.now()}`,
      status,
      text: 'Done',
      error: status === 'failed' ? 'It broke' : null,
      ...more,
    };
    say({ type: 'turnEnded', outcome });
    if (owners.get(id) === 'plan' && status === 'completed') {
      works.onTurn({
        type: 'closed',
        threadId: id,
        turnId: outcome.turnId as string,
        projectId: 'shop',
        folder: 'x',
        tree: 'y',
        files: 0,
      });
    }
  };
  const settle = async (): Promise<void> => {
    for (let turn = 0; turn < 12; turn++) await flush();
  };
  return {
    clock,
    db,
    goals,
    queue,
    runner,
    state,
    threads,
    waits,
    works,
    ends,
    put,
    settle,
    start: () => {
      runner.start();
      works.start();
    },
    /** Places taken: also by threads that are about to be made. */
    taken: () => queue.atWork() + runner.threadsAtWork(),
    /** What the person's computer has at work: threads that run, ask, or are being made. */
    atWork: () =>
      state.starting +
      [...threads.values()].filter(({ state: now }) => now === 'running' || now === 'waiting')
        .length,
    inState: (...states: ThreadState[]) =>
      [...threads.values()].filter((thread) => states.includes(thread.state)),
    list: (count: number) =>
      queue.add({
        projectId: 'shop',
        baseRef: 'main',
        providerId: 'demo',
        controls: {},
        tasks: Array.from({ length: count }, (_, at) => ({ text: `Do ${at}`, title: `${at}` })),
      } satisfies StartListParams),
    plan: (count: number) =>
      runner.plan(chief, 'main', {
        goal: 'Spring sale',
        add: false,
        level: 'guided',
        tasks: Array.from(
          { length: count },
          (_, at): TaskDraft => ({
            title: `t${at}`,
            task: `Do ${at}`,
            done: '',
            owner: { kind: 'code', projectId: 'shop', name: 'shop' },
            others: [],
            after: [],
            readAtEnd: true,
            pullRequest: false,
          }),
        ),
      }),
    runningPlans: () => [...goals.values()].filter((goal) => goal.state === 'running').length,
  };
}

describe('a list and a plan under one ceiling', () => {
  it('take turns: a place that comes free goes to the one with fewer at work', async () => {
    const w = world({ together: 2 });
    w.start();
    w.plan(3);
    await w.settle();
    w.list(2);
    await w.settle();
    const running = () => w.inState('running').map((thread) => thread.id);
    expect(running()).toEqual(['plan-1', 'plan-2']);
    w.ends('plan-1');
    await w.settle();
    expect(running()).toEqual(['plan-2', 'list-3']);
    w.ends('plan-2');
    await w.settle();
    expect(running()).toEqual(['list-3', 'plan-4']);
    w.ends('plan-4');
    await w.settle();
    // The plan has no more: the list may have both.
    expect(running()).toEqual(['list-3', 'list-5']);
    expect(w.runningPlans()).toBe(0);
  });

  it('does not let a thread that waits for its plan’s limit hold a list back', async () => {
    const w = world({ together: 1 });
    w.start();
    w.plan(2);
    await w.settle();
    w.list(2);
    const until = w.clock.now() + 3 * HOUR;
    w.waits.set('plan-1', { for: 'limit', until });
    w.ends('plan-1', { status: 'failed', waitsFor: { for: 'limit', until } });
    await w.settle();
    // Another of the plan's would run into the same limit: the list has the place.
    expect(w.inState('running').map((thread) => thread.id)).toEqual(['list-2']);
    // The limit is over while the list works: it goes on once there is a place, never beside it.
    w.waits.clear();
    await w.clock.advance(3 * HOUR + 1);
    await w.settle();
    expect(w.atWork()).toBe(1);
    const goal = [...w.goals.values()][0];
    expect(goal?.tasks[0]?.hold).toEqual({ kind: 'turn' });
    w.ends('list-2');
    await w.settle();
    expect(w.atWork()).toBe(1);
  });

  it('counts what a plan left at work before a list starts anything, after a restart', async () => {
    const first = world({ together: 2 });
    first.start();
    first.plan(2);
    await first.settle();
    first.list(2);
    first.runner.stop();
    first.works.stop();
    first.queue.stop();

    const second = world({ together: 2, db: first.db });
    for (const [id, thread] of first.threads) second.threads.set(id, thread);
    // The work domain is up and the plans are not yet: it does not know what they have at work.
    second.state.joined = false;
    second.queue.pump();
    await second.settle();
    expect(second.atWork()).toBe(2);
    second.start();
    second.state.joined = true;
    second.queue.pump();
    await second.settle();
    expect(second.atWork()).toBe(2);
    expect(second.queue.list().waiting).toHaveLength(2);
  });

  it('never pass it and never stop each other, whatever happens in whatever order', async () => {
    for (let seed = 1; seed <= 40; seed++) {
      const roll = dice(seed);
      const w = world({ together: 1 + roll(4) });
      w.start();
      let before = 0;
      const holds = (what: string): void => {
        // No thread works without a place of its own.
        expect(w.atWork(), `seed ${seed}, ${what}`).toBeLessThanOrEqual(w.taken());
        const now = w.taken();
        // Lowered while more were at work, the ceiling is met as they end; it never grows past it.
        expect(now, `seed ${seed}, ${what}`).toBeLessThanOrEqual(
          Math.max(w.state.together, before),
        );
        before = now;
      };
      const one = (...states: ThreadState[]): string | null => {
        const found = w.inState(...states);
        return found[roll(Math.max(1, found.length))]?.id ?? null;
      };
      for (let step = 0; step < 60; step++) {
        const what = roll(11);
        const running = one('running');
        const asking = one('waiting');
        if (what === 0) w.list(1 + roll(4));
        else if (what === 1 && w.runningPlans() < 3) w.plan(1 + roll(4));
        else if (what === 2 && running !== null) w.put(running, 'waiting');
        else if (what === 3 && asking !== null) w.put(asking, 'running');
        else if (what === 4) w.state.together = 1 + roll(4);
        else if (what === 5 && running !== null) w.ends(running, { status: 'failed' });
        else if (what === 6 && running !== null && running.startsWith('plan')) {
          const until = roll(2) === 0 ? null : w.clock.now() + HOUR;
          w.ends(running, { status: 'failed', waitsFor: { for: 'limit', until } });
        } else if (what === 7) await w.clock.advance(HOUR + 1);
        else if (what === 8) w.state.refuse = roll(4) === 0;
        else if (running !== null) w.ends(running);
        // Sometimes the next thing happens before the last one is through.
        if (roll(3) > 0) await w.settle();
        if (what === 4) {
          w.queue.pump();
          w.runner.toolsChanged();
        }
        holds(`step ${step} (${what})`);
      }

      // From here on nothing goes wrong: everything that waits has to come to its end.
      w.state.refuse = false;
      for (let round = 0; round < 400; round++) {
        await w.settle();
        holds(`round ${round}`);
        const asking = one('waiting');
        const running = one('running');
        if (asking !== null) w.put(asking, 'running');
        else if (running !== null) w.ends(running);
        else if (w.queue.list().waiting.length === 0 && w.runningPlans() === 0) break;
        else {
          w.queue.resume();
          await w.clock.advance(HOUR + 1);
        }
      }
      expect(w.queue.list().waiting, `seed ${seed}`).toEqual([]);
      expect(w.runningPlans(), `seed ${seed}`).toBe(0);
    }
  }, 120_000);
});
