import { existsSync, readFileSync, rmSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { GitServiceOptions } from './service';
import { gitService, type Sandbox, sandbox } from './testing/sandbox';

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

describe('snapshots', { timeout: 60_000 }, () => {
  it('captures the working tree without touching the index, stash or branches', async () => {
    const { box, service } = setup();
    const root = box.repo();
    box.write(root, 'staged.txt', 'staged\n');
    box.git(root, 'add', 'staged.txt');
    box.write(root, 'README.md', 'edited\n');
    box.write(root, 'new/untracked.txt', 'untracked\n');
    box.write(root, 'stash.txt', 'x\n');
    box.git(root, 'add', 'stash.txt');
    box.git(root, 'stash', 'push', '--quiet', '--', 'stash.txt');

    const indexBefore = readFileSync(join(root, '.git', 'index'));
    const before = {
      cached: box.git(root, 'diff', '--cached', '--name-status'),
      stash: box.git(root, 'stash', 'list'),
      refs: box.git(
        root,
        'for-each-ref',
        '--format=%(refname) %(objectname)',
        'refs/heads',
        'refs/stash',
      ),
      log: box.git(root, 'log', '--all', '--oneline'),
    };

    const snapshot = await service.snapshot(root, 'thread-1');
    expect(snapshot.id).toMatch(/^refs\/complot\/snapshots\/thread-1\/[0-9a-z]+-[0-9a-f]{4}$/);
    expect(snapshot).toMatchObject({ threadId: 'thread-1', root, partial: false, skipped: [] });
    expect(box.git(root, 'cat-file', '-t', snapshot.tree)).toBe('tree');
    expect(box.git(root, 'ls-tree', '-r', '--name-only', snapshot.tree).split('\n').sort()).toEqual(
      ['README.md', 'new/untracked.txt', 'src/app.ts', 'staged.txt'],
    );
    expect(box.git(root, 'show', `${snapshot.tree}:README.md`)).toBe('edited');

    expect(readFileSync(join(root, '.git', 'index')).equals(indexBefore)).toBe(true);
    expect({
      cached: box.git(root, 'diff', '--cached', '--name-status'),
      stash: box.git(root, 'stash', 'list'),
      refs: box.git(
        root,
        'for-each-ref',
        '--format=%(refname) %(objectname)',
        'refs/heads',
        'refs/stash',
      ),
      log: box.git(root, 'log', '--all', '--oneline'),
    }).toEqual(before);
    // The ref survives garbage collection.
    box.git(root, 'gc', '--quiet', '--prune=now');
    expect(box.git(root, 'cat-file', '-t', snapshot.tree)).toBe('tree');
  });

  it('diffs against a snapshot and restores it', async () => {
    const { box, service } = setup();
    const root = box.repo();
    box.write(root, 'keep.txt', 'v1\n');
    const snapshot = await service.snapshot(root, 'thread-2');

    box.write(root, 'keep.txt', 'v2\n');
    box.write(root, 'README.md', 'rewritten\n');
    box.write(root, 'added-later.txt', 'later\n');
    box.git(root, 'rm', '--quiet', 'src/app.ts');

    const changed = await service.diff(root, { kind: 'snapshots', from: snapshot.id, to: null });
    expect(changed.files.map((file) => `${file.status}:${file.path}`).sort()).toEqual([
      'added:added-later.txt',
      'deleted:src/app.ts',
      'modified:README.md',
      'modified:keep.txt',
    ]);

    const back = (paths: readonly string[] | null) =>
      service.restoreSnapshots(root, [{ snapshot: snapshot.id, paths }], 'thread-2');
    const only = await back(['keep.txt']);
    expect(only).toMatchObject({ restored: ['keep.txt'], removed: [] });
    expect(readFileSync(join(root, 'keep.txt'), 'utf8')).toBe('v1\n');
    expect(readFileSync(join(root, 'README.md'), 'utf8')).toBe('rewritten\n');

    const all = await back(null);
    expect([...all.restored].sort()).toEqual(['README.md', 'src/app.ts']);
    expect(all.removed).toEqual(['added-later.txt']);
    expect(readFileSync(join(root, 'README.md'), 'utf8')).toBe('# Test\n\nfirst line\n');
    expect(readFileSync(join(root, 'src/app.ts'), 'utf8')).toBe('export const answer = 42;\n');
    // The index keeps the staged deletion: restoring changes files only.
    expect(box.git(root, 'diff', '--cached', '--name-status')).toBe('D\tsrc/app.ts');
  });

  it('says what a restore would put back, changing nothing, and agrees with the restore', async () => {
    const { box, service } = setup();
    const root = box.repo();
    box.write(root, 'keep.txt', 'v1\n');
    const snapshot = await service.snapshot(root, 'thread-5');

    box.write(root, 'keep.txt', 'v2\n');
    box.write(root, 'README.md', 'rewritten\n');
    box.write(root, 'added-later.txt', 'later\n');
    // Discarded since: already as it was in the snapshot, so nothing goes back for it.
    box.write(root, 'README.md', '# Test\n\nfirst line\n');
    const paths = ['keep.txt', 'README.md', 'added-later.txt'];
    const status = box.git(root, 'status', '--porcelain');

    const preview = await service.previewRestore(root, [{ snapshot: snapshot.id, paths }]);
    expect(preview).toEqual({ restored: ['keep.txt'], removed: ['added-later.txt'] });
    expect(box.git(root, 'status', '--porcelain')).toBe(status);
    expect(readFileSync(join(root, 'keep.txt'), 'utf8')).toBe('v2\n');

    const done = await service.restoreSnapshots(root, [{ snapshot: snapshot.id, paths }], 't');
    expect(done).toMatchObject(preview);
  });

  it('counts several steps as the restore of the same steps does them', async () => {
    const { box, service } = setup();
    const root = box.repo();
    box.write(root, 'first.txt', 'v1\n');
    const one = await service.snapshot(root, 'thread-6');
    box.write(root, 'first.txt', 'v2\n');
    const two = await service.snapshot(root, 'thread-6');
    box.write(root, 'second.txt', 'later\n');

    const steps = [
      { snapshot: one.id, paths: ['first.txt'] },
      { snapshot: two.id, paths: ['second.txt'] },
    ];
    const preview = await service.previewRestore(root, steps);
    expect(preview).toEqual({ restored: ['first.txt'], removed: ['second.txt'] });
    expect(readFileSync(join(root, 'first.txt'), 'utf8')).toBe('v2\n');
    expect(await service.previewRestore(root, [])).toEqual({ restored: [], removed: [] });
    expect(await service.restoreSnapshots(root, steps, 't')).toMatchObject(preview);
    expect(readFileSync(join(root, 'first.txt'), 'utf8')).toBe('v1\n');
  });

  it('keeps what a restore overwrites, so the restore itself can be put back', async () => {
    const { box, service } = setup();
    const root = box.repo();
    box.write(root, 'keep.txt', 'v1\n');
    const before = await service.snapshot(root, 'thread-6');
    box.write(root, 'keep.txt', 'v2\n');
    box.write(root, 'made.txt', 'made\n');
    box.git(root, 'add', 'keep.txt', 'made.txt');
    box.write(root, 'README.md', 'mine\n');
    box.git(root, 'add', 'README.md');

    const paths = ['keep.txt', 'made.txt'];
    let told: string | null = null;
    const undone = await service.restoreSnapshots(
      root,
      [{ snapshot: before.id, paths }],
      'thread-6',
      {
        unstage: true,
        keeping: (kept) => {
          // Told before a file moves, with the ref that holds the state already written.
          told = kept.id;
          expect(readFileSync(join(root, 'keep.txt'), 'utf8')).toBe('v2\n');
          expect(box.git(root, 'show', `${kept.id}:made.txt`)).toBe('made');
        },
      },
    );
    expect(undone.kept?.id).toBe(told);
    expect(readFileSync(join(root, 'keep.txt'), 'utf8')).toBe('v1\n');
    expect(existsSync(join(root, 'made.txt'))).toBe(false);
    // What was staged of those files leaves the index; the rest of it stays.
    expect(box.git(root, 'diff', '--cached', '--name-only')).toBe('README.md');

    const kept = undone.kept?.id ?? '';
    const back = await service.restoreSnapshots(root, [{ snapshot: kept, paths }], 'thread-6');
    expect([...back.restored].sort()).toEqual(paths);
    expect(readFileSync(join(root, 'keep.txt'), 'utf8')).toBe('v2\n');
    expect(readFileSync(join(root, 'made.txt'), 'utf8')).toBe('made\n');
    expect(readFileSync(join(root, 'README.md'), 'utf8')).toBe('mine\n');
  });

  it('moves a file its snapshot could not hold out of the way before writing over it', async () => {
    const trashed: string[] = [];
    const { box, service } = setup({
      os: {
        trash: async (path: string) => {
          trashed.push(path);
          rmSync(path, { recursive: true, force: true });
        },
      } as never,
    });
    const root = box.repo();
    box.write(root, 'data.bin', 'small\n');
    box.write(root, 'notes.txt', 'first\n');
    const before = await service.snapshot(root, 'thread-7');
    // Too large for a snapshot now, and ignored now: neither would be in what is kept.
    box.write(root, 'data.bin', Buffer.alloc(21 * 1024 * 1024, 1));
    box.write(root, '.git/info/exclude', 'notes.txt\n');
    box.write(root, 'notes.txt', 'written since\n');

    const paths = ['data.bin', 'notes.txt'];
    await service.restoreSnapshots(root, [{ snapshot: before.id, paths }], 'thread-7');
    expect(trashed.map((path) => basename(path)).sort()).toEqual(paths);
    expect(statSync(join(root, 'data.bin')).size).toBe(6);
    expect(readFileSync(join(root, 'notes.txt'), 'utf8')).toBe('first\n');
  });

  it('touches nothing when no file is named or a thread works in the folder', async () => {
    const { box, service } = setup();
    const root = box.repo();
    const before = await service.snapshot(root, 'thread-8');
    box.write(root, 'README.md', 'rewritten\n');
    const none = await service.restoreSnapshots(root, [{ snapshot: before.id, paths: [] }], 'x');
    expect(none).toEqual({ restored: [], removed: [], kept: null });
    expect(box.git(root, 'for-each-ref', 'refs/complot/snapshots/x/')).toBe('');

    const release = service.holdFolder(root, 'thread:other');
    await expect(
      service.restoreSnapshots(root, [{ snapshot: before.id, paths: null }], 'x'),
    ).rejects.toMatchObject({ code: 'git.folder_busy' });
    release();
    expect(readFileSync(join(root, 'README.md'), 'utf8')).toBe('rewritten\n');
  });

  it('leaves out huge untracked files and prunes by thread', async () => {
    const { box, service } = setup();
    const root = box.repo();
    box.write(root, 'huge.bin', Buffer.alloc(21 * 1024 * 1024, 1));
    const first = await service.snapshot(root, 'thread-3');
    expect(first.partial).toBe(true);
    expect(first.skipped).toEqual(['huge.bin']);
    await service.snapshot(root, 'thread-3');
    await service.snapshot(root, 'thread-4');
    expect(await service.pruneSnapshots(root, ['thread-3'])).toBe(2);
    expect(box.git(root, 'for-each-ref', '--format=%(refname)', 'refs/complot/')).toMatch(
      /^refs\/complot\/snapshots\/thread-4\//,
    );
    await expect(
      service.restoreSnapshots(root, [{ snapshot: first.id, paths: null }], 'thread-3'),
    ).rejects.toMatchObject({ code: 'git.unknown_snapshot' });
  });
});
