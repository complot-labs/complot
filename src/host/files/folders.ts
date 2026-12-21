import { readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { win32 } from 'node:path';
import { isWordPair } from '../../shared/files';
import { RpcError } from '../../shared/rpc/errors';
import { normalizeRoot } from './roots';

/**
 * Which of the paths an answer names are folders, many in one call, and the
 * one thing that may then be done with a folder outside the open ones: showing
 * it in the system's file manager.
 *
 * Unlike the rest of the domain these look outside the registered roots,
 * because an answer may well name a folder elsewhere on the disk. So they do
 * very little: a path is only ever asked "are you a folder" (nothing is read
 * or written; a folder of the answer's own is listed only to see how the
 * folders in it are spelled), and a folder is only ever opened as a folder.
 * A path on another computer is never looked at: asking Windows about
 * `\\server\share` makes it sign in to that server, and the text of an answer
 * must never be able to cause that.
 */

/** Most paths one call answers. */
export const MAX_FOLDER_PATHS = 200;
/** Longer than this is not a path anyone wrote in a sentence. */
export const MAX_FOLDER_TEXT = 1024;
/** Paths looked at at the same time. */
const AT_ONCE = 16;

export interface FolderPlace {
  /** The absolute path the text stands for. */
  readonly path: string;
  /**
   * The names that must be spelled exactly as they are on disk, from the base down, or null:
   * a name alone (`src`) is one, two words joined by one slash (`isWordPair`) are two.
   */
  readonly spelled: readonly string[] | null;
}

/**
 * Where a path written in an answer is on disk: absolute as written, under
 * the person's own folder for `~`, else from `base`. A path that starts with
 * one separator (`/src/app`) is read from `base` too: that is how a project's
 * own paths are written, and on Windows it names nothing else worth showing.
 * Null for what is never looked at: another computer, a device, a stream, a
 * path that is no path.
 */
export function folderPlace(base: string, raw: string): FolderPlace | null {
  const text = raw.trim();
  if (text === '' || text.length > MAX_FOLDER_TEXT || text.includes('\0')) return null;
  // Another computer (`\\server\share`, `//server/share`) or a device (`\\?\`, `\\.\`).
  if (/^[\\/]{2}/.test(text)) return null;
  const drive = /^[a-zA-Z]:/.test(text);
  // A drive alone (`C:`) or a path relative to a drive's own folder (`C:work`) is not written by anyone.
  if (drive && !/^[a-zA-Z]:[\\/]/.test(text)) return null;
  // A colon anywhere else names a stream of a file, never a folder.
  if ((drive ? text.slice(2) : text).includes(':')) return null;
  if (/[<>"|?*]/.test(text)) return null;
  if (drive) return { path: normalizeRoot(text), spelled: null };
  if (/^~[\\/]/.test(text))
    return { path: normalizeRoot(win32.join(homedir(), text.slice(2))), spelled: null };
  const relative = text.replace(/^[\\/]/, '');
  if (relative === '') return null;
  const bare = !/[\\/]/.test(relative) && relative !== '.' && relative !== '..';
  const spelled = bare ? [relative] : isWordPair(text) ? text.split('/') : null;
  return { path: normalizeRoot(win32.resolve(base, relative)), spelled };
}

async function isFolder(path: string): Promise<boolean> {
  try {
    // Links and junctions are followed: what they lead to is what the person would open.
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

/** The names of the folders right inside `base`, as they are spelled on disk. */
async function folderNames(base: string): Promise<ReadonlySet<string>> {
  const names = new Set<string>();
  try {
    for (const entry of await readdir(base, { withFileTypes: true })) {
      if (entry.isDirectory()) names.add(entry.name);
      else if (entry.isSymbolicLink() && (await isFolder(win32.join(base, entry.name)))) {
        names.add(entry.name);
      }
    }
  } catch {
    // A base that cannot be listed holds no folder anyone can name.
  }
  return names;
}

/**
 * For each path, the folder it names (its absolute path) or null. `base` is
 * the folder the answer was written in.
 *
 * A name alone counts only when a folder right in `base` is spelled exactly
 * so, and two words joined by one slash only when both are, one in the other:
 * Windows would also answer for `App` when the folder is `app`, and words of
 * an answer that merely look like a folder's names must stay words.
 */
export async function whichFolders(
  base: string,
  paths: readonly string[],
): Promise<(string | null)[]> {
  const places = paths.map((raw) => folderPlace(base, raw));
  // Each folder is listed once per call, however many names are asked of it.
  const listed = new Map<string, Promise<ReadonlySet<string>>>();
  const namesIn = (folder: string): Promise<ReadonlySet<string>> => {
    const key = folder.toLowerCase();
    let names = listed.get(key);
    if (names === undefined) {
      names = folderNames(folder);
      listed.set(key, names);
    }
    return names;
  };
  const spelledExactly = async (names: readonly string[]): Promise<boolean> => {
    let folder = base;
    for (const name of names) {
      if (!(await namesIn(folder)).has(name)) return false;
      folder = win32.join(folder, name);
    }
    return true;
  };
  const answers: (string | null)[] = new Array(paths.length).fill(null);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < places.length) {
      const index = next++;
      const place = places[index];
      if (place == null) continue;
      if (place.spelled !== null) {
        if (await spelledExactly(place.spelled)) answers[index] = place.path;
      } else if (await isFolder(place.path)) {
        answers[index] = place.path;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, places.length) }, worker));
  return answers;
}

/** The folder to show in the system's file manager, or the reason it cannot be. */
export async function folderToOpen(raw: string): Promise<string> {
  const text = raw.trim();
  const place = /^[a-zA-Z]:[\\/]/.test(text) ? folderPlace(text, text) : null;
  if (place === null) {
    throw new RpcError('files.invalid_path', 'Only a folder on this computer can be opened', {
      path: text,
    });
  }
  if (!(await isFolder(place.path))) {
    throw new RpcError('files.not_found', 'The folder does not exist', { path: place.path });
  }
  return place.path;
}
