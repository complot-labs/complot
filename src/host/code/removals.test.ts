import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { RemovalFailure } from '../../shared/code';
import { RpcError } from '../../shared/rpc/errors';
import type { GitService, GitServiceOptions } from '../git/service';
import { gitService, type Sandbox, sandbox, silent } from '../git/testing/sandbox';
import { runMigrations } from '../kernel/migrations';
import type { HostServices } from '../services';
import { codeMigrations } from './migrations';
import { type RemovalEntry, RemovalStore, Removals } from './removals';

/**
 * What a deleted thread leaves on disk, with real git in throwaway repositories: written
 * down before anything is touched, finished by the run that follows a quit in the middle,
 * and a folder that cannot be deleted told once.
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
  readonly store: RemovalStore;
  readonly removals: Removals;
  readonly dataDir: string;
  readonly db: GitServiceOptions['db'];
  /** Threads taken out of the lists by the removal itself, in order. */
  readonly dropped: string[];
  /** Every folder told as left behind, in order. */
  readonly told: RemovalFailure[];
}

/** One run of the app over a sandbox; `reuse` is the run that follows on the same data. */
function harness(
  options: {
    readonly box?: Sandbox;
    readonly reuse?: Pick<GitServiceOptions, 'db' | 'dataDir'>;
    /** Stands in for the git domain's removal: a folder something holds. */
    readonly removeWorktree?: GitService['removeWorktree'];
    readonly inUse?: (folder: string) => boolean;
  } = {},
): Harness {
  const box = options.box ?? sandbox();
  if (options.box === undefined) boxes.push(box);
  const test = gitService(box, { ...(options.reuse ?? {}) });
  closers.push(() => test.close());
  // The run that follows reads what the one before wrote: the same database.
  const db = options.reuse?.db ?? test.db;
  if (options.reuse === undefined) {
    runMigrations(db, [{ domain: 'code', migrations: codeMigrations }], silent);
  }
  const dataDir = options.reuse?.dataDir ?? join(box.dir, 'data');
  const store = new RemovalStore(db);
  const dropped: string[] = [];
  const told: RemovalFailure[] = [];
  const git: HostServices['git'] =
    options.removeWorktree === undefined
      ? test.service
      : ({
          pruneSnapshots: (folder: string, ids: readonly string[]) =>
            test.service.pruneSnapshots(folder, ids),
          removeWorktree: options.removeWorktree,
        } as unknown as HostServices['git']);
  const removals = new Removals({
    dataDir,
    store,
    log: silent,
    git: () => git,
    dropThread: async (threadId) => {
      dropped.push(threadId);
    },
    settled: async () => undefined,
    inUse: options.inUse ?? (() => false),
    whenFree: (work) => work(),
    tidy: async () => 'done',
    failed: (failure) => told.push(failure),
    waits: [5, 5],
  });
  closers.push(() => removals.stop());
  return { box, service: test.service, store, removals, dataDir, db, dropped, told };
}

async function worktree(h: Harness, root: string, slug: string): Promise<string> {
  const made = await h.service.createWorktree({
    folder: root,
    operationId: null,
    slug,
    baseRef: null,
    threadId: null,
    fetch: false,
  });
  return made.worktree.path;
}

const entry = (
  threadId: string,
  folder: string,
  more: Partial<RemovalEntry> = {},
): RemovalEntry => ({
  threadId,
  mode: 'delete',
  kind: 'worktree',
  folder,
  repository: true,
  dropFolder: true,
  ...more,
});

async function eventually(test: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + 20_000;
  while (!test()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

const listed = (box: Sandbox, root: string): number =>
  box
    .git(root, 'worktree', 'list', '--porcelain')
    .split('\n')
    .filter((line) => line.startsWith('worktree ')).length;

describe('what a deleted thread leaves on disk', { timeout: 60_000 }, () => {
  it('is written down before anything is touched, then deleted behind', async () => {
    const h = harness();
    const root = h.box.repo('alpha');
    const folder = await worktree(h, root, 'one');
    writeFileSync(join(folder, 'draft.txt'), 'not committed\n');

    h.removals.note(entry('t1', folder));
    // Written down, and nothing has moved yet: the screen answered on this alone.
    expect(h.store.all()).toMatchObject([
      { threadId: 't1', mode: 'delete', folder, dropFolder: true, state: 'waiting', aside: null },
    ]);
    expect(existsSync(join(folder, 'draft.txt'))).toBe(true);

    h.removals.run();
    await h.removals.idle();
    expect(existsSync(folder)).toBe(false);
    expect(h.store.all()).toEqual([]);
    expect(h.dropped).toEqual(['t1']);
    expect(h.told).toEqual([]);
    // The repository knows nothing of it any more, and its own folder kept every file.
    expect(listed(h.box, root)).toBe(1);
    expect(existsSync(join(root, 'README.md'))).toBe(true);
    expect(readdirSync(join(h.dataDir, 'worktrees', '.removed'))).toEqual([]);
  });

  it('never deletes the folder of a thread that worked in its project, or one another thread shares', async () => {
    const h = harness({ inUse: (folder) => folder.endsWith('shared') });
    const root = h.box.repo('beta');
    const shared = join(h.dataDir, 'worktrees', 'beta', 'shared');
    mkdirSync(shared, { recursive: true });
    writeFileSync(join(shared, 'kept.txt'), 'kept\n');

    h.removals.note(entry('t1', root, { kind: 'root', dropFolder: false }));
    // Written down as its own, and shared by the time it is looked at: it stays.
    h.removals.note(entry('t2', shared, { repository: false }));
    h.removals.run();
    await h.removals.idle();

    expect(existsSync(join(root, 'README.md'))).toBe(true);
    expect(existsSync(join(root, 'src', 'app.ts'))).toBe(true);
    expect(existsSync(join(shared, 'kept.txt'))).toBe(true);
    expect(h.store.all()).toEqual([]);
    expect(h.told).toEqual([]);
  });

  it('is finished by the next run when the app stops in the middle', async () => {
    const first = harness();
    const root = first.box.repo('gamma');
    const untouched = await worktree(first, root, 'one');
    const moved = await worktree(first, root, 'two');

    // The app stops right after writing down: nothing was touched.
    first.removals.note(entry('t1', untouched));
    // And once more a step later: the folder was already moved out of the way.
    first.removals.note(entry('t2', moved));
    const aside = join(first.dataDir, 'worktrees', '.removed', 'two-stopped');
    mkdirSync(join(first.dataDir, 'worktrees', '.removed'), { recursive: true });
    const second = first.store.all()[1];
    if (second === undefined) throw new Error('the second removal was not written down');
    first.store.setAside(second.id, aside);
    renameSync(moved, aside);
    first.removals.stop();
    expect(existsSync(untouched)).toBe(true);
    expect(existsSync(aside)).toBe(true);

    const next = harness({ box: first.box, reuse: { db: first.db, dataDir: first.dataDir } });
    next.removals.start(0);
    await eventually(() => next.store.all().length === 0, 'the removals to be finished');
    expect(existsSync(untouched)).toBe(false);
    expect(existsSync(moved)).toBe(false);
    expect(existsSync(aside)).toBe(false);
    // The threads themselves went too: the first run may have stopped before that.
    expect(next.dropped).toEqual(['t1', 't2']);
    expect(listed(next.box, root)).toBe(1);
    expect(next.told).toEqual([]);
  });

  it('tells a folder that could not be deleted once, and tries again at the next start', async () => {
    const failing: GitService['removeWorktree'] = async () => {
      throw new RpcError('git.failed', 'The worktree folder could not be removed');
    };
    const first = harness({ removeWorktree: failing });
    // Not one of the app's own worktree folders: it is never moved, only handed to git.
    const folder = join(first.box.dir, 'elsewhere', 'held');
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'file.txt'), 'held\n');

    first.removals.note(entry('t1', folder, { repository: false }));
    first.removals.run();
    await eventually(() => first.told.length > 0, 'the failure to be told');
    await first.removals.idle();
    expect(first.told).toEqual([{ folder }]);
    expect(existsSync(folder)).toBe(true);
    expect(first.store.all()).toMatchObject([{ threadId: 't1', state: 'failed', told: false }]);

    // Asking is telling: the window gets it once.
    expect(first.removals.takeFailures()).toEqual([{ folder }]);
    expect(first.removals.takeFailures()).toEqual([]);
    first.removals.run();
    await first.removals.idle();
    expect(first.told).toEqual([{ folder }]);
    first.removals.stop();

    // The next start tries again; it fails again and says nothing more.
    const again = harness({
      box: first.box,
      reuse: { db: first.db, dataDir: first.dataDir },
      removeWorktree: failing,
    });
    again.removals.start(0);
    await eventually(
      () => again.store.all().some((row) => row.state === 'failed'),
      'the second failure',
    );
    await again.removals.idle();
    expect(again.told).toEqual([]);
    expect(again.removals.takeFailures()).toEqual([]);
    again.removals.stop();

    // Whatever held it let go: the start after that deletes it.
    const last = harness({
      box: first.box,
      reuse: { db: first.db, dataDir: first.dataDir },
      removeWorktree: async (path) => {
        rmSync(path, { recursive: true, force: true });
        return { removed: true, branchDeleted: false, branchKept: null };
      },
    });
    last.removals.start(0);
    await eventually(() => last.store.all().length === 0, 'the folder to be deleted');
    expect(existsSync(folder)).toBe(false);
    expect(last.told).toEqual([]);
  });

  it('names the folder where it stands when it was already moved out of the way', async () => {
    const h = harness({
      removeWorktree: async () => {
        throw new RpcError('git.failed', 'The repository could not forget the worktree');
      },
    });
    const root = h.box.repo('delta');
    const folder = await worktree(h, root, 'one');

    h.removals.note(entry('t1', folder));
    h.removals.run();
    await eventually(() => h.told.length > 0, 'the failure to be told');
    const aside = h.store.all()[0]?.aside ?? '';
    expect(aside.startsWith(join(h.dataDir, 'worktrees', '.removed'))).toBe(true);
    expect(existsSync(folder)).toBe(false);
    expect(existsSync(aside)).toBe(true);
    expect(h.told).toEqual([{ folder: aside }]);
    expect(h.removals.takeFailures()).toEqual([{ folder: aside }]);
  });
});
