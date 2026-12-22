import { describe, expect, it } from 'vitest';
import { appMessageStrings } from '../../../../shared/app-message/message';
import {
  CHECKS_START_MS,
  type CheckRun,
  type PullRequestDetail,
  type Review,
  type ReviewThread,
} from '../../../../shared/hosting';
import { shipStrings } from '../strings';
import {
  fixLabel,
  type NextInput,
  nextOf,
  openWork,
  wakeSaid,
  workIds,
  workRequest,
  workSaid,
} from './next';

const s = shipStrings.en;
const HEAD = 'a'.repeat(40);
const NOW = 100 * 60_000;

const check = (name: string, state: CheckRun['state']): CheckRun => ({
  id: `run:${name}`,
  name,
  state,
  url: `https://github.com/acme/widgets/runs/${name}`,
  startedAt: 1,
  completedAt: 2,
  summary: null,
});
const review = (id: number, author: string | null, state: Review['state'], body = ''): Review => ({
  id,
  author,
  state,
  body,
  submittedAt: id,
});
const thread = (id: number, authors: readonly string[], outdated = false): ReviewThread => ({
  id,
  path: 'src/round.ts',
  line: 2,
  outdated,
  comments: authors.map((author, index) => ({
    id: id * 10 + index,
    author,
    body: `words ${index}`,
    createdAt: index,
    url: '',
  })),
});

function detail(overrides: Partial<PullRequestDetail> = {}): PullRequestDetail {
  return {
    repo: { host: 'github', owner: 'acme', name: 'widgets' },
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
    checks: { state: 'passed', total: 2, passed: 2, failed: 0, pending: 0 },
    body: '',
    checkRuns: [check('lint', 'passed'), check('types', 'passed')],
    reviews: [],
    threads: [],
    comments: [],
    allowedMergeMethods: ['squash'],
    requestedReviewers: [],
    blockedReason: null,
    ...overrides,
  };
}

const failing = (overrides: Partial<PullRequestDetail> = {}): PullRequestDetail =>
  detail({
    checks: { state: 'failed', total: 2, passed: 1, failed: 1, pending: 0 },
    checkRuns: [check('lint', 'passed'), check('test', 'failed')],
    blockedReason: 'checksFailed',
    ...overrides,
  });

const next = (pull: PullRequestDetail, overrides: Partial<NextInput> = {}) =>
  nextOf({
    detail: pull,
    self: 'pat',
    busy: false,
    sent: null,
    woken: null,
    plan: { action: 'view' },
    waiting: false,
    agent: true,
    now: NOW,
    ...overrides,
  });

describe('what the card says of the times the agent was woken', () => {
  const lastWake = { at: 1, kind: 'checksFailed', what: 'test', headSha: HEAD } as const;
  const watch = { effective: 'wake', wakes: 1, limit: 3, lastWake } as const;
  const running = detail({
    checks: { state: 'pending', total: 2, passed: 1, failed: 0, pending: 1 },
  });

  it('says it while what it was for has not passed, and nothing after', () => {
    expect(wakeSaid(failing(), watch)).toBe('wake');
    expect(wakeSaid(running, watch)).toBe('wake');
    expect(wakeSaid(detail(), watch)).toBeNull();
    expect(wakeSaid(failing(), { ...watch, lastWake: null })).toBeNull();
    const asked = { ...watch, lastWake: { ...lastWake, kind: 'changesRequested' } } as const;
    expect(wakeSaid(detail({ reviews: [review(1, 'ines', 'changesRequested')] }), asked)).toBe(
      'wake',
    );
    expect(wakeSaid(detail({ reviews: [review(2, 'ines', 'approved')] }), asked)).toBeNull();
  });

  it('says the limit only while it keeps something from being fixed', () => {
    const spent = { ...watch, wakes: 3 };
    expect(wakeSaid(failing(), spent)).toBe('limit');
    expect(wakeSaid(detail(), spent)).toBeNull();
    expect(wakeSaid(failing(), { ...spent, effective: 'notify' })).toBe('wake');
  });
});

describe('the next step of a pull request', () => {
  it('is a merge only when nothing stands in the way', () => {
    expect(next(detail())).toEqual({ kind: 'merge', work: null });
    // Remarks that do not block are offered beside it, never in its place.
    expect(next(detail({ threads: [thread(1, ['ines'])] }))).toMatchObject({
      kind: 'merge',
      work: { threads: [{ id: 1 }] },
    });
    expect(next(detail({ state: 'merged' }))).toEqual({ kind: 'none' });
    expect(next(detail({ state: 'closed' }))).toEqual({ kind: 'closed' });
  });

  it('is the work when something failed or was asked for, all of it at once', () => {
    const step = next(
      failing({
        reviews: [review(1, 'ines', 'changesRequested', 'Two things.')],
        threads: [thread(1, ['ines'])],
        reviewDecision: 'changesRequested',
      }),
    );
    expect(step).toMatchObject({ kind: 'fix', again: false });
    if (step.kind !== 'fix') return;
    expect(workIds(step.work)).toEqual(['check:run:test', 'review:1', 'thread:10']);
    expect(workSaid(step.work, s)).toBe('test · 1 review · 1 comment');
    expect(fixLabel(step.work, false, s)).toBe('Fix it all');
  });

  it('names one thing for what it is', () => {
    const one = next(failing());
    expect(one.kind === 'fix' && fixLabel(one.work, false, s)).toBe('Fix with the agent');
    const conflict = next(detail({ mergeable: false, blockedReason: 'conflicts' }));
    expect(conflict.kind === 'fix' && fixLabel(conflict.work, false, s)).toBe(
      'Resolve with the agent',
    );
  });

  it('says the agent has it, then what it left to push, then offers it again', () => {
    const pull = failing();
    const sent = { head: HEAD, ids: new Set(['check:run:test']) };
    expect(next(pull, { sent, busy: true })).toEqual({ kind: 'working' });
    // Woken by the app for this very commit, nobody has to hand it over.
    const woken = { headSha: HEAD, kind: 'checksFailed' } as const;
    expect(next(pull, { busy: true, woken })).toEqual({ kind: 'working' });
    expect(next(pull, { busy: true, woken: { ...woken, headSha: 'b'.repeat(40) } })).toMatchObject({
      kind: 'fix',
      again: false,
    });
    // It ended without a commit: what the app handed over by itself is not offered as new.
    expect(next(pull, { woken })).toMatchObject({ kind: 'fix', again: true });
    expect(next(pull, { woken: { ...woken, kind: 'changesRequested' } })).toMatchObject({
      again: false,
    });
    // The agent works on something else and nothing was handed over: the work is still the step.
    expect(next(pull, { busy: true })).toMatchObject({ kind: 'fix' });
    expect(next(pull, { sent, plan: { action: 'commitPush' } })).toEqual({
      kind: 'ship',
      action: 'commitPush',
    });
    expect(next(pull, { sent, plan: { action: 'push' } })).toEqual({
      kind: 'ship',
      action: 'push',
    });
    expect(next(pull, { sent })).toMatchObject({ kind: 'fix', again: true });
    // Something new came after it was sent: that is not "again".
    expect(
      next(failing({ checkRuns: [check('test', 'failed'), check('build', 'failed')] }), { sent }),
    ).toMatchObject({ kind: 'fix', again: false });
  });

  it('takes what was handed over as done once the branch has a new commit', () => {
    const sent = { head: 'b'.repeat(40), ids: new Set(['thread:10', 'review:1']) };
    const pull = detail({
      threads: [thread(1, ['ines'])],
      checks: { state: 'pending', total: 2, passed: 1, failed: 0, pending: 1 },
      blockedReason: 'checksPending',
    });
    expect(next(pull, { sent })).toEqual({ kind: 'whenPassed' });
    // The reviewer still has to look again: that is asked for, once.
    const answered = detail({
      reviews: [review(1, 'ines', 'changesRequested')],
      reviewDecision: 'changesRequested',
      blockedReason: 'changesRequested',
    });
    expect(next(answered, { sent })).toEqual({ kind: 'askAgain', who: ['ines'] });
    expect(next({ ...answered, requestedReviewers: ['ines'] }, { sent })).toEqual({
      kind: 'elsewhere',
      who: ['ines'],
    });
    // Nobody here answered it: without an agent to hand it to, it is read on GitHub.
    expect(next(answered, { agent: false })).toEqual({ kind: 'elsewhere', who: [] });
  });

  it('waits for the checks, with or without the promise to merge', () => {
    const pull = detail({
      checks: { state: 'pending', total: 2, passed: 1, failed: 0, pending: 1 },
      blockedReason: 'checksPending',
    });
    expect(next(pull)).toEqual({ kind: 'whenPassed' });
    expect(next(pull, { waiting: true })).toEqual({ kind: 'waiting' });
    expect(next({ ...pull, reviewDecision: 'reviewRequired' })).toMatchObject({
      kind: 'elsewhere',
    });
  });

  it('offers no merge while nobody knows whether it can be merged', () => {
    const none = { state: 'none', total: 0, passed: 0, failed: 0, pending: 0 } as const;
    expect(next(detail({ checks: none, checkRuns: [], updatedAt: NOW - 1000 }))).toEqual({
      kind: 'settling',
    });
    expect(
      next(detail({ checks: none, checkRuns: [], updatedAt: NOW - CHECKS_START_MS })),
    ).toMatchObject({ kind: 'merge' });
    expect(next(detail({ mergeable: null, blockedReason: 'unknown' }))).toEqual({
      kind: 'settling',
    });
  });

  it('covers a draft, a branch behind, and what only GitHub can move', () => {
    expect(next(detail({ draft: true, blockedReason: 'draft' }))).toEqual({ kind: 'ready' });
    expect(next(detail({ mergeableState: 'behind' }))).toEqual({ kind: 'update' });
    expect(next(detail({ blockedReason: 'reviewRequired', requestedReviewers: ['teo'] }))).toEqual({
      kind: 'elsewhere',
      who: ['teo'],
    });
    expect(next(detail({ allowedMergeMethods: [] }))).toEqual({ kind: 'elsewhere', who: [] });
    expect(next(failing(), { agent: false })).toEqual({ kind: 'elsewhere', who: [] });
  });
});

describe('what is open on a pull request', () => {
  it('leaves out what is answered, outdated, one’s own, or an app’s report', () => {
    const work = openWork(
      detail({
        threads: [
          thread(1, ['ines']),
          thread(2, ['ines', 'pat']),
          thread(3, ['ines'], true),
          thread(4, ['pat', 'ines']),
        ],
        comments: [
          { id: 1, author: 'teo', body: 'Looks right', createdAt: 1, url: '' },
          { id: 2, author: 'pat', body: 'Mine', createdAt: 2, url: '' },
          { id: 3, author: 'coverage[bot]', body: '98 %', createdAt: 3, url: '' },
        ],
      }),
      'pat',
      new Set(),
    );
    expect(work.threads.map((item) => item.id)).toEqual([1, 4]);
    expect(work.comments.map((item) => item.id)).toEqual([1]);
  });

  it('goes by a reviewer’s last verdict', () => {
    const lifted = [review(1, 'ines', 'changesRequested', 'No.'), review(2, 'ines', 'approved')];
    expect(openWork(detail({ reviews: lifted }), null, new Set()).reviews).toEqual([]);
    const stands = [
      review(1, 'ines', 'approved'),
      review(2, 'ines', 'changesRequested', 'Wait.'),
      review(3, 'ines', 'commented'),
    ];
    expect(
      openWork(detail({ reviews: stands }), null, new Set()).reviews.map((item) => item.id),
    ).toEqual([2]);
  });
});

describe('the message that asks for all of it', () => {
  it('has each check with the end of its log and each remark with who and where', () => {
    const pull = failing({
      reviews: [review(1, 'ines', 'changesRequested', 'Two things.\nSee below.')],
      threads: [thread(1, ['ines'])],
      comments: [{ id: 1, author: 'teo', body: 'The totals match.', createdAt: 1, url: '' }],
    });
    const text = workRequest(
      pull,
      openWork(pull, 'pat', new Set()),
      new Map([['run:test', `${'x'.repeat(5000)}\nexpected 1 to be 2\n\`\`\`\n`]]),
      appMessageStrings.en,
      s.someone,
    );
    expect(text).toContain('pull request #7 (https://github.com/acme/widgets/pull/7)');
    expect(text).toContain(
      '1. The check “test” fails: https://github.com/acme/widgets/runs/test\n````\n',
    );
    expect(text).toContain('expected 1 to be 2');
    // The log holds a fence of its own: the one around it is longer.
    expect(text.length).toBeLessThan(5000);
    expect(text).toContain('2. ines reviewed it\n> Two things.\n> See below.');
    expect(text).toContain('3. ines on src/round.ts:2\n> words 0');
    expect(text).toContain('4. teo commented\n> The totals match.');
    expect(text.endsWith('Address it, then commit and push to the same branch.')).toBe(true);
  });
});
