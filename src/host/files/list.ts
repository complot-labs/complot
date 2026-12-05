import type { Dirent, Stats } from 'node:fs';
import { lstat, readdir } from 'node:fs/promises';
import { win32 } from 'node:path';
import type { DirectoryListing, FileEntry, FileKind } from '../../shared/files';
import { findRepoRoot, ignoredNames } from './git';

/** Folders that are never walked eagerly (search, watching); a listing still shows them. */
export const HEAVY_FOLDERS: ReadonlySet<string> = new Set([
  'node_modules',
  '.git',
  '.hg',
  '.svn',
  '.venv',
  'venv',
  '__pycache__',
  '.next',
  '.nuxt',
  '.turbo',
  '.parcel-cache',
  '.cache',
  'bower_components',
]);

/** Most entries one listing returns. */
export const MAX_ENTRIES = 5000;

export function kindOf(stats: Pick<Stats, 'isDirectory' | 'isFile' | 'isSymbolicLink'>): FileKind {
  if (stats.isSymbolicLink()) return 'symlink';
  if (stats.isDirectory()) return 'dir';
  if (stats.isFile()) return 'file';
  return 'other';
}

export function entryOf(path: string, stats: Stats, ignored: boolean): FileEntry {
  const name = win32.basename(path);
  const kind = kindOf(stats);
  return {
    name,
    path,
    kind,
    size: kind === 'file' ? stats.size : 0,
    mtime: Math.round(stats.mtimeMs),
    ignored,
    heavy: kind === 'dir' && HEAVY_FOLDERS.has(name.toLowerCase()),
  };
}

async function mapLimited<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index] as T);
    }
  });
  await Promise.all(workers);
  return results;
}

/** One level of a folder: folders first, then files, each by name. */
export async function listDirectory(dir: string): Promise<DirectoryListing> {
  const all: Dirent[] = await readdir(dir, { withFileTypes: true });
  const truncated = all.length > MAX_ENTRIES;
  const dirents = truncated ? all.slice(0, MAX_ENTRIES) : all;
  const repository = findRepoRoot(dir) !== null;
  const ignored = repository
    ? await ignoredNames(
        dir,
        dirents.map((entry) => ({ name: entry.name, dir: entry.isDirectory() })),
      )
    : new Set<string>();
  const entries = (
    await mapLimited(dirents, 32, async (dirent) => {
      const path = win32.join(dir, dirent.name);
      try {
        const stats = await lstat(path);
        const isIgnored = ignored.has(dirent.name) || dirent.name.toLowerCase() === '.git';
        return entryOf(path, stats, isIgnored);
      } catch {
        return null; // vanished or unreadable meanwhile
      }
    })
  ).filter((entry): entry is FileEntry => entry !== null);
  entries.sort((a, b) => {
    const aDir = a.kind === 'dir' ? 0 : 1;
    const bDir = b.kind === 'dir' ? 0 : 1;
    if (aDir !== bDir) return aDir - bDir;
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });
  });
  return { path: dir, entries, repository, truncated };
}
