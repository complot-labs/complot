import { realpathSync, statSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { type MediaAccess, mediaKindOf, mediaMime } from '../../../shared/media';
import type { Item } from '../../../shared/sessions';
import { pictureSizeOf } from './probe';
import { absoluteIn, pathKey } from './resolve';

/**
 * Which files a thread may show. The window names a thread and a path; it is
 * served only when the path lies inside the thread's folder, or when an item
 * of that thread names it (a picture a step saw, a file a turn made, an
 * attachment, a picture or link in an answer). A path the window makes up is
 * refused, and so is any network path the thread's own folder does not hold:
 * reading one would hand the machine's credentials to whoever serves it.
 */

/** A markdown image or link target: `](path)` or `](<path with spaces>)`. */
const MARKDOWN_TARGET = /\]\(\s*(?:<([^>\n]{1,4096})>|([^)\s]{1,4096}))/g;
/** A Windows path to a media file written out in an answer. */
const WRITTEN_PATH =
  /[A-Za-z]:[\\/][^\s"'<>|*?`()[\]]{1,1024}\.(?:png|jpe?g|gif|webp|bmp|svg|ico|avif|mp4|m4v|webm|mov|ogv|mp3|wav|ogg|oga|opus|m4a|aac|flac|weba)\b/gi;

function decoded(target: string): string {
  try {
    return decodeURI(target);
  } catch {
    return target;
  }
}

/** The paths an answer's text points at: link and image targets, and written-out paths. */
export function pathsInText(text: string): string[] {
  const out: string[] = [];
  for (const match of text.matchAll(MARKDOWN_TARGET)) {
    const target = decoded(match[1] ?? match[2] ?? '');
    if (target === '' || /^(?!file:)[a-z][a-z0-9+.-]+:/i.test(target) || target.startsWith('#')) {
      continue;
    }
    out.push(target);
  }
  for (const match of text.matchAll(WRITTEN_PATH)) out.push(match[0]);
  return out;
}

/** Every path an item names, made absolute against the thread's folder. */
export function pathsOfItem(item: Item, cwd: string): string[] {
  const raw: string[] = [];
  switch (item.kind) {
    case 'user':
      for (const attachment of item.attachments) raw.push(attachment.path);
      raw.push(...pathsInText(item.text));
      break;
    case 'text':
      raw.push(...pathsInText(item.text));
      break;
    case 'tool':
      for (const ref of item.tool.media ?? []) raw.push(ref.path);
      break;
    case 'turnEnd':
      for (const ref of item.summary.media ?? []) raw.push(ref.path);
      break;
    default:
      break;
  }
  const out: string[] = [];
  for (const path of raw) {
    if (path.trim() === '') continue;
    try {
      const absolute = absoluteIn(path, cwd);
      if (absolute !== null) out.push(absolute);
    } catch {
      // Not a path at all.
    }
  }
  return out;
}

function isNetwork(path: string): boolean {
  return /^[\\/]{2}/.test(path);
}

function inside(path: string, folder: string): boolean {
  const child = pathKey(path);
  const parent = pathKey(folder);
  return child !== parent && child.startsWith(`${parent}\\`);
}

function real(path: string): string | null {
  try {
    return realpathSync.native(path);
  } catch {
    return null;
  }
}

export interface AccessThread {
  readonly cwd: string;
  /** Folders of the thread besides its own (its kept pictures). */
  readonly folders: readonly string[];
  /** Whether an item of the thread names this path (absolute, compared case-insensitively). */
  readonly names: (path: string) => boolean;
}

/**
 * The file a thread may show at `asked`, or `null`. `viewable` limits it to
 * what the window can draw or play (serving); open and reveal take any file.
 */
export function checkAccess(
  thread: AccessThread,
  asked: string,
  viewable: boolean,
): MediaAccess | null {
  if (asked.trim() === '' || asked.includes('\0')) return null;
  let path: string;
  try {
    path = isAbsolute(asked) ? resolve(asked) : resolve(thread.cwd, asked);
  } catch {
    return null;
  }
  const folders = [thread.cwd, ...thread.folders];
  const named = thread.names(path);
  const within = folders.some((folder) => inside(path, folder));
  if (!within && !named) return null;
  if (isNetwork(path) && !folders.some((folder) => isNetwork(folder) && inside(path, folder))) {
    return null;
  }
  // A link inside the folder that leads out of it is not inside it.
  if (within && !named) {
    const target = real(path);
    if (target === null) return null;
    const realFolders = folders.map((folder) => real(folder) ?? folder);
    if (!realFolders.some((folder) => inside(target, folder))) return null;
  }
  let info: ReturnType<typeof statSync>;
  try {
    info = statSync(path);
  } catch {
    return null;
  }
  if (!info.isFile()) return null;
  const kind = mediaKindOf(path) ?? 'file';
  const mime = mediaMime(path);
  if (viewable && (mime === null || kind === 'file')) return null;
  return {
    path,
    mime: mime ?? 'application/octet-stream',
    kind,
    bytes: info.size,
    mtime: Math.round(info.mtimeMs),
    // What decides whether a thumbnail is scaled down: a small file can hold a big picture.
    ...(kind === 'image' ? { width: pictureSizeOf(path, info.size)?.width ?? null } : {}),
  };
}

/** The paths every item of a thread names, kept up to date as items arrive. */
export class ThreadReferences {
  readonly #paths = new Set<string>();

  add(item: Item, cwd: string): void {
    for (const path of pathsOfItem(item, cwd)) this.#paths.add(pathKey(path));
  }

  has(path: string): boolean {
    return this.#paths.has(pathKey(path));
  }

  get size(): number {
    return this.#paths.size;
  }
}
