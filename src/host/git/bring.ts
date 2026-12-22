import { copyFile, lstat, mkdir, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { type FileMark, markOf } from './brought';
import type { GitRunner } from './runner';

/**
 * What a thread's copy of a project needs from the project folder and git does
 * not give it: the environment files git ignores, and the work that is not
 * committed yet. Both only read the project folder: nothing is stashed, reset,
 * staged or committed there, and its index is not written (no optional locks).
 * Nothing here reads a file's content: files are copied whole, by path.
 */

// ------------------------------------------------------ environment files

/** An environment file by its name: `.env`, `.env.local`, `.env.production.local`. */
const ENV_NAME = /^\.env(\.[^/]+)?$/i;
const ENV_MAX_FILES = 50;
const ENV_MAX_BYTES = 1024 * 1024;

/** Whether a path, as git writes it, names an environment file. */
export function isEnvironmentFile(path: string): boolean {
  return ENV_NAME.test(path.split('/').at(-1) ?? '');
}

/**
 * Copies the environment files git ignores from the project into a new copy,
 * so an app starts there as it does in the folder. Only ignored files: one
 * that is tracked came with the checkout, one that is new and not ignored
 * comes with the uncommitted work. A folder git ignores whole
 * (`node_modules`) is one entry here and is never walked. Returns the paths
 * copied, never anything of what the files hold.
 */
export async function copyEnvironmentFiles(
  git: GitRunner,
  fromRoot: string,
  toRoot: string,
  listed: Promise<string[]> = listEnvironmentFiles(git, fromRoot),
): Promise<string[]> {
  const copied: string[] = [];
  for (const path of await listed) {
    if (copied.length >= ENV_MAX_FILES) break;
    if (await copyInto(fromRoot, toRoot, path, ENV_MAX_BYTES, false)) copied.push(path);
  }
  return copied;
}

/**
 * The environment files git ignores in a folder, by path. Asked of the folder
 * alone, so it can be read while the copy is still being made.
 */
export async function listEnvironmentFiles(git: GitRunner, fromRoot: string): Promise<string[]> {
  const ignored = await git.nulFields(
    fromRoot,
    ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z'],
    { noOptionalLocks: true },
  );
  return ignored.filter((path) => !path.endsWith('/') && isEnvironmentFile(path) && safePath(path));
}

// ------------------------------------------------------- uncommitted work

export interface BroughtChanges {
  /** Files written into the copy: changed, added or new in the folder. */
  readonly copied: number;
  /** Files taken out of the copy: deleted in the folder. */
  readonly removed: number;
  /** Changed files that stayed behind: past the limits, or not plain files. */
  readonly left: number;
}

const BRING_MAX_FILES = 2000;
const BRING_MAX_BYTES = 256 * 1024 * 1024;

/** A path git reported, kept inside the copy: relative, no `..`, never git's own folder. */
function safePath(path: string): boolean {
  if (path === '' || path.startsWith('/') || /^[A-Za-z]:/.test(path)) return false;
  const parts = path.split('/');
  return !parts.some((part) => part === '..' || part === '' || part.toLowerCase() === '.git');
}

async function copyInto(
  fromRoot: string,
  toRoot: string,
  path: string,
  maxBytes: number,
  overwrite: boolean,
): Promise<number | false> {
  const source = join(fromRoot, path);
  const target = join(toRoot, path);
  try {
    const info = await lstat(source);
    if (!info.isFile() || info.size > maxBytes) return false;
    if (!overwrite) {
      const there = await lstat(target).catch(() => null);
      if (there !== null) return false;
    }
    await mkdir(dirname(target), { recursive: true });
    await copyFile(source, target);
    return info.size === 0 ? 1 : info.size;
  } catch {
    // A file that cannot be read is left out; the rest still come.
    return false;
  }
}

/** What `git status --porcelain=v2 --branch -z --no-renames` says of a folder. */
export interface FolderChanges {
  /** The commit checked out; null before the first one. */
  readonly head: string | null;
  /** The branch checked out; null when detached. */
  readonly branch: string | null;
  /** Every path that differs from that commit, new files that are not ignored included. */
  readonly paths: readonly string[];
}

/** Reads the fields of `git status --porcelain=v2 --branch -z --no-renames`. */
export function readChanges(fields: readonly string[]): FolderChanges {
  let head: string | null = null;
  let branch: string | null = null;
  const paths: string[] = [];
  /** The rest of a line after its first `count` words: a path may hold spaces. */
  const after = (field: string, count: number): string | null => {
    let at = 0;
    for (let word = 0; word < count; word++) {
      at = field.indexOf(' ', at) + 1;
      if (at === 0) return null;
    }
    return field.slice(at);
  };
  for (const field of fields) {
    if (field.startsWith('# ')) {
      const oid = /^# branch\.oid ([0-9a-f]{40,64})$/.exec(field)?.[1];
      if (oid !== undefined) head = oid;
      const name = /^# branch\.head (.+)$/.exec(field)?.[1];
      if (name !== undefined && name !== '(detached)') branch = name;
      continue;
    }
    // `1 XY sub mH mI mW hH hI path`, `u XY sub m1 m2 m3 mW h1 h2 h3 path`, `? path`.
    const path =
      field[0] === '1'
        ? after(field, 8)
        : field[0] === 'u'
          ? after(field, 10)
          : field[0] === '?'
            ? after(field, 1)
            : null;
    if (path !== null && path !== '') paths.push(path);
  }
  return { head, branch, paths };
}

/**
 * What a folder shows now, in one call of git: its commit, its branch and
 * every path that differs from the commit. Only reads: no optional locks.
 */
export async function readFolder(
  git: GitRunner,
  root: string,
  signal?: AbortSignal,
): Promise<FolderChanges> {
  const fields = await git.nulFields(
    root,
    [
      'status',
      '--porcelain=v2',
      '--branch',
      '-z',
      '--no-renames',
      '--untracked-files=all',
      '--ignore-submodules=all',
    ],
    { noOptionalLocks: true, ...(signal === undefined ? {} : { signal }) },
  );
  return readChanges(fields);
}

/**
 * Brings the project folder's uncommitted work into a copy cut at the
 * folder's commit: every path git said differs from that commit ends up in
 * the copy as it is in the folder (a file there is copied whole, a file gone
 * there is removed), and new files that are not ignored come too. The copy
 * then shows them as its own uncommitted changes. The caller checks the two
 * are at one commit: on another, these files would overwrite that commit's.
 * No call of git. `files`: each path brought, as it stood then (`brought.ts`).
 */
export async function bringPaths(
  fromRoot: string,
  toRoot: string,
  paths: readonly string[],
  signal?: AbortSignal,
): Promise<BroughtChanges & { readonly files: ReadonlyMap<string, FileMark | null> }> {
  const files = new Map<string, FileMark | null>();
  let copied = 0;
  let removed = 0;
  let left = 0;
  let bytes = 0;
  for (const path of paths) {
    if (signal?.aborted === true) break;
    if (!safePath(path)) {
      left++;
      continue;
    }
    const there = await lstat(join(fromRoot, path)).catch(() => null);
    if (there === null) {
      // Deleted in the folder: gone from the copy too.
      await rm(join(toRoot, path), { force: true }).catch(() => undefined);
      files.set(path, null);
      removed++;
      continue;
    }
    if (copied >= BRING_MAX_FILES || bytes >= BRING_MAX_BYTES) {
      left++;
      continue;
    }
    const size = await copyInto(fromRoot, toRoot, path, BRING_MAX_BYTES - bytes, true);
    if (size === false) {
      left++;
      continue;
    }
    bytes += size;
    copied++;
    // As it stands now, before anyone works in the copy: how it is told later that nobody did.
    const mark = await markOf(join(toRoot, path));
    if (mark !== null) files.set(path, mark);
  }
  return { copied, removed, left, files };
}
