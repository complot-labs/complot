import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { delimiter, join } from 'node:path';

/**
 * Child-process helpers shared by the git and hosting domains. Every process
 * is started hidden, with an argument array (no shell) unless a caller runs a
 * person-written script, and is stopped by the PID we started — never by name.
 */

/** Stops a process we started and everything it started. */
export function killTree(child: ChildProcess): void {
  const pid = child.pid;
  if (pid === undefined || child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === 'win32') {
    const killer = spawn('taskkill', ['/pid', String(pid), '/T', '/F'], {
      windowsHide: true,
      stdio: 'ignore',
    });
    killer.on('error', () => child.kill());
    return;
  }
  child.kill('SIGTERM');
}

/** Finds an executable on PATH, then in the given folders. Returns `null` when absent. */
export function findExecutable(
  names: readonly string[],
  extraFolders: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
): { path: string | null; searched: string[] } {
  const pathValue = env.PATH ?? env.Path ?? '';
  const folders = [
    ...pathValue.split(delimiter).filter((folder) => folder.trim() !== ''),
    ...extraFolders,
  ];
  const searched: string[] = [];
  for (const folder of folders) {
    const clean = folder.replace(/^"(.*)"$/, '$1');
    for (const name of names) {
      const candidate = join(clean, name);
      searched.push(candidate);
      try {
        if (existsSync(candidate)) return { path: candidate, searched };
      } catch {
        // An unreadable PATH entry is skipped.
      }
    }
  }
  return { path: null, searched };
}

/** Collects the last `limit` characters written to a stream. */
export class TailBuffer {
  #text = '';
  readonly #limit: number;

  constructor(limit: number) {
    this.#limit = limit;
  }

  push(chunk: string): void {
    this.#text += chunk;
    if (this.#text.length > this.#limit * 2) this.#text = this.#text.slice(-this.#limit);
  }

  get text(): string {
    return this.#text.length > this.#limit ? this.#text.slice(-this.#limit) : this.#text;
  }
}

/** Masks credentials that can appear in git or tool output (URLs with a password, tokens). */
export function scrub(text: string): string {
  return text
    .replace(/(https?:\/\/)([^\s/@:]+)(:[^\s/@]*)?@/gi, '$1***@')
    .replace(/\b(gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{20,})/g, '[redacted]');
}
