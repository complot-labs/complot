import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { MergeBlock } from '../../shared/work';
import { GitRunner } from '../git/runner';
import { type Sandbox, sandbox } from '../git/testing/sandbox';
import {
  applyMerge,
  Blocked,
  findBase,
  type Merged,
  prepareMerge,
  undoBlock,
  undoMerge,
} from './merge';

let box: Sandbox;
let git: GitRunner;
let made = 0;

beforeAll(() => {
  box = sandbox();
  git = new GitRunner('git', box.env);
});
afterAll(() => box.cleanup());

interface Scene {
  /** The project's folder, on `main`. */
  readonly root: string;
  /** A worktree on `work`. */
  readonly tree: string;
  head(ref: string): string;
  read(path: string): string;
}

function scene(): Scene {
  const name = `merge-${made++}`;
  const root = box.repo(name);
  box.write(root, 'notes.txt', 'one\ntwo\nthree\nfour\nfive\nsix\nseven\n');
  box.write(root, 'old.txt', 'old\n');
  box.git(root, 'add', '--all');
  box.git(root, 'commit', '--quiet', '-m', 'Notes');
  const tree = join(box.dir, `${name}-tree`);
  box.git(root, 'worktree', 'add', '--quiet', '-b', 'work', tree);
  return {
    root,
    tree,
    head: (ref) => box.git(root, 'rev-parse', ref).trim(),
    read: (path) => readFileSync(join(root, path), 'utf8'),
  };
}

const commit = (folder: string, message: string): void => {
  box.git(folder, 'add', '--all');
  box.git(folder, 'commit', '--quiet', '-m', message);
};

async function plan(s: Scene) {
  const base = await findBase(git, s.tree, ['main'], 'work');
  if (base === null) throw new Error('no base');
  return prepareMerge(git, s.tree, base, s.head('work'));
}

async function merge(s: Scene): Promise<Merged> {
  const prepared = await plan(s);
  const after = await applyMerge(git, s.tree, prepared, "Merge branch 'work'");
  return { before: prepared.base.commit, after, branch: 'work', head: prepared.head };
}

const blockOf = async (work: Promise<unknown>): Promise<MergeBlock> => {
  try {
    await work;
  } catch (error) {
    if (error instanceof Blocked) return (error.data as { block: MergeBlock }).block;
    throw error;
  }
  throw new Error('it was not blocked');
};

const base = async (s: Scene) => {
  const found = await findBase(git, s.root, ['main'], null);
  if (found === null) throw new Error('no base');
  return found;
};

describe('the branch a thread goes home to', { timeout: 120_000 }, () => {
  it('is the first that exists here, never the thread’s own, with the folder that shows it', async () => {
    const s = scene();
    expect(await findBase(git, s.tree, ['gone', 'work', 'main'], 'work')).toEqual({
      name: 'main',
      commit: s.head('main'),
      folder: s.root,
    });
    expect(await findBase(git, s.tree, ['gone'], 'work')).toBeNull();
    box.git(s.root, 'switch', '--quiet', '-c', 'elsewhere');
    expect((await findBase(git, s.tree, ['main'], 'work'))?.folder).toBeNull();
  });
});

describe('merging into the folder that shows the base', { timeout: 120_000 }, () => {
  it('moves the base forward and leaves his other uncommitted work as it was', async () => {
    const s = scene();
    box.write(s.tree, 'new.txt', 'from the thread\n');
    commit(s.tree, 'A file');
    box.write(s.root, 'notes.txt', 'my own unfinished words\n');
    box.write(s.root, 'mine.txt', 'not followed by git\n');

    const prepared = await plan(s);
    expect(prepared.block).toBeNull();
    expect(prepared.forward).toBe(true);
    expect(prepared.totals).toEqual({ files: 1, added: 1, removed: 0 });
    await applyMerge(git, s.tree, prepared, 'unused');

    expect(s.head('main')).toBe(s.head('work'));
    expect(s.read('new.txt')).toBe('from the thread\n');
    expect(s.read('notes.txt')).toBe('my own unfinished words\n');
    expect(s.read('mine.txt')).toBe('not followed by git\n');
  });

  it('makes a merge commit when the base moved, and says how much came', async () => {
    const s = scene();
    box.write(s.tree, 'notes.txt', 'ONE\ntwo\nthree\nfour\nfive\nsix\nseven\n');
    commit(s.tree, 'Top');
    box.write(s.root, 'notes.txt', 'one\ntwo\nthree\nfour\nfive\nsix\nSEVEN\n');
    commit(s.root, 'Bottom');
    const { before, after } = await merge(s);
    expect(s.read('notes.txt')).toBe('ONE\ntwo\nthree\nfour\nfive\nsix\nSEVEN\n');
    expect(box.git(s.root, 'rev-list', '--parents', '-1', after).split(' ')).toEqual([
      after,
      before,
      s.head('work'),
    ]);
    expect(box.git(s.root, 'status', '--porcelain')).toBe('');
  });

  it('refuses to write over a file with uncommitted changes, and changes nothing', async () => {
    const s = scene();
    box.write(s.tree, 'notes.txt', 'the thread’s\n');
    commit(s.tree, 'Rewrite');
    box.write(s.root, 'notes.txt', 'mine\n');
    const before = s.head('main');
    expect(await blockOf(merge(s))).toEqual({ kind: 'changes', files: ['notes.txt'] });
    expect(s.read('notes.txt')).toBe('mine\n');
    expect(s.head('main')).toBe(before);
  });

  it('refuses a new file where one git does not follow stands, an ignored one too', async () => {
    const s = scene();
    box.write(s.root, '.gitignore', '*.local\n');
    commit(s.root, 'Ignore');
    box.git(s.tree, 'merge', '--quiet', 'main');
    box.write(s.tree, 'keys.local', 'the thread’s\n');
    box.write(s.tree, 'plain.txt', 'the thread’s\n');
    box.git(s.tree, 'add', '--force', '--all');
    box.git(s.tree, 'commit', '--quiet', '-m', 'Both');
    box.write(s.root, 'keys.local', 'my secret settings\n');
    expect(await blockOf(merge(s))).toEqual({ kind: 'inTheWay', files: ['keys.local'] });
    box.write(s.root, 'plain.txt', 'my draft\n');
    expect(await blockOf(merge(s))).toEqual({
      kind: 'inTheWay',
      files: ['keys.local', 'plain.txt'],
    });
    expect(s.read('keys.local')).toBe('my secret settings\n');
    expect(s.read('plain.txt')).toBe('my draft\n');
  });

  it('refuses a folder where the file it would need a folder for stands, and files under a folder it would replace', async () => {
    const s = scene();
    box.write(s.tree, 'tools/run.txt', 'x\n');
    box.write(s.tree, 'plan', 'a file\n');
    commit(s.tree, 'Shapes');
    box.write(s.root, 'tools', 'my file\n');
    box.write(s.root, 'plan/today.txt', 'my notes\n');
    expect(await blockOf(merge(s))).toEqual({
      kind: 'inTheWay',
      files: ['plan/today.txt', 'tools'],
    });
    expect(s.read('tools')).toBe('my file\n');
    expect(s.read('plan/today.txt')).toBe('my notes\n');
  });

  it('lets a file change the case of its name', async () => {
    const s = scene();
    box.git(s.tree, 'mv', 'old.txt', 'Old.txt');
    box.git(s.tree, 'commit', '--quiet', '-m', 'Case');
    expect((await plan(s)).block).toBeNull();
    await merge(s);
    expect(s.read('Old.txt')).toBe('old\n');
    expect(box.git(s.root, 'status', '--porcelain')).toBe('');
  });

  it('refuses staged changes for a real merge, not for a move forward', async () => {
    const s = scene();
    box.write(s.tree, 'new.txt', 'new\n');
    commit(s.tree, 'New');
    box.write(s.root, 'staged.txt', 'staged\n');
    box.git(s.root, 'add', 'staged.txt');
    expect((await plan(s)).block).toBeNull();
    box.git(s.root, 'stash', '--quiet', '--include-untracked');
    box.write(s.root, 'other.txt', 'other\n');
    commit(s.root, 'Moved');
    box.git(s.root, 'stash', 'pop', '--quiet', '--index');
    expect(await blockOf(merge(s))).toEqual({ kind: 'staged', files: ['staged.txt'] });
  });

  it('names the files in conflict and leaves no trace of trying', async () => {
    const s = scene();
    box.write(s.tree, 'notes.txt', 'theirs\n');
    commit(s.tree, 'Theirs');
    box.write(s.root, 'notes.txt', 'ours\n');
    commit(s.root, 'Ours');
    const before = s.head('main');
    expect(await blockOf(merge(s))).toEqual({ kind: 'conflicts', files: ['notes.txt'] });
    expect(s.head('main')).toBe(before);
    expect(box.git(s.root, 'status', '--porcelain')).toBe('');
    expect(existsSync(join(s.root, '.git', 'MERGE_HEAD'))).toBe(false);
  });

  it('refuses a folder in the middle of another merge', async () => {
    const s = scene();
    box.write(s.tree, 'new.txt', 'new\n');
    commit(s.tree, 'New');
    writeFileSync(join(s.root, '.git', 'MERGE_HEAD'), `${s.head('work')}\n`);
    expect(await blockOf(merge(s))).toEqual({ kind: 'unfinished', where: 'folder' });
  });

  it('puts the folder back whole when a hook refuses the merge', async () => {
    const s = scene();
    box.write(s.tree, 'notes.txt', 'ONE\ntwo\nthree\nfour\nfive\nsix\nseven\n');
    box.write(s.tree, 'new.txt', 'new\n');
    box.git(s.tree, 'rm', '--quiet', 'old.txt');
    commit(s.tree, 'Work');
    box.write(s.root, 'other.txt', 'other\n');
    commit(s.root, 'Moved');
    box.write(s.root, 'README.md', 'my own unfinished words\n');
    box.write(s.root, '.git/hooks/commit-msg', '#!/bin/sh\necho no >&2\nexit 1\n');
    const before = s.head('main');
    await expect(merge(s)).rejects.toThrow();
    expect(s.head('main')).toBe(before);
    expect(s.read('notes.txt').startsWith('one\n')).toBe(true);
    expect(s.read('old.txt')).toBe('old\n');
    expect(existsSync(join(s.root, 'new.txt'))).toBe(false);
    expect(box.git(s.root, 'status', '--porcelain').trim()).toBe('M README.md');
    expect(s.read('README.md')).toBe('my own unfinished words\n');
  });

  it('never touches what he saves between the look and the merge', async () => {
    // Forward and as a real merge: git refuses at the last moment, and the cleanup leaves his files.
    for (const real of [false, true]) {
      const s = scene();
      box.write(s.tree, 'notes.txt', 'the thread’s words\n');
      box.write(s.tree, 'new.txt', 'from the thread\n');
      commit(s.tree, 'Two files');
      if (real) {
        box.write(s.root, 'other.txt', 'the base went on\n');
        commit(s.root, 'Other');
      }
      const before = s.head('main');
      const prepared = await plan(s);
      expect(prepared.block).toBeNull();
      box.write(s.root, 'notes.txt', 'saved this instant\n');
      box.write(s.root, 'new.txt', 'his own new file\n');
      await expect(applyMerge(git, s.tree, prepared, 'Merge')).rejects.toThrow();
      expect(s.head('main')).toBe(before);
      expect(s.read('notes.txt')).toBe('saved this instant\n');
      expect(s.read('new.txt')).toBe('his own new file\n');
      expect(box.git(s.root, 'diff', '--cached', '--name-only')).toBe('');
    }
  });

  it('keeps what he saves while a hook that refuses the merge runs, and leaves no merge open', async () => {
    const s = scene();
    box.write(s.tree, 'notes.txt', 'the thread’s words\n');
    box.write(s.tree, 'new.txt', 'from the thread\n');
    commit(s.tree, 'Two files');
    box.write(s.root, 'other.txt', 'the base went on\n');
    commit(s.root, 'Other');
    const before = s.head('main');
    box.write(
      s.root,
      '.git/hooks/commit-msg',
      '#!/bin/sh\nprintf "saved meanwhile\\n" > new.txt\nexit 1\n',
    );
    await expect(applyMerge(git, s.tree, await plan(s), 'Merge')).rejects.toThrow();
    expect(s.head('main')).toBe(before);
    expect(s.read('new.txt')).toBe('saved meanwhile\n');
    expect(s.read('notes.txt')).toBe('one\ntwo\nthree\nfour\nfive\nsix\nseven\n');
    expect(existsSync(join(s.root, '.git/MERGE_HEAD'))).toBe(false);
    expect(box.git(s.root, 'diff', '--cached', '--name-only')).toBe('');
  });

  it('has nothing to do twice', async () => {
    const s = scene();
    box.write(s.tree, 'new.txt', 'new\n');
    commit(s.tree, 'New');
    await merge(s);
    expect(await blockOf(merge(s))).toEqual({ kind: 'nothing' });
  });
});

describe('merging into a base no folder shows', { timeout: 120_000 }, () => {
  it('moves only the ref, with a merge commit when it has to', async () => {
    const s = scene();
    box.write(s.root, 'other.txt', 'other\n');
    commit(s.root, 'Moved');
    box.git(s.root, 'switch', '--quiet', '-c', 'elsewhere');
    box.write(s.tree, 'new.txt', 'new\n');
    commit(s.tree, 'New');
    const done = await merge(s);
    expect(s.head('main')).toBe(done.after);
    expect(box.git(s.root, 'show', 'main:new.txt')).toBe('new');
    expect(box.git(s.root, 'show', 'main:other.txt')).toBe('other');
    expect(existsSync(join(s.root, 'new.txt'))).toBe(false);
    await undoMerge(git, s.root, await base(s), done);
    expect(s.head('main')).toBe(done.before);
  });
});

describe('taking a merge back', { timeout: 120_000 }, () => {
  it('puts the base and its files back and keeps the thread’s branch and his other work', async () => {
    const s = scene();
    box.write(s.tree, 'new.txt', 'new\n');
    box.git(s.tree, 'rm', '--quiet', 'old.txt');
    commit(s.tree, 'Work');
    box.write(s.root, 'README.md', 'my own unfinished words\n');
    const done = await merge(s);
    expect(existsSync(join(s.root, 'old.txt'))).toBe(false);
    await undoMerge(git, s.root, await base(s), done);
    expect(s.head('main')).toBe(done.before);
    expect(s.read('old.txt')).toBe('old\n');
    expect(existsSync(join(s.root, 'new.txt'))).toBe(false);
    expect(s.read('README.md')).toBe('my own unfinished words\n');
    expect(s.head('work')).toBe(done.after);
  });

  it('makes the branch again when it went with its archived thread, so no work is lost', async () => {
    const s = scene();
    box.write(s.tree, 'new.txt', 'new\n');
    commit(s.tree, 'Work');
    const head = s.head('work');
    const done = await merge(s);
    box.git(s.root, 'worktree', 'remove', '--force', s.tree);
    box.git(s.root, 'branch', '--quiet', '-d', 'work');
    await undoMerge(git, s.root, await base(s), done);
    expect(s.head('main')).toBe(done.before);
    expect(s.head('work')).toBe(head);

    // Another branch took the name meanwhile: it stays as it is, and the work gets one beside it.
    const t = scene();
    box.write(t.tree, 'new.txt', 'new\n');
    commit(t.tree, 'Work');
    const again = await merge(t);
    box.git(t.root, 'worktree', 'remove', '--force', t.tree);
    box.git(t.root, 'branch', '--quiet', '-f', 'work', again.before);
    await undoMerge(git, t.root, await base(t), again);
    expect(t.head('work')).toBe(again.before);
    expect(box.git(t.root, 'branch', '--contains', again.head, '--format=%(refname:short)')).toBe(
      'work-2',
    );
  });

  it('refuses once something came after, once it was pushed, and over his changes', async () => {
    const s = scene();
    box.write(s.tree, 'new.txt', 'new\n');
    box.git(s.tree, 'rm', '--quiet', 'old.txt');
    commit(s.tree, 'Work');
    const done = await merge(s);

    box.write(s.root, 'new.txt', 'I went on here\n');
    expect(await undoBlock(git, s.root, await base(s), done)).toEqual({
      kind: 'changes',
      files: ['new.txt'],
    });
    box.git(s.root, 'restore', 'new.txt');
    // The file the merge took away is there again, as something of his own.
    box.write(s.root, 'old.txt', 'another file by that name\n');
    expect(await undoBlock(git, s.root, await base(s), done)).toEqual({
      kind: 'inTheWay',
      files: ['old.txt'],
    });
    box.git(s.root, 'clean', '--force', '--quiet');

    const bare = box.bare('acme', `undo-${made++}`);
    box.git(s.root, 'remote', 'add', 'origin', bare);
    box.git(s.root, 'push', '--quiet', 'origin', 'main');
    expect(await blockOf(undoMerge(git, s.root, await base(s), done))).toEqual({ kind: 'pushed' });

    box.write(s.root, 'later.txt', 'later\n');
    commit(s.root, 'Later');
    expect(await blockOf(undoMerge(git, s.root, await base(s), done))).toEqual({ kind: 'moved' });
    expect(s.read('new.txt')).toBe('new\n');
  });
});
