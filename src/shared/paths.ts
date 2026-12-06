/**
 * How a thread writes a path: once, and from its working folder. A path under
 * the folder is written from it (`hello.txt`, `src\app.ts`); any other is
 * written whole. Paths of a Windows folder compare without regard to case or
 * to which slash separates them, as the system does.
 */

const SEPARATORS = /[\\/]+/;

function isWindowsLike(folder: string): boolean {
  return /^[a-z]:[\\/]/i.test(folder) || /^[\\/]{2}[^\\/]/.test(folder);
}

function parts(path: string): string[] {
  return path.split(SEPARATORS).filter((part, index) => part !== '' || index === 0);
}

/**
 * The path written from the folder, or `null` when it is not under it (or is
 * the folder itself, or there is no folder). Keeps the path's own slashes.
 */
export function pathInFolder(path: string, folder: string | null): string | null {
  if (folder === null) return null;
  const root = parts(folder.trim()).filter((part) => part !== '');
  const whole = parts(path.trim()).filter((part) => part !== '');
  if (root.length === 0 || whole.length <= root.length) return null;
  const fold = isWindowsLike(folder)
    ? (part: string) => part.toLowerCase()
    : (part: string) => part;
  // Both absolute the same way: a relative path is never taken for one under the folder.
  const rooted = (text: string): boolean => /^([a-z]:)?[\\/]/i.test(text.trim());
  if (rooted(path) !== rooted(folder)) return null;
  for (let index = 0; index < root.length; index++) {
    if (fold(root[index] as string) !== fold(whole[index] as string)) return null;
  }
  const separator = path.includes('\\') ? '\\' : '/';
  return whole.slice(root.length).join(separator);
}

/** The same folder, as the system compares them (case and slashes on Windows). */
export function sameFolder(a: string, b: string | null): boolean {
  if (b === null) return false;
  const left = parts(a.trim()).filter((part) => part !== '');
  const right = parts(b.trim()).filter((part) => part !== '');
  if (left.length === 0 || left.length !== right.length) return false;
  const fold = isWindowsLike(b) ? (part: string) => part.toLowerCase() : (part: string) => part;
  return left.every((part, index) => fold(part) === fold(right[index] as string));
}

function escaped(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Text that names paths (a request's title, a step's) with each path under the
 * folder written from it. Everything else in the text stays as it was.
 */
export function pathsFromFolder(text: string, folder: string | null): string {
  if (folder === null) return text;
  const root = parts(folder.trim()).filter((part) => part !== '');
  if (root.length === 0) return text;
  const lead = /^[\\/]{2}/.test(folder.trim())
    ? '[\\\\/]{2}'
    : /^[\\/]/.test(folder.trim())
      ? '[\\\\/]'
      : '';
  const pattern = new RegExp(
    `(^|[^\\w\\\\/.:-])${lead}${root.map(escaped).join('[\\\\/]+')}[\\\\/]+(?=[^\\s\\\\/])`,
    isWindowsLike(folder) ? 'gi' : 'g',
  );
  return text.replace(pattern, '$1');
}
