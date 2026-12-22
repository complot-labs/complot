import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { gitService, type Sandbox, sandbox } from './testing/sandbox';

const boxes: Sandbox[] = [];
const closers: (() => void)[] = [];
afterEach(() => {
  for (const close of closers.splice(0)) close();
  for (const box of boxes.splice(0)) box.cleanup();
});

function setup(options: { identity?: boolean } = {}) {
  const box = sandbox(options);
  boxes.push(box);
  const test = gitService(box);
  closers.push(test.close);
  return { box, ...test };
}

const message = (subject: string) => ({ subject, body: '' });
const twoHunks = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join('\n');

describe('commit', { timeout: 60_000 }, () => {
  it('commits only the chosen files, new ones included', async () => {
    const { box, service } = setup();
    const root = box.repo();
    box.write(root, 'README.md', 'changed\n');
    box.write(root, 'src/app.ts', 'export const answer = 43;\n');
    box.write(root, 'added.txt', 'new\n');
    const result = await service.commit(
      root,
      { subject: 'Change the answer', body: 'Because.' },
      ['src/app.ts', 'added.txt'],
      false,
      false,
      'op-1',
    );
    expect(result).toMatchObject({
      operationId: 'op-1',
      subject: 'Change the answer',
      branch: 'main',
    });
    expect(box.git(root, 'log', '-1', '--format=%B')).toBe('Change the answer\n\nBecause.\n');
    expect(box.git(root, 'show', '--name-only', '--format=', 'HEAD').split('\n').sort()).toEqual([
      'added.txt',
      'src/app.ts',
    ]);
    expect(box.git(root, 'status', '--porcelain')).toBe(' M README.md');
    await expect(
      service.commit(root, message('Again'), [], false, false, null),
    ).rejects.toMatchObject({
      code: 'git.nothing_to_commit',
    });
  });

  it('amends, and refuses to amend a published commit unless forced', async () => {
    const { box, service } = setup();
    const root = box.repo();
    const parent = box.git(root, 'rev-parse', 'HEAD~0');
    box.write(root, 'one.txt', '1\n');
    box.git(root, 'add', 'one.txt');
    await service.commit(root, message('One file'), ['one.txt'], false, false, null);
    await service.commit(root, message('One file, better'), null, true, false, null);
    expect(box.git(root, 'log', '-1', '--format=%s')).toBe('One file, better');
    expect(box.git(root, 'rev-parse', 'HEAD~1')).toBe(parent);

    const bare = box.bare();
    box.git(root, 'remote', 'add', 'origin', bare);
    box.git(root, 'push', '--quiet', '-u', 'origin', 'main');
    await expect(
      service.commit(root, message('Rewrite'), null, true, false, null),
    ).rejects.toMatchObject({
      code: 'git.amend_pushed',
    });
    await service.commit(root, message('Rewrite'), null, true, true, null);
    expect(box.git(root, 'log', '-1', '--format=%s')).toBe('Rewrite');
  });

  it('reports a failing hook with its output', async () => {
    const { box, service, events } = setup();
    const root = box.repo();
    writeFileSync(
      join(root, '.git', 'hooks', 'pre-commit'),
      '#!/bin/sh\necho "lint: 2 problems in src/app.ts" >&2\nexit 1\n',
    );
    box.write(root, 'src/app.ts', 'export const answer = 0;\n');
    const failure = await service
      .commit(root, message('Break it'), null, false, false, 'op-hook')
      .catch((e) => e);
    expect(failure).toMatchObject({ code: 'git.hook_failed' });
    expect(failure.data.output).toContain('lint: 2 problems in src/app.ts');
    const streamed = events
      .filter((item) => item.event === 'output')
      .map((item) => (item.payload as { text: string }).text)
      .join('');
    expect(streamed).toContain('lint: 2 problems');
    expect(box.git(root, 'log', '--format=%s')).toBe('Initial commit');
  });

  it('says what a hook lacked when the folder has none of its packages, and only then', async () => {
    const { box, service } = setup();
    const root = box.repo();
    writeFileSync(
      join(root, '.git', 'hooks', 'pre-commit'),
      '#!/bin/sh\necho "tsc is not recognized" >&2\nexit 1\n',
    );
    const refused = () =>
      service.commit(root, message('Try'), null, false, false, null).catch((error) => error);
    box.write(root, 'src/app.ts', 'export const answer = 0;\n');
    // No package at all: the hook's own words, as ever.
    expect((await refused()).data.install).toBeUndefined();
    box.write(root, '.gitignore', 'node_modules/\n');
    box.write(root, 'package.json', '{"devDependencies":{"typescript":"5.0.0"}}\n');
    box.write(root, 'pnpm-lock.yaml', 'lockfileVersion: 9\n');
    const lacking = await refused();
    expect(lacking).toMatchObject({
      code: 'git.hook_failed',
      data: { what: 'commit', install: { folder: root, command: 'pnpm install' } },
    });
    expect(lacking.data.output).toContain('tsc is not recognized');
    box.write(root, 'node_modules/typescript/package.json', '{}\n');
    const other = await refused();
    expect(other).toMatchObject({ code: 'git.hook_failed' });
    expect(other.data.install).toBeUndefined();
  });

  it('says when the identity is missing and sets it for the repository', async () => {
    const { box, service } = setup({ identity: false });
    const root = box.repo('repo', { commit: false });
    box.write(root, 'a.txt', 'a\n');
    expect(await service.identity(root)).toEqual({ name: null, email: null });
    await expect(
      service.commit(root, message('First'), null, false, false, null),
    ).rejects.toMatchObject({
      code: 'git.identity_missing',
    });
    expect(
      await service.setIdentity(root, 'Pat Example', 'pat@example.invalid', 'repository'),
    ).toEqual({
      name: 'Pat Example',
      email: 'pat@example.invalid',
    });
    expect(box.git(root, 'config', '--local', 'user.name')).toBe('Pat Example');
    const result = await service.commit(root, message('First'), null, false, false, null);
    expect(result.subject).toBe('First');
    expect(box.git(root, 'log', '-1', '--format=%an')).toBe('Pat Example');
  });

  it('stages and unstages one hunk', async () => {
    const { box, service } = setup();
    const root = box.repo();
    box.write(root, 'long.txt', `${twoHunks}\n`);
    box.git(root, 'add', 'long.txt');
    box.git(root, 'commit', '--quiet', '-m', 'Long file');
    box.write(
      root,
      'long.txt',
      `${twoHunks.replace('line 2\n', 'line two\n').replace('line 28', 'line twenty-eight')}\n`,
    );
    const diff = await service.fileDiff(root, { kind: 'unstaged' }, 'long.txt', {
      force: false,
      context: 3,
      ignoreWhitespace: false,
    });
    expect(diff.hunks).toHaveLength(2);
    const second = diff.hunks[1];
    if (!second) throw new Error('no second hunk');
    await service.stage(root, null, { path: 'long.txt', header: second.header });
    const cached = box.git(root, 'diff', '--cached');
    expect(cached).toContain('+line twenty-eight');
    expect(cached).not.toContain('+line two\n');
    expect(box.git(root, 'diff')).toContain('+line two');

    const staged = await service.fileDiff(root, { kind: 'staged' }, 'long.txt', {
      force: false,
      context: 3,
      ignoreWhitespace: false,
    });
    await service.unstage(root, null, { path: 'long.txt', header: staged.hunks[0]?.header ?? '' });
    expect(box.git(root, 'diff', '--cached')).toBe('');
  });

  it('discards files and hunks, keeping a copy', async () => {
    const { box, service } = setup();
    const root = box.repo();
    box.write(root, 'long.txt', `${twoHunks}\n`);
    box.git(root, 'add', 'long.txt');
    box.git(root, 'commit', '--quiet', '-m', 'Long file');
    box.write(root, 'README.md', 'throw away\n');
    box.write(root, 'scratch.txt', 'scratch\n');
    const files = await service.discard(root, ['README.md', 'scratch.txt'], null);
    expect([...files.discarded].sort()).toEqual(['README.md', 'scratch.txt']);
    expect(readFileSync(join(root, 'README.md'), 'utf8')).toBe('# Test\n\nfirst line\n');
    expect(existsSync(join(root, 'scratch.txt'))).toBe(false);
    expect(files.backup).not.toBeNull();
    expect(readFileSync(join(files.backup ?? '', 'scratch.txt'), 'utf8')).toBe('scratch\n');

    box.write(
      root,
      'long.txt',
      `${twoHunks.replace('line 2\n', 'line two\n').replace('line 28', 'line twenty-eight')}\n`,
    );
    const diff = await service.fileDiff(root, { kind: 'unstaged' }, 'long.txt', {
      force: false,
      context: 3,
      ignoreWhitespace: false,
    });
    await service.discard(root, ['long.txt'], {
      path: 'long.txt',
      header: diff.hunks[0]?.header ?? '',
    });
    const text = readFileSync(join(root, 'long.txt'), 'utf8');
    expect(text).toContain('line 2\n');
    expect(text).toContain('line twenty-eight');
  });
});

describe('cancelling', { timeout: 60_000 }, () => {
  it('stops a commit whose hook hangs and leaves the repository usable', async () => {
    const { box, service } = setup();
    const root = box.repo();
    const hook = join(root, '.git', 'hooks', 'pre-commit');
    // The hook marks that it started, then hangs; a commit of chosen paths holds
    // the index lock while its hook runs.
    writeFileSync(hook, '#!/bin/sh\ntouch .git/hook-started\nsleep 20\n');
    box.write(root, 'README.md', 'changed\n');
    const running = service
      .commit(root, message('Slow'), ['README.md'], false, false, 'op-cancel')
      .catch((e) => e);
    await expect
      .poll(() => existsSync(join(root, '.git', 'hook-started')), { timeout: 30_000 })
      .toBe(true);
    expect(existsSync(join(root, '.git', 'index.lock'))).toBe(true);
    const cancelled = Date.now();
    expect(service.cancel('op-cancel')).toBe(true);
    expect(await running).toMatchObject({ code: 'git.cancelled' });
    // Cancelling does not wait for the hook, which would hold the call for 20 s: git is
    // stopped and the call returns. Measured from the cancel, so a slow start is not counted.
    expect(Date.now() - cancelled).toBeLessThan(8_000);
    expect(existsSync(join(root, '.git', 'index.lock'))).toBe(false);
    expect(service.cancel('op-cancel')).toBe(false);

    writeFileSync(hook, '#!/bin/sh\nexit 0\n');
    const done = await service.commit(root, message('Fast'), null, false, false, null);
    expect(done.subject).toBe('Fast');
    // A hook grandchild that escaped the kill ends on its own; let it go before cleanup.
    await new Promise((resolve) => setTimeout(resolve, 5_000));
  });
});

describe('branches', { timeout: 60_000 }, () => {
  it('creates, lists, renames, switches and deletes branches', async () => {
    const { box, service } = setup();
    const root = box.repo();
    const created = await service.createBranch(root, 'feature/one', null, false);
    expect(created).toMatchObject({ name: 'feature/one', kind: 'local', current: false });
    await expect(service.createBranch(root, 'feature/one', null, false)).rejects.toMatchObject({
      code: 'git.branch_exists',
    });
    await expect(service.createBranch(root, 'bad name', null, false)).rejects.toMatchObject({
      code: 'git.invalid_argument',
    });
    await service.renameBranch(root, 'feature/one', 'feature/two');
    const list = await service.branches(root);
    expect(list).toMatchObject({ current: 'main', defaultBranch: 'main' });
    expect(list.branches.map((branch) => branch.name).sort()).toEqual(['feature/two', 'main']);

    const switched = await service.switchBranch(root, 'feature/two');
    expect(switched.branch).toBe('feature/two');
    box.write(root, 'README.md', 'dirty\n');
    await expect(service.switchBranch(root, 'main')).rejects.toMatchObject({ code: 'git.dirty' });
    box.git(root, 'checkout', '--quiet', '--', 'README.md');

    const release = service.holdFolder(root, 'thread A');
    await expect(service.switchBranch(root, 'main')).rejects.toMatchObject({
      code: 'git.folder_busy',
    });
    release();
    await service.switchBranch(root, 'main');

    box.git(root, 'switch', '--quiet', 'feature/two');
    box.write(root, 'only-here.txt', 'x\n');
    box.git(root, 'add', 'only-here.txt');
    box.git(root, 'commit', '--quiet', '-m', 'Only here');
    box.git(root, 'switch', '--quiet', 'main');
    await expect(service.deleteBranch(root, 'feature/two', false, false)).rejects.toMatchObject({
      code: 'git.branch_unmerged',
    });
    await service.deleteBranch(root, 'feature/two', true, false);
    expect(box.git(root, 'branch', '--format=%(refname:short)')).toBe('main');
  });
});
