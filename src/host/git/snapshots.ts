import { randomBytes } from 'node:crypto';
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
 * What a restore would do now, file by file: the files that differ from the
 * snapshot go back, the ones it did not have are removed. A file already as
 * it was there (discarded since) is in neither list. Nothing in the folder,
 * the index or the refs changes; the working tree is read the way a snapshot
 * reads it (into the object store, where nothing refers to it).
 */
export async function planRestore(
  git: GitRunner,
  paths: RepoPaths,
  snapshot: string,
  only: readonly string[] | null,
  tempDir: string,
): Promise<RestoreResult & { readonly target: string }> {
  const target = await snapshotTree(git, paths.root, snapshot);
  const current = await captureWorkingTree(git, paths, tempDir);
  const fields = await git.nulFields(paths.root, [
    'diff',
    '--raw',
    '-z',
    '--no-renames',
    '--no-ext-diff',
    current.tree,
    target,
    '--',
    ...(only ?? []).map((path) => `:(literal)${path}`),
  ]);
  const restore: string[] = [];
  const removed: string[] = [];
  for (let i = 0; i < fields.length; i++) {
    const field = fields[i] ?? '';
    if (!field.startsWith(':')) continue;
    const letter = (field.split(' ')[4] ?? 'M')[0];
    const path = fields[i + 1] ?? '';
    i++;
    // `D`: present now, absent in the snapshot.
    if (letter === 'D') removed.push(path);
    else restore.push(path);
  }
  return { target, restored: restore, removed };
}

/**
 * Brings files back to how they were in a snapshot. Files the snapshot did
 * not have are removed through `remove` (the recycle bin when possible).
 * Only the working tree changes; the index stays as it is. What it does is
 * what `planRestore` says it would do.
 */
export async function restoreSnapshot(
  git: GitRunner,
  paths: RepoPaths,
  snapshot: string,
  only: readonly string[] | null,
  tempDir: string,
  remove: (absolutePaths: readonly string[]) => Promise<void>,
): Promise<RestoreResult> {
  const {
    target,
    restored: restore,
    removed,
  } = await planRestore(git, paths, snapshot, only, tempDir);
  if (removed.length > 0) await remove(removed.map((path) => join(paths.root, path)));
  if (restore.length > 0) {
    await git.run({
      cwd: paths.root,
      args: [
        'restore',
        `--source=${target}`,
        '--worktree',
        '--pathspec-from-file=-',
        '--pathspec-file-nul',
      ],
      input: restore.map((path) => `:(literal)${path}`).join('\0'),
    });
  }
  return { restored: restore, removed };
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
