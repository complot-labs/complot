import { readdir } from 'node:fs/promises';
import { win32 } from 'node:path';
import type { SearchResult } from '../../shared/files';
import { findRepoRoot, repositoryFiles } from './git';
import { HEAVY_FOLDERS } from './list';

/**
 * Fuzzy file search under a root, for `@` mentions and the file picker. The
 * file list comes from git when the root is in a repository (tracked plus
 * untracked, ignored ones left out), otherwise from a bounded walk that never
 * enters heavy folders. Lists are cached per root until the watcher reports a
 * change or a short time passes.
 */

const WALK_LIMIT = 50_000;
const WALK_MS = 3000;
const INDEX_LIMIT = 200_000;
const CACHE_MS = 30_000;
const YIELD_EVERY = 4000;

export interface FileIndex {
  readonly paths: readonly string[];
  /** Lower-cased paths, same order. */
  readonly lower: readonly string[];
  readonly at: number;
}

const yieldToLoop = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

async function walk(root: string, cancelled: () => boolean): Promise<string[]> {
  const started = performance.now();
  const files: string[] = [];
  const queue: string[] = [''];
  while (queue.length > 0 && files.length < WALK_LIMIT) {
    if (cancelled() || performance.now() - started > WALK_MS) break;
    const relative = queue.shift() ?? '';
    let entries: import('node:fs').Dirent[];
    try {
      entries = await readdir(win32.join(root, relative), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const path = relative === '' ? entry.name : `${relative}/${entry.name}`;
      if (entry.isDirectory()) {
        if (!HEAVY_FOLDERS.has(entry.name.toLowerCase())) queue.push(path);
      } else if (entry.isFile()) {
        files.push(path);
        if (files.length >= WALK_LIMIT) break;
      }
    }
  }
  return files;
}

export class FileIndexes {
  readonly #cache = new Map<string, FileIndex>();
  readonly #loading = new Map<string, Promise<FileIndex>>();

  /** Forgets a root's list (the watcher saw a change). */
  invalidate(root: string): void {
    this.#cache.delete(root.toLowerCase());
  }

  async get(root: string, cancelled: () => boolean): Promise<FileIndex> {
    const key = root.toLowerCase();
    const cached = this.#cache.get(key);
    if (cached !== undefined && Date.now() - cached.at < CACHE_MS) return cached;
    const loading = this.#loading.get(key);
    if (loading !== undefined) return loading;
    const promise = (async () => {
      const fromGit = findRepoRoot(root) !== null ? await repositoryFiles(root) : null;
      const all = fromGit ?? (await walk(root, cancelled));
      const paths = all.length > INDEX_LIMIT ? all.slice(0, INDEX_LIMIT) : all;
      const index: FileIndex = {
        paths,
        lower: paths.map((path) => path.toLowerCase()),
        at: Date.now(),
      };
      if (!cancelled() || fromGit !== null) this.#cache.set(key, index);
      return index;
    })().finally(() => this.#loading.delete(key));
    this.#loading.set(key, promise);
    return promise;
  }
}

const SEPARATORS = new Set(['/', '\\', '_', '-', '.', ' ']);

function isUpper(char: string | undefined): boolean {
  return char !== undefined && char !== char.toLowerCase() && char === char.toUpperCase();
}

function isLower(char: string | undefined): boolean {
  return char !== undefined && char !== char.toUpperCase() && char === char.toLowerCase();
}

/** Positions of `query` in `lower` taken greedily from the left (from `start`), or null. */
function forward(query: string, lower: string, start: number): number[] | null {
  const positions: number[] = [];
  let at = start;
  for (const char of query) {
    const found = lower.indexOf(char, at);
    if (found === -1) return null;
    positions.push(found);
    at = found + 1;
  }
  return positions;
}

/** Positions taken greedily from the right: matches cluster toward the file name. */
function backward(query: string, lower: string): number[] | null {
  const positions: number[] = new Array(query.length);
  let at = lower.length - 1;
  for (let index = query.length - 1; index >= 0; index--) {
    const found = lower.lastIndexOf(query[index] ?? '', at);
    if (found === -1) return null;
    positions[index] = found;
    at = found - 1;
  }
  return positions;
}

function scoreOf(path: string, positions: readonly number[], baseStart: number): number {
  let score = 0;
  let previous = -2;
  for (const position of positions) {
    let bonus = 1;
    const before = path[position - 1];
    if (position === 0 || (before !== undefined && SEPARATORS.has(before))) {
      bonus += before === '/' || position === baseStart ? 10 : 8;
    } else if (isLower(before) && isUpper(path[position])) {
      bonus += 6;
    }
    if (position === previous + 1) bonus += 5;
    if (position >= baseStart) bonus += 2;
    if (previous >= 0) score -= Math.min(position - previous - 1, 10) * 0.3;
    score += bonus;
    previous = position;
  }
  return score - path.length * 0.02;
}

/**
 * Scores `path` against `query` (spaces ignored, case-insensitive): matches at
 * word starts, consecutive matches and matches in the file name rank higher.
 */
export function fuzzyMatch(
  query: string,
  path: string,
  lower = path.toLowerCase(),
): { score: number; matches: number[] } | null {
  const q = query.replace(/\s+/g, '').replace(/\\/g, '/').toLowerCase();
  if (q === '') return { score: 0, matches: [] };
  const baseStart = path.lastIndexOf('/') + 1;
  const candidates: number[][] = [];
  const left = forward(q, lower, 0);
  if (left === null) return null;
  candidates.push(left);
  const right = backward(q, lower);
  if (right !== null) candidates.push(right);
  const inName = forward(q, lower, baseStart);
  if (inName !== null) candidates.push(inName);
  let best: { score: number; matches: number[] } | null = null;
  for (const positions of candidates) {
    const score = scoreOf(path, positions, baseStart);
    if (best === null || score > best.score) best = { score, matches: positions };
  }
  if (best === null) return null;
  const name = lower.slice(baseStart);
  if (best.matches.every((position) => position >= baseStart)) best.score += 10;
  if (name.startsWith(q)) best.score += 15;
  const stem = name.includes('.') ? name.slice(0, name.lastIndexOf('.')) : name;
  if (stem === q || name === q) best.score += 25;
  return best;
}

export interface SearchOptions {
  readonly limit: number;
  readonly cancelled: () => boolean;
}

/** Ranks every path of the index. Yields to the event loop as it goes so others are served. */
export async function rankPaths(
  index: FileIndex,
  query: string,
  options: SearchOptions,
): Promise<{ results: SearchResult[]; truncated: boolean; cancelled: boolean }> {
  const found: SearchResult[] = [];
  const q = query.trim();
  if (q === '') {
    const shallow = index.paths
      .map((path) => ({ path, depth: path.split('/').length }))
      .sort((a, b) => a.depth - b.depth || a.path.localeCompare(b.path))
      .slice(0, options.limit)
      .map(({ path }) => ({ path, score: 0, matches: [] }));
    return { results: shallow, truncated: index.paths.length > options.limit, cancelled: false };
  }
  for (let i = 0; i < index.paths.length; i++) {
    if (i % YIELD_EVERY === 0 && i > 0) {
      await yieldToLoop();
      if (options.cancelled()) return { results: [], truncated: false, cancelled: true };
    }
    const path = index.paths[i] ?? '';
    const match = fuzzyMatch(q, path, index.lower[i]);
    if (match !== null)
      found.push({ path, score: Math.round(match.score * 100) / 100, matches: match.matches });
  }
  found.sort(
    (a, b) => b.score - a.score || a.path.length - b.path.length || a.path.localeCompare(b.path),
  );
  return {
    results: found.slice(0, options.limit),
    truncated: found.length > options.limit,
    cancelled: false,
  };
}
