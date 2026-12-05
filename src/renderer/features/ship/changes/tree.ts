import type { DiffFile } from '../../../../shared/git';

/**
 * The changed files as a folder tree, flattened to the rows the list shows.
 * A folder that holds only another folder is written on one row (`src/host`),
 * so the tree is never deeper than the changes are spread.
 */

export interface TreeRow {
  readonly kind: 'folder' | 'file';
  /** Folders: the folder's full path; files: the file's path. */
  readonly path: string;
  /** What the row shows: a file name, or the folder's (possibly joined) name. */
  readonly name: string;
  readonly depth: number;
  /** Files only. */
  readonly file: DiffFile | null;
  /** Folders only: whether its rows are shown. */
  readonly open: boolean;
  /** Folders: how many files they hold. */
  readonly count: number;
}

interface Folder {
  name: string;
  path: string;
  folders: Map<string, Folder>;
  files: DiffFile[];
  count: number;
}

function folder(name: string, path: string): Folder {
  return { name, path, folders: new Map(), files: [], count: 0 };
}

const byName = (a: string, b: string): number =>
  a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });

export function nameOf(path: string): string {
  const at = path.lastIndexOf('/');
  return at < 0 ? path : path.slice(at + 1);
}

/** Rows to show, in order. `collapsed` holds the paths of closed folders. */
export function treeRows(files: readonly DiffFile[], collapsed: ReadonlySet<string>): TreeRow[] {
  const root = folder('', '');
  for (const file of files) {
    const parts = file.path.split('/');
    parts.pop();
    let at = root;
    at.count++;
    let path = '';
    for (const part of parts) {
      path = path === '' ? part : `${path}/${part}`;
      let next = at.folders.get(part);
      if (next === undefined) {
        next = folder(part, path);
        at.folders.set(part, next);
      }
      next.count++;
      at = next;
    }
    at.files.push(file);
  }

  const rows: TreeRow[] = [];
  const walk = (node: Folder, depth: number): void => {
    const folders = [...node.folders.values()].sort((a, b) => byName(a.name, b.name));
    for (let child of folders) {
      // A chain of folders with nothing else in them reads as one.
      let name = child.name;
      while (child.files.length === 0 && child.folders.size === 1) {
        const only = child.folders.values().next().value as Folder;
        name = `${name}/${only.name}`;
        child = only;
      }
      const open = !collapsed.has(child.path);
      rows.push({
        kind: 'folder',
        path: child.path,
        name,
        depth,
        file: null,
        open,
        count: child.count,
      });
      if (open) walk(child, depth + 1);
    }
    for (const file of [...node.files].sort((a, b) => byName(nameOf(a.path), nameOf(b.path)))) {
      rows.push({
        kind: 'file',
        path: file.path,
        name: nameOf(file.path),
        depth,
        file,
        open: false,
        count: 1,
      });
    }
  };
  walk(root, 0);
  return rows;
}

/** The files in the order the tree lists them (closed folders included). */
export function treeOrder(files: readonly DiffFile[]): DiffFile[] {
  return treeRows(files, new Set())
    .map((row) => row.file)
    .filter((file): file is DiffFile => file !== null);
}

/** Files whose path contains every word typed. Case is ignored. */
export function filterFiles(files: readonly DiffFile[], query: string): DiffFile[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...files];
  return files.filter((file) => {
    const hay = `${file.path} ${file.oldPath ?? ''}`.toLowerCase();
    return words.every((word) => hay.includes(word));
  });
}
