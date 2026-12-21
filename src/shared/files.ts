import { text } from './setting';

/**
 * The files domain: safe access to the folders the person opened. Every path
 * that comes from the renderer is resolved and must stay inside a registered
 * root (a project folder, a worktree, an agent's workspace); anything else is
 * refused with `files.outside_root`.
 */

/** Opening a file with one of these extensions with its default app would run it. */
export const RUNNABLE_EXTENSIONS: ReadonlySet<string> = new Set([
  '.exe',
  '.com',
  '.bat',
  '.cmd',
  '.ps1',
  '.psm1',
  '.vbs',
  '.vbe',
  '.js',
  '.jse',
  '.wsf',
  '.wsh',
  '.msi',
  '.msp',
  '.scr',
  '.pif',
  '.lnk',
  '.url',
  '.hta',
  '.cpl',
  '.jar',
  '.reg',
  '.appref-ms',
]);

/** Whether a path names a program or script (Windows ignores trailing dots and spaces). */
export function isRunnablePath(path: string): boolean {
  const name = path.slice(Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/')) + 1);
  const trimmed = name.replace(/[. ]+$/, '');
  const dot = trimmed.lastIndexOf('.');
  return dot >= 0 && RUNNABLE_EXTENSIONS.has(trimmed.slice(dot).toLowerCase());
}

/**
 * Two plain words joined by one slash (`and/or`, `client/server`, `src/renderer`): in a sentence
 * they are words. They name a folder only where one of exactly that spelling is there, from the
 * folder the sentence was written in (`files.folders`), never by the case-blind look Windows gives.
 */
export function isWordPair(path: string): boolean {
  return /^\p{L}+\/\p{L}+$/u.test(path);
}

export const filesSettings = {
  /** Editor id from `files.editors`; empty = the first one found. */
  editor: text('', 200),
};

export type FileKind = 'file' | 'dir' | 'symlink' | 'other';

export interface FileEntry {
  readonly name: string;
  /** Absolute path. */
  readonly path: string;
  readonly kind: FileKind;
  /** Bytes; 0 for folders. */
  readonly size: number;
  /** Last modification, ms since the epoch. */
  readonly mtime: number;
  /** Ignored by the repository's ignore rules: show it dimmed. */
  readonly ignored: boolean;
  /** A heavy folder (`node_modules`, `.git`…) that is never walked eagerly. */
  readonly heavy: boolean;
}

export interface DirectoryListing {
  readonly path: string;
  /** Folders first, then files, each by name. */
  readonly entries: readonly FileEntry[];
  /** Whether the folder is inside a git repository (ignore flags are real). */
  readonly repository: boolean;
  /** The folder holds more entries than one listing returns. */
  readonly truncated: boolean;
}

export interface SearchResult {
  /** Path relative to the root, with forward slashes. */
  readonly path: string;
  readonly score: number;
  /** Indexes into `path` of the matched characters, for highlighting. */
  readonly matches: readonly number[];
}

export type FileEncoding = 'utf8' | 'utf8bom' | 'utf16le' | 'utf16be' | 'windows1252';

export type ReadResult =
  | {
      readonly kind: 'text';
      readonly text: string;
      readonly encoding: FileEncoding;
      /** Line ending found first in the file. */
      readonly eol: '\n' | '\r\n';
      readonly size: number;
      readonly mtime: number;
    }
  | { readonly kind: 'binary'; readonly size: number; readonly mtime: number }
  /** Larger than the cap: ask again with `force` to load it anyway. */
  | { readonly kind: 'tooLarge'; readonly size: number; readonly limit: number };

export interface EditorInfo {
  readonly id: string;
  /** The editor's own name (never translated). */
  readonly label: string;
  readonly path: string;
}

export interface FilesChanged {
  readonly root: string;
  /** Changed paths relative to the root, forward slashes; empty with `overflow`. */
  readonly paths: readonly string[];
  /** Too many changes at once: reload everything under the root. */
  readonly overflow: boolean;
}

/** RPC contract of the files domain. */
export interface FilesDomain {
  methods: {
    roots: { params: undefined; result: readonly string[] };
    list: { params: { readonly path: string }; result: DirectoryListing };
    stat: { params: { readonly path: string }; result: FileEntry | null };
    /**
     * Resolves `path` (absolute, or relative to `base`) inside a root, with an
     * optional `:line:column` suffix. Null when it does not exist or is outside.
     */
    resolve: {
      params: { readonly base: string; readonly path: string };
      result: {
        readonly entry: FileEntry;
        readonly line: number | null;
        readonly column: number | null;
      } | null;
    };
    /** Fuzzy search of file paths under a root. A newer search with the same `token` cancels this one. */
    search: {
      params: {
        readonly root: string;
        readonly query: string;
        readonly limit?: number;
        readonly token?: string;
      };
      result: {
        readonly results: readonly SearchResult[];
        readonly truncated: boolean;
        readonly cancelled: boolean;
      };
    };
    cancelSearch: { params: { readonly token: string }; result: void };
    read: { params: { readonly path: string; readonly force?: boolean }; result: ReadResult };
    readImage: {
      params: { readonly path: string };
      result: { readonly dataUrl: string; readonly mime: string; readonly size: number };
    };
    /** Atomic write. Fails with `files.changed_on_disk` when `expectedMtime` no longer matches. */
    write: {
      params: {
        readonly path: string;
        readonly text: string;
        readonly encoding?: FileEncoding;
        readonly expectedMtime?: number;
      };
      result: FileEntry;
    };
    create: { params: { readonly path: string; readonly kind: 'file' | 'dir' }; result: FileEntry };
    rename: { params: { readonly from: string; readonly to: string }; result: FileEntry };
    /** Moves to the recycle bin. Nothing is ever deleted permanently. */
    trash: { params: { readonly path: string }; result: void };
    reveal: { params: { readonly path: string }; result: void };
    /**
     * Which of `paths` (absolute, or relative to `base`) are folders, in one call: for each, the
     * folder's absolute path or null. A name alone counts only as a folder right in `base`, and
     * two words joined by one slash (`isWordPair`) only as that folder of `base` spelled exactly
     * so. Unlike the rest, this looks outside the roots too, and says nothing but that.
     */
    folders: {
      params: { readonly base: string; readonly paths: readonly string[] };
      result: readonly (string | null)[];
    };
    /** Shows a folder (anywhere on this computer) in the system's file manager. */
    openFolder: { params: { readonly path: string }; result: void };
    openDefault: { params: { readonly path: string }; result: void };
    editors: {
      params: undefined;
      result: { readonly editors: readonly EditorInfo[]; readonly defaultId: string | null };
    };
    /** Opens in the chosen editor (`editor`, else the setting, else the first found) at a line and column. */
    open: {
      params: {
        readonly path: string;
        readonly line?: number;
        readonly column?: number;
        readonly editor?: string;
      };
      result: void;
    };
    /** Watches a root; renew before `ttlMs` runs out or it stops. Returns the watch id. */
    watch: {
      params: { readonly path: string; readonly id?: string };
      result: { readonly id: string; readonly ttlMs: number };
    };
    unwatch: { params: { readonly id: string }; result: void };
  };
  events: {
    changed: FilesChanged;
  };
}
