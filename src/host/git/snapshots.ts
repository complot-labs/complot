import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { RestoreResult, Snapshot } from '../../shared/git';
import { RpcError } from '../../shared/rpc/errors';
import type { RepoPaths } from './repo';
import type { GitRunner } from './runner';

/**
 * Snapshots: cheap checkpoints of a working folder. The working tree is
 * written as a tree object through a temporary copy of the index, so the
 * person's index, stash and branches are never touched. Each snapshot is kept
 * alive by a ref under `refs/complot/snapshots/<threadId>/`, which pointing at
 * a tree stays out of `git log --all` and survives `git gc`.
 */

export const SNAPSHOT_NAMESPACE = 'refs/complot/snapshots';
/** Untracked files above this size are left out of a snapshot. */
const MAX_UNTRACKED_BYTES = 20 * 1024 * 1024;
/** More untracked files than this are left out (a missing ignore rule, a dropped dependency folder). */
const MAX_UNTRACKED_FILES = 10_000;
const SNAPSHOT_TIMEOUT_MS = 15_000;

export interface TreeCapture {
  readonly tree: string;
  readonly partial: boolean;
  readonly skipped: readonly string[];
  readonly ms: number;
}

/** Writes the current working tree (tracked + untracked, not ignored) as a tree object. */
export async function captureWorkingTree(
  git: GitRunner,
  paths: RepoPaths,
  tempDir: string,
  signal?: AbortSignal,
): Promise<TreeCapture> {
  const started = performance.now();
  await mkdir(tempDir, { recursive: true });
  const indexFile = join(tempDir, `index-${randomBytes(6).toString('hex')}`);
  try {
    try {
      await copyFile(join(paths.gitDir, 'index'), indexFile);
    } catch {
      // No index yet (a fresh repository): start from an empty one.
    }
    const env = { GIT_INDEX_FILE: indexFile };
    const untracked = await git.nulFields(
      paths.root,
      ['ls-files', '--others', '--exclude-standard', '-z'],
      {
        noOptionalLocks: true,
        signal,
        timeoutMs: SNAPSHOT_TIMEOUT_MS,
      },
    );
    const skipped = await oversized(paths.root, untracked);
    const pathspec =
      skipped.length === 0
        ? null
        : ['.', ...skipped.map((path) => `:(exclude,literal)${path}`)].join('\0');
    await git.run({
      cwd: paths.root,
      args:
        pathspec === null
          ? ['add', '--all', '--ignore-errors', '--', '.']
          : ['add', '--all', '--ignore-errors', '--pathspec-from-file=-', '--pathspec-file-nul'],
      env,
      input: pathspec ?? undefined,
      signal,
      timeoutMs: SNAPSHOT_TIMEOUT_MS,
      okCodes: [0, 1],
    });
    const tree = (await git.text(paths.root, ['write-tree'], { env, signal })).trim();
    return {
      tree,
      partial: skipped.length > 0,
      skipped: skipped.slice(0, 50),
      ms: Math.round(performance.now() - started),
    };
  } finally {
    await rm(indexFile, { force: true });
    await rm(`${indexFile}.lock`, { force: true });
  }
}

async function oversized(root: string, untracked: readonly string[]): Promise<string[]> {
  if (untracked.length > MAX_UNTRACKED_FILES) {
    return untracked.slice(MAX_UNTRACKED_FILES);
  }
  const skipped: string[] = [];
  const queue = [...untracked];
  const workers = Array.from({ length: Math.min(16, queue.length) }, async () => {
    for (let path = queue.shift(); path !== undefined; path = queue.shift()) {
      try {
        const info = await stat(join(root, path));
        if (info.size > MAX_UNTRACKED_BYTES) skipped.push(path);
      } catch {
        // Vanished meanwhile: git will skip it as well.
      }
    }
  });
  await Promise.all(workers);
  return skipped.sort();
}

/**
 * Takes a snapshot. The tree exists as soon as this returns; the ref that keeps
 * it is written right after (`refWritten`), off the caller's path: a fresh
 * object is safe from garbage collection for weeks, and every reader of
 * snapshot refs in this app waits for pending ref writes first.
 */
export async function takeSnapshot(
  git: GitRunner,
  paths: RepoPaths,
  threadId: string,
  tempDir: string,
): Promise<{ snapshot: Snapshot; refWritten: Promise<void> }> {
  const at = Date.now();
  const capture = await captureWorkingTree(git, paths, tempDir);
  const id = `${SNAPSHOT_NAMESPACE}/${threadId}/${at.toString(36)}-${randomBytes(2).toString('hex')}`;
  const refWritten = git
    .run({ cwd: paths.root, args: ['update-ref', id, capture.tree] })
    .then(() => undefined);
  return {
    snapshot: {
      id,
      tree: capture.tree,
      threadId,
      root: paths.root,
      at,
      ms: Math.round(Date.now() - at),
      partial: capture.partial,
      skipped: capture.skipped,
    },
    refWritten,
  };
}

/** Resolves a snapshot id (or a raw tree id) to its tree. */
export async function snapshotTree(
  git: GitRunner,
  root: string,
  snapshot: string,
): Promise<string> {
  if (!snapshot.startsWith(`${SNAPSHOT_NAMESPACE}/`) && !/^[0-9a-f]{40,64}$/i.test(snapshot)) {
    throw new RpcError('git.unknown_snapshot', 'Not a snapshot id', { snapshot });
  }
  const output = await git.run({
    cwd: root,
    args: ['rev-parse', '--verify', '--quiet', '--end-of-options', `${snapshot}^{tree}`],
    okCodes: [0, 1, 128],
  });
  const tree = output.stdout.toString('utf8').trim();
  if (output.code !== 0 || tree === '') {
    throw new RpcError('git.unknown_snapshot', 'The snapshot does not exist (any more)', {
      snapshot,
    });
  }
  return tree;
}

/**
 * What a restore would do now, file by file: the files that differ from their
 * snapshot go back, the ones it did not have are removed. A file already as
 * it was there (discarded since) is in neither list. Nothing in the folder,
 * the index or the refs changes; the working tree is read the way a snapshot
 * reads it (into the object store, where nothing refers to it).
 */
export async function planRestore(
  git: GitRunner,
  paths: RepoPaths,
  steps: readonly RestoreStep[],
  tempDir: string,
): Promise<RestoreResult> {
  const restored: string[] = [];
  const removed: string[] = [];
  if (steps.length === 0) return { restored, removed };
  // Read once for every step: it is the whole folder, and nothing here changes it.
  const current = await captureWorkingTree(git, paths, tempDir);
  for (const step of steps) {
    const plan = await planFrom(git, paths, current.tree, step.snapshot, step.paths);
    restored.push(...plan.restored);
    removed.push(...plan.removed);
  }
  return { restored, removed };
}

/** `planRestore` from a tree already read of the folder. `unkept`: see `restoreSteps`. */
async function planFrom(
  git: GitRunner,
  paths: RepoPaths,
  current: string,
  snapshot: string,
  only: readonly string[] | null,
): Promise<RestoreResult & { readonly target: string; readonly unkept: readonly string[] }> {
  const target = await snapshotTree(git, paths.root, snapshot);
  // No file named is no file: git would read an empty list as every one.
  if (only !== null && only.length === 0) return { target, restored: [], removed: [], unkept: [] };
  const fields = await git.nulFields(paths.root, [
    'diff',
    '--raw',
    '-z',
    '--no-renames',
    '--no-ext-diff',
    current,
    target,
    '--',
    ...(only ?? []).map((path) => `:(literal)${path}`),
  ]);
  const restore: string[] = [];
  const removed: string[] = [];
  const unkept: string[] = [];
  for (let i = 0; i < fields.length; i++) {
    const field = fields[i] ?? '';
    if (!field.startsWith(':')) continue;
    const letter = (field.split(' ')[4] ?? 'M')[0];
    const path = fields[i + 1] ?? '';
    i++;
    // `D`: present now, absent in the snapshot.
    if (letter === 'D') removed.push(path);
    else restore.push(path);
    // `A`: the folder's tree does not have it, yet something is there: too large for a
    // snapshot, ignored since, or a folder where the file was.
    if (letter === 'A' && existsSync(join(paths.root, path))) unkept.push(path);
  }
  return { target, restored: restore, removed, unkept };
}

/** Some files, and the snapshot they go back to. */
export interface RestoreStep {
  readonly snapshot: string;
  /** `null`: every file. */
  readonly paths: readonly string[] | null;
}

/**
 * Brings files back to how snapshots hold them. What this overwrites or takes away is kept
 * first: the whole folder as it is now becomes a snapshot of `threadId`, its ref written before
 * a file changes; when that fails, nothing is touched. Then, and nothing else:
 *   - files the snapshots did not have go through `remove` (the recycle bin when possible);
 *   - what stands where a file goes back and the kept snapshot could not hold (it is too large,
 *     or git ignores it) goes through `remove` too, first of all: when it cannot be moved,
 *     nothing is touched;
 *   - the files the snapshots had are written.
 * The index stays as it is. `kept` is null when there was nothing to put back. `keeping` is told
 * what is about to change and where the state before it is kept, before the first of it.
 */
export async function restoreSteps(
  git: GitRunner,
  paths: RepoPaths,
  steps: readonly RestoreStep[],
  threadId: string,
  tempDir: string,
  remove: (absolutePaths: readonly string[]) => Promise<void>,
  keeping: (kept: Snapshot, planned: RestoreResult) => void = () => undefined,
): Promise<RestoreResult & { readonly kept: Snapshot | null }> {
  const { snapshot: kept, refWritten } = await takeSnapshot(git, paths, threadId, tempDir);
  await refWritten;
  const plans = [];
  for (const step of steps) {
    plans.push(await planFrom(git, paths, kept.tree, step.snapshot, step.paths));
  }
  const restored = plans.flatMap((plan) => plan.restored);
  const removed = plans.flatMap((plan) => plan.removed);
  if (restored.length === 0 && removed.length === 0) {
    // Nothing to put back: the snapshot just taken holds nothing anyone would ask for.
    await git.run({ cwd: paths.root, args: ['update-ref', '-d', kept.id], okCodes: [0, 1, 128] });
    return { restored, removed, kept: null };
  }
  const unkept = plans.flatMap((plan) => plan.unkept).map((path) => join(paths.root, path));
  if (unkept.length > 0) {
    await remove(unkept);
    const left = unkept.filter((path) => existsSync(path));
    if (left.length > 0) {
      throw new RpcError('git.failed', 'A file in the way could not be moved; nothing changed', {
        files: left.slice(0, 5),
      });
    }
  }
  keeping(kept, { restored, removed });
  if (removed.length > 0) await remove(removed.map((path) => join(paths.root, path)));
  for (const plan of plans) {
    if (plan.restored.length === 0) continue;
    await git.run({
      cwd: paths.root,
      args: [
        'restore',
        `--source=${plan.target}`,
        '--worktree',
        '--pathspec-from-file=-',
        '--pathspec-file-nul',
      ],
      input: plan.restored.map((path) => `:(literal)${path}`).join('\0'),
    });
  }
  return { restored, removed, kept };
}

export async function pruneSnapshots(
  git: GitRunner,
  root: string,
  threadIds: readonly string[],
): Promise<number> {
  if (threadIds.length === 0) return 0;
  const refs = (
    await git.text(root, [
      'for-each-ref',
      '--format=%(refname)',
      ...threadIds.map((id) => `${SNAPSHOT_NAMESPACE}/${id}/`),
    ])
  )
    .split(/\r?\n/)
    .filter((line) => line !== '');
  if (refs.length === 0) return 0;
  await git.run({
    cwd: root,
    args: ['update-ref', '--stdin'],
    input: `${refs.map((ref) => `delete ${ref}`).join('\n')}\n`,
  });
  return refs.length;
}
