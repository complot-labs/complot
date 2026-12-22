import { describe, expect, it } from 'vitest';
import type { ShipAction, ShipFacts, ShipReason } from '../../shared/git';
import { CHECKS_START_MS, type PullRequestSummary } from '../../shared/hosting';
import { decide, mergeBlocker } from './plan';

const repo = { host: 'github', owner: 'acme', name: 'widgets' } as const;
const HEAD = 'a'.repeat(40);
const NOW = 10 * 60_000;

function facts(overrides: Partial<ShipFacts> = {}): ShipFacts {
  return {
    root: 'C:\\work\\widgets',
    branch: 'feature',
    head: HEAD,
    defaultBranch: 'main',
    onDefault: false,
    upstream: 'origin/feature',
    upstreamGone: false,
    ahead: 0,
    behind: 0,
    remote: 'origin',
    changes: { files: 0, added: 0, removed: 0 },
    conflicts: 0,
    operation: null,
    baseRef: 'origin/main',
    aheadOfBase: 0,
    unpublished: 0,
    repo,
    connected: true,
    pullRequest: null,
    pullRequestKnown: true,
    ...overrides,
  };
}

function pr(overrides: Partial<PullRequestSummary> = {}): PullRequestSummary {
  return {
    repo,
    number: 7,
    title: 'Add the thing',
    url: 'https://github.com/acme/widgets/pull/7',
    state: 'open',
    draft: false,
    headBranch: 'feature',
    headSha: HEAD,
    baseBranch: 'main',
    author: 'someone',
    createdAt: 0,
    updatedAt: 0,
    mergedAt: null,
    mergeable: true,
    mergeableState: 'clean',
    reviewDecision: null,
    checks: { state: 'passed', total: 1, passed: 1, failed: 0, pending: 0 },
    ...overrides,
  };
}

const changes = { files: 2, added: 10, removed: 3 };

interface Row {
  readonly name: string;
  readonly facts: ShipFacts;
  readonly isRepository?: boolean;
  readonly busy?: boolean;
  readonly action: ShipAction;
  readonly reason: ShipReason;
  readonly newBranch?: boolean;
}

describe('what a copy brought from the project folder', () => {
  const plan = (overrides: Partial<ShipFacts>) =>
    decide({
      folder: 'C:\\work\\widgets',
      isRepository: true,
      busy: false,
      facts: facts({ changes, upstream: null, ...overrides }),
      now: NOW,
    });

  it('is not pushed to a commit while the thread has nothing of its own', () => {
    expect(plan({ brought: true })).toMatchObject({ action: 'nothing', reason: 'brought' });
    expect(plan({ brought: true, repo: null })).toMatchObject({ action: 'nothing' });
    expect(plan({ brought: true, remote: null, repo: null })).toMatchObject({ action: 'nothing' });
  });

  it('is as any other change otherwise', () => {
    expect(plan({})).toMatchObject({ action: 'commitPushOpen', reason: 'changes' });
    expect(plan({ brought: true, pullRequest: pr() })).toMatchObject({ action: 'commitPush' });
    expect(plan({ brought: true, conflicts: 1 })).toMatchObject({ reason: 'conflicts' });
  });
});

/** Every row of the matrix documented in plan.ts, in order. */
const rows: Row[] = [
  {
    name: '1 not a repository',
    facts: facts(),
    isRepository: false,
    action: 'nothing',
    reason: 'notRepository',
  },
  { name: '2 busy', facts: facts({ changes }), busy: true, action: 'nothing', reason: 'busy' },
  {
    name: '3 conflicts',
    facts: facts({ changes, conflicts: 1 }),
    action: 'nothing',
    reason: 'conflicts',
  },
  {
    name: '4 rebase in progress',
    facts: facts({ operation: 'rebase' }),
    action: 'nothing',
    reason: 'operationInProgress',
  },
  {
    name: '5 detached',
    facts: facts({ branch: null, changes }),
    action: 'nothing',
    reason: 'detached',
  },
  {
    name: '6 unborn with changes',
    facts: facts({ head: null, changes }),
    action: 'commit',
    reason: 'unborn',
  },
  { name: '7 unborn, nothing', facts: facts({ head: null }), action: 'nothing', reason: 'unborn' },
  {
    name: '8 default branch, hosted',
    facts: facts({ branch: 'main', onDefault: true, upstream: 'origin/main', changes }),
    action: 'commitPushOpen',
    reason: 'changesOnDefault',
    newBranch: true,
  },
  {
    name: '9 default branch, not hosted',
    facts: facts({ branch: 'main', onDefault: true, repo: null, changes }),
    action: 'commitPush',
    reason: 'changesOnDefault',
    newBranch: true,
  },
  {
    name: '10 default branch, no remote',
    facts: facts({
      branch: 'main',
      onDefault: true,
      remote: null,
      repo: null,
      upstream: null,
      changes,
    }),
    action: 'commit',
    reason: 'changesNoRemote',
  },
  {
    name: '11 changes while behind',
    facts: facts({ behind: 2, changes }),
    action: 'commit',
    reason: 'changesBehindUpstream',
  },
  {
    name: '12 changes, no remote',
    facts: facts({ remote: null, repo: null, upstream: null, changes }),
    action: 'commit',
    reason: 'changesNoRemote',
  },
  {
    name: '13 changes, pull request open',
    facts: facts({ changes, pullRequest: pr() }),
    action: 'commitPush',
    reason: 'changesPullRequestOpen',
  },
  {
    name: '14 changes, remote not hosted',
    facts: facts({ changes, repo: null }),
    action: 'commitPush',
    reason: 'changesNotHosted',
  },
  { name: '15 changes', facts: facts({ changes }), action: 'commitPushOpen', reason: 'changes' },
  {
    name: '16 nothing, no remote',
    facts: facts({ remote: null, repo: null, upstream: null }),
    action: 'nothing',
    reason: 'noRemote',
  },
  {
    name: '17 merged at this commit (upstream deleted)',
    facts: facts({ upstreamGone: true, pullRequest: pr({ state: 'merged' }) }),
    action: 'nothing',
    reason: 'merged',
  },
  {
    name: '17 closed at this commit',
    facts: facts({ pullRequest: pr({ state: 'closed' }) }),
    action: 'nothing',
    reason: 'closed',
  },
  {
    name: '18 diverged',
    facts: facts({ ahead: 1, behind: 1 }),
    action: 'sync',
    reason: 'diverged',
  },
  { name: '19 behind', facts: facts({ behind: 3 }), action: 'pull', reason: 'behind' },
  {
    name: '20 ahead, pull request open',
    facts: facts({ ahead: 1, pullRequest: pr() }),
    action: 'push',
    reason: 'aheadPullRequestOpen',
  },
  { name: '20 ahead, can open', facts: facts({ ahead: 1 }), action: 'pushOpen', reason: 'ahead' },
  {
    name: '20 ahead, not hosted',
    facts: facts({ ahead: 1, repo: null }),
    action: 'push',
    reason: 'ahead',
  },
  {
    name: '20 ahead on the default branch',
    facts: facts({ branch: 'main', onDefault: true, upstream: 'origin/main', ahead: 1 }),
    action: 'push',
    reason: 'ahead',
  },
  {
    name: '21 never pushed, can open',
    facts: facts({ upstream: null, unpublished: 2 }),
    action: 'pushOpen',
    reason: 'unpublished',
  },
  {
    name: '21 upstream gone, not hosted',
    facts: facts({ upstreamGone: true, unpublished: 1, repo: null }),
    action: 'push',
    reason: 'unpublished',
  },
  {
    name: '17 before 21: merged then upstream deleted, new commit not pushed is still offered',
    facts: facts({
      upstreamGone: true,
      unpublished: 1,
      head: 'b'.repeat(40),
      pullRequest: pr({ state: 'merged' }),
    }),
    action: 'pushOpen',
    reason: 'unpublished',
  },
  {
    name: '22 ready to merge',
    facts: facts({ pullRequest: pr() }),
    action: 'merge',
    reason: 'readyToMerge',
  },
  {
    name: '23 draft',
    facts: facts({ pullRequest: pr({ draft: true }) }),
    action: 'view',
    reason: 'draft',
  },
  {
    name: '23 checks failed',
    facts: facts({
      pullRequest: pr({ checks: { state: 'failed', total: 2, passed: 1, failed: 1, pending: 0 } }),
    }),
    action: 'view',
    reason: 'checksFailed',
  },
  {
    name: '23 checks pending',
    facts: facts({
      pullRequest: pr({ checks: { state: 'pending', total: 1, passed: 0, failed: 0, pending: 1 } }),
    }),
    action: 'view',
    reason: 'checksPending',
  },
  {
    name: '23 changes requested',
    facts: facts({ pullRequest: pr({ reviewDecision: 'changesRequested' }) }),
    action: 'view',
    reason: 'changesRequested',
  },
  {
    name: '23 conflicts on the host',
    facts: facts({ pullRequest: pr({ mergeable: false, mergeableState: 'dirty' }) }),
    action: 'view',
    reason: 'notMergeable',
  },
  {
    name: '24 ready to open',
    facts: facts({ aheadOfBase: 3 }),
    action: 'open',
    reason: 'readyToOpen',
  },
  { name: '25 up to date', facts: facts(), action: 'nothing', reason: 'upToDate' },
  {
    name: '25 default branch in sync',
    facts: facts({ branch: 'main', onDefault: true, upstream: 'origin/main', aheadOfBase: 0 }),
    action: 'nothing',
    reason: 'upToDate',
  },
];

describe('next step matrix', () => {
  for (const row of rows) {
    it(row.name, () => {
      const plan = decide({
        folder: 'C:\\work\\widgets',
        isRepository: row.isRepository ?? true,
        busy: row.busy ?? false,
        facts: row.facts,
        now: NOW,
      });
      expect({ action: plan.action, reason: plan.reason, newBranch: plan.newBranch }).toEqual({
        action: row.action,
        reason: row.reason,
        newBranch: row.newBranch ?? false,
      });
    });
  }

  it('asks for a connection only for hosted actions while disconnected', () => {
    const offline = (f: Partial<ShipFacts>) =>
      decide({
        folder: 'x',
        isRepository: true,
        busy: false,
        facts: facts({ connected: false, ...f }),
        now: 1,
      });
    expect(offline({ changes }).needsConnection).toBe(true);
    expect(offline({ ahead: 1 }).needsConnection).toBe(true);
    expect(offline({ ahead: 1, repo: null }).needsConnection).toBe(false);
    expect(offline({ behind: 1 }).needsConnection).toBe(false);
    expect(offline({ changes, remote: null, repo: null }).needsConnection).toBe(false);
  });

  it('offers no merge until the checks of a new commit had time to start', () => {
    const none = { state: 'none', total: 0, passed: 0, failed: 0, pending: 0 } as const;
    const at = (now: number, pull: Partial<PullRequestSummary>) => {
      const { action, reason } = decide({
        folder: 'x',
        isRepository: true,
        busy: false,
        facts: facts({ pullRequest: pr({ checks: none, ...pull }) }),
        now,
      });
      return { action, reason };
    };
    const opened = 1_000_000;
    const waits = { action: 'view', reason: 'checksPending' };
    const ready = { action: 'merge', reason: 'readyToMerge' };
    expect(at(opened + 1000, { updatedAt: opened })).toEqual(waits);
    // A clock a little behind the service's is still "just now"; one far behind is not believed.
    expect(at(opened - 5000, { updatedAt: opened })).toEqual(waits);
    expect(at(opened - 10 * 60_000, { updatedAt: opened })).toEqual(ready);
    // A repository with no checks at all is ready once they had their chance.
    expect(at(opened + CHECKS_START_MS, { updatedAt: opened })).toEqual(ready);
    expect(at(opened + 1000, { updatedAt: opened, checks: pr().checks })).toEqual(ready);
  });

  it('names the first merge blocker', () => {
    expect(mergeBlocker(pr())).toBeNull();
    expect(mergeBlocker(pr({ mergeable: null }))).toBe('checksPending');
    expect(mergeBlocker(pr({ mergeableState: 'blocked' }))).toBe('notMergeable');
    expect(mergeBlocker(pr({ mergeableState: 'behind' }))).toBe('notMergeable');
    expect(mergeBlocker(pr({ reviewDecision: 'reviewRequired' }))).toBe('notMergeable');
    expect(mergeBlocker(pr({ draft: true, reviewDecision: 'changesRequested' }))).toBe('draft');
  });
});
