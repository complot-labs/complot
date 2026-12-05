/**
 * Looks for git repositories where people usually keep them: a few folders
 * of the home folder, two levels deep. Run only when the person asks for it;
 * it reads folder names and one timestamp per repository, nothing inside.
 */
import { readdir, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { FoundRepository } from '../../shared/onboarding';

/** Folders of the home folder people keep code in. */
export const USUAL_FOLDERS = [
  'source/repos',
  'Documents/GitHub',
  'Documents/Projects',
  'GitHub',
  'dev',
  'code',
  'Code',
  'projects',
  'Projects',
  'repos',
  'src',
  'work',
] as const;

/** At most this many folders are looked at, and this many repositories answered. */
const LOOKED_AT = 600;
const ANSWERED = 12;

/** Folders that hold dependencies or build output, never a project of the person's. */
const SKIPPED = new Set(['node_modules', '.git', 'target', 'dist', 'build', 'out', 'vendor']);

async function folders(path: string): Promise<string[]> {
  try {
    const entries = await readdir(path, { withFileTypes: true });
    return entries
      .filter(
        (entry) => entry.isDirectory() && !entry.name.startsWith('.') && !SKIPPED.has(entry.name),
      )
      .map((entry) => join(path, entry.name));
  } catch {
    return [];
  }
}

/** When the repository's history last changed; `null` when the folder is not one. */
async function repository(path: string): Promise<number | null> {
  try {
    const git = await stat(join(path, '.git'));
    return git.mtimeMs;
  } catch {
    return null;
  }
}

export async function scanRepositories(roots: readonly string[]): Promise<FoundRepository[]> {
  const found = new Map<string, FoundRepository>();
  let looked = 0;
  const visit = async (path: string, depth: number): Promise<void> => {
    if (looked >= LOOKED_AT) return;
    looked++;
    const changedAt = await repository(path);
    if (changedAt !== null) {
      found.set(path.toLowerCase(), { path, name: basename(path), changedAt });
      return;
    }
    if (depth === 0) return;
    for (const child of await folders(path)) await visit(child, depth - 1);
  };
  for (const root of roots) {
    for (const child of await folders(root)) await visit(child, 1);
  }
  return [...found.values()].sort((a, b) => b.changedAt - a.changedAt).slice(0, ANSWERED);
}
