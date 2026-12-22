import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { FileChange } from '../../shared/git';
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

const byPath = (files: readonly FileChange[], path: string) =>
  files.find((file) => file.path === path);
const NO_OPTIONS = { force: false, context: 3, ignoreWhitespace: false };

describe('status', { timeout: 30_000 }, () => {
  it('reports a clean repository', async () => {
    const { box, service } = setup();
    const root = box.repo();
    const status = await service.status(root);
    expect(status).toMatchObject({
      root,
      branch: 'main',
      detached: false,
      unborn: false,
      upstream: null,
      upstreamGone: false,
      ahead: 0,
      behind: 0,
      files: [],
      totals: { files: 0, added: 0, removed: 0 },
      conflicts: 0,
      operation: null,
      stashes: 0,
      truncated: false,
    });
    expect(status.head).toMatch(/^[0-9a-f]{40}$/);
  });

  it('reports a repository without commits', async () => {
    const { box, service } = setup();
    const root = box.repo('empty', { commit: false });
    box.write(root, 'first.txt', 'one\n');
    const status = await service.status(root);
    expect(status).toMatchObject({ branch: 'main', head: null, unborn: true, detached: false });
    expect(byPath(status.files, 'first.txt')?.unstaged).toBe('untracked');
  });

  it('reports every kind of change with line counts', async () => {
    const { box, service } = setup();
    const root = box.repo();
    box.write(root, 'README.md', '# Test\n\nchanged line\nnew\n');
    box.write(root, 'staged.txt', 'a\nb\n');
    box.git(root, 'add', 'staged.txt');
    box.git(root, 'mv', 'src/app.ts', 'src/main.ts');
    box.write(root, 'notes/todo ü.md', 'x\ny\nz\n');
    box.write(root, 'bin.dat', Buffer.from([0, 1, 2, 3, 0, 5]));
    box.write(root, 'both.txt', 'one\n');
    box.git(root, 'add', 'both.txt');
    box.write(root, 'both.txt', 'one\ntwo\n');

    const status = await service.status(root);
    expect(byPath(status.files, 'README.md')).toMatchObject({
      staged: null,
      unstaged: 'modified',
      unstagedLines: { added: 2, removed: 1 },
      binary: false,
    });
    expect(byPath(status.files, 'staged.txt')).toMatchObject({
      staged: 'added',
      unstaged: null,
      stagedLines: { added: 2, removed: 0 },
    });
    expect(byPath(status.files, 'src/main.ts')).toMatchObject({
      oldPath: 'src/app.ts',
      staged: 'renamed',
    });
    expect(byPath(status.files, 'notes/todo ü.md')).toMatchObject({
      staged: null,
      unstaged: 'untracked',
      unstagedLines: { added: 3, removed: 0 },
    });
    expect(byPath(status.files, 'bin.dat')).toMatchObject({ unstaged: 'untracked', binary: true });
    expect(byPath(status.files, 'both.txt')).toMatchObject({
      staged: 'added',
      unstaged: 'modified',
      stagedLines: { added: 1, removed: 0 },
      unstagedLines: { added: 1, removed: 0 },
    });
    expect(status.totals.files).toBe(6);
  });

  it('reports a deleted file and a detached head', async () => {
    const { box, service } = setup();
    const root = box.repo();
    box.git(root, 'rm', '--quiet', 'src/app.ts');
    box.git(root, 'commit', '--quiet', '-m', 'Remove app');
    box.git(root, 'switch', '--quiet', '--detach', 'HEAD~1');
    box.git(root, 'rm', '--quiet', '--cached', 'README.md');
    const status = await service.status(root);
    expect(status).toMatchObject({ branch: null, detached: true });
    expect(byPath(status.files, 'README.md')).toMatchObject({
      staged: 'deleted',
      unstaged: 'untracked',
    });
  });

  it('reports conflicts and the merge in progress', async () => {
    const { box, service } = setup();
    const root = box.repo();
    box.git(root, 'switch', '--quiet', '-c', 'other');
    box.write(root, 'README.md', '# Test\n\nother line\n');
    box.git(root, 'commit', '--quiet', '-am', 'Other');
    box.git(root, 'switch', '--quiet', 'main');
    box.write(root, 'README.md', '# Test\n\nmain line\n');
    box.git(root, 'commit', '--quiet', '-am', 'Main');
    expect(() => box.git(root, 'merge', 'other')).toThrow();
    const status = await service.status(root);
    expect(status).toMatchObject({ conflicts: 1, operation: 'merge' });
    expect(byPath(status.files, 'README.md')).toMatchObject({
      staged: 'conflicted',
      unstaged: 'conflicted',
    });
  });

  it('reports upstream, ahead, behind, a deleted upstream and stashes', async () => {
    const { box, service } = setup();
    const root = box.repo();
    const bare = box.bare();
    box.git(root, 'remote', 'add', 'origin', bare);
    box.git(root, 'push', '--quiet', '-u', 'origin', 'main');
    const other = `${box.dir}/other`;
    box.git(box.dir, 'clone', '--quiet', bare, other);
    box.write(other, 'remote.txt', 'from elsewhere\n');
    box.git(other, 'add', 'remote.txt');
    box.git(other, 'commit', '--quiet', '-m', 'Remote work');
    box.git(other, 'push', '--quiet');
    box.write(root, 'local.txt', 'local\n');
    box.git(root, 'add', 'local.txt');
    box.git(root, 'commit', '--quiet', '-m', 'Local work');
    box.git(root, 'fetch', '--quiet');
    expect(await service.status(root)).toMatchObject({
      upstream: 'origin/main',
      upstreamGone: false,
      ahead: 1,
      behind: 1,
    });

    box.git(root, 'switch', '--quiet', '-c', 'topic');
    box.git(root, 'push', '--quiet', '-u', 'origin', 'topic');
    box.git(root, 'push', '--quiet', 'origin', '--delete', 'topic');
    box.write(root, 'local.txt', 'stashed\n');
    box.git(root, 'stash', '--quiet');
    expect(await service.status(root)).toMatchObject({
      branch: 'topic',
      upstream: 'origin/topic',
      upstreamGone: true,
      ahead: 0,
      behind: 0,
      stashes: 1,
    });
  });

  it('answers a subfolder with the repository root', async () => {
    const { box, service } = setup();
    const root = box.repo();
    const info = await service.inspect(`${root}\\src`);
    expect(info).toMatchObject({
      isRepository: true,
      root,
      isSubfolder: true,
      isWorktree: false,
      defaultBranch: 'main',
    });
    const outside = await service.inspect(box.dir);
    expect(outside).toMatchObject({ isRepository: false, root: null });
  });
});

describe('diffs', { timeout: 30_000 }, () => {
  it('lists files per scope', async () => {
    const { box, service } = setup();
    const root = box.repo();
    box.git(root, 'switch', '--quiet', '-c', 'feature');
    box.write(root, 'feature.txt', 'f1\nf2\n');
    box.git(root, 'add', 'feature.txt');
    box.git(root, 'commit', '--quiet', '-m', 'Feature');
    box.write(root, 'README.md', '# Test\n\nedited\n');
    box.write(root, 'staged.txt', 's\n');
    box.git(root, 'add', 'staged.txt');
    box.write(root, 'untracked.txt', 'u\n');

    const paths = async (scope: Parameters<typeof service.diff>[1]) =>
      (await service.diff(root, scope)).files.map((file) => `${file.status}:${file.path}`).sort();

    expect(await paths({ kind: 'uncommitted' })).toEqual([
      'added:staged.txt',
      'added:untracked.txt',
      'modified:README.md',
    ]);
    expect(await paths({ kind: 'staged' })).toEqual(['added:staged.txt']);
    expect(await paths({ kind: 'unstaged' })).toEqual([
      'added:untracked.txt',
      'modified:README.md',
    ]);
    expect(await paths({ kind: 'branch', base: 'main' })).toEqual(['added:feature.txt']);
    expect(await paths({ kind: 'commit', ref: 'HEAD' })).toEqual(['added:feature.txt']);
    expect(await paths({ kind: 'commit', ref: 'main' })).toEqual([
      'added:README.md',
      'added:src/app.ts',
    ]);
    expect(await paths({ kind: 'range', from: 'main', to: 'feature' })).toEqual([
      'added:feature.txt',
    ]);
    const summary = await service.diff(root, { kind: 'uncommitted' });
    expect(summary.totals).toEqual({ files: 3, added: 3, removed: 1 });
  });

  it('reads a file diff with hunks, an untracked file and a binary file', async () => {
    const { box, service } = setup();
    const root = box.repo();
    box.write(root, 'README.md', '# Test\n\nedited\n');
    box.write(root, 'fresh.txt', 'a\nb\n');
    box.write(root, 'image.png', Buffer.from([137, 80, 78, 71, 0, 0, 0, 13]));

    const readme = await service.fileDiff(root, { kind: 'uncommitted' }, 'README.md', NO_OPTIONS);
    expect(readme).toMatchObject({
      status: 'modified',
      binary: false,
      tooLarge: false,
      added: 1,
      removed: 1,
    });
    expect(readme.hunks[0]?.lines.map((line) => line.kind)).toEqual([
      'context',
      'context',
      'del',
      'add',
    ]);

    const fresh = await service.fileDiff(root, { kind: 'uncommitted' }, 'fresh.txt', NO_OPTIONS);
    expect(fresh).toMatchObject({ status: 'added', added: 2, removed: 0 });
    expect(fresh.hunks[0]?.lines.map((line) => [line.kind, line.newLine, line.text])).toEqual([
      ['add', 1, 'a'],
      ['add', 2, 'b'],
    ]);

    const image = await service.fileDiff(root, { kind: 'uncommitted' }, 'image.png', NO_OPTIONS);
    expect(image).toMatchObject({ binary: true, hunks: [] });
  });

  it('holds back a large diff until asked', async () => {
    const { box, service } = setup();
    const root = box.repo();
    box.write(root, 'big.txt', `${'line of text that repeats\n'.repeat(60_000)}`);
    const held = await service.fileDiff(root, { kind: 'uncommitted' }, 'big.txt', NO_OPTIONS);
    expect(held.tooLarge).toBe(true);
    expect(held.hunks).toEqual([]);
    expect(held.bytes).toBeGreaterThan(1024 * 1024);
    const loaded = await service.fileDiff(root, { kind: 'uncommitted' }, 'big.txt', {
      ...NO_OPTIONS,
      force: true,
    });
    expect(loaded.tooLarge).toBe(false);
    expect(loaded.added).toBe(60_000);
  });

  it('gives both sides of a changed picture, and one line for a document', async () => {
    const { box, service } = setup();
    const root = box.repo();
    const was = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1]);
    const now = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 2]);
    writeFileSync(join(root, 'cover.png'), was);
    box.git(root, 'add', '.');
    box.git(root, 'commit', '-m', 'Add the cover');
    writeFileSync(join(root, 'cover.png'), now);
    box.write(root, 'report.pdf', '%PDF-1.4\n1 0 obj\n');

    const summary = await service.diff(root, { kind: 'uncommitted' });
    expect(summary.files).toMatchObject([
      { path: 'cover.png', status: 'modified', binary: true },
      { path: 'report.pdf', status: 'added', binary: true, added: null },
    ]);
    expect(summary.totals).toMatchObject({ files: 2, added: 0 });
    const url = (bytes: Buffer) => ({
      dataUrl: `data:image/png;base64,${bytes.toString('base64')}`,
    });
    expect(await service.picture(root, summary.from, 'cover.png')).toEqual(url(was));
    expect(await service.picture(root, null, 'cover.png')).toEqual(url(now));
    expect(await service.picture(root, 'HEAD', 'gone.png')).toBeNull();
    expect(await service.picture(root, null, 'gone.png')).toBeNull();
    expect(await service.picture(root, null, 'report.pdf')).toBeNull();
  });

  it('reads file content at a ref and in the working tree', async () => {
    const { box, service } = setup();
    const root = box.repo();
    box.write(root, 'README.md', 'now\n');
    expect(await service.fileContent(root, 'HEAD', 'README.md', false)).toMatchObject({
      exists: true,
      binary: false,
      text: '# Test\n\nfirst line\n',
    });
    expect(await service.fileContent(root, null, 'README.md', false)).toMatchObject({
      text: 'now\n',
    });
    expect(await service.fileContent(root, 'HEAD', 'missing.txt', false)).toMatchObject({
      exists: false,
      text: null,
    });
  });
});
