import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { WatchNotice } from '../../shared/hosting';
import { FakeGitHub } from './testing/fake-github';
import { type HostingHarness, hostingService } from './testing/harness';

const TOKEN = 'test-token-not-real-1';
const OTHER = 'test-token-not-real-2';
const repo = { host: 'github', owner: 'acme', name: 'widgets' } as const;
const SHA = 'f'.repeat(40);

let fake: FakeGitHub;
let dir: string;
const harnesses: HostingHarness[] = [];

beforeEach(async () => {
  fake = await FakeGitHub.start();
  fake.addToken(TOKEN, 'pat');
  fake.addRepo('acme', 'widgets');
  dir = mkdtempSync(join(tmpdir(), 'complot-hosting-'));
});

afterEach(async () => {
  for (const harness of harnesses.splice(0)) harness.close();
  await fake.close();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});

function harness(options: Parameters<typeof hostingService>[2] = {}): HostingHarness {
  const created = hostingService(dir, fake.url, options);
  harnesses.push(created);
  return created;
}

async function connected(
  options: Parameters<typeof hostingService>[2] = {},
): Promise<HostingHarness> {
  const created = harness(options);
  await created.service.connect('token', TOKEN);
  return created;
}

describe('hosting connection', { timeout: 20_000 }, () => {
  it('is typed as not connected until a credential is chosen', async () => {
    const { service } = harness();
    expect(service.connection()).toEqual({ state: 'notConnected', reason: 'never', source: null });
    await expect(service.pullRequestForBranch(repo, 'feature')).rejects.toMatchObject({
      code: 'hosting.not_connected',
    });
    expect(fake.requests).toEqual([]);
  });

  it('connects with a pasted token, keeps it sealed and reports the account', async () => {
    const { service, db, events } = harness();
    const account = await service.connect('token', ` ${TOKEN} `);
    expect(account).toMatchObject({
      login: 'pat',
      source: 'token',
      scopes: ['repo', 'workflow'],
      missingScopes: [],
    });
    const row = db.prepare('SELECT secret FROM hosting_accounts').get() as { secret: string };
    expect(row.secret).not.toContain(TOKEN);
    expect(JSON.stringify(db.prepare('SELECT * FROM hosting_accounts').all())).not.toContain(TOKEN);
    expect(events.map((item) => item.event)).toEqual(['connectionChanged']);
    expect(service.connection()).toMatchObject({ state: 'connected', account: { login: 'pat' } });

    service.disconnect();
    expect(service.connection()).toMatchObject({ state: 'notConnected', reason: 'never' });
  });

  it('refuses a token without protected storage and a bad token', async () => {
    const unsafe = harness({ secrets: null });
    await expect(unsafe.service.connect('token', TOKEN)).rejects.toMatchObject({
      code: 'hosting.storage_unavailable',
    });
    const { service } = harness();
    await expect(service.connect('token', 'wrong-token')).rejects.toMatchObject({
      code: 'hosting.auth_failed',
    });
    expect(service.connection().state).toBe('notConnected');
  });

  it('uses the gh or git sign-in only when chosen, and notices when it is gone', async () => {
    fake.addToken(OTHER, 'pat', ['repo']);
    const test = harness();
    await expect(test.service.connect('gh', null)).rejects.toMatchObject({
      code: 'hosting.source_unavailable',
    });
    await expect(test.service.connect('git', null)).rejects.toMatchObject({
      code: 'hosting.source_unavailable',
    });
    test.sources.git = OTHER;
    const account = await test.service.connect('git', null);
    expect(account).toMatchObject({ source: 'git', missingScopes: ['workflow'] });
    expect(test.db.prepare('SELECT secret FROM hosting_accounts').get()).toEqual({ secret: null });

    fake.revokeToken(OTHER);
    await expect(test.service.pullRequests(repo, 'open')).rejects.toMatchObject({
      code: 'hosting.auth_failed',
    });
    expect(test.service.connection()).toEqual({
      state: 'notConnected',
      reason: 'invalid',
      source: 'git',
    });
  });

  it('connects with what the computer is signed in with, git first, passing over a refused one', async () => {
    fake.addToken(OTHER, 'gh-person');
    const test = harness();
    await expect(test.service.connect('computer', null)).rejects.toMatchObject({
      code: 'hosting.source_unavailable',
      data: { browser: false },
    });
    test.sources.git = 'expired-token';
    await expect(test.service.connect('computer', null)).rejects.toMatchObject({
      code: 'hosting.auth_failed',
    });
    test.sources.gh = OTHER;
    expect(await test.service.connect('computer', null)).toMatchObject({
      source: 'gh',
      login: 'gh-person',
    });
    test.sources.git = TOKEN;
    expect(await test.service.connect('computer', null)).toMatchObject({
      source: 'git',
      login: 'pat',
    });
  });

  it('signs in in the browser when nothing here is, and keeps it only once GitHub took it', async () => {
    const test = harness();
    test.sources.browser = null;
    test.sources.git = 'expired-token';
    await expect(test.service.connect('computer', null)).rejects.toMatchObject({
      code: 'hosting.source_unavailable',
      data: { browser: true },
    });
    await expect(test.service.connect('browser', null)).rejects.toMatchObject({
      code: 'hosting.source_unavailable',
    });
    // The one Git holds was refused a moment ago: it must not come back in place of the page.
    expect(test.signIns).toEqual({ refused: ['expired-token'], kept: [] });

    test.sources.browser = 'refused-too';
    await expect(test.service.connect('browser', null)).rejects.toMatchObject({
      code: 'hosting.auth_failed',
    });
    expect(test.signIns.kept).toEqual([]);

    test.sources.browser = TOKEN;
    expect(await test.service.connect('browser', null)).toMatchObject({ source: 'git' });
    expect(test.signIns.kept).toEqual([TOKEN]);
    expect(test.service.connection()).toMatchObject({ state: 'connected' });
  });
});

describe('pull requests', { timeout: 20_000 }, () => {
  it('creates once, then finds the open one; summarizes checks and reviews', async () => {
    const { service } = await connected();
    const created = await service.createPullRequest({
      repo,
      head: 'feature',
      base: 'main',
      title: 'Add the feature',
      body: 'Body',
      draft: false,
    });
    expect(created).toMatchObject({
      existing: false,
      pullRequest: { number: 1, state: 'open', headBranch: 'feature' },
    });
    const again = await service.createPullRequest({
      repo,
      head: 'feature',
      base: 'main',
      title: 'x',
      body: '',
      draft: false,
    });
    expect(again).toMatchObject({ existing: true, pullRequest: { number: 1 } });

    // Work that was started for an issue closes it, said once.
    service.setIssueSource((of, branch) =>
      of.name === 'widgets' && branch === 'coupon' ? 12 : null,
    );
    const bodyOf = async (head: string, body: string): Promise<string> => {
      const made = await service.createPullRequest({
        repo,
        head,
        base: 'main',
        title: 'The coupon field',
        body,
        draft: false,
      });
      const { number } = made.pullRequest;
      await service.closePullRequest(repo, number);
      return (await service.pullRequest(repo, number)).body;
    };
    expect(await bodyOf('coupon', 'Keeps the text.\n')).toBe('Keeps the text.\n\nCloses #12');
    expect(await bodyOf('coupon', '')).toBe('Closes #12');
    expect(await bodyOf('coupon', 'This fixes #12.')).toBe('This fixes #12.');
    expect(await bodyOf('other', 'Else')).toBe('Else');

    fake.addCheckRun('acme', 'widgets', SHA, { name: 'build', conclusion: 'success' });
    fake.addCheckRun('acme', 'widgets', SHA, {
      name: 'test',
      conclusion: 'failure',
      summary: '3 tests failed',
    });
    fake.addStatus('acme', 'widgets', SHA, 'ci/lint', 'pending');
    fake.addReview('acme', 'widgets', 1, 'reviewer', 'CHANGES_REQUESTED', 'Please rename');
    const summary = await service.pullRequestForBranch(repo, 'feature');
    expect(summary).toMatchObject({
      number: 1,
      checks: { state: 'failed', total: 3, passed: 1, failed: 1, pending: 1 },
      reviewDecision: 'changesRequested',
    });
    expect(await service.pullRequestForBranch(repo, 'nothing-here')).toBeNull();
  });

  it('reads the detail: threads, comments, merge methods and what blocks the merge', async () => {
    const { service } = await connected();
    fake.addRepo('acme', 'widgets', { allow_rebase_merge: false });
    fake.addPull('acme', 'widgets', 'feature', SHA, { draft: true, mergeable_state: 'draft' });
    const root = fake.addReviewComment('acme', 'widgets', 1, 'reviewer', 'Why?', 'src/a.ts', 4);
    fake.addReviewComment('acme', 'widgets', 1, 'pat', 'Because.', 'src/a.ts', 4, root);
    fake.addIssueComment('acme', 'widgets', 1, 'reviewer', 'Looks good overall');
    const detail = await service.pullRequest(repo, 1);
    expect(detail.allowedMergeMethods).toEqual(['squash', 'merge']);
    expect(detail.blockedReason).toBe('draft');
    expect(detail.threads).toHaveLength(1);
    expect(detail.threads[0]).toMatchObject({ path: 'src/a.ts', line: 4, outdated: false });
    expect(detail.threads[0]?.comments.map((comment) => comment.body)).toEqual([
      'Why?',
      'Because.',
    ]);
    expect(detail.comments.map((comment) => comment.body)).toEqual(['Looks good overall']);

    const ready = await service.markReady(repo, 1);
    expect(ready.draft).toBe(false);
    const comment = await service.comment(repo, 1, 'Thanks!');
    expect(comment).toMatchObject({ author: 'pat', body: 'Thanks!' });
    const reply = await service.reply(repo, 1, root, 'Done.');
    expect(reply.body).toBe('Done.');
    expect((await service.pullRequest(repo, 1)).threads[0]?.comments).toHaveLength(3);
  });

  it('merges with the chosen method, refuses with a reason and deletes the branch', async () => {
    const test = await connected();
    const { service } = test;
    fake.addPull('acme', 'widgets', 'feature', SHA);
    const failing = fake.addCheckRun('acme', 'widgets', SHA, {
      name: 'test',
      conclusion: 'failure',
    });
    await expect(service.mergePullRequest(repo, 1, null, null)).rejects.toMatchObject({
      code: 'hosting.not_mergeable',
      data: { reason: 'checksFailed' },
    });
    fake.setCheckRun('acme', 'widgets', SHA, failing, {
      status: 'completed',
      conclusion: 'success',
    });
    await expect(service.mergePullRequest(repo, 1, null, 'e'.repeat(40))).rejects.toMatchObject({
      code: 'hosting.not_mergeable',
      data: { reason: 'headChanged' },
    });
    fake.addRepo('acme', 'widgets', { allow_squash_merge: false });
    await expect(service.mergePullRequest(repo, 1, null, SHA)).rejects.toMatchObject({
      data: { reason: 'methodNotAllowed' },
    });
    const merged = await service.mergePullRequest(repo, 1, 'merge', SHA);
    expect(merged.state).toBe('merged');
    expect(fake.deletedBranches).toEqual(['feature']);
    await expect(service.closePullRequest(repo, 1)).resolves.toMatchObject({ state: 'merged' });
  });

  it('reads a failed job log without sending the credential to the log host', async () => {
    const { service } = await connected();
    const id = fake.addCheckRun('acme', 'widgets', SHA, {
      name: 'test',
      conclusion: 'failure',
      log: 'step 1\nstep 2\nError: expected 1 to be 2\n',
    });
    const log = await service.checkLog(repo, `run:${id}`);
    expect(log).toEqual({ text: 'step 1\nstep 2\nError: expected 1 to be 2\n', truncated: false });
    const logRequest = fake.requests.find((request) => request.path.startsWith('/logs/'));
    expect(logRequest).toMatchObject({ authorized: false, status: 200 });
    expect(await service.checkLog(repo, 'status:ci/lint')).toBeNull();
  });

  it('uses conditional requests and stops at the rate limit', async () => {
    const { service } = await connected();
    fake.addPull('acme', 'widgets', 'feature', SHA);
    await service.pullRequests(repo, 'open');
    await service.pullRequests(repo, 'open');
    const lists = fake.requests.filter((request) => request.path === '/repos/acme/widgets/pulls');
    expect(lists.map((request) => request.status)).toEqual([200, 304]);
    expect(lists[1]?.conditional).toBe(true);

    fake.setRateLimit(0);
    await expect(service.pullRequest(repo, 1)).rejects.toMatchObject({
      code: 'hosting.rate_limited',
    });
    const count = fake.requests.length;
    await expect(service.pullRequest(repo, 1)).rejects.toMatchObject({
      code: 'hosting.rate_limited',
    });
    // Known exhausted: the second call does not reach the server.
    expect(fake.requests.length).toBe(count);
  });
});

describe('open issues', { timeout: 20_000 }, () => {
  it('lists the repository’s issues and none of the pull requests that come with them', async () => {
    const { service } = await connected();
    fake.addPull('acme', 'widgets', 'feature', SHA, { title: 'A pull request' });
    fake.addIssue('acme', 'widgets', { title: 'It breaks', body: 'Here is how', labels: ['bug'] });
    fake.addIssue('acme', 'widgets', { title: 'No words' });
    const issues = await service.openIssues(repo);
    expect(issues.map(({ title, body, labels }) => [title, body, labels])).toEqual([
      ['It breaks', 'Here is how', ['bug']],
      ['No words', '', []],
    ]);
    expect(issues[0]).toMatchObject({
      author: 'someone',
      url: expect.stringContaining('/issues/'),
    });
  });
});

describe('asking a reviewer to look again', { timeout: 20_000 }, () => {
  it('names them on the pull request, and nobody else', async () => {
    const { service } = await connected();
    fake.addPull('acme', 'widgets', 'feature', SHA);
    fake.addReview('acme', 'widgets', 1, 'ines', 'CHANGES_REQUESTED', 'Two things.');
    expect((await service.pullRequest(repo, 1)).requestedReviewers).toEqual([]);
    await service.requestReview(repo, 1, ['ines']);
    const asked = await service.pullRequest(repo, 1);
    expect(asked.requestedReviewers).toEqual(['ines']);
    // Asked again is not approved: what she said stands until she says otherwise.
    expect(asked.blockedReason).toBe('changesRequested');
  });
});

describe('watching linked pull requests', { timeout: 30_000 }, () => {
  it('says at once what the app itself did, not at the next look', async () => {
    // Between two looks there is a minute here: only the merge can bring the news in time.
    const test = await connected({
      watchTiming: { fastMs: 60_000, maxMs: 60_000, offlineMs: 100 },
    });
    const { service, events } = test;
    const states = () =>
      events
        .filter((item) => item.event === 'pullRequestChanged')
        .map((item) => (item.payload as { pullRequest: { state: string } }).pullRequest.state);
    fake.addPull('acme', 'widgets', 'feature', SHA);
    service.link('thread-1', repo, 1);
    await expect.poll(states, { timeout: 5000 }).toEqual(['open']);
    await service.mergePullRequest(repo, 1, null, SHA);
    await expect.poll(states, { timeout: 2500 }).toEqual(['open', 'merged']);
    expect(service.links('thread-1')).toMatchObject([{ state: 'done' }]);
  });

  it('reports what changed after the first look, then stops when merged', async () => {
    const test = await connected({ watchTiming: { fastMs: 40, maxMs: 120, offlineMs: 100 } });
    const { service, events } = test;
    fake.addPull('acme', 'widgets', 'feature', SHA);
    const notices = () =>
      events.filter((item) => item.event === 'watch').map((item) => item.payload as WatchNotice);
    const kinds = () => notices().map((notice) => notice.event.kind);

    const link = service.link('thread-1', repo, 1);
    expect(link).toMatchObject({ threadId: 'thread-1', number: 1, state: 'watching' });
    await expect
      .poll(() => events.some((item) => item.event === 'pullRequestChanged'), { timeout: 5000 })
      .toBe(true);
    expect(kinds()).toEqual([]);

    fake.addCheckRun('acme', 'widgets', SHA, {
      name: 'unit tests',
      conclusion: 'failure',
      summary: 'expected 1 to be 2',
    });
    await expect.poll(kinds, { timeout: 5000 }).toContain('checksFailed');
    const failed = notices().find((notice) => notice.event.kind === 'checksFailed')?.event;
    expect(failed).toMatchObject({
      failed: [{ name: 'unit tests', excerpt: expect.stringContaining('expected 1 to be 2') }],
    });

    fake.addIssueComment('acme', 'widgets', 1, 'pat', 'my own note');
    fake.addReview('acme', 'widgets', 1, 'reviewer', 'CHANGES_REQUESTED', 'Rename it');
    fake.addReviewComment('acme', 'widgets', 1, 'reviewer', 'This name is unclear', 'src/a.ts', 2);
    await expect.poll(kinds, { timeout: 5000 }).toContain('changesRequested');
    await expect.poll(kinds, { timeout: 5000 }).toContain('newComments');
    const comments = notices().find((notice) => notice.event.kind === 'newComments')?.event;
    expect(comments).toMatchObject({
      comments: [{ author: 'reviewer', body: 'This name is unclear' }],
    });

    fake.setOffline(true);
    await new Promise((resolve) => setTimeout(resolve, 300));
    fake.setOffline(false);

    fake.updatePull('acme', 'widgets', 1, { mergeable: false, mergeable_state: 'dirty' });
    await expect.poll(kinds, { timeout: 5000 }).toContain('conflicts');
    // While the service works it out again nothing is known to have ended.
    fake.updatePull('acme', 'widgets', 1, { mergeable: null, mergeable_state: 'unknown' });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(kinds()).not.toContain('conflictsGone');
    fake.updatePull('acme', 'widgets', 1, { mergeable: true, mergeable_state: 'clean' });
    await expect.poll(kinds, { timeout: 5000 }).toContain('conflictsGone');
    expect(kinds().filter((kind) => kind === 'conflicts')).toHaveLength(1);

    fake.updatePull('acme', 'widgets', 1, {
      state: 'closed',
      merged: true,
      merged_at: new Date().toISOString(),
    });
    await expect.poll(kinds, { timeout: 5000 }).toContain('merged');
    expect(service.links('thread-1')).toMatchObject([{ state: 'done' }]);
    const before = fake.requests.length;
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(fake.requests.length).toBe(before);
    expect(kinds().filter((kind) => kind === 'checksFailed')).toHaveLength(1);
  });
});
