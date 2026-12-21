import { lstat } from 'node:fs/promises';
import type { Logger } from '../../node/log';
import {
  type DirectoryListing,
  type EditorInfo,
  type FileEncoding,
  type FileEntry,
  type FilesChanged,
  isRunnablePath,
  type ReadResult,
  type SearchResult,
} from '../../shared/files';
import { RpcError } from '../../shared/rpc/errors';
import type { OsBridge } from '../git/os-bridge';
import { detectEditors, type FoundEditor, launchEditor } from './editors';
import { folderToOpen, whichFolders } from './folders';
import { createEntry, readImage, readText, renameEntry, writeText } from './io';
import { entryOf, listDirectory } from './list';
import { RootRegistry, type RootSource } from './roots';
import { FileIndexes, rankPaths } from './search';
import { Watchers } from './watch';

export interface FilesServiceOptions {
  readonly log: Logger;
  readonly emit: (change: FilesChanged) => void;
  /** The `files.editor` setting. */
  readonly editorSetting: () => string;
  /** Main's OS services (recycle bin, Explorer, default app); null without Electron. */
  readonly os: OsBridge | null;
}

/**
 * The files domain, and the in-process API other host domains use: they
 * register the folders the person opened (`allowRoot`, or a source that lists
 * them), resolve paths safely and open files in the person's editor.
 */
export class FilesService {
  readonly #options: FilesServiceOptions;
  readonly #roots = new RootRegistry();
  readonly #indexes = new FileIndexes();
  readonly #searches = new Map<string, { cancelled: boolean }>();
  readonly #watchers: Watchers;
  #editors: { at: number; list: Promise<FoundEditor[]> } | null = null;

  constructor(options: FilesServiceOptions) {
    this.#options = options;
    this.#watchers = new Watchers({
      log: options.log,
      emit: options.emit,
      onChange: (root) => this.#indexes.invalidate(root),
    });
  }

  // ------------------------------------------------------------- for other domains

  /** Makes a folder (and everything under it) reachable from the renderer. Returns the removal. */
  allowRoot(path: string): () => void {
    return this.#roots.allow(path);
  }

  /** Adds a provider of roots that change over time (every project's folder…). */
  addRootSource(source: RootSource): () => void {
    return this.#roots.addSource(source);
  }

  /** Resolves a path inside a root, or throws `files.outside_root`. */
  async resolvePath(path: string, base?: string): Promise<string> {
    return (await this.#roots.resolve(path, base)).path;
  }

  /** Opens a file in the person's editor (or with its default app when they have none). */
  async openInEditor(
    path: string,
    line?: number,
    column?: number,
    editorId?: string,
  ): Promise<void> {
    const resolved = await this.resolvePath(path);
    const editors = await this.editorList();
    const wanted = editorId ?? this.#options.editorSetting();
    const editor = editors.find((item) => item.id === wanted) ?? editors[0];
    if (editor === undefined) {
      await this.openDefault(resolved);
      return;
    }
    launchEditor(editor, resolved, line ?? null, line === undefined ? null : (column ?? null));
  }

  stop(): void {
    this.#watchers.stopAll();
    for (const search of this.#searches.values()) search.cancelled = true;
  }

  // ------------------------------------------------------------- RPC

  roots(): Promise<string[]> {
    return this.#roots.roots();
  }

  async list(path: string): Promise<DirectoryListing> {
    const { path: dir } = await this.#roots.resolve(path);
    try {
      return await listDirectory(dir);
    } catch (error) {
      const code = (error as { code?: unknown }).code;
      if (code === 'ENOENT')
        throw new RpcError('files.not_found', 'The folder does not exist', { path: dir });
      if (code === 'ENOTDIR')
        throw new RpcError('files.not_directory', 'This is not a folder', { path: dir });
      throw new RpcError('files.denied', 'Windows refused to list this folder', { path: dir });
    }
  }

  async stat(path: string): Promise<FileEntry | null> {
    const { path: resolved } = await this.#roots.resolve(path);
    const stats = await lstat(resolved).catch(() => null);
    return stats === null ? null : entryOf(resolved, stats, false);
  }

  async resolveLink(
    base: string,
    raw: string,
  ): Promise<{ entry: FileEntry; line: number | null; column: number | null } | null> {
    const parsed = splitPosition(raw);
    try {
      const { path } = await this.#roots.resolve(parsed.path, base);
      const stats = await lstat(path).catch(() => null);
      if (stats === null) return null;
      return { entry: entryOf(path, stats, false), line: parsed.line, column: parsed.column };
    } catch {
      return null;
    }
  }

  async search(
    root: string,
    query: string,
    limit: number,
    token: string | undefined,
  ): Promise<{ results: SearchResult[]; truncated: boolean; cancelled: boolean }> {
    const { path: folder } = await this.#roots.resolve(root);
    const state = { cancelled: false };
    if (token !== undefined) {
      const previous = this.#searches.get(token);
      if (previous !== undefined) previous.cancelled = true;
      this.#searches.set(token, state);
    }
    try {
      const index = await this.#indexes.get(folder, () => state.cancelled);
      if (state.cancelled) return { results: [], truncated: false, cancelled: true };
      return await rankPaths(index, query, { limit, cancelled: () => state.cancelled });
    } finally {
      if (token !== undefined && this.#searches.get(token) === state) this.#searches.delete(token);
    }
  }

  cancelSearch(token: string): void {
    const search = this.#searches.get(token);
    if (search !== undefined) search.cancelled = true;
  }

  async read(path: string, force: boolean): Promise<ReadResult> {
    return readText((await this.#roots.resolve(path)).path, force);
  }

  async readImage(path: string): Promise<{ dataUrl: string; mime: string; size: number }> {
    return readImage((await this.#roots.resolve(path)).path);
  }

  async write(
    path: string,
    text: string,
    encoding: FileEncoding,
    expectedMtime: number | undefined,
  ): Promise<FileEntry> {
    const { path: resolved, root } = await this.#roots.resolve(path);
    if (resolved.toLowerCase() === root.toLowerCase()) {
      throw new RpcError('files.is_directory', 'This is a folder', { path: resolved });
    }
    return writeText(resolved, text, encoding, expectedMtime);
  }

  async create(path: string, kind: 'file' | 'dir'): Promise<FileEntry> {
    const { path: resolved } = await this.#roots.resolve(path);
    return createEntry(resolved, kind);
  }

  async rename(from: string, to: string): Promise<FileEntry> {
    const source = await this.#roots.resolve(from);
    if (source.path.toLowerCase() === source.root.toLowerCase()) {
      throw new RpcError('files.is_root', 'An open folder itself cannot be renamed here', {
        path: source.path,
      });
    }
    const target = await this.#roots.resolve(to);
    return renameEntry(source.path, target.path);
  }

  async trash(path: string): Promise<void> {
    const { path: resolved, root } = await this.#roots.resolve(path);
    if (resolved.toLowerCase() === root.toLowerCase()) {
      throw new RpcError(
        'files.is_root',
        'An open folder itself cannot be moved to the recycle bin here',
        {
          path: resolved,
        },
      );
    }
    const os = this.#requireOs();
    try {
      await os.trash(resolved);
    } catch (error) {
      throw new RpcError(
        'files.trash_failed',
        error instanceof Error ? error.message : 'Windows refused',
        {
          path: resolved,
        },
      );
    }
  }

  async reveal(path: string): Promise<void> {
    const { path: resolved } = await this.#roots.resolve(path);
    await this.#requireOs().reveal(resolved);
  }

  /** Which of the paths an answer names are folders (see `folders.ts`). */
  async folders(base: string, paths: readonly string[]): Promise<(string | null)[]> {
    const { path: folder } = await this.#roots.resolve(base);
    return whichFolders(folder, paths);
  }

  /** Shows a folder in the system's file manager, wherever on this computer it is. */
  async openFolder(path: string): Promise<void> {
    const folder = await folderToOpen(path);
    const os = this.#requireOs();
    try {
      // A folder named like a program (`three.js`) is shown in the folder that holds it: nothing
      // with such a name is ever opened.
      if (isRunnablePath(folder)) await os.reveal(folder);
      else await os.open(folder);
    } catch (error) {
      if (error instanceof RpcError) throw error;
      throw new RpcError(
        'files.open_failed',
        error instanceof Error ? error.message : 'Windows refused',
        { path: folder },
      );
    }
  }

  async openDefault(path: string): Promise<void> {
    const { path: resolved } = await this.#roots.resolve(path);
    if (isRunnablePath(resolved)) {
      throw new RpcError(
        'files.runnable',
        'This file would run a program; open its folder instead',
        {
          path: resolved,
        },
      );
    }
    try {
      await this.#requireOs().open(resolved);
    } catch (error) {
      if (error instanceof RpcError) throw error;
      throw new RpcError(
        'files.open_failed',
        error instanceof Error ? error.message : 'Windows refused',
        {
          path: resolved,
        },
      );
    }
  }

  editorList(): Promise<FoundEditor[]> {
    if (this.#editors === null || Date.now() - this.#editors.at > 60_000) {
      this.#editors = { at: Date.now(), list: detectEditors() };
    }
    return this.#editors.list;
  }

  async editors(): Promise<{ editors: EditorInfo[]; defaultId: string | null }> {
    const list = await this.editorList();
    const setting = this.#options.editorSetting();
    const chosen = list.find((editor) => editor.id === setting) ?? list[0];
    return {
      editors: list.map(({ id, label, path }) => ({ id, label, path })),
      defaultId: chosen?.id ?? null,
    };
  }

  async watch(path: string, id: string | undefined): Promise<{ id: string; ttlMs: number }> {
    const { path: resolved } = await this.#roots.resolve(path);
    return this.#watchers.watch(resolved, id);
  }

  unwatch(id: string): void {
    this.#watchers.unwatch(id);
  }

  #requireOs(): OsBridge {
    if (this.#options.os === null) {
      throw new RpcError(
        'files.unavailable',
        'This needs the app window process, which is not running',
      );
    }
    return this.#options.os;
  }
}

/** Splits `file:12:4`, `file(12,4)` and `file:line 12` style suffixes off a path. */
export function splitPosition(raw: string): {
  path: string;
  line: number | null;
  column: number | null;
} {
  const text = raw.trim();
  const paren = /^(.*?)\((\d+)(?:,\s*(\d+))?\)$/.exec(text);
  if (paren !== null && paren[1] !== undefined && paren[1] !== '') {
    return {
      path: paren[1],
      line: Number(paren[2]),
      column: paren[3] === undefined ? null : Number(paren[3]),
    };
  }
  const colon = /^(.*?):(\d+)(?::(\d+))?$/.exec(text);
  if (colon !== null && colon[1] !== undefined && colon[1] !== '' && !/^[a-zA-Z]$/.test(colon[1])) {
    return {
      path: colon[1],
      line: Number(colon[2]),
      column: colon[3] === undefined ? null : Number(colon[3]),
    };
  }
  return { path: text, line: null, column: null };
}
