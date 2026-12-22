import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GitRunner } from './runner';
import type { GitServiceOptions } from './service';
import { gitService, type Sandbox, sandbox } from './testing/sandbox';
import { isInside } from './validate';

const boxes: Sandbox[] = [];
const closers: (() => void)[] = [];
afterEach(() => {
  for (const close of closers.splice(0)) close();
  for (const box of boxes.splice(0)) box.cleanup();
});

function setup(overrides: Partial<GitServiceOptions> = {}) {
  const box = sandbox();
  boxes.push(box);
  const test = gitService(box, overrides);
  closers.push(test.close);
  return { box, ...test };
}

/** A repository with `origin` (a local bare repository) that has `main`. */
function published(box: Sandbox): string {
  const root = box.repo('widgets');
  box.git(root, 'remote', 'add', 'origin', box.bare());
  box.git(root, 'push', '--quiet', '-u', 'origin', 'main');
  return root;
}

const create = (service: ReturnType<typeof setup>['service'], folder: string, slug: string) =>
  service.createWorktree({
    folder,
    operationId: null,
    slug,
    baseRef: null,
    threadId: 'thread-1',
    fetch: true,
  });

describe('the next step in a worktree of the app’s', { timeout: 60_000 }, () => {
  it('counts what its branch has beyond the base it was cut from, read once', async () => {
    const { box, service } = setup();
    const root = published(box);
    const { worktree } = await create(service, root, 'Retries');
    const { path } = worktree;
    const run = vi.spyOn(GitRunner.prototype, 'run');
    const fresh = await service.nextStep(path);
    const asked = run.mock.calls.map(([call]) => call.args.filter((arg) => !arg.startsWith('-')));
    run.mockRestore();
    expect(fresh.facts).toMatchObject({ aheadOfBase: 0, unpublished: 0, branch: 'retries' });
    // Seven rounds of git once: the repository read twice, then the base, then the counts.
    expect(asked.filter(([command]) => command === 'config')).toHaveLength(1);
    expect(asked.filter(([command]) => command === 'for-each-ref')).toHaveLength(1);

    for (const name of ['one', 'two']) {
      box.write(path, `${name}.txt`, name);
      box.git(path, 'add', '--all');
      box.git(path, 'commit', '--quiet', '-m', name);
    }
    const { baseRef } = fresh.facts;
    expect((await service.nextStep(path)).facts).toMatchObject({
      baseRef,
      aheadOfBase: 2,
      unpublished: 2,
    });
    box.git(path, 'push', '--quiet', 'origin', 'HEAD:refs/heads/elsewhere');
    expect((await service.nextStep(path)).facts).toMatchObject({ aheadOfBase: 2, unpublished: 0 });
  });

  it('finds another base when the one it was cut from is gone', async () => {
    const { box, service } = setup();
    const root = published(box);
    box.git(root, 'switch', '--quiet', '-c', 'topic');
    const { worktree, baseRef } = await create(service, root, 'Retries');
    expect(baseRef).toBe('topic');
    box.write(worktree.path, 'one.txt', 'one');
    box.git(worktree.path, 'add', '--all');
    box.git(worktree.path, 'commit', '--quiet', '-m', 'One');
    box.git(root, 'switch', '--quiet', 'main');
    box.git(root, 'branch', '-D', 'topic');
    expect((await service.nextStep(worktree.path)).facts).toMatchObject({
      baseRef: 'origin/main',
      aheadOfBase: 1,
    });
  });
});

describe('worktrees', { timeout: 60_000 }, () => {
  it('creates a worktree from the project base, fetched, copies files and runs the setup script', async () => {
    let prefix = '';
    const { box, service, events } = setup({
      settings: {
        branchPrefix: () => prefix,
        fetchMinutes: () => 0,
        worktreeCleanup: () => 'whenSafe',
      },
      projects: () => ({
        forFolder: () => ({
          name: 'Widgets',
          // A base the project names is the remote's copy of it; with none, see bring.test.ts.
          baseBranch: 'main',
          setupScript: 'echo setting up && echo %COMPLOT_WORKTREE%',
          copyFiles: ['.env*', 'config/local.json'],
        }),
      }),
    });
    const root = published(box);
    box.write(root, '.gitignore', '.env*\nconfig/local.json\n');
    box.git(root, 'add', '.gitignore');
    box.git(root, 'commit', '--quiet', '-m', 'Ignore secrets');
    box.write(root, '.env', 'TOKEN=not-a-real-value\n');
    box.write(root, '.env.local', 'LOCAL=1\n');
    box.write(root, 'config/local.json', '{}\n');
    box.write(root, 'scratch.txt', 'not copied\n');

    const result = await create(service, root, 'Add the login page!');
    expect(result).toMatchObject({
      branch: 'add-the-login-page',
      baseRef: 'origin/main',
      fetched: true,
      setup: 'running',
    });
    expect([...result.copied].sort()).toEqual(['.env', '.env.local', 'config/local.json']);
    const path = result.worktree.path;
    expect(isInside(join(box.dir, 'data', 'worktrees', 'widgets'), path)).toBe(true);
    expect(path).toMatch(/add-the-login-page-[0-9a-f]{6}$/);
    expect(result.worktree).toMatchObject({
      branch: 'add-the-login-page',
      managed: true,
      threadId: 'thread-1',
    });
    expect(readFileSync(join(path, '.env'), 'utf8')).toBe('TOKEN=not-a-real-value\n');
    expect(existsSync(join(path, 'scratch.txt'))).toBe(false);
    // Based on origin/main: the local commit that added .gitignore is not there.
    expect(existsSync(join(path, '.gitignore'))).toBe(false);
    // No upstream: the first push publishes the branch under its own name.
    expect(() => box.git(path, 'rev-parse', '--abbrev-ref', '@{upstream}')).toThrow();

    await expect
      .poll(() => events.some((item) => item.event === 'setupFinished'), { timeout: 20_000 })
      .toBe(true);
    const finished = events.find((item) => item.event === 'setupFinished');
    expect(finished?.payload).toEqual({ path, exitCode: 0 });
    const output = events
      .filter((item) => item.event === 'setupOutput')
      .map((item) => (item.payload as { text: string }).text)
      .join('');
    expect(output).toContain('setting up');
    expect(output).toContain(path);

    prefix = 'me/';
    const second = await create(service, root, 'Add the login page!');
    expect(second.branch).toBe('me/add-the-login-page');
    prefix = '';
    const third = await create(service, root, 'Add the login page!');
    expect(third.branch).toBe('add-the-login-page-2');

    const list = await service.worktrees(root);
    expect(list.filter((item) => item.main).map((item) => item.path)).toEqual([root]);
    expect(list.filter((item) => item.managed)).toHaveLength(3);
    const usage = await service.worktreeUsage(root);
    expect(usage.worktrees).toHaveLength(3);
    expect(usage.totalBytes).toBeGreaterThan(0);
  });

  it('refuses to remove a worktree that would lose work or that a thread is using', async () => {
    const { box, service } = setup();
    const root = published(box);
    const { worktree } = await create(service, root, 'risky');
    const path = worktree.path;

    await expect(service.removeWorktree(root, false, 'never')).rejects.toMatchObject({
      code: 'git.invalid_argument',
    });

    box.write(path, 'wip.txt', 'work in progress\n');
    await expect(service.removeWorktree(path, false, 'ifMerged')).rejects.toMatchObject({
      code: 'git.worktree_unsafe',
      data: { uncommitted: 1, unpushed: 0 },
    });
    box.git(path, 'add', 'wip.txt');
    box.git(path, 'commit', '--quiet', '-m', 'Work');
    await expect(service.removeWorktree(path, false, 'ifMerged')).rejects.toMatchObject({
      code: 'git.worktree_unsafe',
      data: { uncommitted: 0, unpushed: 1 },
    });
    expect(await service.cleanupWorktree(path, null)).toEqual({
      removed: false,
      reason: 'unsafe',
      branchDeleted: false,
    });

    const release = service.holdFolder(path, 'thread B');
    await expect(service.removeWorktree(path, true, 'always')).rejects.toMatchObject({
      code: 'git.folder_busy',
    });
    release();

    const removed = await service.removeWorktree(path, true, 'ifMerged');
    expect(removed).toMatchObject({ removed: true, branchDeleted: false, branchKept: 'unmerged' });
    expect(existsSync(path)).toBe(false);
    expect(box.git(root, 'branch', '--list', 'risky')).toContain('risky');
  });

  it('cleans up a safe worktree, honours the policy and prunes missing ones', async () => {
    let policy: 'whenSafe' | 'never' = 'never';
    const { box, service } = setup({
      settings: { branchPrefix: () => '', fetchMinutes: () => 0, worktreeCleanup: () => policy },
    });
    const root = published(box);
    const first = await create(service, root, 'clean');
    expect(await service.cleanupWorktree(first.worktree.path, null)).toEqual({
      removed: false,
      reason: 'policyOff',
      branchDeleted: false,
    });
    policy = 'whenSafe';
    expect(await service.cleanupWorktree(first.worktree.path, null)).toEqual({
      removed: true,
      reason: null,
      branchDeleted: true,
      branch: 'clean',
    });
    expect(box.git(root, 'branch', '--list', 'clean')).toBe('');

    // Work merged elsewhere (the pull request's head) is safe to drop.
    const second = await create(service, root, 'merged');
    box.write(second.worktree.path, 'done.txt', 'done\n');
    box.git(second.worktree.path, 'add', 'done.txt');
    box.git(second.worktree.path, 'commit', '--quiet', '-m', 'Done');
    const head = box.git(second.worktree.path, 'rev-parse', 'HEAD');
    expect(await service.cleanupWorktree(second.worktree.path, head)).toMatchObject({
      removed: true,
      branchDeleted: true,
    });

    const third = await create(service, root, 'vanished');
    rmSync(third.worktree.path, { recursive: true, force: true });
    expect(await service.pruneWorktrees(root)).toBe(1);
    expect((await service.worktrees(root)).map((item) => item.branch)).toEqual(['main']);
    expect(await service.cleanupWorktree(join(box.dir, 'not-managed'), null)).toMatchObject({
      reason: 'notManaged',
    });
  });

  it('creates a worktree in a repository without a remote', async () => {
    const { box, service } = setup();
    const root = box.repo('local-only');
    const result = await create(service, root, 'offline');
    expect(result).toMatchObject({
      baseRef: 'main',
      fetched: false,
      branch: 'offline',
      setup: 'none',
    });
    const removed = await service.removeWorktree(result.worktree.path, false, 'ifMerged');
    expect(removed).toMatchObject({ removed: true, branchDeleted: true });
  });
});
