import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { ShipOptions } from '../../shared/git';
import type { GenerateRequest } from '../../shared/sessions';
import { FakeGitHub } from '../hosting/testing/fake-github';
import { type HostingHarness, hostingService } from '../hosting/testing/harness';
import type { GitServiceOptions } from './service';
import { gitService, type Sandbox, sandbox } from './testing/sandbox';

/**
 * The ship flow end to end against real git: a local bare repository is the
 * remote, and a local fake API server plays the hosting service (a remote at
 * `<...>/<owner>/<name>.git` maps to that repository in test mode).
 */

const TOKEN = 'test-token-not-real-3';
let fake: FakeGitHub;
const boxes: Sandbox[] = [];
const closers: (() => void)[] = [];

beforeAll(async () => {
  fake = await FakeGitHub.start();
  fake.addToken(TOKEN, 'pat');
  process.env.COMPLOT_TEST_GITHUB_API = fake.url;
});
afterAll(async () => {
  delete process.env.COMPLOT_TEST_GITHUB_API;
  await fake.close();
});
afterEach(() => {
  for (const close of closers.splice(0)) close();
  for (const box of boxes.splice(0)) box.cleanup();
});

const options = (overrides: Partial<ShipOptions> = {}): ShipOptions => ({
  operationId: null,
  threadId: null,
  newBranch: null,
  branchName: null,
  commitMessage: null,
  pullRequest: null,
  draft: null,
  paths: null,
  ...overrides,
});

interface World {
  box: Sandbox;
  root: string;
  bare: string;
  git: ReturnType<typeof gitService>;
  hosting: HostingHarness;
}

/** A published repository whose remote is hosted by the fake server, optionally connected. */
async function world(
  name: string,
  setup: { connect?: boolean; git?: Partial<GitServiceOptions> } = {},
): Promise<World> {
  const box = sandbox();
  boxes.push(box);
  const bare = box.bare('acme', name);
  fake.addRepo('acme', name, { bare });
  const root = box.repo(name);
  box.git(root, 'remote', 'add', 'origin', bare);
  box.git(root, 'push', '--quiet', '-u', 'origin', 'main');
  let service: ReturnType<typeof gitService>['service'] | null = null;
  const hosting = hostingService(box.dir, fake.url, {
    inspect: (folder) => {
      if (service === null) throw new Error('not ready');
      return service.inspect(folder);
    },
  });
  closers.push(hosting.close);
  if (setup.connect ?? true) await hosting.service.connect('token', TOKEN);
  const git = gitService(box, { hosting: () => hosting.service.forGit, ...setup.git });
  closers.push(git.close);
  service = git.service;
  return { box, root, bare, git, hosting };
}

describe('sync', { timeout: 60_000 }, () => {
  it('pushes a new branch with an upstream, pulls fast-forward and reports divergence', async () => {
    const { box, root, bare, git } = await world('sync');
    const { service } = git;
    box.git(root, 'switch', '--quiet', '-c', 'topic');
    box.write(root, 'topic.txt', 'topic\n');
    box.git(root, 'add', 'topic.txt');
    box.git(root, 'commit', '--quiet', '-m', 'Topic');
    const pushed = await service.push(root, 'push-1');
    expect(pushed).toMatchObject({
      operationId: 'push-1',
      remote: 'origin',
      branch: 'topic',
      upstreamSet: true,
      usedHostingCredential: false,
    });
    expect(box.git(bare, 'rev-parse', 'refs/heads/topic')).toBe(box.git(root, 'rev-parse', 'HEAD'));
    expect(await service.status(root)).toMatchObject({
      upstream: 'origin/topic',
      ahead: 0,
      behind: 0,
    });

    const other = join(box.dir, 'other');
    box.git(box.dir, 'clone', '--quiet', '--branch', 'topic', bare, other);
    box.write(other, 'more.txt', 'more\n');
    box.git(other, 'add', 'more.txt');
    box.git(other, 'commit', '--quiet', '-m', 'More');
    box.git(other, 'push', '--quiet');
    const pulled = await service.pull(root, null);
    expect(pulled.updated).toBe(true);
    expect(box.git(root, 'rev-parse', 'HEAD')).toBe(box.git(other, 'rev-parse', 'HEAD'));

    box.write(other, 'more.txt', 'remote change\n');
    box.git(other, 'commit', '--quiet', '-am', 'Remote change');
    box.git(other, 'push', '--quiet');
    box.write(root, 'local.txt', 'local\n');
    box.git(root, 'add', 'local.txt');
    box.git(root, 'commit', '--quiet', '-m', 'Local change');
    await expect(service.pull(root, null)).rejects.toMatchObject({ code: 'git.diverged' });
    expect((await service.nextStep(root)).action).toBe('sync');
    await expect(service.ship(root, await service.nextStep(root), options())).rejects.toMatchObject(
      {
        code: 'git.not_automatic',
      },
    );
  });

  it('types a push the remote refuses', async () => {
    const { box, root, bare, git } = await world('refused');
    const other = join(box.dir, 'other');
    box.git(box.dir, 'clone', '--quiet', bare, other);
    box.write(other, 'x.txt', 'x\n');
    box.git(other, 'add', 'x.txt');
    box.git(other, 'commit', '--quiet', '-m', 'Elsewhere');
    box.git(other, 'push', '--quiet');
    box.write(root, 'y.txt', 'y\n');
    box.git(root, 'add', 'y.txt');
    box.git(root, 'commit', '--quiet', '-m', 'Here');
    await expect(git.service.push(root, null)).rejects.toMatchObject({ code: 'git.push_rejected' });
  });
});

describe('next step on real repositories', { timeout: 60_000 }, () => {
  it('follows a branch from change to merge', async () => {
    const { box, root, git, hosting } = await world('flow');
    const { service } = git;
    const step = async () => {
      const plan = await service.nextStep(root);
      return `${plan.action}:${plan.reason}${plan.newBranch ? '+branch' : ''}`;
    };
    expect(await step()).toBe('nothing:upToDate');
    box.write(root, 'README.md', 'changed on main\n');
    expect(await step()).toBe('commitPushOpen:changesOnDefault+branch');

    box.git(root, 'switch', '--quiet', '-c', 'feature');
    expect(await step()).toBe('commitPushOpen:changes');
    box.git(root, 'commit', '--quiet', '-am', 'Change');
    expect(await step()).toBe('pushOpen:unpublished');
    box.git(root, 'push', '--quiet', '-u', 'origin', 'feature');
    expect(await step()).toBe('open:readyToOpen');

    await hosting.service.createPullRequest({
      repo: { host: 'github', owner: 'acme', name: 'flow' },
      head: 'feature',
      base: 'main',
      title: 'Change',
      body: '',
      draft: true,
    });
    expect(await step()).toBe('view:draft');
    box.write(root, 'README.md', 'more\n');
    expect(await step()).toBe('commitPush:changesPullRequestOpen');
    box.git(root, 'commit', '--quiet', '-am', 'More');
    expect(await step()).toBe('push:aheadPullRequestOpen');

    hosting.service.disconnect();
    const offline = await service.nextStep(root);
    expect(offline).toMatchObject({ action: 'pushOpen', reason: 'ahead', needsConnection: true });
    expect(offline.facts.pullRequestKnown).toBe(false);
  });

  it('works without a remote and with a remote that is not hosted', async () => {
    const box = sandbox();
    boxes.push(box);
    const { service, close } = gitService(box);
    closers.push(close);
    const root = box.repo('plain');
    box.write(root, 'a.txt', 'a\n');
    expect((await service.nextStep(root)).action).toBe('commit');
    const bare = join(box.dir, 'plain-remote');
    box.git(box.dir, 'init', '--quiet', '--bare', bare);
    box.git(root, 'remote', 'add', 'origin', bare);
    box.git(root, 'push', '--quiet', '-u', 'origin', 'main');
    expect(await service.nextStep(root)).toMatchObject({
      action: 'commitPush',
      reason: 'changesOnDefault',
      newBranch: true,
    });
    expect((await service.nextStep(box.dir)).reason).toBe('notRepository');
  });
});

describe('ship', { timeout: 90_000 }, () => {
  it('ships from the default branch: names, branches, commits, pushes and opens', async () => {
    const asked: GenerateRequest[] = [];
    const { box, root, bare, git, hosting } = await world('ship', {
      git: {
        writer: () => ({
          generate: async (request) => {
            asked.push(request);
            if (request.purpose === 'commitMessage')
              return { title: 'Explain the project better', body: 'Rewrites the readme.' };
            if (request.purpose === 'branchName') return { title: 'Readme rewrite', body: '' };
            return { title: 'Rewrite the readme', body: 'This rewrites the readme.' };
          },
        }),
      },
    });
    const { service, events } = git;
    box.write(root, 'README.md', '# Widgets\n\nA better explanation.\n');
    box.write(root, 'docs/guide.md', 'How to use it.\n');
    const plan = await service.nextStep(root);
    expect(plan).toMatchObject({
      action: 'commitPushOpen',
      newBranch: true,
      needsConnection: false,
    });

    const result = await service.ship(
      root,
      plan,
      options({ operationId: 'ship-1', threadId: 'thread-9' }),
    );
    expect(result.error).toBeNull();
    expect(result.ok).toBe(true);
    expect(result.steps.map((step) => `${step.phase}:${step.state}`)).toEqual([
      'naming:done',
      'branching:done',
      'committing:done',
      'pushing:done',
      'opening:done',
    ]);
    expect(result.branch).toBe('readme-rewrite');
    expect(result.commit?.subject).toBe('Explain the project better');
    expect(result.pushed).toBe(true);
    expect(box.git(root, 'branch', '--show-current')).toBe('readme-rewrite');
    expect(box.git(root, 'status', '--porcelain')).toBe('');
    expect(box.git(bare, 'rev-parse', 'refs/heads/readme-rewrite')).toBe(
      box.git(root, 'rev-parse', 'HEAD'),
    );
    expect(box.git(bare, 'rev-parse', 'refs/heads/main')).toBe(
      box.git(root, 'rev-parse', 'HEAD~1'),
    );
    expect(box.git(root, 'log', '-1', '--format=%B')).toBe(
      'Explain the project better\n\nRewrites the readme.\n',
    );

    const pull = fake.pull('acme', 'ship', 1);
    expect(pull).toMatchObject({
      title: 'Rewrite the readme',
      body: 'This rewrites the readme.',
      draft: false,
    });
    expect(pull.head).toMatchObject({
      ref: 'readme-rewrite',
      sha: box.git(root, 'rev-parse', 'HEAD'),
    });
    expect(pull.base.ref).toBe('main');
    expect(result.pullRequest).toMatchObject({ number: 1, state: 'open' });
    expect(hosting.service.links('thread-9')).toMatchObject([{ number: 1, state: 'watching' }]);
    // Its checks have not had time to start: nobody knows yet that it can be merged.
    expect(result.next).toMatchObject({ action: 'view', reason: 'checksPending' });
    expect(asked.map((request) => request.purpose)).toEqual([
      'commitMessage',
      'branchName',
      'pullRequest',
    ]);
    expect(asked[0]?.input).toContain('README.md');

    const phases = events
      .filter((item) => item.event === 'shipProgress')
      .map((item) => {
        const payload = item.payload as { phase: string; state: string; operationId: string };
        expect(payload.operationId).toBe('ship-1');
        return `${payload.phase}:${payload.state}`;
      });
    expect(phases).toEqual([
      'naming:started',
      'naming:done',
      'branching:started',
      'branching:done',
      'committing:started',
      'committing:done',
      'pushing:started',
      'pushing:done',
      'opening:started',
      'opening:done',
    ]);
    expect(events.filter((item) => item.event === 'shipFinished')).toHaveLength(1);

    // They ran and passed: the pull request read again (as the watch does) makes it the next step.
    fake.addCheckRun('acme', 'ship', pull.head.sha, { name: 'build' });
    await hosting.service.pullRequest({ host: 'github', owner: 'acme', name: 'ship' }, 1);
    const ready = await service.nextStep(root);
    expect(ready).toMatchObject({ action: 'merge', reason: 'readyToMerge' });
    // Merge through the same flow, then nothing is left to do.
    const merged = await service.ship(root, ready, options());
    expect(merged).toMatchObject({ ok: true, pullRequest: { state: 'merged' } });
    expect(merged.next).toMatchObject({ action: 'nothing', reason: 'merged' });
    expect(fake.deletedBranches).toContain('readme-rewrite');
  });

  it('falls back to plain texts without a writer and keeps a branch prefix', async () => {
    const { box, root, git } = await world('plain-texts', {
      git: {
        settings: {
          branchPrefix: () => 'pat/',
          fetchMinutes: () => 0,
          worktreeCleanup: () => 'whenSafe',
        },
      },
    });
    box.write(root, 'src/app.ts', 'export const answer = 7;\n');
    const result = await git.service.ship(root, await git.service.nextStep(root), options());
    expect(result.ok).toBe(true);
    expect(result.branch).toMatch(/^pat\/[a-z0-9.-]+$/);
    expect(result.commit?.subject).toMatch(/app\.ts/);
    expect(fake.pull('acme', 'plain-texts', 1).title).not.toBe('');
  });

  it('aborts when the branch changed since the plan', async () => {
    const { box, root, git } = await world('moved');
    box.write(root, 'README.md', 'change\n');
    const plan = await git.service.nextStep(root);
    box.git(root, 'switch', '--quiet', '-c', 'elsewhere');
    const result = await git.service.ship(root, plan, options());
    expect(result).toMatchObject({
      ok: false,
      steps: [],
      commit: null,
      pushed: false,
      error: { code: 'git.branch_changed' },
    });
    expect(box.git(root, 'status', '--porcelain')).toBe(' M README.md');
    expect(result.next.action).toBe('commitPushOpen');
  });

  it('stops at a failing hook and says what happened', async () => {
    const { box, root, git } = await world('hooked');
    writeFileSync(
      join(root, '.git', 'hooks', 'pre-commit'),
      '#!/bin/sh\necho "format check failed" >&2\nexit 1\n',
    );
    box.write(root, 'README.md', 'change\n');
    const result = await git.service.ship(
      root,
      await git.service.nextStep(root),
      options({ commitMessage: { subject: 'Change', body: '' }, branchName: 'try-it' }),
    );
    expect(result.ok).toBe(false);
    expect(result.error).toMatchObject({
      code: 'git.hook_failed',
      data: { output: expect.stringContaining('format check failed') },
    });
    expect(result.steps.map((step) => `${step.phase}:${step.state}`)).toEqual([
      'branching:done',
      'committing:failed',
    ]);
    expect(result.branch).toBe('try-it');
    expect(box.git(root, 'branch', '--show-current')).toBe('try-it');
    expect(result.next).toMatchObject({ action: 'commitPushOpen', reason: 'changes' });
  });

  it('says a push its own hook refused, and what the hook lacked', async () => {
    const { box, root, bare, git } = await world('push-hooked');
    writeFileSync(
      join(root, '.git', 'hooks', 'pre-push'),
      '#!/bin/sh\necho "vitest is not recognized" >&2\nexit 1\n',
    );
    box.git(root, 'switch', '--quiet', '-c', 'work');
    box.write(root, 'package.json', '{"devDependencies":{"vitest":"4.0.0"}}\n');
    box.git(root, 'add', '--all');
    box.git(root, 'commit', '--quiet', '-m', 'Work');
    const result = await git.service.ship(root, await git.service.nextStep(root), options());
    expect(result).toMatchObject({
      ok: false,
      pushed: false,
      error: {
        code: 'git.hook_failed',
        data: { what: 'push', install: { folder: root, command: 'npm install' } },
      },
    });
    expect(() => box.git(bare, 'rev-parse', '--verify', 'refs/heads/work')).toThrow();
  });

  it('pushes but cannot open while disconnected, and names the missing connection', async () => {
    const { box, root, bare, git } = await world('offline', { connect: false });
    box.git(root, 'switch', '--quiet', '-c', 'work');
    box.write(root, 'w.txt', 'w\n');
    box.git(root, 'add', 'w.txt');
    box.git(root, 'commit', '--quiet', '-m', 'Work');
    const plan = await git.service.nextStep(root);
    expect(plan).toMatchObject({ action: 'pushOpen', needsConnection: true });
    const result = await git.service.ship(root, plan, options());
    expect(result).toMatchObject({
      ok: false,
      pushed: true,
      error: { code: 'hosting.not_connected' },
    });
    expect(result.steps.map((step) => `${step.phase}:${step.state}`)).toEqual([
      'pushing:done',
      'opening:failed',
    ]);
    expect(box.git(bare, 'rev-parse', 'refs/heads/work')).toBe(box.git(root, 'rev-parse', 'HEAD'));
  });

  it('pulls when behind', async () => {
    const { box, root, bare, git } = await world('behind');
    const other = join(box.dir, 'other');
    box.git(box.dir, 'clone', '--quiet', bare, other);
    box.write(other, 'n.txt', 'n\n');
    box.git(other, 'add', 'n.txt');
    box.git(other, 'commit', '--quiet', '-m', 'New');
    box.git(other, 'push', '--quiet');
    await git.service.fetch(root);
    const plan = await git.service.nextStep(root);
    expect(plan).toMatchObject({ action: 'pull', reason: 'behind' });
    const result = await git.service.ship(root, plan, options());
    expect(result).toMatchObject({ ok: true, next: { action: 'nothing', reason: 'upToDate' } });
  });
});
