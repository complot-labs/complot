import type { DirectoryListing, FileEntry } from '../../../../shared/files';
import type { ChangeKind, FileChange } from '../../../../shared/git';
import { entryOf, type Tree, withListing } from './tree';

/**
 * A folder tree that exists only in a test: every folder with the names in
 * it. A name that ends with `/` is a folder; `node_modules/` is a heavy one;
 * a name that starts with `~` is ignored by the repository.
 */
export type Disk = Readonly<Record<string, readonly string[]>>;

export const ROOT = 'C:\\repo';

export function entryIn(folder: string, raw: string): FileEntry {
  const dir = raw.endsWith('/');
  const ignored = raw.startsWith('~');
  const name = raw.replace(/^~/, '').replace(/\/$/, '');
  return {
    name,
    path: `${folder}\\${name}`,
    kind: dir ? 'dir' : 'file',
    size: 0,
    mtime: 0,
    ignored,
    heavy: dir && name === 'node_modules',
  };
}

/** The listing the host would give: folders first, then files, each by name. */
export function listingOf(disk: Disk, path: string): DirectoryListing {
  const names = disk[path];
  if (names === undefined) throw new Error('The folder does not exist');
  const entries = names.map((name) => entryIn(path, name));
  entries.sort(
    (a, b) =>
      Number(b.kind === 'dir') - Number(a.kind === 'dir') ||
      a.name.toLowerCase().localeCompare(b.name.toLowerCase()),
  );
  return { path, entries, repository: true, truncated: false };
}

/** Takes the listing of a folder of the disk into a tree. */
export function listed(tree: Tree, disk: Disk, key: string): Tree {
  const path = key === '' ? tree.root : (entryOf(tree, key)?.path ?? '');
  return withListing(tree, key, listingOf(disk, path));
}

export function changeOf(
  path: string,
  unstaged: ChangeKind | null,
  staged: ChangeKind | null = null,
): FileChange {
  return {
    path,
    oldPath: null,
    staged,
    unstaged,
    stagedLines: null,
    unstagedLines: null,
    binary: false,
  };
}
