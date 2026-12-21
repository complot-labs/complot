/**
 * Folder references in an answer, found by their shape alone:
 * `src/renderer/features`, `C:\work\notes`, `docs/`, a bare `src` in inline
 * code, a link whose target is a local path with no extension.
 *
 * Nothing here knows the disk. A candidate is only what could be a folder;
 * whether it is one is the host's answer (see `check.ts`), and until that
 * answer it stays the text it was. So the rules are cheap, and strict where a
 * sentence is ambiguous: in running text a word is never a candidate, and
 * neither are two words joined by a slash (`and/or`, `input/output`,
 * `TCP/IP`).
 */

/** Where the text stands: running text, the whole of an inline code, or a link's target. */
export type Where = 'text' | 'code' | 'link';

export type FolderPiece = string | { readonly path: string; readonly text: string };

/** Longer than Windows' own limit is not a path. */
const MAX_PATH = 260;
const MAX_NAME = 100;

const SEP = '[\\\\/]';
/** How a path may start: a drive, the folder itself or the one above, the person's own folder, the project's top. */
const ROOT = `(?:[A-Za-z]:${SEP}|\\.{1,2}${SEP}|~${SEP}|/)`;
/** One name of a path in a sentence: no spaces, no brackets (those close a sentence's own aside). */
const WORD = '[\\p{L}\\p{N}_.@+-]+';

const STARTS = new RegExp(`^${ROOT}`, 'u');
/** One name of a path on its own (an inline code, a link): a route group `(tabs)` or `[id]` is a name too. */
const STRICT_NAME = /^[\p{L}\p{N}_.@+()[\]-]+$/u;
/** A name with spaces, as a path under a drive or the person's own folder may hold. */
const LOOSE_NAME = /^[^\\/:*?"<>|\s][^\\/:*?"<>|]*$/u;
const HAS_LETTER = /\p{L}/u;
const ONLY_LETTERS = /^\p{L}+$/u;
/** `name.ext`: a dot that is not the first character, then a short run of letters and digits. */
const EXTENSION = /^.+\.[A-Za-z0-9]{1,10}$/;

/**
 * In running text: at least one separator, not inside a longer word, an
 * address or another path, and not followed by more of a name, by a bracket
 * (the path goes on in a way this does not read) or by a line number (that is
 * a file, whatever its name).
 */
const IN_TEXT = new RegExp(
  `(?<![\\p{L}\\p{N}_\\\\/.:@~+-])` +
    `(?:${ROOT}${WORD}(?:${SEP}${WORD})*${SEP}?|${WORD}(?:${SEP}${WORD})+${SEP}?|${WORD}${SEP})` +
    `(?![\\p{L}\\p{N}_\\\\/@+~(\\[-]|\\.[\\p{L}\\p{N}_]|:\\d)`,
  'gu',
);

/**
 * Whether `path` has the shape of a folder's path for where it stands.
 *
 *  - Every name is a real name, and at least one holds a letter (`1/2`,
 *    `24/7` and a date are numbers).
 *  - The last name has no extension, unless a separator ends the path
 *    (`my.app/`) or it is a dot name (`.github`): a path with an extension is
 *    a file's.
 *  - One leading slash needs two names or an ending separator: `/model` is a
 *    command, `/src/app` a path.
 *  - A name alone (`src`) only as the whole of an inline code or a link's target.
 *  - In running text, two plain words joined by one slash are words.
 */
export function folderShape(path: string, where: Where): boolean {
  if (path === '' || path.length > MAX_PATH) return false;
  const root = STARTS.exec(path)?.[0] ?? '';
  const rest = path.slice(root.length);
  const trailing = /[\\/]$/.test(rest);
  const body = trailing ? rest.slice(0, -1) : rest;
  if (body === '') return false;
  const names = body.split(/[\\/]/);
  // Spaces only under a drive or the person's own folder: `cd src/app` is a command.
  const spaced = /\s/.test(body);
  if (spaced && (where === 'text' || !/^(?:[A-Za-z]:|~)/.test(root))) return false;
  const named = spaced ? LOOSE_NAME : STRICT_NAME;
  for (const name of names) {
    if (name.length > MAX_NAME || !named.test(name)) return false;
    if (/^\.+$/.test(name) && name.length > 2) return false;
    // An option of a command (`--force`), never a folder.
    if (name.startsWith('-')) return false;
  }
  if (!names.some((name) => HAS_LETTER.test(name))) return false;
  const last = names[names.length - 1] as string;
  if (!trailing && EXTENSION.test(last)) return false;
  if (root === '/' && names.length < 2 && !trailing) return false;
  const separators = names.length - 1 + (root === '' ? 0 : 1) + (trailing ? 1 : 0);
  if (separators === 0) return where !== 'text';
  if (
    where === 'text' &&
    root === '' &&
    !trailing &&
    names.length === 2 &&
    !path.includes('\\') &&
    names.every((name) => ONLY_LETTERS.test(name))
  ) {
    return false;
  }
  return true;
}

/** The whole of an inline code as a folder candidate: the path to ask about, or null. */
export function codeFolder(text: string): string | null {
  const path = text.trim();
  return folderShape(path, 'code') ? path : null;
}

/**
 * A link's target as a folder candidate. `target` is the address as it reads
 * on disk (escapes undone, no scheme): a part after `#` or `?` is dropped.
 */
export function linkFolder(target: string): string | null {
  const path = target.trim().replace(/[#?].*$/, '');
  return folderShape(path, 'link') ? path : null;
}

/** The dots that end a sentence are not part of the name; `..` after a separator is the folder above. */
function withoutEndDots(found: string): string {
  const dots = /\.+$/.exec(found);
  if (dots === null) return found;
  const before = found[dots.index - 1];
  if (dots[0].length === 2 && (before === '/' || before === '\\')) return found;
  return found.slice(0, dots.index);
}

/**
 * Splits running text into plain pieces and folder candidates, in order.
 * Null when it holds none, which is nearly always: a text with no separator
 * is not even read.
 */
export function splitFolders(text: string): FolderPiece[] | null {
  if (!text.includes('/') && !text.includes('\\')) return null;
  let pieces: FolderPiece[] | null = null;
  let from = 0;
  IN_TEXT.lastIndex = 0;
  for (let match = IN_TEXT.exec(text); match !== null; match = IN_TEXT.exec(text)) {
    const found = withoutEndDots(match[0]);
    if (!folderShape(found, 'text')) continue;
    pieces ??= [];
    if (match.index > from) pieces.push(text.slice(from, match.index));
    pieces.push({ path: found, text: found });
    from = match.index + found.length;
  }
  if (pieces === null) return null;
  if (from < text.length) pieces.push(text.slice(from));
  return pieces;
}
