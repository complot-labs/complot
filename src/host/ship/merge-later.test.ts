import { afterEach, describe, expect, it } from 'vitest';
import type { MergeMethod, PullRequestDetail, RepoRef } from '../../shared/hosting';
import { RpcError } from '../../shared/rpc/errors';
import type { PendingMerge } from '../../shared/ship';
import { silent } from '../git/testing/sandbox';
import { type Database, openDatabase } from '../kernel/database';
import { runMigrations } from '../kernel/migrations';
import { MergeLater } from './merge-later';
import { shipMigrations } from './watch';

const repo: RepoRef = { host: 'github', owner: 'acme', name: 'widgets' };
const HEAD = 'a'.repeat(40);
const checks = (state: 'none' | 'pending' | 'passed' | 'failed') => ({
  state,
  total: state === 'none' ? 0 : 2,
  passed: state === 'passed' ? 2 : 0,
  failed: state === 'failed' ? 1 : 0,
  pending: state === 'pending' ? 2 : 0,
});

function detail(overrides: Partial<PullRequestDetail> = {}): PullRequestDetail {
  return {
    repo,
    number: 7,
    title: 'Add retries',
    url: 'https://github.com/acme/widgets/pull/7',
    state: 'open',
    draft: false,
    headBranch: 'retries',
    headSha: HEAD,
    baseBranch: 'main',
    author: 'pat',
    createdAt: 1,
    updatedAt: 1,
    mergedAt: null,
    mergeable: true,
    mergeableState: 'clean',
    reviewDecision: null,
    checks: checks('pending'),
    body: '',
    checkRuns: [],
    reviews: [],
    threads: [],
    comments: [],
    allowedMergeMethods: ['squash', 'merge'],
    requestedReviewers: [],
    blockedReason: 'checksPending',
    ...overrides,
  };
}

interface World {
  readonly db: Database;
  later: MergeLater;
  pull: PullRequestDetail;
  readonly merged: { method: MergeMethod | null; head: string | null }[];
  readonly notes: ('moved' | 'refused')[];
  readonly said: (PendingMerge | null)[];
  readonly nudged: string[];
  fail: RpcError | null;
  again(): MergeLater;
}

const worlds: World[] = [];
afterEach(() => {
  for (const world of worlds.splice(0)) {
    world.later.stop();
    world.db.close();
  }
});

function world(): World {
  const db = openDatabase(':memory:');
  runMigrations(db, [{ domain: 'ship', migrations: shipMigrations }], silent);
  const make = (): MergeLater =>
    new MergeLater({
      db,
      log: silent,
      emit: (event, payload) => {
        if (event === 'pendingMergeChanged') {
          state.said.push((payload as { merge: PendingMerge | null }).merge);
        }
      },
      hosting: {
        pullRequest: async () => state.pull,
        mergePullRequest: async (_repo, _number, method, head) => {
          if (state.fail !== null) throw state.fail;
          state.merged.push({ method, head });
          state.pull = { ...state.pull, state: 'merged' };
          return state.pull;
        },
        nudge: (threadId) => state.nudged.push(threadId),
      },
      note: (_merge, why) => state.notes.push(why),
    });
  const state: World = {
    db,
    later: undefined as unknown as MergeLater,
    pull: detail(),
    merged: [],
    notes: [],
    said: [],
    nudged: [],
    fail: null,
    again: () => {
      state.later.stop();
      state.later = make();
      return state.later;
    },
  };
  state.later = make();
  worlds.push(state);
  return state;
}

const ask = (w: World, overrides: Partial<Parameters<MergeLater['ask']>[0]> = {}) =>
  w.later.ask({
    threadId: 't1',
    repo,
    number: 7,
    method: 'squash',
    expectedHead: HEAD,
    ...overrides,
  });

describe('merge when the checks pass', () => {
  it('waits while they run and merges the commit the person looked at when they pass', async () => {
    const w = world();
    expect(await ask(w)).toMatchObject({ number: 7, method: 'squash', headSha: HEAD });
    await w.later.look('t1', detail());
    expect(w.merged).toEqual([]);

    w.pull = detail({ checks: checks('passed'), blockedReason: null });
    // Two looks at once are one merge.
    await Promise.all([w.later.look('t1', w.pull), w.later.look('t1', w.pull)]);
    expect(w.merged).toEqual([{ method: 'squash', head: HEAD }]);
    expect(w.nudged).toEqual(['t1']);
    expect(w.later.of('t1')).toBeNull();
    expect(w.said.at(-1)).toBeNull();
    expect(w.notes).toEqual([]);
  });

  it('merges at once when they passed between the look and the press', async () => {
    const w = world();
    w.pull = detail({ checks: checks('passed'), blockedReason: null });
    expect(await ask(w)).toBeNull();
    expect(w.merged).toHaveLength(1);
  });

  it('is for one commit: a new one takes the word back and says so', async () => {
    const w = world();
    await ask(w);
    await w.later.look(
      't1',
      detail({ headSha: 'b'.repeat(40), checks: checks('passed'), blockedReason: null }),
    );
    expect(w.merged).toEqual([]);
    expect(w.later.of('t1')).toBeNull();
    expect(w.notes).toEqual(['moved']);
  });

  it('takes the word back when something needs the person', async () => {
    for (const change of [
      { checks: checks('failed') },
      { reviewDecision: 'changesRequested' as const },
      { mergeable: false, mergeableState: 'dirty' },
      { state: 'closed' as const },
      { state: 'merged' as const },
    ]) {
      const w = world();
      await ask(w);
      await w.later.look('t1', detail(change));
      expect(w.merged).toEqual([]);
      expect(w.later.of('t1')).toBeNull();
    }
  });

  it('refuses what cannot be promised', async () => {
    const w = world();
    const reason = async (change: Partial<PullRequestDetail>, params = {}) => {
      w.pull = detail(change);
      return ask(w, params).then(
        () => null,
        (error: RpcError) => (error.data as { reason: string }).reason,
      );
    };
    expect(await reason({}, { expectedHead: 'b'.repeat(40) })).toBe('headChanged');
    expect(await reason({}, { method: 'rebase' })).toBe('methodNotAllowed');
    expect(await reason({ state: 'closed' })).toBe('closed');
    expect(await reason({ checks: checks('none'), blockedReason: null })).toBe('unknown');
    expect(await reason({ checks: checks('failed'), blockedReason: 'checksFailed' })).toBe(
      'checksFailed',
    );
    expect(w.later.of('t1')).toBeNull();
  });

  it('does not take a missing check for one that passed, nor another pull request for this one', async () => {
    const w = world();
    await ask(w);
    await w.later.look('t1', detail({ checks: checks('none'), blockedReason: null }));
    await w.later.look('t1', detail({ number: 8, checks: checks('passed'), blockedReason: null }));
    expect(w.merged).toEqual([]);
    expect(w.later.of('t1')).not.toBeNull();
  });

  it('tries again when GitHub was out of reach, and stops when it refuses', async () => {
    const w = world();
    await ask(w);
    const passed = detail({ checks: checks('passed'), blockedReason: null });
    w.fail = new RpcError('hosting.network', 'offline');
    await w.later.look('t1', passed);
    expect(w.later.of('t1')).not.toBeNull();
    w.fail = new RpcError('hosting.not_mergeable', 'no', { reason: 'blocked' });
    await w.later.look('t1', passed);
    expect(w.later.of('t1')).toBeNull();
    expect(w.notes).toEqual(['refused']);
  });

  it('outlives a restart: what passed meanwhile is merged when the app is back', async () => {
    const w = world();
    await ask(w);
    w.pull = detail({ checks: checks('passed'), blockedReason: null });
    w.again().start();
    await expect.poll(() => w.merged.length).toBe(1);
    expect(w.later.of('t1')).toBeNull();
  });

  it('is taken back by the person', async () => {
    const w = world();
    await ask(w);
    w.later.drop('t1');
    await w.later.look('t1', detail({ checks: checks('passed'), blockedReason: null }));
    expect(w.merged).toEqual([]);
    expect(w.notes).toEqual([]);
  });
});
