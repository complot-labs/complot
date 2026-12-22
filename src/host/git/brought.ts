import { existsSync } from 'node:fs';
import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { FileChange, GitStatus } from '../../shared/git';
import type { GitRunner } from './runner';

/**
 * The uncommitted work a thread's copy was given from the project folder (`bring.ts`), told from
 * what was done in the copy since. Those files are still in the folder: committed from the copy
 * they would be there twice, so nobody is pushed to it while the copy holds nothing else.
 *
 * In doubt a change is the thread's own: that shows one offer too many, and hides nothing.
 */

/** A file as it stood when it was brought. */
export interface FileMark {
  readonly size: number;
  readonly mtimeMs: number;
}

export interface BroughtWork {
  /** The top of the repository it came from: the folder that still has it. */
  readonly root: string;
  /** Every path brought; null: a file the folder had deleted, taken out of the copy. */
  readonly files: ReadonlyMap<string, FileMark | null>;
}

/** Files larger than this are not compared: written again, they are the thread's. */
const COMPARE_MAX_BYTES = 8 * 1024 * 1024;

export async function markOf(path: string): Promise<FileMark | null> {
  const info = await lstat(path).catch(() => null);
  return info === null || !info.isFile() ? null : { size: info.size, mtimeMs: info.mtimeMs };
}

/** Whether nobody touched a brought file in the copy, or it holds again what the folder's holds. */
async function untouched(
  root: string,
  path: string,
  was: FileMark | null,
  from: string,
): Promise<boolean> {
  const here = join(root, path);
  if (was === null) return !existsSync(here);
  const now = await markOf(here);
  if (now === null) return false;
  if (now.size === was.size && now.mtimeMs === was.mtimeMs) return true;
  // Written since: a turn that was undone puts back the same words with another date.
  const there = await markOf(join(from, path));
  if (there === null || there.size !== now.size || now.size > COMPARE_MAX_BYTES) return false;
  const [mine, theirs] = await Promise.all([
    readFile(here).catch(() => null),
    readFile(join(from, path)).catch(() => null),
  ]);
  return mine !== null && theirs !== null && mine.equals(theirs);
}

/**
 * Whether the folder still has a change of its own in each of these files, against the commit the
 * copy stands at: uncommitted, or committed since. One it discarded is only in the copy now.
 */
async function stillThere(
  git: GitRunner,
  head: string,
  changes: readonly ChangedPath[],
  brought: BroughtWork,
): Promise<boolean> {
  const fields = await git.nulFields(
    brought.root,
    ['diff', '--name-status', '--no-renames', '--no-ext-diff', '-z', head, '--'],
    { noOptionalLocks: true },
  );
  const now = new Map<string, string>();
  for (let at = 0; at + 1 < fields.length; at += 2) now.set(fields[at + 1] ?? '', fields[at] ?? '');
  return changes.every(({ path, isNew }) => {
    const letter = now.get(path);
    // Gone from the folder since, while the copy has words in it.
    if (letter !== undefined) return letter !== 'D' || brought.files.get(path) === null;
    // Git compares only the files it follows: a new one is there when it is there.
    return isNew && existsSync(join(brought.root, path));
  });
}

/** A path that differs from the commit; `isNew`: the commit does not have it. */
interface ChangedPath {
  readonly path: string;
  readonly isNew: boolean;
}

/** A renamed file is the new one and the one that is gone. */
function changedPaths(files: readonly FileChange[]): ChangedPath[] {
  return files.flatMap(({ path, oldPath, staged, unstaged }) =>
    oldPath === null
      ? [{ path, isNew: unstaged === 'untracked' || staged === 'added' }]
      : [
          { path, isNew: true },
          { path: oldPath, isNew: false },
        ],
  );
}

/** Whether every uncommitted change of a copy is work that was brought to it and nothing more. */
export async function onlyBrought(
  git: GitRunner,
  status: GitStatus,
  brought: BroughtWork,
): Promise<boolean> {
  const { head } = status;
  if (status.files.length === 0 || status.truncated || head === null) return false;
  if (status.conflicts > 0 || status.operation !== null) return false;
  const changes = changedPaths(status.files);
  if (changes.some(({ path }) => !brought.files.has(path))) return false;
  const same = await Promise.all(
    changes.map(({ path }) =>
      untouched(status.root, path, brought.files.get(path) ?? null, brought.root),
    ),
  );
  return same.every(Boolean) && (await stillThere(git, head, changes, brought));
}
