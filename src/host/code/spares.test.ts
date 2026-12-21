import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Project } from '../../shared/projects';
import { RpcError } from '../../shared/rpc/errors';
import type { GitService, GitServiceOptions } from '../git/service';
import { gitService, type Sandbox, sandbox, silent } from '../git/testing/sandbox';
import type { HostServices } from '../services';
import { repoKeyOf, Spares } from './spares';

/**
 * The life of a spare worktree, with real git in throwaway repositories: made
 * ahead, taken by a thread, renamed, discarded, left over by a run that ended,
 * a base that moved, two projects at once.
 */

const boxes: Sandbox[] = [];
const closers: (() => void)[] = [];
afterEach(() => {
  for (const close of closers.splice(0)) close();
  for (const box of boxes.splice(0)) box.cleanup();
});

interface Harness {
  readonly box: Sandbox;
  readonly service: GitService;
  readonly spares: Spares;
  /** Every busy hold taken, in order, released or not. */
  readonly held: string[];
  readonly dataDir: string;
  readonly db: GitServiceOptions['db'];
}

/** A git service and a spare manager over one sandbox; `reuse` opens a second run on the same data. */
function harness(
  options: {
    readonly box?: Sandbox;
    readonly reuse?: Pick<GitServiceOptions, 'db' | 'dataDir'>;
    readonly copyFiles?: readonly string[];
    readonly recoverAfterMs?: number;
    /** The base the project's settings name; null: what the folder shows. */
    readonly baseBranch?: string | null;
  } = {},
): Harness {
  const box = options.box ?? sandbox();
  if (options.box === undefined) boxes.push(box);
  const held: string[] = [];
  const test = gitService(box, {
    ...(options.reuse ?? {}),
    busy: (label) => {
      held.push(label);
      return () => undefined;
    },
    projects: () => ({
      forFolder: () => ({
        name: 'Widgets',
        baseBranch: options.baseBranch ?? null,
        setupScript: null,
        copyFiles: options.copyFiles ?? [],
      }),
    }),
  });
  // A second run on the same data: its own database handle opened unused, closed with it.
  closers.push(test.close);
  const queues = new Map<string, Promise<unknown>>();
  const spares = new Spares({
    git: () => test.service as unknown as HostServices['git'],
    log: silent,
    inRepo: (key, work) => {
      const run = (queues.get(key) ?? Promise.resolve()).then(work, work);
      queues.set(
        key,
        run.catch(() => undefined),
      );
      return run;
    },
    whenFree: async (signal, work) => {
      for (let attempt = 0; ; attempt++) {
        if (signal?.aborted === true) throw new RpcError('git.cancelled', 'Stopped');
        try {
          return await work();
        } catch (error) {
          if (!(error instanceof RpcError && error.code === 'git.busy') || attempt > 40)
            throw error;
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
      }
    },
    recoverAfterMs: options.recoverAfterMs ?? 60_000,
  });
  closers.unshift(() => spares.stop());
  return {
    box,
    service: test.service,
    spares,
    held,
    dataDir: options.reuse?.dataDir ?? join(box.dir, 'data'),
    db: test.db,
  };
}

/** A repository with `origin` (a local bare repository) that has `main`. */
function published(box: Sandbox, name = 'widgets'): string {
  const root = box.repo(name);
  box.git(root, 'remote', 'add', 'origin', box.bare('acme', name));
  box.git(root, 'push', '--quiet', '-u', 'origin', 'main');
  return root;
}

function projectOf(root: string, id = 'p1', baseBranch: string | null = null): Project {
  return {
    id,
    name: 'Widgets',
    path: root,
    pinned: false,
    order: 0,
    createdAt: 0,
    lastOpenedAt: null,
    exists: true,
    git: {
      isRepository: true,
      root,
      isSubfolder: false,
      defaultBranch: 'main',
      remotes: [],
      repo: null,
      detectedAt: 1,
    },
    settings: {
      defaultWorkspace: 'worktree',
      baseBranch,
      setupScript: null,
      copyFiles: [],
      runScripts: null,
    },
    detectedScripts: [],
  };
}

/** The app's worktrees of a repository that no thread has. */
async function sparesOf(service: GitService, root: string): Promise<string[]> {
  return (await service.worktrees(root))
    .filter((item) => item.managed && item.threadId === null)
    .map((item) => item.path);
}

async function eventually<T>(read: () => Promise<T> | T, test: (value: T) => boolean): Promise<T> {
  const deadline = Date.now() + 45_000;
  for (;;) {
    const value = await read();
    if (test(value)) return value;
    if (Date.now() > deadline) throw new Error(`never happened (last: ${JSON.stringify(value)})`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

const never = new AbortController().signal;

describe('spare worktrees', { timeout: 120_000 }, () => {
  it('is made ahead, taken by a thread with a branch of its own, renamed, and never counts as work', async () => {
    const { box, service, spares, held } = harness({ copyFiles: ['.env'] });
    const root = published(box);
    box.write(root, '.gitignore', '.env\n');
    box.git(root, 'add', '.gitignore');
    box.git(root, 'commit', '--quiet', '-m', 'Ignore secrets');
    box.write(root, '.env', 'TOKEN=not-a-real-value\n');
    const project = projectOf(root);

    spares.prepare(project, null);
    expect(spares.has(project.id)).toBe(true);
    const steps: string[] = [];
    const { spare, ready } = await spares.take(project, null, never, (step) => steps.push(step));
    expect(ready).toBe(false);
    // The folder's own branch: no fetch on the way, and the copied file is its own step.
    expect(steps).toEqual(['worktree', 'files']);
    expect(spares.has(project.id)).toBe(false);
    expect(await sparesOf(service, root)).toEqual([spare.path]);
    // Detached at the commit the folder shows (the one not pushed yet), checked out, the
    // configured file copied in.
    expect(box.git(spare.path, 'rev-parse', 'HEAD')).toBe(box.git(root, 'rev-parse', 'HEAD'));
    expect(existsSync(join(spare.path, '.gitignore'))).toBe(true);
    expect(() => box.git(spare.path, 'symbolic-ref', '-q', 'HEAD')).toThrow();
    expect(readFileSync(join(spare.path, '.env'), 'utf8')).toBe('TOKEN=not-a-real-value\n');
    expect(spare).toMatchObject({ baseRef: 'main', baseFull: 'refs/heads/main' });
    // Made ahead, it held nothing: quitting would not have asked about it.
    expect(held).toEqual([]);

    const taken = await service.claimSpare({
      spare,
      operationId: null,
      text: 'Fix the login timeout\n\nIt logs people out after a minute.',
      threadId: 'thread-1',
    });
    spares.taken(spare);
    expect(taken).toMatchObject({
      branch: 'fix-the-login-timeout',
      baseRef: 'main',
      copied: ['.env'],
      setup: 'none',
      worktree: { path: spare.path, threadId: 'thread-1', managed: true },
    });
    expect(box.git(spare.path, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('fix-the-login-timeout');
    expect(() => box.git(spare.path, 'rev-parse', '--abbrev-ref', '@{upstream}')).toThrow();
    // A thread waits for this part: it holds the quit prompt while it runs.
    expect(held).toEqual(['git: worktree']);
    expect(await sparesOf(service, root)).toEqual([]);

    // A taken name gets a number, as before.
    spares.prepare(project, null);
    const next = await spares.take(project, null, never, () => undefined);
    const second = await service.claimSpare({
      spare: next.spare,
      operationId: null,
      text: 'Fix the login timeout',
      threadId: 'thread-2',
    });
    spares.taken(next.spare);
    expect(second.branch).toBe('fix-the-login-timeout-2');

    // The name a model wrote arrives later and the branch takes it.
    const renamed = await service.renameWorktreeBranch(
      spare.path,
      'fix-the-login-timeout',
      'login/session timeout',
    );
    expect(renamed).toBe('login/session-timeout');
    expect(box.git(spare.path, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('login/session-timeout');
    expect((await service.worktrees(root)).find((item) => item.path === spare.path)?.branch).toBe(
      'login/session-timeout',
    );
    // Already pushed: its name is known elsewhere, so it stays.
    box.git(second.worktree.path, 'push', '--quiet', '-u', 'origin', 'fix-the-login-timeout-2');
    expect(
      await service.renameWorktreeBranch(
        second.worktree.path,
        'fix-the-login-timeout-2',
        'something else',
      ),
    ).toBe('fix-the-login-timeout-2');
    expect(held).toEqual(['git: worktree', 'git: worktree']);

    // A rename never meets the person's commit halfway: while one runs there, it waits.
    const hook = join(root, '.git', 'hooks', 'pre-commit');
    writeFileSync(hook, '#!/bin/sh\ntouch hook-started\nsleep 2\n');
    box.write(spare.path, 'README.md', 'changed\n');
    const committing = service.commit(
      spare.path,
      { subject: 'Change the readme', body: '' },
      ['README.md'],
      false,
      false,
      'op-commit',
    );
    await eventually(
      () => existsSync(join(spare.path, 'hook-started')),
      (started) => started,
    );
    const busy = await service
      .renameWorktreeBranch(spare.path, 'login/session-timeout', 'another name')
      .catch((error: unknown) => error);
    expect(busy).toMatchObject({ code: 'git.busy' });
    await committing;
    rmSync(hook);
    expect(box.git(spare.path, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('login/session-timeout');
    expect(box.git(spare.path, 'log', '-1', '--format=%s')).toBe('Change the readme');
  });

  it('makes the next spare once a thread has the one it waited for, not while it waits', async () => {
    const { box, service, spares } = harness();
    const root = published(box);
    const project = projectOf(root);
    spares.prepare(project, null);
    const taking = spares.take(project, null, never, () => undefined);
    // The thread's screen asks for the next one while it waits: that one waits its turn.
    spares.prepare(project, null);
    expect(spares.has(project.id)).toBe(false);
    const { spare } = await taking;
    spares.taken(spare);
    expect(spares.has(project.id)).toBe(false);
    await eventually(
      () => spares.has(project.id),
      (has) => has,
    );
    expect(await spares.whenReady(project.id)).toBe(true);
    expect((await sparesOf(service, root)).filter((path) => path !== spare.path)).toHaveLength(1);
  });

  it("is a thread's at once, before git makes its branch, which comes right after", async () => {
    const { box, service, spares, held } = harness();
    const root = published(box);
    const project = projectOf(root);
    spares.prepare(project, null);
    const { spare } = await spares.take(project, null, never, () => undefined);
    const claim = {
      spare,
      operationId: null,
      text: 'Add the export button',
      threadId: 'thread-1',
    };
    const taken = service.takeSpare(claim);
    spares.taken(spare);
    expect(taken).toMatchObject({
      branch: 'add-the-export-button',
      setup: 'none',
      worktree: { path: spare.path, threadId: 'thread-1', managed: true },
    });
    // No git yet: no branch and no hold, but it is the thread's: nothing removes it.
    expect(() => box.git(spare.path, 'symbolic-ref', '-q', 'HEAD')).toThrow();
    expect(held).toEqual([]);
    expect(await service.discardSpare(spare.path)).toBe(false);
    expect(existsSync(spare.path)).toBe(true);
    expect(() => service.takeSpare({ ...claim, threadId: 'thread-2' })).toThrow();
    expect(await service.branchSpare(claim)).toBe('add-the-export-button');
    expect(box.git(spare.path, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('add-the-export-button');
    expect(held).toEqual(['git: worktree']);

    // Meanwhile the name was taken and the base moved: the next free name, the files along.
    spares.prepare(project, null);
    const next = await spares.take(project, null, never, () => undefined);
    box.write(root, 'src/late.ts', 'export const late = true;\n');
    box.git(root, 'add', '--all');
    box.git(root, 'commit', '--quiet', '-m', 'Add a late file');
    box.git(root, 'push', '--quiet', 'origin', 'main');
    const moved = box.git(root, 'rev-parse', 'origin/main');
    expect(next.spare.head).not.toBe(moved);
    const again = { ...claim, spare: next.spare, threadId: 'thread-2' };
    expect(service.takeSpare(again)?.branch).toBe('add-the-export-button');
    spares.taken(next.spare);
    expect(await service.branchSpare(again)).toBe('add-the-export-button-2');
    expect(box.git(next.spare.path, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe(
      'add-the-export-button-2',
    );
    expect(box.git(next.spare.path, 'rev-parse', 'HEAD')).toBe(moved);
    expect(existsSync(join(next.spare.path, 'src', 'late.ts'))).toBe(true);
    expect(
      (await service.worktrees(root)).find((item) => item.path === next.spare.path)?.branch,
    ).toBe('add-the-export-button-2');
  });

  it('goes when the choice changes or is released, but never takes anything of anyone with it', async () => {
    const { box, service, spares, held } = harness();
    const root = published(box);
    box.git(root, 'branch', 'release');
    box.git(root, 'push', '--quiet', 'origin', 'release');
    const project = projectOf(root);

    spares.prepare(project, null);
    const first = await eventually(
      () => sparesOf(service, root),
      (list) => list.length === 1,
    );
    // Asked again for the same base: nothing new is made.
    spares.prepare(project, null);
    // Another base: the first goes, one for the new base is made.
    spares.prepare(project, 'origin/release');
    const second = await eventually(
      () => sparesOf(service, root),
      (list) => list.length === 1 && list[0] !== first[0],
    );
    expect(existsSync(first[0] ?? '')).toBe(false);
    const { spare } = await spares.take(project, 'origin/release', never, () => undefined);
    expect(spare.path).toBe(second[0]);
    expect(spare.baseRef).toBe('origin/release');
    spares.drop(spare, root.toLowerCase());
    await eventually(
      () => sparesOf(service, root),
      (list) => list.length === 0,
    );
    expect(existsSync(spare.path)).toBe(false);

    // Released (the project folder was chosen instead): it goes.
    spares.prepare(project, null);
    const third = await eventually(
      () => sparesOf(service, root),
      (list) => list.length === 1,
    );
    spares.release(project.id);
    expect(spares.has(project.id)).toBe(false);
    await eventually(
      () => sparesOf(service, root),
      (list) => list.length === 0,
    );
    expect(existsSync(third[0] ?? '')).toBe(false);

    // A spare someone worked in is kept: a change or a commit there is theirs.
    spares.prepare(project, null);
    const kept = await spares.take(project, null, never, () => undefined);
    box.write(kept.spare.path, 'notes.md', 'mine\n');
    expect(await service.discardSpare(kept.spare.path)).toBe(false);
    expect(existsSync(join(kept.spare.path, 'notes.md'))).toBe(true);
    // Stopped half way: what it left goes.
    const stopping = new AbortController();
    spares.prepare(project, null);
    const taking = spares.take(project, null, stopping.signal, () => undefined);
    stopping.abort();
    await expect(taking).rejects.toBeDefined();
    await eventually(
      () => sparesOf(service, root),
      (list) => list.length === 1 && list[0] === kept.spare.path,
    );
    expect(held).toEqual([]);
  });

  it('brings a base that moved along, and refreshes a spare that waited', async () => {
    // A project that names its base starts from the remote's copy of it.
    const { box, service, spares } = harness({ baseBranch: 'main' });
    const root = published(box);
    const project = projectOf(root, 'p1', 'main');
    spares.prepare(project, null);
    const { spare } = await spares.take(project, null, never, () => undefined);

    // Someone pushes; the remote branch is fetched again while the spare waits.
    const other = join(box.dir, 'other');
    box.git(box.dir, 'clone', '--quiet', box.bare('acme', 'widgets'), other);
    box.write(other, 'src/new.ts', 'export const added = true;\n');
    box.git(other, 'add', '--all');
    box.git(other, 'commit', '--quiet', '-m', 'Add a file');
    box.git(other, 'push', '--quiet', 'origin', 'main');
    await service.refreshSpare(spare, never);
    const moved = box.git(root, 'rev-parse', 'origin/main');
    expect(moved).toBe(box.git(other, 'rev-parse', 'HEAD'));
    expect(existsSync(join(spare.path, 'src', 'new.ts'))).toBe(false);

    const taken = await service.claimSpare({
      spare,
      operationId: null,
      text: 'Use the new file',
      threadId: 'thread-1',
    });
    expect(taken.worktree.head).toBe(moved);
    expect(box.git(spare.path, 'rev-parse', 'HEAD')).toBe(moved);
    expect(existsSync(join(spare.path, 'src', 'new.ts'))).toBe(true);
    expect(box.git(spare.path, 'status', '--porcelain')).toBe('');
  });

  it('is removed at the next start when a run crashed or quit with one ready', async () => {
    const box = sandbox();
    boxes.push(box);
    const root = published(box);
    const project = projectOf(root);
    const first = harness({ box });

    // A run that crashed: the spare, its record and git's own entry all stay.
    first.spares.prepare(project, null);
    const crashed = (await first.spares.take(project, null, never, () => undefined)).spare;
    first.spares.taken(crashed);
    // A run that quit with one ready: it is moved aside on the way out.
    first.spares.prepare(project, null);
    const ready = await eventually(
      () => sparesOf(first.service, root),
      (list) => list.length === 2,
    );
    const quit = ready.find((path) => path !== crashed.path) ?? '';
    expect(await first.spares.whenReady(project.id)).toBe(true);
    first.spares.stop();
    expect(existsSync(quit)).toBe(false);
    expect(existsSync(crashed.path)).toBe(true);
    const leaving = join(first.dataDir, 'worktrees', '.leaving');
    expect(readdirSync(leaving)).toHaveLength(1);

    // The next start: both go, and git forgets them.
    const second = harness({
      box,
      reuse: { db: first.db, dataDir: first.dataDir },
      recoverAfterMs: 0,
    });
    second.spares.start();
    await eventually(
      () => sparesOf(second.service, root),
      (list) => list.length === 0,
    );
    expect(existsSync(crashed.path)).toBe(false);
    await eventually(
      () => readdirSync(leaving).length,
      (count) => count === 0,
    );
    expect(box.git(root, 'worktree', 'list', '--porcelain').match(/^worktree /gm)).toHaveLength(1);
  });

  it('serves two projects at once, each with its own', async () => {
    const { box, service, spares } = harness();
    const one = published(box, 'one');
    const two = published(box, 'two');
    const first = projectOf(one, 'p1');
    const second = projectOf(two, 'p2');
    spares.prepare(first, null);
    spares.prepare(second, null);
    const [a, b] = await Promise.all([
      spares.take(first, null, never, () => undefined),
      spares.take(second, null, never, () => undefined),
    ]);
    const [x, y] = await Promise.all([
      service.claimSpare({ spare: a.spare, operationId: null, text: 'One', threadId: 't1' }),
      service.claimSpare({ spare: b.spare, operationId: null, text: 'Two', threadId: 't2' }),
    ]);
    expect(x.worktree.path).not.toBe(y.worktree.path);
    expect(box.git(x.worktree.path, 'rev-parse', '--show-toplevel')).toBe(
      box.git(a.spare.path, 'rev-parse', '--show-toplevel'),
    );
    expect(box.git(x.worktree.path, 'rev-parse', '--git-common-dir')).toContain('one');
    expect(box.git(y.worktree.path, 'rev-parse', '--git-common-dir')).toContain('two');
    expect([x.branch, y.branch]).toEqual(['one', 'two']);
  });

  it('follows what the folder shows: another branch or commit there makes the spare again', async () => {
    const { box, service, spares } = harness();
    const root = published(box);
    const project = projectOf(root);
    const head = async () => {
      const found = await service.folderHead(root);
      if (found === null) throw new Error('no head');
      return found;
    };

    const first = await head();
    spares.prepare(project, null, first);
    const made = await spares.take(project, null, never, () => undefined, first);
    expect(made.spare).toMatchObject({ baseRef: 'main', head: first.head });
    spares.drop(made.spare, repoKeyOf(project));

    // The same head asked again keeps the spare; a commit in the folder makes another.
    spares.prepare(project, null, first);
    await eventually(
      () => sparesOf(service, root),
      (list) => list.length === 1,
    );
    const kept = await sparesOf(service, root);
    spares.prepare(project, null, first);
    expect(await sparesOf(service, root)).toEqual(kept);
    box.write(root, 'src/more.ts', 'export const more = 1;\n');
    box.git(root, 'add', '--all');
    box.git(root, 'commit', '--quiet', '-m', 'More');
    const second = await head();
    expect(second.head).not.toBe(first.head);
    const steps: string[] = [];
    const taken = await spares.take(project, null, never, (step) => steps.push(step), second);
    // The one made for the old commit is not this thread's: one is made at the new commit.
    expect(taken.ready).toBe(false);
    expect(taken.spare.head).toBe(second.head);
    expect(steps).toEqual(['worktree']);
    expect(existsSync(join(taken.spare.path, 'src', 'more.ts'))).toBe(true);
    spares.drop(taken.spare, repoKeyOf(project));

    // Another branch in the folder: the copy starts from that one.
    box.git(root, 'switch', '--quiet', '-c', 'feat/other');
    const third = await head();
    expect(third.branch).toBe('feat/other');
    const other = await spares.take(project, null, never, () => undefined, third);
    expect(other.spare).toMatchObject({ baseRef: 'feat/other', baseFull: 'refs/heads/feat/other' });
    spares.drop(other.spare, repoKeyOf(project));
    // Every one given up is taken away before the test ends.
    await eventually(
      async () =>
        (await sparesOf(service, root)).length +
        [made, taken, other].filter((entry) => existsSync(entry.spare.path)).length,
      (count) => count === 0,
    );
  });
});
