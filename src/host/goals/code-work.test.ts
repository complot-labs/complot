import { describe, expect, it } from 'vitest';
import type { ToolWait } from '../../shared/agents';
import type { TurnChecks } from '../../shared/checks';
import type { CodeResult } from '../../shared/goals';
import type { Thread, ThreadState } from '../../shared/sessions';
import { FakeClock, flush } from '../agents/testing';
import { type Database, openDatabase } from '../kernel/database';
import { runMigrations } from '../kernel/migrations';
import type { SessionsEvent, TurnOutcome } from '../sessions/engine/service';
import { silent } from '../sessions/engine/testing';
import { CodeWorks } from './code-work';
import { type CodeWork, CodeWorkStore, goalsMigrations } from './store';

/** A thread of Code is over when its turn, its queue and its project's checks are. */

const START = Date.parse('2026-12-21T09:00:00Z');

/** `from`: what an earlier run of the app left (its database, its threads). */
function world(
  options: { checks?: boolean; from?: { db: Database; threads: Map<string, Thread> } } = {},
) {
  const db = options.from?.db ?? openDatabase(':memory:');
  if (options.from === undefined) {
    runMigrations(db, [{ domain: 'goals', migrations: goalsMigrations }], silent);
  }
  const clock = new FakeClock(START);
  const store = new CodeWorkStore(db);
  const threads = options.from?.threads ?? new Map<string, Thread>();
  const sent: { threadId: string; text: string; origin: unknown }[] = [];
  const back: string[] = [];
  const over: { work: CodeWork; code: CodeResult | null }[] = [];
  const started: { firstMessage: string; workspace: string; origin: unknown }[] = [];
  const checks = new Map<string, TurnChecks>();
  const waits: { now: ToolWait | null } = { now: null };
  const places = { free: true };
  const finding = { now: Promise.resolve() as Promise<void> };
  let listener: (event: SessionsEvent) => void = () => undefined;
  const state = (id: string, next: ThreadState, more: Partial<Thread> = {}): void => {
    const thread = { ...(threads.get(id) as Thread), state: next, ...more };
    threads.set(id, thread);
    listener({ type: 'threadChanged', thread });
  };
  const works = new CodeWorks({
    clock,
    log: silent,
    store,
    sessions: {
      thread: ({ id }) => threads.get(id) ?? null,
      send: async (params) => {
        sent.push({ threadId: params.threadId, text: params.text, origin: params.origin });
        state(params.threadId, 'running');
        return { turnId: 'next', queuedId: null };
      },
      interrupt: async () => undefined,
      items: () => ({ items: [], hasMore: false }) as never,
      subscribe: (given) => {
        listener = given as typeof listener;
        return () => undefined;
      },
    },
    code: {
      startThread: async (params) => {
        started.push(params);
        const id = `code-${started.length}`;
        const thread = {
          id,
          state: 'running',
          queued: [],
          providerId: 'demo',
          pendingRequestId: null,
          scope: { kind: 'project', projectId: 'shop' },
        } as unknown as Thread;
        threads.set(id, thread);
        return { thread, workspace: {} as never };
      },
      carry: async () => ({
        folder: 'x',
        branch: 'complot/banner',
        files: [{ path: 'src/a.ts', status: 'added' }],
      }),
      workspace: () => null,
      changed: () => ({ added: 12, removed: 3 }),
    },
    checks: () =>
      options.checks === false
        ? null
        : {
            turns: (id) => [...checks.values()].filter((run) => run.threadId === id),
            found: () => finding.now,
            send: async (threadId, turnId) => {
              back.push(turnId);
              state(threadId, 'running');
            },
          },
    hosting: () => null,
    hasPlace: () => places.free,
    waitOn: () => waits.now,
    waitAfter: (_thread, outcome) => outcome.waitsFor ?? null,
    moved: () => undefined,
    ended: (work, code) => over.push({ work, code }),
  });
  works.start();
  const begin = () =>
    works.begin({
      agentId: 'Vera',
      agentName: 'Vera',
      project: { id: 'shop', name: 'shop' },
      goalId: null,
      task: null,
      title: 'Banner',
      text: 'Build the banner (framed)',
      said: 'Build the banner',
      fromThreadId: 'main',
      tool: { providerId: 'demo', controls: {} },
    });
  const turnEnds = (threadId: string, turnId: string, more: Partial<TurnOutcome> = {}): void => {
    state(threadId, more.status === 'failed' ? 'failed' : 'idle');
    listener({
      type: 'turnEnded',
      outcome: { threadId, turnId, status: 'completed', text: 'Done', error: null, ...more },
    });
  };
  const closed = (threadId: string, turnId: string, files: number): void =>
    works.onTurn({
      type: 'closed',
      threadId,
      turnId,
      projectId: 'shop',
      folder: 'x',
      tree: 't',
      files,
    });
  const run = (threadId: string, turnId: string, how: 'running' | 'passed' | 'failed'): void => {
    checks.set(turnId, {
      threadId,
      turnId,
      state: how === 'running' ? 'running' : 'done',
      results: [
        {
          id: 'script:test',
          name: 'test',
          command: 'pnpm test',
          kind: 'test',
          tests: true,
          status: how,
          ms: null,
          exitCode: null,
          reused: false,
        },
      ],
      testsLeft: 0,
      startedAt: START,
      endedAt: null,
      sentAt: null,
    });
    works.onChecks(threadId, turnId);
  };
  return {
    waits,
    back,
    begin,
    clock,
    closed,
    db,
    finding,
    over,
    places,
    run,
    sent,
    started,
    state,
    store,
    threads,
    turnEnds,
    works,
  };
}

describe('work handed to Code', () => {
  it('that was asking when the app closed waits for the person: nothing is sent, his press goes on', async () => {
    const asked = { requestId: 'r', itemId: 'i', turnId: 't', title: 'Run git push?', at: START };
    /** The app closes on what the thread's tool asks, and opens again on the same data. */
    const reopened = async () => {
      const first = world();
      const work = await first.begin();
      const id = work.threadId as string;
      first.works.stop();
      first.state(id, 'idle', { lapsed: { ...asked, type: 'approval' } });
      return { id, work, w: world({ from: first }) };
    };
    const { id, work, w } = await reopened();
    await flush();
    expect(w.sent).toEqual([]);
    const open = w.store.get(work.id) as CodeWork;
    expect(open.state).toBe('working');
    expect(w.works.holdOf(open)).toEqual({
      kind: 'person',
      verb: 'review',
      questionId: null,
      text: 'Run git push?',
    });
    // Asked again: the turn that starts is the work's.
    w.state(id, 'running', { lapsed: null });
    w.turnEnds(id, 'next');
    w.closed(id, 'next', 0);
    await flush();
    expect(w.over[0]?.work.state).toBe('answered');

    // Let go: it is over, and nothing ran.
    const other = await reopened();
    other.w.state(other.id, 'idle', { lapsed: null });
    await flush();
    expect(other.w.over[0]?.work.state).toBe('stopped');
    expect(other.w.sent).toEqual([]);
  });

  it('is a thread in a worktree of its own, marked with who started it', async () => {
    const w = world();
    const work = await w.begin();
    expect(w.started[0]).toMatchObject({
      workspace: 'worktree',
      firstMessage: 'Build the banner (framed)',
      origin: { kind: 'agent', agentId: 'Vera', said: 'Build the banner' },
    });
    expect(w.store.ofThread(work.threadId as string)?.id).toBe(work.id);
  });

  it('is over once the checks of its last turn ran, with facts read from git', async () => {
    const w = world();
    const { threadId } = await w.begin();
    const id = threadId as string;
    w.turnEnds(id, 'one');
    w.closed(id, 'one', 1);
    w.run(id, 'one', 'running');
    await w.clock.advance(600_000);
    expect(w.over).toHaveLength(0);
    w.run(id, 'one', 'passed');
    await flush();
    expect(w.over[0]?.work.state).toBe('answered');
    expect(w.over[0]?.code).toMatchObject({
      branch: 'complot/banner',
      files: 1,
      added: 12,
      checks: { passed: ['test'], failed: [] },
    });
  });

  it('sends failed checks back once by itself, then says they failed', async () => {
    const w = world();
    const id = (await w.begin()).threadId as string;
    w.turnEnds(id, 'one');
    w.closed(id, 'one', 1);
    w.run(id, 'one', 'failed');
    expect(w.back).toEqual(['one']);
    expect(w.over).toHaveLength(0);
    w.turnEnds(id, 'two');
    w.closed(id, 'two', 1);
    w.run(id, 'two', 'failed');
    await flush();
    expect(w.back).toEqual(['one']);
    expect(w.over[0]?.code?.checks).toEqual({ passed: [], failed: ['test'] });
  });

  it('gave its place back at the limit, and goes on when there is one again', async () => {
    const w = world();
    const id = (await w.begin()).threadId as string;
    const until = w.clock.now() + 3_600_000;
    w.turnEnds(id, 'one', { status: 'failed', waitsFor: { for: 'limit', until } });
    w.places.free = false;
    await w.clock.advance(3_600_001);
    expect(w.sent).toHaveLength(0);
    expect(w.works.isInLine()).toBe(true);
    expect(w.works.holdOf(w.store.ofThread(id) as CodeWork)).toEqual({ kind: 'turn' });
    w.works.goOn();
    expect(w.sent).toHaveLength(0);
    w.places.free = true;
    w.works.goOn();
    await flush();
    expect(w.sent).toHaveLength(1);
    expect(w.works.isInLine()).toBe(false);
  });

  it('does not wait for checks a project does not have', async () => {
    const w = world();
    const id = (await w.begin()).threadId as string;
    w.turnEnds(id, 'one');
    w.closed(id, 'one', 1);
    await flush();
    expect(w.over).toHaveLength(1);
  });

  it('waits for the checks to be found, however slow the machine is', async () => {
    const w = world();
    const id = (await w.begin()).threadId as string;
    let found = (): void => undefined;
    w.finding.now = new Promise((resolve) => {
      found = resolve;
    });
    w.turnEnds(id, 'one');
    w.closed(id, 'one', 1);
    await w.clock.advance(600_000);
    expect(w.over).toHaveLength(0);
    w.run(id, 'one', 'running');
    found();
    await flush();
    expect(w.over).toHaveLength(0);
    w.run(id, 'one', 'passed');
    await flush();
    expect(w.over[0]?.code?.checks).toEqual({ passed: ['test'], failed: [] });
  });

  it('goes on once after a failed turn, and is a failure after the second', async () => {
    const w = world();
    const id = (await w.begin()).threadId as string;
    w.turnEnds(id, 'one', { status: 'failed', error: 'Lost the network' });
    await flush();
    expect(w.sent[0]?.text).toContain('Lost the network');
    w.turnEnds(id, 'two', { status: 'failed', error: 'Lost it again' });
    await flush();
    expect(w.sent).toHaveLength(1);
    expect(w.over[0]?.work).toMatchObject({ state: 'failed', error: 'Lost it again' });
  });

  it('waits for the reset at a limit, as often as it takes', async () => {
    const w = world();
    const id = (await w.begin()).threadId as string;
    for (const turn of ['one', 'two', 'three']) {
      const until = w.clock.now() + 3_600_000;
      w.turnEnds(id, turn, {
        status: 'failed',
        error: 'Limit reached',
        waitsFor: { for: 'limit', until },
      });
      expect(w.store.open()[0]).toMatchObject({ state: 'limited', until });
      await w.clock.advance(3_600_001);
    }
    expect(w.sent).toHaveLength(3);
    expect(w.over).toHaveLength(0);
  });

  it('goes on by itself once the person signed in', async () => {
    const w = world();
    const id = (await w.begin()).threadId as string;
    w.waits.now = { for: 'signIn', until: null };
    w.turnEnds(id, 'one', { status: 'failed', waitsFor: { for: 'signIn', until: null } });
    expect(w.works.holdOf(w.store.open()[0] as CodeWork)).toEqual({ kind: 'signIn', name: 'shop' });
    w.works.toolsChanged();
    expect(w.sent).toHaveLength(0);
    w.waits.now = null;
    w.works.toolsChanged();
    expect(w.sent).toHaveLength(1);
  });

  it('is stopped when the person stops it, and nobody sends it on', async () => {
    const w = world();
    const id = (await w.begin()).threadId as string;
    w.turnEnds(id, 'one', { status: 'interrupted', text: 'Half' });
    await flush();
    expect(w.over[0]?.work.state).toBe('stopped');
    expect(w.sent).toHaveLength(0);
  });

  it('follows the thread on when the person writes in it before it is over', async () => {
    const w = world();
    const id = (await w.begin()).threadId as string;
    w.turnEnds(id, 'one');
    w.state(id, 'running');
    await w.clock.advance(60_000);
    expect(w.over).toHaveLength(0);
    w.turnEnds(id, 'two', { text: 'With that too' });
    w.closed(id, 'two', 0);
    await flush();
    expect(w.over[0]?.work.text).toBe('With that too');
  });
});
