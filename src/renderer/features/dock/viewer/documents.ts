import { useSyncExternalStore } from 'react';
import type { FileEncoding, FileEntry, ReadResult } from '../../../../shared/files';
import { host } from '../../../lib/host';
import { pathKey } from './paths';

/**
 * The files open in viewer tabs: what the disk holds and what the person
 * typed over it. A tab's body is not mounted while another tab is in front,
 * so unsaved edits live here, one document per file, whatever tab shows it.
 *
 * The rules, in one place:
 * - a clean document follows the disk without asking;
 * - a document with unsaved edits never loses them without the person saying so:
 *   when the disk moves on, the document says it (`conflict`) and waits;
 * - a save is refused by the host when the disk moved on since the text was
 *   read, and that raises the same question.
 */

export interface DocumentError {
  /** The host's code (`files.not_found`, `files.denied`…), or `unknown`. */
  readonly code: string;
  readonly message: string;
}

export interface FileDocument {
  readonly path: string;
  readonly phase: 'loading' | 'text' | 'binary' | 'tooLarge' | 'error';
  /** What the disk holds, with `\n` line breaks. */
  readonly text: string;
  /** What the person typed over it; null while nothing is unsaved. */
  readonly draft: string | null;
  readonly encoding: FileEncoding;
  /** The line break the file uses; a save writes it back. */
  readonly eol: '\n' | '\r\n';
  /** Bytes on disk. */
  readonly size: number;
  /** The modification time `text` belongs to; null when the file is not on disk. */
  readonly mtime: number | null;
  /** `tooLarge`: the size from which the host asks first. */
  readonly limit: number;
  readonly error: DocumentError | null;
  /** The disk changed, or the file was deleted, while there are unsaved edits. */
  readonly conflict: 'changed' | 'deleted' | null;
  readonly saving: boolean;
  /** Grows each time `text` is replaced by what the disk holds. */
  readonly revision: number;
}

/** What the store needs from the disk. Injected, so its rules are tested without a host. */
export interface DocumentIo {
  read(path: string, force: boolean): Promise<ReadResult>;
  write(params: {
    readonly path: string;
    readonly text: string;
    readonly encoding: FileEncoding;
    readonly expectedMtime?: number;
  }): Promise<FileEntry>;
  /** Null when the file does not exist. */
  stat(path: string): Promise<FileEntry | null>;
}

export type SaveOutcome =
  /** Written. */
  | { readonly type: 'saved' }
  /** Nothing to write, or a save is already on its way. */
  | { readonly type: 'idle' }
  /** The disk moved on: the person chooses first. */
  | { readonly type: 'conflict' }
  | { readonly type: 'failed'; readonly error: DocumentError };

export interface Documents {
  get(path: string): FileDocument | undefined;
  subscribe(listener: () => void): () => void;
  /** Every open document's path. */
  paths(): readonly string[];
  isDirty(path: string): boolean;
  /** Loads the file unless it is here already. */
  open(path: string): void;
  /** Reads it again from the disk. Unsaved edits are dropped: ask before calling it on a dirty document. */
  reload(path: string, options?: { readonly force?: boolean }): Promise<void>;
  /** What the person typed. Text equal to the disk's makes the document clean again. */
  edit(path: string, text: string): void;
  save(path: string): Promise<SaveOutcome>;
  /** The disk may have changed (a watcher said so, or the tab came back): look and apply the rules. */
  check(path: string): Promise<void>;
  /** The person's answer to a conflict: take the disk's version, or keep the edits and overwrite on save. */
  resolve(path: string, choice: 'reload' | 'keep'): Promise<void>;
  /** Drops the unsaved edits. Ask first. */
  discard(path: string): Promise<void>;
  /** Forgets the document. */
  drop(path: string): void;
  /** A viewer shows the document; the returned function says it stopped. Idle clean documents are let go. */
  retain(path: string): () => void;
}

export interface DocumentsOptions {
  /** Clean documents nobody shows that are kept, so coming back to a tab is instant. */
  readonly keepIdle?: number;
  /** …as long as their text together stays under this many characters. */
  readonly idleBudget?: number;
}

interface Meta {
  /** Bumped by every load, so a slow answer never overwrites a newer one. */
  token: number;
  /** The person asked for a file over the size limit. */
  forced: boolean;
  /** The disk's modification time when a conflict was seen. */
  diskMtime: number | null;
  viewers: number;
  /** When it was last shown, as a counter. */
  used: number;
}

function toLf(text: string): string {
  return text.includes('\r') ? text.replace(/\r\n?/g, '\n') : text;
}

function withEol(text: string, eol: '\n' | '\r\n'): string {
  return eol === '\r\n' ? text.replace(/\n/g, '\r\n') : text;
}

export function describeError(error: unknown): DocumentError {
  if (typeof error === 'object' && error !== null) {
    const { code, message } = error as { code?: unknown; message?: unknown };
    return {
      code: typeof code === 'string' ? code : 'unknown',
      message: typeof message === 'string' ? message : String(error),
    };
  }
  return { code: 'unknown', message: String(error) };
}

const sameTime = (a: number, b: number): boolean => Math.abs(a - b) <= 1;

export function createDocuments(io: DocumentIo, options: DocumentsOptions = {}): Documents {
  const keepIdle = options.keepIdle ?? 4;
  const idleBudget = options.idleBudget ?? 4_000_000;
  const entries = new Map<string, FileDocument>();
  const metas = new Map<string, Meta>();
  const listeners = new Set<() => void>();
  let clock = 0;

  const notify = (): void => {
    for (const listener of [...listeners]) listener();
  };

  const metaOf = (key: string): Meta => {
    let meta = metas.get(key);
    if (meta === undefined) {
      meta = { token: 0, forced: false, diskMtime: null, viewers: 0, used: ++clock };
      metas.set(key, meta);
    }
    return meta;
  };

  const put = (key: string, patch: Partial<FileDocument>): void => {
    const current = entries.get(key);
    if (current === undefined) return;
    entries.set(key, { ...current, ...patch });
    notify();
  };

  const blank = (path: string): FileDocument => ({
    path,
    phase: 'loading',
    text: '',
    draft: null,
    encoding: 'utf8',
    eol: '\n',
    size: 0,
    mtime: null,
    limit: 0,
    error: null,
    conflict: null,
    saving: false,
    revision: 0,
  });

  /** Reads the file. What is on screen stays until the answer is here, so a reload does not blink. */
  const load = async (key: string, path: string): Promise<void> => {
    const meta = metaOf(key);
    const token = ++meta.token;
    let result: ReadResult;
    try {
      result = await io.read(path, meta.forced);
    } catch (error) {
      if (meta.token !== token || !entries.has(key)) return;
      put(key, {
        phase: 'error',
        error: describeError(error),
        text: '',
        draft: null,
        conflict: null,
        mtime: null,
      });
      return;
    }
    const current = entries.get(key);
    if (meta.token !== token || current === undefined) return;
    meta.diskMtime = null;
    if (result.kind === 'tooLarge') {
      put(key, {
        phase: 'tooLarge',
        size: result.size,
        limit: result.limit,
        text: '',
        draft: null,
        error: null,
        conflict: null,
      });
      return;
    }
    if (result.kind === 'binary') {
      put(key, {
        phase: 'binary',
        size: result.size,
        mtime: result.mtime,
        text: '',
        draft: null,
        error: null,
        conflict: null,
      });
      return;
    }
    const text = toLf(result.text);
    put(key, {
      phase: 'text',
      text,
      draft: null,
      encoding: result.encoding,
      eol: result.eol,
      size: result.size,
      mtime: result.mtime,
      error: null,
      conflict: null,
      revision:
        current.phase === 'text' && current.text === text ? current.revision : current.revision + 1,
    });
  };

  /** Lets go of clean documents nobody shows, beyond the few kept for a quick return. */
  const trim = (): void => {
    const idle = [...entries.keys()]
      .filter((key) => metaOf(key).viewers === 0 && entries.get(key)?.draft === null)
      .sort((a, b) => metaOf(b).used - metaOf(a).used);
    let kept = 0;
    let size = 0;
    let dropped = false;
    for (const key of idle) {
      const length = entries.get(key)?.text.length ?? 0;
      if (kept < keepIdle && size + length <= idleBudget) {
        kept++;
        size += length;
        continue;
      }
      entries.delete(key);
      metas.delete(key);
      dropped = true;
    }
    if (dropped) notify();
  };

  const check = async (path: string): Promise<void> => {
    const key = pathKey(path);
    const before = entries.get(key);
    if (before === undefined || before.phase === 'loading' || before.saving) return;
    // Something that could not be read may be readable now.
    if (before.phase === 'error') return load(key, before.path);
    if (before.phase === 'tooLarge') return;
    let entry: FileEntry | null;
    try {
      entry = await io.stat(before.path);
    } catch {
      // It cannot be told: what is shown stays.
      return;
    }
    const doc = entries.get(key);
    if (doc === undefined || doc.phase === 'loading' || doc.saving) return;
    const meta = metaOf(key);
    if (entry === null || entry.kind === 'dir') {
      if (doc.draft !== null) {
        // The edits are all that is left of the file: they stay, and a save writes it again.
        if (doc.conflict !== 'deleted') put(key, { conflict: 'deleted', mtime: null });
        return;
      }
      meta.token++;
      put(key, {
        phase: 'error',
        error: { code: 'files.not_found', message: 'The file does not exist' },
        text: '',
        mtime: null,
        conflict: null,
      });
      return;
    }
    if (doc.mtime !== null && sameTime(entry.mtime, doc.mtime)) {
      if (doc.conflict !== null) put(key, { conflict: null });
      return;
    }
    if (doc.draft === null) return load(key, doc.path);
    if (
      doc.conflict === 'changed' &&
      meta.diskMtime !== null &&
      sameTime(meta.diskMtime, entry.mtime)
    )
      return;
    meta.diskMtime = entry.mtime;
    put(key, { conflict: 'changed' });
  };

  return {
    get: (path) => entries.get(pathKey(path)),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    paths: () => [...entries.values()].map((doc) => doc.path),
    isDirty: (path) => entries.get(pathKey(path))?.draft != null,

    open(path) {
      const key = pathKey(path);
      if (entries.has(key)) return;
      entries.set(key, blank(path));
      notify();
      void load(key, path);
    },

    async reload(path, reloadOptions = {}) {
      const key = pathKey(path);
      const doc = entries.get(key);
      if (doc === undefined) return;
      const meta = metaOf(key);
      if (reloadOptions.force === true) meta.forced = true;
      // Nothing to keep on screen: show that it is on its way.
      if (doc.phase !== 'text' && doc.phase !== 'binary')
        put(key, { phase: 'loading', error: null });
      await load(key, doc.path);
    },

    edit(path, text) {
      const key = pathKey(path);
      const doc = entries.get(key);
      if (doc === undefined || doc.phase !== 'text') return;
      const draft = text === doc.text ? null : text;
      if (draft === doc.draft) return;
      put(key, { draft });
      // Every edit was taken back while the disk had moved on: nothing to ask any more.
      if (draft === null && doc.conflict !== null) {
        put(key, { conflict: null });
        void check(path);
      }
    },

    async save(path) {
      const key = pathKey(path);
      const doc = entries.get(key);
      if (doc === undefined || doc.phase !== 'text' || doc.draft === null || doc.saving) {
        return { type: 'idle' };
      }
      if (doc.conflict === 'changed') return { type: 'conflict' };
      const text = doc.draft;
      put(key, { saving: true });
      try {
        const entry = await io.write({
          path: doc.path,
          text: withEol(text, doc.eol),
          encoding: doc.encoding,
          // A file that is gone is written again; one that is there must still be the one that was read.
          ...(doc.mtime === null ? {} : { expectedMtime: doc.mtime }),
        });
        const now = entries.get(key);
        if (now === undefined) return { type: 'saved' };
        put(key, {
          text,
          // What was typed while the save was on its way is still unsaved.
          draft: now.draft === text ? null : now.draft,
          mtime: entry.mtime,
          size: entry.size,
          saving: false,
          conflict: null,
        });
        return { type: 'saved' };
      } catch (error) {
        const described = describeError(error);
        if (described.code === 'files.changed_on_disk') {
          const data = (error as { data?: { mtime?: unknown } }).data;
          metaOf(key).diskMtime = typeof data?.mtime === 'number' ? data.mtime : null;
          put(key, { saving: false, conflict: 'changed' });
          return { type: 'conflict' };
        }
        put(key, { saving: false });
        return { type: 'failed', error: described };
      }
    },

    check,

    async resolve(path, choice) {
      const key = pathKey(path);
      const doc = entries.get(key);
      if (doc === undefined || doc.conflict === null) return;
      if (choice === 'reload') {
        put(key, { draft: null, conflict: null });
        await load(key, doc.path);
        return;
      }
      // Keep mine: the disk's version becomes the one a save may overwrite. If it
      // changes once more before the save, the question comes back.
      const meta = metaOf(key);
      if (doc.conflict === 'changed') {
        if (meta.diskMtime === null) {
          const entry = await io.stat(doc.path).catch(() => null);
          meta.diskMtime = entry?.mtime ?? null;
        }
        put(key, { conflict: null, mtime: meta.diskMtime });
      }
    },

    async discard(path) {
      const key = pathKey(path);
      const doc = entries.get(key);
      if (doc === undefined || doc.draft === null) return;
      const moved = doc.conflict !== null;
      put(key, { draft: null, conflict: null });
      if (moved) await check(path);
    },

    drop(path) {
      const key = pathKey(path);
      metas.delete(key);
      if (entries.delete(key)) notify();
    },

    retain(path) {
      const key = pathKey(path);
      const meta = metaOf(key);
      meta.viewers++;
      meta.used = ++clock;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        const current = metas.get(key);
        if (current === undefined) return;
        current.viewers = Math.max(0, current.viewers - 1);
        current.used = ++clock;
        if (current.viewers === 0) trim();
      };
    },
  };
}

// ------------------------------------------------------------ over the host

const viaHost: DocumentIo = {
  read: (path, force) => host.call('files.read', force ? { path, force } : { path }),
  write: (params) => host.call('files.write', params),
  stat: (path) => host.call('files.stat', { path }),
};

/** The documents of this window. */
export const documents: Documents = createDocuments(viaHost);

/** The document of a path, for a component; undefined until it was opened. */
export function useDocument(path: string): FileDocument | undefined {
  return useSyncExternalStore(documents.subscribe, () => documents.get(path));
}

/** Whether a file has unsaved edits: all a tab in the strip needs to know. */
export function useDirty(path: string | null): boolean {
  return useSyncExternalStore(documents.subscribe, () =>
    path === null ? false : documents.isDirty(path),
  );
}
