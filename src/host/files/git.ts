import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { win32 } from 'node:path';

/**
 * The little the files domain asks git: is this folder in a repository, which
 * of these names are ignored, and which files does the repository know about
 * (tracked plus untracked, ignored ones left out). Every call is optional:
 * without git the domain falls back to plain listing.
 */

const repoCache = new Map<string, { at: number; root: string | null }>();

/** The repository folder containing `dir` (by its `.git` entry), or null. Cached briefly. */
export function findRepoRoot(dir: string): string | null {
  const key = dir.toLowerCase();
  const cached = repoCache.get(key);
  if (cached !== undefined && Date.now() - cached.at < 5000) return cached.root;
  let current = dir;
  let root: string | null = null;
  for (;;) {
    if (existsSync(win32.join(current, '.git'))) {
      root = current;
      break;
    }
    const parent = win32.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  if (repoCache.size > 500) repoCache.clear();
  repoCache.set(key, { at: Date.now(), root });
  return root;
}

interface GitRun {
  readonly code: number;
  readonly stdout: string;
}

export function runGit(
  cwd: string,
  args: readonly string[],
  options: { input?: string; timeoutMs?: number; maxBuffer?: number } = {},
): Promise<GitRun | null> {
  return new Promise((resolve) => {
    const child = execFile(
      'git',
      ['-c', 'core.quotepath=off', ...args],
      {
        cwd,
        encoding: 'utf8',
        windowsHide: true,
        timeout: options.timeoutMs ?? 10_000,
        maxBuffer: options.maxBuffer ?? 16 * 1024 * 1024,
        env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' },
      },
      (error, stdout) => {
        if (error && typeof (error as { code?: unknown }).code !== 'number') {
          resolve(null); // git missing, timed out, or output too large
          return;
        }
        const code = error ? Number((error as { code?: unknown }).code) : 0;
        resolve({ code, stdout });
      },
    );
    if (options.input !== undefined) child.stdin?.end(options.input);
  });
}

/**
 * Which of `names` (entries of `dir`) the repository ignores. Folder names are
 * checked with a trailing slash so folder-only patterns apply.
 */
export async function ignoredNames(
  dir: string,
  entries: readonly { readonly name: string; readonly dir: boolean }[],
): Promise<Set<string>> {
  if (entries.length === 0) return new Set();
  const input = entries.map((entry) => (entry.dir ? `${entry.name}/` : entry.name)).join('\0');
  const run = await runGit(dir, ['check-ignore', '-z', '--stdin'], { input: `${input}\0` });
  const ignored = new Set<string>();
  if (run === null || (run.code !== 0 && run.code !== 1)) return ignored;
  for (const item of run.stdout.split('\0')) {
    if (item !== '') ignored.add(item.replace(/\/$/, ''));
  }
  return ignored;
}

/** Files git knows under `dir`: tracked and untracked, ignored ones left out. Null without git. */
export async function repositoryFiles(dir: string): Promise<string[] | null> {
  const run = await runGit(
    dir,
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--deduplicate'],
    { timeoutMs: 20_000, maxBuffer: 128 * 1024 * 1024 },
  );
  if (run === null || run.code !== 0) return null;
  return run.stdout.split('\0').filter((path) => path !== '');
}
