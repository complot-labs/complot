/**
 * Finding a tool's real executable: the path the person set, then the places
 * the tool's own installer uses, then PATH. Only real `.exe` files count: a
 * `.cmd` shim needs a shell, and a shell adds quoting bugs and a console.
 */

import { existsSync, statSync } from 'node:fs';
import { delimiter, join } from 'node:path';

export type Resolution =
  | { readonly kind: 'found'; readonly path: string }
  | { readonly kind: 'overrideMissing'; readonly path: string }
  | { readonly kind: 'notFound' };

function isFile(path: string): boolean {
  try {
    return existsSync(path) && statSync(path).isFile();
  } catch {
    return false;
  }
}

/** Every `<dir>\<name>.exe` on PATH, in PATH order. */
export function onPath(name: string, env: NodeJS.ProcessEnv = process.env): string[] {
  const raw = env.PATH ?? env.Path ?? '';
  const file = process.platform === 'win32' ? `${name}.exe` : name;
  return raw
    .split(delimiter)
    .map((dir) => dir.trim().replace(/^"|"$/g, ''))
    .filter((dir) => dir !== '')
    .map((dir) => join(dir, file))
    .filter(isFile);
}

/** Folders on PATH that hold an npm shim named `name` (the `.cmd` next to `node_modules`). */
export function npmShimDirs(name: string, env: NodeJS.ProcessEnv = process.env): string[] {
  const raw = env.PATH ?? env.Path ?? '';
  return raw
    .split(delimiter)
    .map((dir) => dir.trim().replace(/^"|"$/g, ''))
    .filter((dir) => dir !== '' && isFile(join(dir, `${name}.cmd`)));
}

export function resolveExecutable(
  override: string | null,
  candidates: readonly string[],
): Resolution {
  if (override !== null && override.trim() !== '') {
    const path = override.trim();
    return isFile(path) ? { kind: 'found', path } : { kind: 'overrideMissing', path };
  }
  for (const candidate of candidates) {
    if (candidate !== '' && isFile(candidate)) return { kind: 'found', path: candidate };
  }
  return { kind: 'notFound' };
}
