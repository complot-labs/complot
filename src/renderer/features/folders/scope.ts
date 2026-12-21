/**
 * What a folder reference is measured against: the folder its answer was
 * written in. Pure.
 */

const parts = (path: string): string[] => path.split(/[\\/]+/).filter((part) => part !== '');

/** The last name of a path. */
export function lastName(path: string): string {
  return parts(path).at(-1) ?? path;
}

/** Whether `path` is `root` or under it, the way Windows compares names. */
export function isUnder(root: string, path: string): boolean {
  const base = parts(root);
  const full = parts(path);
  if (full.length < base.length) return false;
  return base.every((part, index) => part.toLowerCase() === (full[index] as string).toLowerCase());
}

/** The project a thread belongs to, as far as a name can mean it. */
export interface OwnProject {
  readonly name: string;
  readonly path: string;
}

/**
 * The path to ask the host about. A name alone that is the folder's own name,
 * or the name of the project the thread belongs to (or of that project's
 * folder), means the folder itself: `.`. Spelled exactly, as a name is.
 */
export function askedPath(base: string, path: string, project: OwnProject | null): string {
  if (/[\\/]/.test(path)) return path;
  if (path === lastName(base)) return '.';
  if (project !== null && (path === project.name || path === lastName(project.path))) return '.';
  return path;
}
