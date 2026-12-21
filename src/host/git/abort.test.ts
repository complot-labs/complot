import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { gitService, type Sandbox, sandbox } from './testing/sandbox';

/** Giving up a merge, a rebase, a cherry-pick or a revert that stopped on conflicts. */

const boxes: Sandbox[] = [];
const closers: (() => void)[] = [];
afterEach(() => {
  for (const close of closers.splice(0)) close();
  for (const box of boxes.splice(0)) box.cleanup();
});

/** `work` and `main` both changed the same line of `shared.txt`; the folder is on `work`. */
function diverged() {
  const box = sandbox();
  boxes.push(box);
  const test = gitService(box);
  closers.push(test.close);
  const root = box.repo();
  const commit = (path: string, text: string, message: string): string => {
    box.write(root, path, text);
    box.git(root, 'add', '--all');
    box.git(root, 'commit', '--quiet', '-m', message);
    return box.git(root, 'rev-parse', 'HEAD');
  };
  commit('shared.txt', 'start\n', 'start');
  commit('other.txt', 'other\n', 'other');
  box.git(root, 'switch', '--quiet', '-c', 'work');
  const work = commit('shared.txt', 'work\n', 'work');
  box.git(root, 'switch', '--quiet', 'main');
  const main = commit('shared.txt', 'main\n', 'main');
  box.git(root, 'switch', '--quiet', 'work');
  /** Runs what is expected to stop on the conflict. */
  const stops = (...args: string[]): void => {
    expect(() => box.git(root, ...args)).toThrow();
  };
  const read = (path: string): string => readFileSync(join(root, path), 'utf8');
  return { box, root, work, main, stops, read, ...test };
}

describe('aborting the operation in progress', { timeout: 60_000 }, () => {
  it('puts the branch back where it was, for each of them', async () => {
    const cases = [
      ['merge', ['merge', 'main']],
      ['rebase', ['rebase', 'main']],
      ['cherryPick', ['cherry-pick', 'main']],
    ] as const;
    for (const [operation, command] of cases) {
      const { box, root, work, service, stops, read } = diverged();
      stops(...command);
      box.write(root, 'notes.txt', 'mine, never added\n');
      expect(await service.status(root)).toMatchObject({ operation, conflicts: 1 });
      const { snapshot } = await service.abortOperation(root, operation, 'thread-1');

      expect(await service.status(root)).toMatchObject({
        operation: null,
        conflicts: 0,
        branch: 'work',
      });
      expect(box.git(root, 'rev-parse', 'HEAD')).toBe(work);
      expect(read('shared.txt')).toBe('work\n');
      // What git does not track is not touched.
      expect(read('notes.txt')).toBe('mine, never added\n');
      // The folder as it stood is kept with the thread's snapshots.
      expect(snapshot).toMatch(/^refs\/complot\/snapshots\/thread-1\//);
      expect(box.git(root, 'show', `${snapshot}:shared.txt`)).toContain('<<<<<<<');
    }
  });

  it('a revert too, and what was resolved and staged is kept in the snapshot', async () => {
    const { box, root, work, service, stops, read } = diverged();
    box.write(root, 'shared.txt', 'work, later\n');
    box.git(root, 'commit', '--quiet', '--all', '-m', 'later');
    const later = box.git(root, 'rev-parse', 'HEAD');
    stops('revert', '--no-edit', work);
    box.write(root, 'shared.txt', 'resolved by hand\n');
    box.write(root, 'new.txt', 'made while resolving\n');
    box.git(root, 'add', '--all');
    const { snapshot } = await service.abortOperation(root, 'revert', 'thread-1');
    expect(box.git(root, 'rev-parse', 'HEAD')).toBe(later);
    expect(read('shared.txt')).toBe('work, later\n');
    expect(existsSync(join(root, 'new.txt'))).toBe(false);
    expect(box.git(root, 'show', `${snapshot}:shared.txt`)).toBe('resolved by hand');
    expect(box.git(root, 'show', `${snapshot}:new.txt`)).toBe('made while resolving');
  });

  it('keeps an unstaged change a merge had nothing to do with', async () => {
    const { box, root, service, stops, read } = diverged();
    box.write(root, 'other.txt', 'not committed\n');
    stops('merge', 'main');
    await service.abortOperation(root, 'merge', 'thread-1');
    expect(read('other.txt')).toBe('not committed\n');
    expect(read('shared.txt')).toBe('work\n');
  });

  it('changes nothing while a thread works in the folder, nor for an operation that is over', async () => {
    const { box, root, service, stops, read } = diverged();
    await expect(service.abortOperation(root, 'merge', 'thread-1')).rejects.toMatchObject({
      code: 'git.branch_changed',
    });
    stops('merge', 'main');
    const release = service.holdFolder(root, 'thread:thread-1');
    await expect(service.abortOperation(root, 'merge', 'thread-1')).rejects.toMatchObject({
      code: 'git.folder_busy',
    });
    release();
    // The person read the question about a merge; a rebase is another one.
    await expect(service.abortOperation(root, 'rebase', 'thread-1')).rejects.toMatchObject({
      code: 'git.branch_changed',
    });
    expect(read('shared.txt')).toContain('<<<<<<<');
    expect(box.git(root, 'for-each-ref', 'refs/complot')).toBe('');
  });
});
