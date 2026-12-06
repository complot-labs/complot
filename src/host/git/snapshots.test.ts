import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { gitService, type Sandbox, sandbox } from './testing/sandbox';

const boxes: Sandbox[] = [];
const closers: (() => void)[] = [];
afterEach(() => {
  for (const close of closers.splice(0)) close();
  for (const box of boxes.splice(0)) box.cleanup();
});

function setup() {
  const box = sandbox();
  boxes.push(box);
  const test = gitService(box);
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

    const only = await service.restoreSnapshot(root, snapshot.id, ['keep.txt']);
    expect(only).toEqual({ restored: ['keep.txt'], removed: [] });
    expect(readFileSync(join(root, 'keep.txt'), 'utf8')).toBe('v1\n');
    expect(readFileSync(join(root, 'README.md'), 'utf8')).toBe('rewritten\n');

    const all = await service.restoreSnapshot(root, snapshot.id, null);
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

    const preview = await service.previewRestore(root, snapshot.id, paths);
    expect(preview).toEqual({ restored: ['keep.txt'], removed: ['added-later.txt'] });
    expect(box.git(root, 'status', '--porcelain')).toBe(status);
    expect(readFileSync(join(root, 'keep.txt'), 'utf8')).toBe('v2\n');

    const done = await service.restoreSnapshot(root, snapshot.id, paths);
    expect(done).toEqual(preview);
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
    await expect(service.restoreSnapshot(root, first.id, null)).rejects.toMatchObject({
      code: 'git.unknown_snapshot',
    });
  });
});
