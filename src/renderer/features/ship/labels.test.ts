import { describe, expect, it } from 'vitest';
import { decide } from '../../../host/git/plan';
import { appMessageStrings } from '../../../shared/app-message/message';
import type { ShipFacts, ShipPlan, ShipResult } from '../../../shared/git';
import type { PullRequestSummary, RepoRef } from '../../../shared/hosting';
import {
  describePlan,
  effectiveAction,
  failureOf,
  goesByHost,
  menuOf,
  outcomeText,
  phasesOf,
  projectKey,
  resolveWords,
  withAction,
  withoutThread,
} from './labels';
import { shipStrings } from './strings';

const s = shipStrings.en;
const repo: RepoRef = { host: 'github', owner: 'acme', name: 'widgets' };
const HEAD = 'a'.repeat(40);
const changes = { files: 2, added: 10, removed: 3 };

function facts(overrides: Partial<ShipFacts> = {}): ShipFacts {
  return {
    root: 'C:/work/widgets',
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

function plan(
  overrides: Partial<ShipFacts> = {},
  more: { isRepository?: boolean; busy?: boolean } = {},
): ShipPlan {
  return decide({
    folder: 'C:/work/widgets',
    isRepository: more.isRepository ?? true,
    busy: more.busy ?? false,
    facts: facts(overrides),
    now: 0,
  });
}

interface Row {
  readonly row: string;
  readonly plan: ShipPlan;
  /** The button's label; null when there is no button. */
  readonly label: string | null;
  /** The quiet state shown instead; null when there is a button (or nothing at all). */
  readonly quiet: string | null;
}

const onMain = { branch: 'main', onDefault: true, upstream: 'origin/main' } as const;

/** Every row of the matrix in `host/git/plan.ts`, in its order, with what the button says. */
const MATRIX: readonly Row[] = [
  { row: '1 not a repository', plan: plan({}, { isRepository: false }), label: null, quiet: null },
  {
    row: '2 an app action is running',
    plan: plan({}, { busy: true }),
    label: null,
    quiet: 'Git is busy',
  },
  { row: '3 conflicts', plan: plan({ conflicts: 2, changes }), label: null, quiet: '2 conflicts' },
  {
    row: '4 operation in progress',
    plan: plan({ operation: 'rebase', changes }),
    label: null,
    quiet: 'Rebase in progress',
  },
  { row: '5 detached', plan: plan({ branch: null, changes }), label: null, quiet: 'Detached HEAD' },
  {
    row: '6 unborn with changes',
    plan: plan({ head: null, changes }),
    label: 'Commit',
    quiet: null,
  },
  { row: '7 unborn, clean', plan: plan({ head: null }), label: null, quiet: 'No commits yet' },
  {
    row: '8 changes on default, hosted',
    plan: plan({ ...onMain, changes }),
    label: 'Open pull request',
    quiet: null,
  },
  {
    row: '9 changes on default, not hosted',
    plan: plan({ ...onMain, changes, repo: null }),
    label: 'Commit & push',
    quiet: null,
  },
  {
    row: '10 changes on default, no remote',
    plan: plan({ ...onMain, changes, remote: null, upstream: null, repo: null }),
    label: 'Commit',
    quiet: null,
  },
  {
    row: '11 changes, behind the upstream',
    plan: plan({ changes, behind: 2 }),
    label: 'Commit',
    quiet: null,
  },
  {
    row: '12 changes, no remote',
    plan: plan({ changes, remote: null, upstream: null, repo: null }),
    label: 'Commit',
    quiet: null,
  },
  {
    row: '13 changes, pull request open',
    plan: plan({ changes, pullRequest: pr() }),
    label: 'Commit & push',
    quiet: null,
  },
  {
    row: '14 changes, remote not hosted',
    plan: plan({ changes, repo: null }),
    label: 'Commit & push',
    quiet: null,
  },
  {
    row: '15 changes on a feature branch',
    plan: plan({ changes }),
    label: 'Open pull request',
    quiet: null,
  },
  {
    row: '16 clean, no remote',
    plan: plan({ remote: null, upstream: null, repo: null }),
    label: null,
    quiet: 'No remote',
  },
  {
    row: '17 merged at this commit',
    plan: plan({ pullRequest: pr({ state: 'merged', mergedAt: 1 }) }),
    label: null,
    quiet: 'Merged',
  },
  {
    row: '17 closed at this commit',
    plan: plan({ pullRequest: pr({ state: 'closed' }) }),
    label: null,
    quiet: 'Closed',
  },
  { row: '18 diverged', plan: plan({ ahead: 1, behind: 2 }), label: null, quiet: 'Diverged' },
  { row: '19 behind', plan: plan({ behind: 2 }), label: 'Pull', quiet: null },
  {
    row: '20 ahead, pull request open',
    plan: plan({ ahead: 1, pullRequest: pr() }),
    label: 'Push',
    quiet: null,
  },
  {
    row: '20 ahead, nothing open',
    plan: plan({ ahead: 1, aheadOfBase: 3 }),
    label: 'Open pull request',
    quiet: null,
  },
  {
    row: '20 ahead on the default branch',
    plan: plan({ ...onMain, ahead: 1 }),
    label: 'Push',
    quiet: null,
  },
  {
    row: '21 unpublished branch',
    plan: plan({ upstream: null, unpublished: 2, aheadOfBase: 2 }),
    label: 'Open pull request',
    quiet: null,
  },
  {
    row: '21 unpublished, not hosted',
    plan: plan({ upstream: null, unpublished: 2, repo: null }),
    label: 'Push',
    quiet: null,
  },
  { row: '22 ready to merge', plan: plan({ pullRequest: pr() }), label: 'Merge', quiet: null },
  {
    row: '23 draft',
    plan: plan({ pullRequest: pr({ draft: true }) }),
    label: 'View pull request',
    quiet: null,
  },
  {
    row: '23 checks failed',
    plan: plan({
      pullRequest: pr({ checks: { state: 'failed', total: 2, passed: 1, failed: 1, pending: 0 } }),
    }),
    label: 'View pull request',
    quiet: null,
  },
  {
    row: '23 checks pending',
    plan: plan({
      pullRequest: pr({ checks: { state: 'pending', total: 2, passed: 1, failed: 0, pending: 1 } }),
    }),
    label: 'View pull request',
    quiet: null,
  },
  {
    row: '23 changes requested',
    plan: plan({ pullRequest: pr({ reviewDecision: 'changesRequested' }) }),
    label: 'View pull request',
    quiet: null,
  },
  {
    row: '23 not mergeable',
    plan: plan({ pullRequest: pr({ mergeable: false, mergeableState: 'dirty' }) }),
    label: 'View pull request',
    quiet: null,
  },
  {
    row: '24 published, commits the base lacks',
    plan: plan({ aheadOfBase: 3 }),
    label: 'Open pull request',
    quiet: null,
  },
  { row: '25 up to date', plan: plan(), label: null, quiet: 'Up to date' },
];

describe('the git action', () => {
  it.each(MATRIX)('row $row', ({ plan: decided, label, quiet }) => {
    const view = describePlan(decided, null, s);
    expect(view.label).toBe(label);
    expect(view.quiet?.text ?? null).toBe(quiet);
    // A button and a quiet state never show together, and a quiet state always says why.
    expect(view.label !== null && view.quiet !== null).toBe(false);
    if (view.quiet !== null) expect(view.quiet.why.length).toBeGreaterThan(0);
    if (view.label !== null) expect(view.icon).not.toBeNull();
  });

  it('covers every row of the matrix', () => {
    const rows = new Set(MATRIX.map((entry) => Number.parseInt(entry.row, 10)));
    for (let row = 1; row <= 25; row++) expect(rows.has(row), `row ${row}`).toBe(true);
  });

  it('has a label for every step in both languages', () => {
    for (const words of [shipStrings.en, shipStrings.es]) {
      for (const { plan: decided } of MATRIX) {
        const view = describePlan(decided, null, words);
        if (view.action !== null) expect(view.label).toBe(words[view.action]);
      }
    }
  });

  it('names the outcome in at most four words and says the steps before it on hover', () => {
    for (const words of [shipStrings.en, shipStrings.es]) {
      for (const { plan: decided, row } of MATRIX) {
        const view = describePlan(decided, null, words);
        if (view.label === null) continue;
        const count = view.label.split(/\s+/).filter((word) => /\p{L}/u.test(word)).length;
        expect(count, `${row}: "${view.label}"`).toBeLessThanOrEqual(4);
      }
    }
    // Changes on a feature branch: the press commits and pushes on the way.
    expect(describePlan(plan({ changes }), null, s)).toMatchObject({
      action: 'commitPushOpen',
      label: 'Open pull request',
      tip: 'Commits and pushes first',
    });
    expect(describePlan(plan({ ahead: 1, aheadOfBase: 3 }), null, s)).toMatchObject({
      action: 'pushOpen',
      label: 'Open pull request',
      tip: 'Pushes first',
    });
    // A label that already names every step says nothing more.
    expect(describePlan(plan({ changes, repo: null }), null, s).tip).toBeNull();
    expect(describePlan(plan({ behind: 2 }), null, s).tip).toBeNull();
  });

  it('asks where the commit goes on the default branch, until an answer is remembered', () => {
    const onDefault = plan({ ...onMain, changes });
    expect(describePlan(onDefault, null, s)).toMatchObject({
      label: 'Open pull request',
      asksBranch: true,
      newBranch: true,
    });
    // "New branch" remembered: the same step, no question.
    expect(describePlan(onDefault, 'branch', s)).toMatchObject({
      label: 'Open pull request',
      asksBranch: false,
      newBranch: true,
    });
    // "Commit to main" remembered: it never opens a pull request from main to main.
    expect(describePlan(onDefault, 'direct', s)).toMatchObject({
      action: 'commitPush',
      label: 'Commit & push',
      asksBranch: false,
      newBranch: false,
    });
    expect(effectiveAction(onDefault, 'direct')).toBe('commitPush');
    // Off the default branch the remembered answer changes nothing.
    const feature = plan({ changes });
    expect(describePlan(feature, 'direct', s)).toMatchObject({
      label: 'Open pull request',
      asksBranch: false,
      newBranch: false,
    });
  });

  it('needs a connection only for the steps that talk to the hosting service', () => {
    expect(plan({ changes, connected: false }).needsConnection).toBe(true);
    expect(plan({ changes, connected: false, pullRequest: pr() }).needsConnection).toBe(false);
    expect(plan({ behind: 1, connected: false }).needsConnection).toBe(false);
  });

  it('goes through the phases of each step, in order', () => {
    expect(phasesOf('commit', false)).toEqual(['naming', 'committing']);
    expect(phasesOf('commitPush', false)).toEqual(['naming', 'committing', 'pushing']);
    expect(phasesOf('commitPushOpen', true)).toEqual([
      'naming',
      'branching',
      'committing',
      'pushing',
      'opening',
    ]);
    expect(phasesOf('pushOpen', false)).toEqual(['pushing', 'opening']);
    expect(phasesOf('pull', false)).toEqual(['pulling']);
    expect(phasesOf('merge', false)).toEqual(['merging']);
    expect(phasesOf('view', false)).toEqual([]);
  });

  it('runs an individual action as the same plan with another step', () => {
    const base = plan({ changes });
    expect(withAction(base, 'commit')).toMatchObject({ action: 'commit', newBranch: false });
    expect(withAction(base, 'commit').facts).toBe(base.facts);
  });
});

describe('the actions behind the chevron', () => {
  it('lists only what applies', () => {
    expect(menuOf(plan({ changes }))).toMatchObject({
      commit: true,
      push: false,
      pull: false,
      open: null,
      view: false,
      newBranch: true,
      discardAll: true,
    });
    expect(menuOf(plan({ ahead: 2, aheadOfBase: 2 }))).toMatchObject({
      commit: false,
      push: true,
      open: 'pushOpen',
      discardAll: false,
    });
    expect(menuOf(plan({ aheadOfBase: 2 }))).toMatchObject({ push: false, open: 'open' });
    expect(menuOf(plan({ behind: 1 }))).toMatchObject({ pull: true, push: false, open: null });
    expect(menuOf(plan({ pullRequest: pr() }))).toMatchObject({ view: true, open: null });
    expect(menuOf(plan({ ahead: 1, behind: 1 }))).toMatchObject({
      push: false,
      pull: false,
      askSync: true,
    });
  });

  it('offers nothing while git is busy, and no commit during conflicts', () => {
    const busy = menuOf(plan({ changes }, { busy: true }));
    expect(Object.values(busy).every((value) => value === false || value === null)).toBe(true);
    expect(menuOf(plan({ conflicts: 1, changes }))).toMatchObject({
      commit: false,
      push: false,
      newBranch: false,
      discardAll: false,
    });
  });

  it('has a way out of conflicts and of an operation in progress: the agent, and giving it up', () => {
    // A merge or a rebase in the thread's own folder.
    for (const operation of ['merge', 'rebase', 'cherryPick', 'revert'] as const) {
      const stuck = plan({ conflicts: 2, changes, operation });
      expect(menuOf(stuck)).toMatchObject({ commit: false, agent: 'resolve', abort: operation });
      const resolved = plan({ changes, operation });
      expect(menuOf(resolved)).toMatchObject({ commit: false, agent: 'finish', abort: operation });
    }
    // Conflicts of a stash put back: nothing is in progress, so there is nothing to abort.
    expect(menuOf(plan({ conflicts: 1, changes }))).toMatchObject({
      agent: 'resolve',
      abort: null,
    });
    // A bisect holds no work, and a folder with nothing in progress needs no way out.
    expect(menuOf(plan({ operation: 'bisect' }))).toMatchObject({ agent: null, abort: null });
    expect(menuOf(plan({ changes }))).toMatchObject({ agent: null, abort: null });
  });

  it('tells the agent what is in progress, by git’s own name', () => {
    const words = (overrides: Partial<ShipFacts>) =>
      resolveWords(facts(overrides), appMessageStrings.en);
    expect(words({ conflicts: 1, operation: 'rebase' })).toContain('finish the rebase');
    expect(words({ conflicts: 1, operation: 'cherryPick' })).toContain('a cherry-pick in progress');
    expect(words({ conflicts: 1 })).toBe(appMessageStrings.en.resolve);
    expect(words({ operation: 'merge' })).toBe(appMessageStrings.en.finish('merge'));
  });

  it('says where the files came from while none is the thread’s, and still lets them be committed', () => {
    const theirs = plan({
      changes: { files: 24, added: 228, removed: 111 },
      upstream: null,
      brought: true,
    });
    expect(describePlan(theirs, null, s)).toMatchObject({
      action: null,
      quiet: { text: 'From the project folder', tone: 'neutral' },
    });
    expect(menuOf(theirs)).toMatchObject({ commit: true, push: false, open: null });
  });

  it('does not offer a pull request from the default branch', () => {
    expect(menuOf(plan({ ...onMain, ahead: 1 }))).toMatchObject({ push: true, open: null });
  });
});

function result(overrides: Partial<ShipResult>): ShipResult {
  return {
    operationId: 'op',
    action: 'commitPushOpen',
    ok: false,
    steps: [],
    branch: 'feature',
    commit: null,
    pushed: false,
    pullRequest: null,
    error: null,
    next: null,
    ...overrides,
  } as ShipResult;
}

describe('a failed run', () => {
  it('shows what the hook printed, one click away', () => {
    const view = failureOf(
      result({
        error: {
          code: 'git.hook_failed',
          message: 'pre-commit failed',
          data: { hook: 'pre-commit', output: 'lint: 2 problems\n' },
        },
      }),
      s,
    );
    expect(view).toMatchObject({
      title: 'A hook refused the commit',
      todo: 'Fix what it reports, then commit again',
      output: 'lint: 2 problems',
      kept: [],
      fix: null,
    });
  });

  it('says what a hook lacked in place of its words, which stay one click away', () => {
    const refused = (data: object) =>
      failureOf(
        result({ error: { code: 'git.hook_failed', message: 'A git hook stopped it', data } }),
        s,
      );
    const install = { folder: 'C:\\work\\widgets', command: 'pnpm install' };
    const output = "'tsc' is not recognized\n";
    expect(refused({ what: 'commit', output, install })).toMatchObject({
      title: s.failInstall,
      todo: s.failInstallDo,
      output: "'tsc' is not recognized",
      fix: 'install',
    });
    expect(refused({ what: 'push', output, install })).toMatchObject({
      todo: s.failInstallPushDo,
      fix: 'install',
    });
    // With them installed it refuses for reasons of its own.
    expect(refused({ what: 'commit', output })).toMatchObject({ title: s.failHook, fix: null });
    expect(refused({ what: 'push', output })).toMatchObject({ title: s.failHookPush, fix: null });
  });

  it('says the commit stayed when the push was rejected, and offers to pull', () => {
    const view = failureOf(
      result({
        commit: { sha: HEAD, subject: 'Add the thing' } as ShipResult['commit'],
        error: {
          code: 'git.push_rejected',
          message: 'rejected',
          data: { stderr: '! [rejected] feature -> feature (fetch first)' },
        },
      }),
      s,
    );
    expect(view?.title).toBe('The push was rejected');
    expect(view?.fix).toBe('pull');
    expect(view?.output).toContain('[rejected]');
    expect(view?.kept).toEqual([s.keptCommit('Add the thing')]);
  });

  it('offers to connect when GitHub is not connected, keeping what was pushed', () => {
    const view = failureOf(
      result({
        commit: { sha: HEAD, subject: 'Add the thing' } as ShipResult['commit'],
        pushed: true,
        error: { code: 'hosting.not_connected', message: 'no', data: { reason: 'never' } },
      }),
      s,
    );
    expect(view).toMatchObject({ title: 'GitHub is not connected', fix: 'connect' });
    expect(view?.kept).toEqual([s.keptCommit('Add the thing'), s.keptPush]);
  });

  it('names the missing permission', () => {
    const view = failureOf(
      result({ error: { code: 'hosting.forbidden', message: 'no', data: { needed: ['repo'] } } }),
      s,
    );
    expect(view?.todo).toContain('repo');
  });

  it('is silent for a run the person cancelled', () => {
    expect(
      failureOf(result({ error: { code: 'git.cancelled', message: '', data: null } }), s),
    ).toBeNull();
  });

  it('falls back to what git said', () => {
    const view = failureOf(
      result({ error: { code: 'git.failed', message: 'fatal: bad object', data: null } }),
      s,
    );
    expect(view).toMatchObject({ title: s.failed, todo: 'fatal: bad object' });
  });
});

describe('a finished run', () => {
  const step = (phase: string): ShipResult['steps'][number] =>
    ({ phase, state: 'done' }) as ShipResult['steps'][number];

  it('says the furthest thing it did', () => {
    expect(outcomeText(result({ ok: true, steps: [step('committing')] }), s)).toBe('Committed');
    expect(outcomeText(result({ ok: true, steps: [step('committing'), step('pushing')] }), s)).toBe(
      'Committed and pushed',
    );
    expect(outcomeText(result({ ok: true, steps: [step('pushing')] }), s)).toBe('Pushed');
    expect(
      outcomeText(
        result({
          ok: true,
          steps: [step('committing'), step('pushing'), step('opening')],
          pullRequest: pr({ number: 12 }),
        }),
        s,
      ),
    ).toBe('Pull request #12 opened');
    expect(outcomeText(result({ ok: true, steps: [step('merging')], pullRequest: pr() }), s)).toBe(
      'Merged #7',
    );
    expect(outcomeText(result({ ok: true, steps: [] }), s)).toBeNull();
  });
});

describe('the key a default-branch choice is remembered under', () => {
  it('is the same for the same folder however it is written', () => {
    expect(projectKey('C:\\Work\\Widgets\\')).toBe('c:/work/widgets');
    expect(projectKey('c:/work/widgets')).toBe('c:/work/widgets');
  });
});

describe('the way a thread’s work goes home', () => {
  it('is the code host’s once its pull request is open there, and after it was merged', () => {
    expect(goesByHost(facts({ pullRequest: pr() }))).toBe(true);
    // A squash leaves the branch ahead of its base: merged here too, the work would be there twice.
    const merged = facts({ pullRequest: pr({ state: 'merged' }), aheadOfBase: 3 });
    expect(goesByHost(merged)).toBe(true);
    expect(goesByHost({ ...merged, head: 'b'.repeat(40) })).toBe(true);
  });

  it('is this computer’s with no pull request, or one closed without a merge', () => {
    expect(goesByHost(facts())).toBe(false);
    expect(goesByHost(facts({ pullRequest: pr({ state: 'closed' }) }))).toBe(false);
  });
});

describe('a folder no thread works in (a project beside its terminals)', () => {
  /** What the bar offers there: the next step, and the menu behind it. */
  const at = (overrides: Partial<ShipFacts>) => {
    const next = plan(overrides);
    return {
      label: describePlan(next, null, s).label,
      quiet: describePlan(next, null, s).quiet?.text ?? null,
      asks: describePlan(next, null, s).asksBranch,
      menu: withoutThread(menuOf(next)),
    };
  };

  it('has the same next step as a thread’s: commit, push, open, and the question on main', () => {
    expect(at({ changes, remote: null, repo: null, upstream: null }).label).toBe(s.commit);
    expect(at({ changes, repo: null })).toMatchObject({ label: s.commitPush, asks: false });
    expect(at({ ahead: 1, aheadOfBase: 1, repo: null }).label).toBe(s.push);
    expect(at({ ahead: 1, aheadOfBase: 1 }).label).toBe(s.pushOpen);
    expect(at({ pullRequest: pr() }).label).toBe(s.merge);
    expect(at({ ...onMain, changes })).toMatchObject({ asks: true });
    expect(at({ ...onMain })).toMatchObject({ label: null, quiet: s.upToDate });
  });

  it('hands nothing to an agent, and still gives an operation up', () => {
    const conflicts = { conflicts: 2, operation: 'merge', changes } as const;
    expect(menuOf(plan(conflicts))).toMatchObject({ agent: 'resolve', abort: 'merge' });
    expect(at(conflicts)).toMatchObject({
      label: null,
      quiet: s.conflicts(2),
      menu: { agent: null, abort: 'merge', commit: false },
    });
    expect(at({ operation: 'rebase' }).menu).toMatchObject({ agent: null, abort: 'rebase' });
    const apart = { ahead: 1, behind: 1 };
    expect(menuOf(plan(apart)).askSync).toBe(true);
    expect(at(apart).menu.askSync).toBe(false);
  });

  it('keeps every other step of the menu', () => {
    for (const facts of [{ changes }, { ahead: 2, aheadOfBase: 2 }, { behind: 1 }, onMain]) {
      const full = menuOf(plan(facts));
      expect(withoutThread(full)).toEqual({ ...full, agent: null, askSync: false });
    }
  });
});
