import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { GitService } from './service';
import { gitService, type Sandbox, sandbox } from './testing/sandbox';

/*
 * A thread's worktree leaves whole or not at all, and comes back: at its own path, on its own
 * branch while that exists, and never over anything that is there.
 */

const boxes: Sandbox[] = [];
const closers: (() => void)[] = [];
const children: ChildProcess[] = [];
afterEach(async () => {
  for (const child of children.splice(0)) await end(child);
  for (const close of closers.splice(0)) close();
  for (const box of boxes.splice(0)) box.cleanup();
});

/** Stops a process this test started and waits until it is gone. */
async function end(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const gone = new Promise((resolve) => child.once('exit', resolve));
  child.kill();
  await gone;
}

function setup() {
  const box = sandbox();
  boxes.push(box);
  const test = gitService(box);
  closers.push(test.close);
  const root = box.repo('widgets');
  const bare = box.bare();
  box.git(root, 'remote', 'add', 'origin', bare);
  box.git(root, 'push', '--quiet', '-u', 'origin', 'main');
  return { box, root, bare, service: test.service };
}

const create = (service: GitService, root: string, slug: string) =>
  service.createWorktree({
    folder: root,
    operationId: null,
    slug,
    baseRef: null,
    threadId: 't1',
    fetch: true,
  });

const remake = (
  service: GitService,
  root: string,
  path: string,
  branch: string | null,
  newBase: string | null = null,
) =>
  service.remakeWorktree({
    folder: root,
    operationId: null,
    path,
    branch,
    baseRef: 'origin/main',
    newBase,
    text: 'Next step',
    threadId: 't1',
  });

const commit = (box: Sandbox, path: string, file: string, text: string): string => {
  box.write(path, file, text);
  box.git(path, 'add', '--all');
  box.git(path, 'commit', '--quiet', '-m', file);
  return box.git(path, 'rev-parse', 'HEAD');
};

describe('a worktree that goes and comes back', { timeout: 180_000 }, () => {
  it('stays whole while something works in it, and leaves once that ended', async () => {
    const { box, root, service } = setup();
    const { worktree } = await create(service, root, 'busy');
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
      cwd: worktree.path,
      stdio: 'ignore',
      windowsHide: true,
    });
    children.push(child);
    await new Promise((resolve) => child.once('spawn', resolve));

    expect(await service.cleanupWorktree(worktree.path, null)).toEqual({
      removed: false,
      reason: 'inUse',
      branchDeleted: false,
    });
    expect(readFileSync(join(worktree.path, 'README.md'), 'utf8')).toContain('first line');
    expect(box.git(worktree.path, 'status', '--porcelain')).toBe('');

    await end(child);
    expect(await service.cleanupWorktree(worktree.path, null)).toMatchObject({ removed: true });
    expect(existsSync(worktree.path)).toBe(false);
  });

  it('keeps a branch it did not look at when it cleans up after a merge', async () => {
    const { box, root, service } = setup();
    const { worktree } = await create(service, root, 'feature');
    const merged = commit(box, worktree.path, 'done.txt', 'done\n');
    const later = commit(box, worktree.path, 'later.txt', 'not in the pull request\n');
    // The folder stands on the merged commit; the branch holds one more.
    box.git(worktree.path, 'switch', '--quiet', '--detach', merged);
    expect(await service.cleanupWorktree(worktree.path, merged)).toEqual({
      removed: true,
      reason: null,
      branchDeleted: false,
    });
    expect(box.git(root, 'rev-parse', 'feature')).toBe(later);
  });

  it('comes back on its own branch, at the path it had, and only once', async () => {
    const { box, root, service } = setup();
    const { worktree } = await create(service, root, 'own');
    const head = commit(box, worktree.path, 'work.txt', 'work\n');
    rmSync(worktree.path, { recursive: true, force: true });

    const back = await remake(service, root, worktree.path, 'own');
    expect(back).toEqual({
      path: worktree.path,
      branch: 'own',
      baseRef: 'origin/main',
      own: true,
      made: true,
      setup: 'none',
    });
    expect(box.git(back.path, 'rev-parse', 'HEAD')).toBe(head);
    expect(box.git(back.path, 'branch', '--show-current')).toBe('own');

    // Another thread that shares the folder asks too: it takes the one that is there.
    writeFileSync(join(back.path, 'wip.txt'), 'being written\n');
    expect(await remake(service, root, worktree.path, 'own')).toMatchObject({
      path: worktree.path,
      branch: 'own',
      made: false,
    });
    expect(readFileSync(join(back.path, 'wip.txt'), 'utf8')).toBe('being written\n');
  });

  it('comes back to where it stood last: a branch the tool moved to, or a commit of no branch', async () => {
    const { box, root, service } = setup();
    const { worktree } = await create(service, root, 'first');
    box.git(worktree.path, 'switch', '--quiet', '-c', 'moved');
    commit(box, worktree.path, 'moved.txt', 'moved\n');
    rmSync(worktree.path, { recursive: true, force: true });
    expect(await remake(service, root, worktree.path, 'first')).toMatchObject({ branch: 'moved' });

    box.git(worktree.path, 'switch', '--quiet', '--detach');
    const loose = commit(box, worktree.path, 'loose.txt', 'on no branch\n');
    rmSync(worktree.path, { recursive: true, force: true });
    const back = await remake(service, root, worktree.path, 'moved');
    expect(back).toMatchObject({ branch: 'next-step', own: true });
    expect(box.git(back.path, 'rev-parse', 'HEAD')).toBe(loose);
  });

  it('comes back from the remote when only the remote holds its branch', async () => {
    const { box, root, service } = setup();
    const { worktree } = await create(service, root, 'pushed');
    const head = commit(box, worktree.path, 'pushed.txt', 'pushed\n');
    box.git(worktree.path, 'push', '--quiet', '-u', 'origin', 'pushed');
    // Archived: nothing is lost, so the folder and the local branch go.
    expect(await service.cleanupWorktree(worktree.path, null)).toMatchObject({
      removed: true,
      branchDeleted: true,
    });

    const back = await remake(service, root, worktree.path, 'pushed');
    expect(back).toMatchObject({ path: worktree.path, branch: 'pushed', own: true });
    expect(box.git(back.path, 'rev-parse', 'HEAD')).toBe(head);
    expect(box.git(back.path, 'rev-parse', '--abbrev-ref', '@{upstream}')).toBe('origin/pushed');
  });

  it('takes a new branch at its own when that one is checked out somewhere else', async () => {
    const { box, root, service } = setup();
    const { worktree } = await create(service, root, 'taken');
    const head = commit(box, worktree.path, 'work.txt', 'work\n');
    box.git(root, 'worktree', 'remove', '--force', worktree.path);
    box.git(root, 'switch', '--quiet', 'taken');

    const back = await remake(service, root, worktree.path, 'taken');
    expect(back).toMatchObject({ branch: 'taken-2', own: true });
    expect(box.git(back.path, 'rev-parse', 'HEAD')).toBe(head);
    expect(box.git(root, 'branch', '--show-current')).toBe('taken');
  });

  it('starts a new branch from the remote base once its own is gone, with what was merged there', async () => {
    const { box, root, bare, service } = setup();
    const { worktree } = await create(service, root, 'merged');
    const head = commit(box, worktree.path, 'feature.txt', 'feature\n');
    // Merged on the remote by a merge the project folder has not seen.
    const other = join(box.dir, 'other');
    box.git(box.dir, 'clone', '--quiet', bare, other);
    box.git(worktree.path, 'push', '--quiet', 'origin', 'merged');
    box.git(other, 'pull', '--quiet', 'origin', 'merged');
    box.git(other, 'push', '--quiet', 'origin', 'main');
    expect(await service.cleanupWorktree(worktree.path, head)).toMatchObject({
      removed: true,
      branchDeleted: true,
    });

    // The base it first started from is a branch that no longer exists.
    const back = await remake(service, root, worktree.path, null, 'gone-since');
    expect(back).toMatchObject({
      path: worktree.path,
      branch: 'next-step',
      baseRef: 'origin/main',
      own: false,
    });
    expect(existsSync(join(back.path, 'feature.txt'))).toBe(true);
    expect(existsSync(join(root, 'feature.txt'))).toBe(false);
  });

  it('never writes over what stands at the old path, and keeps the notes of other worktrees', async () => {
    const { box, root, service } = setup();
    const { worktree } = await create(service, root, 'left');
    commit(box, worktree.path, 'work.txt', 'work\n');
    rmSync(worktree.path, { recursive: true, force: true });
    mkdirSync(worktree.path);
    writeFileSync(join(worktree.path, 'mine.txt'), 'not the app’s\n');
    // The person's own worktree, on a drive that is not there now.
    const away = join(box.dir, 'away');
    box.git(root, 'worktree', 'add', '--quiet', '-b', 'away', away);
    rmSync(away, { recursive: true, force: true });

    const back = await remake(service, root, worktree.path, 'left');
    expect(back.path).not.toBe(worktree.path);
    expect(existsSync(join(back.path, 'work.txt'))).toBe(true);
    expect(readFileSync(join(worktree.path, 'mine.txt'), 'utf8')).toBe('not the app’s\n');
    expect(box.git(root, 'worktree', 'list')).toContain('away');
  });

  it('takes back a worktree that could not be finished', async () => {
    const { box, root, service } = setup();
    const { worktree } = await create(service, root, 'broken');
    commit(box, worktree.path, 'work.txt', 'work\n');
    rmSync(worktree.path, { recursive: true, force: true });
    // A checkout that fails half way: a filter of the project that ends in an error.
    box.git(root, 'config', 'filter.fails.smudge', 'false');
    box.git(root, 'config', 'filter.fails.required', 'true');
    mkdirSync(join(root, '.git', 'info'), { recursive: true });
    writeFileSync(join(root, '.git', 'info', 'attributes'), 'work.txt filter=fails\n');
    await expect(remake(service, root, worktree.path, 'broken')).rejects.toThrow();
    expect(existsSync(worktree.path)).toBe(false);

    rmSync(join(root, '.git', 'info', 'attributes'));
    expect(await remake(service, root, worktree.path, 'broken')).toMatchObject({
      path: worktree.path,
      branch: 'broken',
    });
  });
});
