import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { isEnvironmentFile, readChanges } from './bring';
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

const project = (settings: { baseBranch?: string | null; copyFiles?: string[] } = {}) => ({
  projects: () => ({
    forFolder: () => ({
      name: 'Shop',
      baseBranch: settings.baseBranch ?? null,
      setupScript: null,
      copyFiles: settings.copyFiles ?? [],
    }),
  }),
});

/**
 * A project as a person has it: the remote's default branch holds one commit,
 * the folder is on a feature branch that was never pushed, with the app in it.
 */
function onFeatureBranch(box: Sandbox): string {
  const root = box.repo('shop');
  box.git(root, 'remote', 'add', 'origin', box.bare());
  box.git(root, 'push', '--quiet', '-u', 'origin', 'main');
  box.git(root, 'switch', '--quiet', '-c', 'feat/phase-one');
  box.write(root, '.gitignore', 'node_modules/\n.env\n.env.*\n!.env.example\nbuild/\n');
  box.write(root, 'package.json', '{"name":"shop","dependencies":{"expo":"1.0.0"}}\n');
  box.write(root, 'app/index.js', 'export default 1;\n');
  box.write(root, '.env.example', 'KEY=\n');
  box.git(root, 'add', '-A');
  box.git(root, 'commit', '--quiet', '-m', 'The app');
  return root;
}

const create = (
  service: ReturnType<typeof setup>['service'],
  folder: string,
  baseRef: string | null = null,
) =>
  service.createWorktree({
    folder,
    operationId: null,
    slug: 'work',
    baseRef,
    threadId: 'thread-1',
    fetch: true,
  });

describe('environment file names', () => {
  it('knows an environment file by its name, wherever it is', () => {
    expect(isEnvironmentFile('.env')).toBe(true);
    expect(isEnvironmentFile('.env.local')).toBe(true);
    expect(isEnvironmentFile('.ENV.Production')).toBe(true);
    expect(isEnvironmentFile('apps/mobile/.env.development.local')).toBe(true);
    expect(isEnvironmentFile('env')).toBe(false);
    expect(isEnvironmentFile('.envrc')).toBe(false);
    expect(isEnvironmentFile('.environment')).toBe(false);
    expect(isEnvironmentFile('config/.env/keys.json')).toBe(false);
  });
});

describe('reading what a folder changed', () => {
  it('reads the commit and every changed path, spaces included', () => {
    const head = 'a'.repeat(40);
    const zero = '0'.repeat(40);
    const read = readChanges([
      `# branch.oid ${head}`,
      '# branch.head feat/phase-one',
      `1 .M N... 100644 100644 100644 ${head} ${head} app/index.js`,
      `1 D. N... 100644 000000 000000 ${head} ${zero} old name.txt`,
      `u UU N... 100644 100644 100644 100644 ${head} ${head} ${head} both sides.js`,
      '? notes draft.md',
      '! node_modules/',
    ]);
    expect(read.head).toBe(head);
    expect(read.branch).toBe('feat/phase-one');
    expect(read.paths).toEqual(['app/index.js', 'old name.txt', 'both sides.js', 'notes draft.md']);
  });

  it('has no commit before the first one', () => {
    expect(readChanges(['# branch.oid (initial)', '# branch.head main', '? a.txt'])).toEqual({
      head: null,
      branch: 'main',
      paths: ['a.txt'],
    });
    const head = 'b'.repeat(40);
    expect(readChanges([`# branch.oid ${head}`, '# branch.head (detached)'])).toEqual({
      head,
      branch: null,
      paths: [],
    });
  });
});

describe('what a new copy starts from', { timeout: 60_000 }, () => {
  it('starts from the branch the folder is on, at its local commit, with no fetch', async () => {
    const { box, service } = setup(project());
    const root = onFeatureBranch(box);
    const head = box.git(root, 'rev-parse', 'HEAD');
    expect(await service.folderHead(root)).toEqual({ branch: 'feat/phase-one', head });

    const result = await create(service, root);
    expect(result).toMatchObject({ baseRef: 'feat/phase-one', fetched: false });
    const path = result.worktree.path;
    // The app is there: the copy is of what the folder shows, not of the remote's default branch.
    expect(existsSync(join(path, 'package.json'))).toBe(true);
    expect(existsSync(join(path, 'app', 'index.js'))).toBe(true);
    expect(box.git(path, 'rev-parse', 'HEAD')).toBe(head);
    // The folder itself is as it was.
    expect(box.git(root, 'status', '--porcelain')).toBe('');
    expect(box.git(root, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('feat/phase-one');
  });

  it('makes the copy ahead of the commit its caller read, with the environment files', async () => {
    const { box, service } = setup(project());
    const root = onFeatureBranch(box);
    const read = await service.folderHead(root);
    box.write(root, '.env', 'KEY=1\n');
    // The folder moves on after the read: the copy is of what was read, asked of git once.
    box.write(root, 'app/later.js', 'later\n');
    box.git(root, 'add', '-A');
    box.git(root, 'commit', '--quiet', '-m', 'Later');
    const steps: string[] = [];
    const spare = await service.createSpare({
      folder: root,
      baseRef: null,
      signal: new AbortController().signal,
      onStep: (step) => steps.push(step),
      head: read,
    });
    expect(spare).toMatchObject({ head: read?.head, baseRef: 'feat/phase-one', fetched: false });
    expect(spare.copied).toEqual(['.env']);
    expect(steps).toEqual(['worktree', 'files']);
    expect(existsSync(join(spare.path, 'app', 'index.js'))).toBe(true);
    expect(existsSync(join(spare.path, 'app', 'later.js'))).toBe(false);
    expect(existsSync(join(spare.path, '.env'))).toBe(true);
  });

  it('starts from the commit of a detached folder', async () => {
    const { box, service } = setup(project());
    const root = onFeatureBranch(box);
    const head = box.git(root, 'rev-parse', 'HEAD');
    box.git(root, 'checkout', '--quiet', '--detach');
    expect(await service.folderHead(root)).toEqual({ branch: null, head });
    const result = await create(service, root);
    expect(result).toMatchObject({ baseRef: head, fetched: false });
    expect(box.git(result.worktree.path, 'rev-parse', 'HEAD')).toBe(head);
  });

  it('keeps the base a project names, fetched from the remote', async () => {
    const { box, service } = setup(project({ baseBranch: 'main' }));
    const root = onFeatureBranch(box);
    const result = await create(service, root);
    expect(result).toMatchObject({ baseRef: 'origin/main', fetched: true });
    expect(existsSync(join(result.worktree.path, 'package.json'))).toBe(false);
  });

  it('uses the branch the person picks: a local one as it is, one only the remote has fetched', async () => {
    const { box, service } = setup(project());
    const root = onFeatureBranch(box);
    const local = await create(service, root, 'main');
    expect(local).toMatchObject({ baseRef: 'main', fetched: false });
    // A branch that exists only on the remote.
    box.git(root, 'push', '--quiet', 'origin', 'feat/phase-one:refs/heads/release');
    box.git(root, 'fetch', '--quiet', 'origin');
    const remote = await create(service, root, 'release');
    expect(remote).toMatchObject({ baseRef: 'origin/release', fetched: true });
  });

  it('has no head before the first commit', async () => {
    const { box, service } = setup(project());
    const root = box.repo('empty', { commit: false });
    expect(await service.folderHead(root)).toBeNull();
    await expect(create(service, root)).rejects.toMatchObject({ code: 'git.no_commit' });
  });
});

describe('the files git ignores that a copy needs', { timeout: 60_000 }, () => {
  it('brings the ignored environment files by default, and nothing else that is ignored', async () => {
    const { box, service } = setup(project());
    const root = onFeatureBranch(box);
    box.write(root, '.env', 'A=1\n');
    box.write(root, '.env.local', 'B=2\n');
    box.write(root, 'apps/api/.env', 'C=3\n');
    box.write(root, 'node_modules/expo/.env', 'not ours\n');
    box.write(root, 'node_modules/expo/index.js', 'x\n');
    box.write(root, 'build/out.js', 'x\n');

    const result = await create(service, root);
    expect([...result.copied].sort()).toEqual(['.env', '.env.local', 'apps/api/.env']);
    const path = result.worktree.path;
    expect(readFileSync(join(path, '.env'), 'utf8')).toBe('A=1\n');
    expect(readFileSync(join(path, 'apps', 'api', '.env'), 'utf8')).toBe('C=3\n');
    // The tracked example came with the checkout; ignored folders are not walked.
    expect(existsSync(join(path, '.env.example'))).toBe(true);
    expect(existsSync(join(path, 'node_modules'))).toBe(false);
    expect(existsSync(join(path, 'build'))).toBe(false);
    // The copy still ignores them: they are never offered to a commit.
    expect(box.git(path, 'status', '--porcelain')).toBe('');
  });

  it('copies exactly what the project names when it names something', async () => {
    const { box, service } = setup(project({ copyFiles: ['config/local.json'] }));
    const root = onFeatureBranch(box);
    box.write(root, '.gitignore', 'node_modules/\n.env\n.env.*\nconfig/local.json\n');
    box.git(root, 'commit', '--quiet', '-am', 'Ignore the local settings');
    box.write(root, '.env', 'A=1\n');
    box.write(root, 'config/local.json', '{}\n');
    const result = await create(service, root);
    expect(result.copied).toEqual(['config/local.json']);
    expect(existsSync(join(result.worktree.path, '.env'))).toBe(false);
  });
});

describe('uncommitted work', { timeout: 60_000 }, () => {
  it('brings what is not committed in the folder, and leaves the folder alone', async () => {
    const { box, service } = setup(project());
    const root = onFeatureBranch(box);
    box.write(root, 'app/old.js', 'old\n');
    box.write(root, 'app/staged.js', 'before\n');
    box.git(root, 'add', '-A');
    box.git(root, 'commit', '--quiet', '-m', 'More');
    const head = box.git(root, 'rev-parse', 'HEAD');

    // Work in progress: an edit, a staged edit, a deleted file, new files, one of them ignored.
    box.write(root, 'app/index.js', 'export default 2;\n');
    box.write(root, 'app/staged.js', 'after\n');
    box.git(root, 'add', 'app/staged.js');
    rmSync(join(root, 'app', 'old.js'));
    box.write(root, 'notes draft.md', 'draft\n');
    box.write(root, 'app/screens/new.js', 'new\n');
    box.write(root, 'picture.bin', Buffer.from([0, 255, 1, 254]));
    box.write(root, 'build/out.js', 'ignored\n');
    const before = box.git(root, 'status', '--porcelain');

    const result = await create(service, root);
    const path = result.worktree.path;
    let started = 0;
    const brought = await service.bringChanges(root, path, head, undefined, () => {
      started++;
    });
    expect(brought).toEqual({ copied: 5, removed: 1, left: 0 });
    expect(started).toBe(1);
    expect(readFileSync(join(path, 'app', 'index.js'), 'utf8')).toBe('export default 2;\n');
    expect(readFileSync(join(path, 'app', 'staged.js'), 'utf8')).toBe('after\n');
    expect(existsSync(join(path, 'app', 'old.js'))).toBe(false);
    expect(readFileSync(join(path, 'notes draft.md'), 'utf8')).toBe('draft\n');
    expect(readFileSync(join(path, 'app', 'screens', 'new.js'), 'utf8')).toBe('new\n');
    expect([...readFileSync(join(path, 'picture.bin'))]).toEqual([0, 255, 1, 254]);
    expect(existsSync(join(path, 'build'))).toBe(false);
    // The copy shows them as its own uncommitted changes, on the folder's commit.
    expect(box.git(path, 'rev-parse', 'HEAD')).toBe(head);
    const there = box.git(path, 'status', '--porcelain', '--untracked-files=all').split('\n');
    expect(there.map((line) => line.slice(3)).sort()).toEqual(
      [
        '"notes draft.md"',
        'app/index.js',
        'app/old.js',
        'app/screens/new.js',
        'app/staged.js',
        'picture.bin',
      ].sort(),
    );
    // Nothing was stashed, reset, staged or committed in the folder.
    expect(box.git(root, 'status', '--porcelain')).toBe(before);
    expect(box.git(root, 'rev-parse', 'HEAD')).toBe(head);
    expect(box.git(root, 'stash', 'list')).toBe('');
  });

  it('reads the whole repository in one call, asked from a folder inside it', async () => {
    const { box, service } = setup(project());
    const root = onFeatureBranch(box);
    const head = box.git(root, 'rev-parse', 'HEAD');
    box.write(root, 'app/index.js', 'export default 3;\n');
    box.write(root, 'top.txt', 'new\n');
    const read = await service.folderChanges(join(root, 'app'));
    expect(read?.root.toLowerCase()).toBe(root.toLowerCase());
    expect(read).toMatchObject({ head, branch: 'feat/phase-one' });
    expect([...(read?.paths ?? [])].sort()).toEqual(['app/index.js', 'top.txt']);
    expect(await service.folderChanges(box.dir)).toBeNull();
  });

  it('brings nothing into a copy cut at another commit, or from a clean folder', async () => {
    const { box, service } = setup(project());
    const root = onFeatureBranch(box);
    const head = box.git(root, 'rev-parse', 'HEAD');
    const result = await create(service, root);
    let started = 0;
    const count = () => {
      started++;
    };
    expect(await service.bringChanges(root, result.worktree.path, head, undefined, count)).toEqual({
      copied: 0,
      removed: 0,
      left: 0,
    });
    box.write(root, 'app/index.js', 'export default 3;\n');
    const other = '1'.repeat(40);
    expect(await service.bringChanges(root, result.worktree.path, other, undefined, count)).toEqual(
      { copied: 0, removed: 0, left: 0 },
    );
    expect(started).toBe(0);
    expect(readFileSync(join(result.worktree.path, 'app', 'index.js'), 'utf8')).toBe(
      'export default 1;\n',
    );
  });
});
