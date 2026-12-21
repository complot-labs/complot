import type { DirectoryListing, FileEntry, FilesChanged } from '../../../../shared/files';
import type { FileChange } from '../../../../shared/git';

/**
 * The file tree of a thread's folder as plain data: what was listed, which
 * folders are open, the rows that show, and every move the keyboard makes
 * over them. Nothing here knows React or the host.
 *
 * A folder is named by its key: its path relative to the tree's root, with
 * forward slashes, in lower case (Windows does not tell `Src` from `src`).
 * The root's key is the empty string.
 */

// ------------------------------------------------------------------ paths

const SEPARATORS = /[\\/]+/;

const parts = (path: string): string[] => path.split(SEPARATORS).filter((part) => part !== '');

function separatorOf(path: string): string {
  return path.includes('\\') || /^[a-z]:/i.test(path) ? '\\' : '/';
}

/** Whether two paths name the same place, however they are written. */
export function samePath(a: string, b: string): boolean {
  return parts(a).join('/').toLowerCase() === parts(b).join('/').toLowerCase();
}

/**
 * `path` relative to `root`, with forward slashes: empty for the root itself,
 * null when it is outside.
 */
export function relativeOf(root: string, path: string): string | null {
  const base = parts(root);
  const full = parts(path);
  if (full.length < base.length) return null;
  for (let index = 0; index < base.length; index++) {
    if ((full[index] as string).toLowerCase() !== (base[index] as string).toLowerCase()) {
      return null;
    }
  }
  return full.slice(base.length).join('/');
}

/** The absolute path of something inside `root`, written the way the root is. */
export function absoluteOf(root: string, relative: string): string {
  const separator = separatorOf(root);
  const tail = parts(relative).join(separator);
  if (tail === '') return root;
  return /[\\/]$/.test(root) ? `${root}${tail}` : `${root}${separator}${tail}`;
}

/** The last name of a path. */
export function baseName(path: string): string {
  return parts(path).at(-1) ?? path;
}

export function keyOf(relative: string): string {
  return parts(relative).join('/').toLowerCase();
}

export function parentKey(key: string): string {
  const at = key.lastIndexOf('/');
  return at < 0 ? '' : key.slice(0, at);
}

/** `a/b/c` → `a`, `a/b`: the folders above something, the nearest last. */
export function ancestorKeys(key: string): string[] {
  const out: string[] = [];
  for (let at = key.indexOf('/'); at >= 0; at = key.indexOf('/', at + 1)) {
    out.push(key.slice(0, at));
  }
  return out;
}

const childKey = (folder: string, name: string): string =>
  folder === '' ? name.toLowerCase() : `${folder}/${name.toLowerCase()}`;

const isUnder = (key: string, folder: string): boolean =>
  folder === '' || key === folder || key.startsWith(`${folder}/`);

/** The child of `folder` that `key` is, or is under. Null when it is not under it. */
function directChild(folder: string, key: string): string | null {
  if (key === folder || !isUnder(key, folder)) return null;
  const rest = folder === '' ? key : key.slice(folder.length + 1);
  const at = rest.indexOf('/');
  const name = at < 0 ? rest : rest.slice(0, at);
  return folder === '' ? name : `${folder}/${name}`;
}

const depthOf = (key: string): number => (key === '' ? 0 : key.split('/').length);

// ------------------------------------------------------------------- tree

/** One folder as the host listed it. */
export interface Folder {
  /** Absolute, as the host names it. */
  readonly path: string;
  /** Folders first, then files, each by name. */
  readonly entries: readonly FileEntry[];
  /** The folder holds more than one listing returns. */
  readonly truncated: boolean;
  /** Why the last listing failed; the entries are then empty. */
  readonly error: string | null;
}

export interface Tree {
  /** The folder the tree shows, absolute. */
  readonly root: string;
  /** The listings that arrived, by folder key. */
  readonly folders: ReadonlyMap<string, Folder>;
  /** The folders whose children show. The root is always open. */
  readonly open: ReadonlySet<string>;
  /** Heavy folders seen in a listing (`node_modules`…): only the person opens those. */
  readonly heavy: ReadonlySet<string>;
}

export function emptyTree(root: string, open: Iterable<string> = []): Tree {
  return { root, folders: new Map(), open: new Set(open), heavy: new Set() };
}

/** A heavy folder, or something inside one. */
export function isHeavy(tree: Tree, key: string): boolean {
  if (tree.heavy.has(key)) return true;
  return ancestorKeys(key).some((above) => tree.heavy.has(above));
}

/** The folder's children are on show: it and every folder above it are open. */
export function isShowing(tree: Tree, key: string): boolean {
  if (key === '') return true;
  if (!tree.open.has(key)) return false;
  return ancestorKeys(key).every((above) => tree.open.has(above));
}

/** The entry a key names, when the folder that holds it was listed. */
export function entryOf(tree: Tree, key: string): FileEntry | null {
  if (key === '') return null;
  const parent = parentKey(key);
  const name = parent === '' ? key : key.slice(parent.length + 1);
  const folder = tree.folders.get(parent);
  return folder?.entries.find((entry) => entry.name.toLowerCase() === name) ?? null;
}

/** The key of an entry listed in a folder. */
export function keyIn(folder: string, entry: Pick<FileEntry, 'name'>): string {
  return childKey(folder, entry.name);
}

/**
 * Takes a listing in. What was known under a folder that is no longer in it
 * goes with it. A heavy folder met for the first time is closed, whatever was
 * remembered: nothing but the person's own press opens one. The repository's
 * own `.git` folder is never listed: it is the tool's, not the project's.
 */
export function withListing(
  tree: Tree,
  key: string,
  listing: Pick<DirectoryListing, 'path' | 'entries' | 'truncated'>,
): Tree {
  const first = !tree.folders.has(key);
  const folders = new Map(tree.folders);
  const open = new Set(tree.open);
  const heavy = new Set(tree.heavy);
  const present = new Set<string>();
  // Git's own folder, or in a worktree the file that points to it: never the person's files.
  const entries = listing.entries.filter((entry) => entry.name !== '.git');
  for (const entry of entries) {
    if (entry.kind !== 'dir') continue;
    const child = childKey(key, entry.name);
    present.add(child);
    if (entry.heavy) {
      heavy.add(child);
      if (first) open.delete(child);
    } else {
      heavy.delete(child);
    }
  }
  const gone = (other: string): boolean => {
    const child = directChild(key, other);
    return child !== null && !present.has(child);
  };
  for (const other of tree.folders.keys()) if (gone(other)) folders.delete(other);
  for (const other of tree.open) if (gone(other)) open.delete(other);
  for (const other of tree.heavy) if (gone(other)) heavy.delete(other);
  folders.set(key, {
    path: listing.path,
    entries,
    truncated: listing.truncated,
    error: null,
  });
  return { ...tree, folders, open, heavy };
}

/** A listing failed: the folder says why, and what was listed under it is dropped. */
export function withError(tree: Tree, key: string, path: string, message: string): Tree {
  const folders = new Map(tree.folders);
  for (const other of tree.folders.keys()) {
    if (other !== key && isUnder(other, key)) folders.delete(other);
  }
  folders.set(key, { path, entries: [], truncated: false, error: message });
  return { ...tree, folders };
}

/** Drops listings, so those folders are asked for again when they next show. */
export function withoutListings(tree: Tree, keys: readonly string[]): Tree {
  const known = keys.filter((key) => key !== '' && tree.folders.has(key));
  if (known.length === 0) return tree;
  const folders = new Map(tree.folders);
  for (const key of known) folders.delete(key);
  return { ...tree, folders };
}

export function opened(tree: Tree, key: string): Tree {
  if (key === '' || tree.open.has(key)) return tree;
  return { ...tree, open: new Set(tree.open).add(key) };
}

/** Closes a folder. What was open inside it is remembered for when it opens again. */
export function closed(tree: Tree, key: string): Tree {
  if (!tree.open.has(key)) return tree;
  const open = new Set(tree.open);
  open.delete(key);
  return { ...tree, open };
}

export function closedAll(tree: Tree): Tree {
  return tree.open.size === 0 ? tree : { ...tree, open: new Set() };
}

/**
 * After a rename: what was open under the old name is open under the new one.
 * Listings under the old name are dropped; they hold the old paths.
 */
export function moved(tree: Tree, from: string, to: string): Tree {
  if (from === to || from === '') return tree;
  const swap = (key: string): string => `${to}${key.slice(from.length)}`;
  const open = new Set<string>();
  for (const key of tree.open) open.add(isUnder(key, from) ? swap(key) : key);
  const heavy = new Set<string>();
  for (const key of tree.heavy) heavy.add(isUnder(key, from) ? swap(key) : key);
  const folders = new Map<string, Folder>();
  for (const [key, folder] of tree.folders) if (!isUnder(key, from)) folders.set(key, folder);
  return { ...tree, folders, open, heavy };
}

/** A folder to ask the host for. */
export interface Wanted {
  readonly key: string;
  readonly path: string;
}

/**
 * The open folders on show that have no listing yet. Loading is lazy: this is
 * all that is ever asked for, one level at a time.
 */
export function wanted(tree: Tree): Wanted[] {
  const root = tree.folders.get('');
  if (root === undefined) return [{ key: '', path: tree.root }];
  const out: Wanted[] = [];
  const walk = (key: string, folder: Folder): void => {
    for (const entry of folder.entries) {
      if (entry.kind !== 'dir') continue;
      const child = childKey(key, entry.name);
      if (!tree.open.has(child)) continue;
      const listed = tree.folders.get(child);
      if (listed === undefined) out.push({ key: child, path: entry.path });
      else walk(child, listed);
    }
  };
  walk('', root);
  return out;
}

/**
 * What a change on disk asks of the tree: the listed folders that hold a
 * changed path are listed again when they are on show, and forgotten when
 * they are not (they are asked for again when they next show). Heavy folders
 * are left alone. `overflow` means every listed folder.
 */
export function affected(
  tree: Tree,
  change: Pick<FilesChanged, 'paths' | 'overflow'>,
): { readonly reload: Wanted[]; readonly forget: string[] } {
  const touched = new Set<string>();
  if (change.overflow) {
    for (const key of tree.folders.keys()) touched.add(key);
  } else {
    for (const path of change.paths) {
      const key = keyOf(path);
      if (key !== '') touched.add(parentKey(key));
    }
  }
  const reload: Wanted[] = [];
  const forget: string[] = [];
  for (const key of touched) {
    const folder = tree.folders.get(key);
    if (folder === undefined || isHeavy(tree, key)) continue;
    if (isShowing(tree, key)) reload.push({ key, path: folder.path });
    else forget.push(key);
  }
  return { reload, forget };
}

/** Most open folders one tab remembers, and the most characters they may take as JSON. */
export const REMEMBER_LIMIT = 200;
const REMEMBER_CHARACTERS = 6000;

/** The open folders worth remembering: the shallow ones first, never a heavy one. */
export function openToRemember(tree: Tree): string[] {
  const keys = [...tree.open]
    .filter((key) => !isHeavy(tree, key))
    .sort((a, b) => depthOf(a) - depthOf(b) || (a < b ? -1 : a > b ? 1 : 0));
  const out: string[] = [];
  let size = 2;
  for (const key of keys) {
    size += JSON.stringify(key).length + 1;
    if (out.length >= REMEMBER_LIMIT || size > REMEMBER_CHARACTERS) break;
    out.push(key);
  }
  return out;
}

/** Reads what a tab remembered; anything that is not a list of paths is nothing. */
export function rememberedOpen(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === 'string' && item.length < 1000)
    .map(keyOf)
    .filter((key) => key !== '')
    .slice(0, REMEMBER_LIMIT);
}

/**
 * One step of showing a path in the tree: opens the folders above it as far
 * as they are listed. `done` when the path is on show, missing, or behind a
 * heavy folder that is closed (a reveal never opens one); `select` is then
 * the nearest row that exists. With `open`, a path that is a folder is opened
 * too, so what it holds is on show under it.
 */
export function revealStep(
  tree: Tree,
  key: string,
  open = false,
): { readonly tree: Tree; readonly select: string | null; readonly done: boolean } {
  let next = tree;
  let nearest: string | null = null;
  for (const step of [...ancestorKeys(key), key]) {
    const parent = parentKey(step);
    if (!next.folders.has(parent)) return { tree: next, select: nearest, done: false };
    const entry = entryOf(next, step);
    if (entry === null) return { tree: next, select: nearest, done: true };
    nearest = step;
    if (entry.kind !== 'dir') return { tree: next, select: step, done: true };
    if (entry.heavy && !next.open.has(step)) return { tree: next, select: step, done: true };
    if (step === key) return { tree: open ? opened(next, step) : next, select: step, done: true };
    next = opened(next, step);
  }
  return { tree: next, select: nearest, done: true };
}

// ------------------------------------------------------------------- rows

/** A new file or folder being named, shown as the first row inside `folder`. */
export interface Draft {
  readonly folder: string;
  readonly kind: 'file' | 'dir';
}

export interface EntryRow {
  readonly type: 'entry';
  readonly key: string;
  readonly entry: FileEntry;
  readonly depth: number;
  readonly folder: boolean;
  readonly open: boolean;
  /** Open, and its listing is on its way. */
  readonly loading: boolean;
  /** The key of the folder that holds it. */
  readonly parent: string;
}

export interface NoteRow {
  readonly type: 'note';
  readonly key: string;
  readonly depth: number;
  /** `refused`: why the name typed in the field right above it was not taken. */
  readonly note: 'truncated' | 'empty' | 'error' | 'refused';
  /** The folder the note is about. */
  readonly folder: string;
  readonly message: string | null;
}

export interface DraftRow {
  readonly type: 'draft';
  readonly key: string;
  readonly depth: number;
  readonly folder: string;
  readonly kind: 'file' | 'dir';
}

export type Row = EntryRow | NoteRow | DraftRow;

/** Every row on show, top to bottom. The root itself is not a row. */
export function rowsOf(tree: Tree, draft: Draft | null = null): Row[] {
  const rows: Row[] = [];
  const walk = (key: string, depth: number): void => {
    const drafting = draft !== null && draft.folder === key;
    if (drafting) {
      rows.push({ type: 'draft', key: `${key}\ndraft`, depth, folder: key, kind: draft.kind });
    }
    const folder = tree.folders.get(key);
    if (folder === undefined) return;
    if (folder.error !== null) {
      if (key !== '') {
        rows.push({
          type: 'note',
          key: `${key}\nerror`,
          depth,
          note: 'error',
          folder: key,
          message: folder.error,
        });
      }
      return;
    }
    for (const entry of folder.entries) {
      const child = childKey(key, entry.name);
      const isFolder = entry.kind === 'dir';
      const open = isFolder && tree.open.has(child);
      rows.push({
        type: 'entry',
        key: child,
        entry,
        depth,
        folder: isFolder,
        open,
        loading: open && !tree.folders.has(child),
        parent: key,
      });
      if (open) walk(child, depth + 1);
    }
    if (folder.entries.length === 0 && key !== '' && !drafting) {
      rows.push({
        type: 'note',
        key: `${key}\nempty`,
        depth,
        note: 'empty',
        folder: key,
        message: null,
      });
    }
    if (folder.truncated) {
      rows.push({
        type: 'note',
        key: `${key}\ntruncated`,
        depth,
        note: 'truncated',
        folder: key,
        message: null,
      });
    }
  };
  walk('', 0);
  return rows;
}

/** A name that was not taken: the row whose field it was typed in, and why. */
export interface Refusal {
  /** The draft row's key, or the key of the entry being renamed. */
  readonly key: string;
  readonly message: string;
}

/**
 * The rows with the reason a name was refused standing right under its field,
 * a row of its own at the field's depth: the list keeps one height per row.
 */
export function withRefusal(rows: Row[], refusal: Refusal | null): Row[] {
  if (refusal === null) return rows;
  const at = rows.findIndex(
    (row) => row.key === refusal.key && (row.type === 'draft' || row.type === 'entry'),
  );
  const field = rows[at];
  if (field === undefined || field.type === 'note') return rows;
  const note: NoteRow = {
    type: 'note',
    key: `${field.key}\nrefused`,
    depth: field.depth,
    note: 'refused',
    folder: field.type === 'draft' ? field.folder : field.parent,
    message: refusal.message,
  };
  return [...rows.slice(0, at + 1), note, ...rows.slice(at + 1)];
}

export function indexOfKey(rows: readonly Row[], key: string | null): number {
  if (key === null) return -1;
  return rows.findIndex((row) => row.type === 'entry' && row.key === key);
}

/**
 * The entry row `delta` rows of entries away, stopping at the ends. From
 * nowhere, down lands on the first entry and up on the last.
 */
export function stepFrom(rows: readonly Row[], from: number, delta: number): number {
  const direction = delta < 0 ? -1 : 1;
  let at = from < 0 ? (direction > 0 ? -1 : rows.length) : from;
  let last = from;
  for (let left = Math.abs(delta); left > 0; left--) {
    let next = at + direction;
    while (next >= 0 && next < rows.length && rows[next]?.type !== 'entry') next += direction;
    if (next < 0 || next >= rows.length) break;
    at = next;
    last = next;
  }
  return last;
}

export function edgeOf(rows: readonly Row[], edge: 'first' | 'last'): number {
  return edge === 'first' ? stepFrom(rows, -1, 1) : stepFrom(rows, -1, -1);
}

/** What a sideways arrow does on a row. */
export type Sideways =
  | { readonly type: 'select'; readonly key: string }
  | { readonly type: 'open'; readonly key: string }
  | { readonly type: 'close'; readonly key: string }
  | null;

/** Left: an open folder closes; anything else goes to the folder that holds it. */
export function leftOf(rows: readonly Row[], from: number): Sideways {
  const row = rows[from];
  if (row === undefined || row.type !== 'entry') return null;
  if (row.folder && row.open) return { type: 'close', key: row.key };
  return row.parent === '' ? null : { type: 'select', key: row.parent };
}

/**
 * Right: a closed folder opens; an open one gives its first entry. An open
 * folder with nothing to give opens again, which asks for its listing anew.
 */
export function rightOf(rows: readonly Row[], from: number): Sideways {
  const row = rows[from];
  if (row === undefined || row.type !== 'entry' || !row.folder) return null;
  if (!row.open) return { type: 'open', key: row.key };
  for (let at = from + 1; at < rows.length; at++) {
    const next = rows[at] as Row;
    if (next.depth <= row.depth) break;
    if (next.type === 'entry') return { type: 'select', key: next.key };
    if (next.type === 'note' && next.note === 'error') return { type: 'open', key: row.key };
  }
  return null;
}

/**
 * Typing a name: the next row on show whose name starts with what was typed.
 * One letter, typed again and again, walks through the names that start with
 * it; more letters narrow down from the row we are on. -1 when none does.
 */
export function typeAhead(rows: readonly Row[], from: number, typed: string): number {
  const needle = typed.toLowerCase();
  if (needle === '' || rows.length === 0) return -1;
  const first = needle.charAt(0);
  const walking = [...needle].every((letter) => letter === first);
  const probe = walking ? first : needle;
  const start = walking ? from + 1 : Math.max(from, 0);
  for (let step = 0; step < rows.length; step++) {
    const index = (start + step) % rows.length;
    const row = rows[index];
    if (row?.type === 'entry' && row.entry.name.toLowerCase().startsWith(probe)) return index;
  }
  return -1;
}

// ------------------------------------------------------------------ names

export type NameProblem = 'empty' | 'characters' | 'reserved' | 'exists';

const FORBIDDEN = '\\/:*?"<>|';

/**
 * Why a name cannot be given to a file or folder among `siblings`, or null.
 * `current` is the name it has now (a rename may change only its case).
 */
export function nameProblem(
  name: string,
  siblings: readonly Pick<FileEntry, 'name'>[],
  current: string | null = null,
): NameProblem | null {
  if (name.trim() === '') return 'empty';
  if ([...name].some((letter) => FORBIDDEN.includes(letter) || letter.charCodeAt(0) < 32)) {
    return 'characters';
  }
  // Windows drops dots and spaces at the end of a name, and a name cannot start with a space.
  if (name === '.' || name === '..' || /[. ]$/.test(name) || name.startsWith(' ')) {
    return 'reserved';
  }
  const lower = name.toLowerCase();
  if (lower !== current?.toLowerCase() && siblings.some((it) => it.name.toLowerCase() === lower)) {
    return 'exists';
  }
  return null;
}

/** Where the extension of a name starts: a rename selects what comes before. */
export function stemEnd(name: string): number {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? dot : name.length;
}

/** A path inside a folder, written the way the folder's path is. */
export function joinPath(folder: string, name: string): string {
  return absoluteOf(folder, name);
}

// ------------------------------------------------------------------ marks

/** What git says of a file, as the tree shows it. */
export type Mark = 'modified' | 'added' | 'untracked' | 'deleted' | 'renamed' | 'conflicted';

export interface Marks {
  /** By file key. */
  readonly files: ReadonlyMap<string, Mark>;
  /** The folders that hold a change, at any depth. */
  readonly folders: ReadonlySet<string>;
}

export const NO_MARKS: Marks = { files: new Map(), folders: new Set() };

/** The letters the Changes tab writes: a new file is "A" tracked or not, a conflict is "!". */
export const MARK_LETTERS: Readonly<Record<Mark, string>> = {
  modified: 'M',
  added: 'A',
  untracked: 'A',
  deleted: 'D',
  renamed: 'R',
  conflicted: '!',
};

/** One sign for a file: the strongest thing that is true of it. */
export function markOf(change: Pick<FileChange, 'staged' | 'unstaged'>): Mark {
  const { staged, unstaged } = change;
  if (staged === 'conflicted' || unstaged === 'conflicted') return 'conflicted';
  if (unstaged === 'deleted' || (staged === 'deleted' && unstaged === null)) return 'deleted';
  if (unstaged === 'untracked') return 'untracked';
  if (staged === 'added' || staged === 'copied') return 'added';
  if (staged === 'renamed' || unstaged === 'renamed') return 'renamed';
  return 'modified';
}

/**
 * The marks of a tree from a status of its repository. The status names files
 * from the repository's root, which may be above the tree's; changes outside
 * the tree are left out. Every folder above a changed file is marked.
 */
export function marksOf(
  treeRoot: string,
  status: { readonly root: string; readonly files: readonly FileChange[] } | null,
): Marks {
  if (status === null || status.files.length === 0) return NO_MARKS;
  const files = new Map<string, Mark>();
  const folders = new Set<string>();
  for (const change of status.files) {
    const relative = relativeOf(treeRoot, absoluteOf(status.root, change.path));
    if (relative === null || relative === '') continue;
    const key = keyOf(relative);
    files.set(key, markOf(change));
    for (const above of ancestorKeys(key)) folders.add(above);
  }
  return files.size === 0 ? NO_MARKS : { files, folders };
}

/** Whether two sets of marks show the same thing. */
export function sameMarks(a: Marks, b: Marks): boolean {
  if (a === b) return true;
  if (a.files.size !== b.files.size || a.folders.size !== b.folders.size) return false;
  for (const [key, mark] of a.files) if (b.files.get(key) !== mark) return false;
  for (const key of a.folders) if (!b.folders.has(key)) return false;
  return true;
}
