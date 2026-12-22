import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GitRunner } from '../git/runner';
import { type Sandbox, sandbox } from '../git/testing/sandbox';
import { forwardBase, readBase } from './base';
import { homeNames, leftUnfinished, readBranches } from './facts';
import { Blocked } from './merge';

let box: Sandbox;
let git: GitRunner;

beforeAll(() => {
  box = sandbox();
  git = new GitRunner('git', box.env);
});
afterAll(() => box.cleanup());

const commit = (folder: string, path: string): void => {
  box.write(folder, path, `${path}\n`);
  box.git(folder, 'add', '--all');
  box.git(folder, 'commit', '--quiet', '-m', path);
};

describe('where many worktrees stand', { timeout: 120_000 }, () => {
  it('names the branches a thread’s work may go home to, best first', () => {
    expect(homeNames('origin/main', null, 'main')).toEqual(['main', 'origin/main']);
    expect(homeNames('develop', 'develop', 'main')).toEqual(['develop', 'main', 'origin/main']);
    // One request on several tools starts from a commit: the project's base is its home.
    expect(homeNames('a'.repeat(40), 'next', 'main')).toEqual(['next', 'main', 'origin/main']);
  });

  it('counts what each branch has over its base, in one read of the repository', async () => {
    const root = box.repo('facts');
    const trees = ['one', 'two'].map((name) => {
      const tree = join(box.dir, `facts-${name}`);
      box.git(root, 'worktree', 'add', '--quiet', '-b', name, tree);
      return tree;
    });
    commit(trees[1] as string, 'a.txt');
    commit(trees[1] as string, 'b.txt');
    commit(root, 'main.txt');
    const facts = await readBranches(git, root, [
      { threadId: '1', branch: 'one', bases: ['main'] },
      { threadId: '2', branch: 'two', bases: ['gone', 'main'] },
      { threadId: '3', branch: 'deleted', bases: ['main'] },
      { threadId: '4', branch: 'two', bases: ['gone'] },
    ]);
    const head = box.git(root, 'rev-parse', 'two');
    expect(facts.map(({ base, ahead }) => [base, ahead])).toEqual([
      ['main', 0],
      ['main', 2],
      ['main', null],
      [null, null],
    ]);
    expect(facts[1]?.head).toBe(head);
    expect(facts[2]?.head).toBeNull();
  });

  it('says what a branch has that its own on the remote lacks, and nothing for one without', async () => {
    const bare = box.bare('acme', 'pushed');
    const root = box.repo('pushed');
    box.git(root, 'remote', 'add', 'origin', bare);
    box.git(root, 'push', '--quiet', '-u', 'origin', 'main');
    for (const name of ['level', 'more', 'less', 'alone']) box.git(root, 'branch', name);
    box.git(root, 'branch', '--quiet', '--set-upstream-to=origin/main', 'alone');
    for (const name of ['more', 'less']) {
      const tree = join(box.dir, `pushed-${name}`);
      box.git(root, 'worktree', 'add', '--quiet', tree, name);
      if (name === 'less') commit(tree, 'there.txt');
      box.git(tree, 'push', '--quiet', '-u', 'origin', name);
      // One goes on here; the other's pull request went on there, as an update of its branch does.
      if (name === 'more') commit(tree, 'here.txt');
      else box.git(tree, 'reset', '--quiet', '--hard', 'HEAD~1');
    }
    box.git(root, 'push', '--quiet', '-u', 'origin', 'level');
    const facts = await readBranches(
      git,
      root,
      ['level', 'more', 'less', 'alone'].map((branch) => ({
        threadId: branch,
        branch,
        bases: ['main'],
      })),
    );
    expect(facts.map(({ unpushed }) => unpushed)).toEqual([0, 1, 0, null]);
  });

  it('sees a merge left half done, in a worktree and in the project’s folder', () => {
    const root = box.repo('halves');
    const tree = join(box.dir, 'halves-tree');
    box.git(root, 'worktree', 'add', '--quiet', '-b', 'side', tree);
    expect(leftUnfinished(tree)).toBe(false);
    expect(leftUnfinished(root)).toBe(false);
    writeFileSync(join(box.git(tree, 'rev-parse', '--absolute-git-dir'), 'MERGE_HEAD'), 'x\n');
    expect(leftUnfinished(tree)).toBe(true);
    writeFileSync(join(root, '.git', 'MERGE_HEAD'), 'x\n');
    expect(leftUnfinished(root)).toBe(true);
  });
});

describe('the latest base', { timeout: 120_000 }, () => {
  function pair(name: string): { root: string; other: string } {
    const bare = box.bare('acme', name);
    const root = box.repo(name);
    box.git(root, 'remote', 'add', 'origin', bare);
    box.git(root, 'push', '--quiet', '-u', 'origin', 'main');
    const other = join(box.dir, `${name}-other`);
    box.git(box.dir, 'clone', '--quiet', bare, other);
    return { root, other };
  }
  const signal = new AbortController().signal;

  it('fetches, moves the folder forward and leaves his uncommitted work', async () => {
    const { root, other } = pair('behind');
    commit(other, 'theirs.txt');
    box.git(other, 'push', '--quiet');
    box.write(root, 'README.md', 'my unfinished words\n');
    expect((await readBase(git, root, 'main'))?.behind).toBe(0);
    box.git(root, 'fetch', '--quiet');
    expect(await readBase(git, root, 'main')).toMatchObject({
      upstream: 'origin/main',
      behind: 1,
      ahead: 0,
    });
    expect((await forwardBase(git, root, 'main', signal))?.behind).toBe(0);
    expect(box.git(root, 'show', 'HEAD:theirs.txt')).toBe('theirs.txt');
    expect(box.git(root, 'status', '--porcelain').trim()).toBe('M README.md');
  });

  it('refuses over a file of his, and leaves a branch with its own commits where it is', async () => {
    const { root, other } = pair('mine');
    commit(other, 'theirs.txt');
    box.git(other, 'push', '--quiet');
    box.write(root, 'theirs.txt', 'a draft of mine\n');
    await expect(forwardBase(git, root, 'main', signal)).rejects.toBeInstanceOf(Blocked);
    commit(root, 'own.txt');
    const before = box.git(root, 'rev-parse', 'main');
    expect(await forwardBase(git, root, 'main', signal)).toMatchObject({ ahead: 1, behind: 1 });
    expect(box.git(root, 'rev-parse', 'main')).toBe(before);
  });

  it('says nothing of a branch that follows no remote', async () => {
    const root = box.repo('alone');
    expect(await readBase(git, root, 'main')).toBeNull();
    expect(await readBase(git, root, 'nowhere')).toBeNull();
  });
});
