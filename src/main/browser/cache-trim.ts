import { existsSync, renameSync } from 'node:fs';
import { lstat, readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Logger } from '../../node/log';

/**
 * A ceiling for what the agents' browsers keep on disk only to be faster: each agent has a
 * browser profile of its own, and nothing else bounds what their pages leave.
 *
 * WHAT THIS DELETES: inside `<session data>/Partitions/agent-<id>`, the folders of `CACHES` and
 * nothing beside them. Those hold copies of what the pages downloaded and of code made ready to
 * run; a browser without them only loads a page more slowly once. Cookies (`Network`), site
 * storage (`Local Storage`, `IndexedDB`, `Service Worker`, `Session Storage`, `File System`)
 * and every other name are never listed, so no sign-in is touched. A profile that is not an
 * agent's, a name that does not fit `PARTITION`, and a link in place of a folder are left alone.
 *
 * A profile not opened in this run has its cache folders moved aside first (a rename, so the
 * browser can never open half of one) and deleted under that name. One that was opened, with no
 * page awake, is cleared by the browser engine itself (`clear`). One with a page awake waits.
 */

/** The largest the caches of one agent's profile may be; past it they are cleared. */
export const CACHES_LIMIT = 200 * 1024 * 1024;
/** The browser engine keeps its cache of downloads under this by itself, in every profile. */
export const DOWNLOAD_CACHE_LIMIT = 100 * 1024 * 1024;

export const CACHES = [
  'Cache',
  'Code Cache',
  'GPUCache',
  'DawnGraphiteCache',
  'DawnWebGPUCache',
] as const;
/** A cache folder on its way out; one left by a stop halfway goes at the next look. */
const GONE = '.trimmed';

const PARTITION = /^agent-[a-z0-9][a-z0-9-]{0,63}$/;

/** `closed`: not opened in this run. `resting`: opened, no page awake. `busy`: a page is awake. */
export type ProfileUse = 'closed' | 'resting' | 'busy';

export interface TrimOptions {
  /** `<session data>/Partitions`. */
  readonly root: string;
  readonly log: Logger;
  readonly use: (partition: string) => ProfileUse;
  /** Clears the caches of an open profile, by the browser engine's own means. */
  readonly clear: (partition: string) => Promise<void>;
  readonly limit?: number;
}

/** Looks at every agent's profile once; returns the ones whose caches were cleared. */
export async function trimCaches(options: TrimOptions): Promise<string[]> {
  const { root, log } = options;
  const trimmed: string[] = [];
  let names: string[];
  try {
    names = await readdir(root);
  } catch {
    return trimmed;
  }
  for (const partition of names) {
    if (!PARTITION.test(partition)) continue;
    const folder = join(root, partition);
    try {
      if (!(await lstat(folder)).isDirectory()) continue;
      await sweep(folder);
      if (options.use(partition) === 'busy') continue;
      const bytes = await cachesSize(folder);
      if (bytes <= (options.limit ?? CACHES_LIMIT)) continue;
      // Asked again: a page may have opened while the folders were measured.
      const use = options.use(partition);
      if (use === 'busy') continue;
      if (use === 'resting') {
        await options.clear(partition);
      } else {
        // Nothing between the question and these renames: the profile cannot open meanwhile.
        for (const cache of CACHES) moveAside(join(folder, cache));
        await sweep(folder);
      }
      trimmed.push(partition);
      log.info('caches trimmed', { profile: partition, bytes, use });
    } catch (error) {
      log.warn('caches not trimmed', { profile: partition, error });
    }
  }
  return trimmed;
}

function moveAside(folder: string): void {
  if (existsSync(folder) && !existsSync(`${folder}${GONE}`)) renameSync(folder, `${folder}${GONE}`);
}

/** Deletes the cache folders that were moved aside, by their exact names. */
async function sweep(folder: string): Promise<void> {
  for (const cache of CACHES) {
    const gone = join(folder, `${cache}${GONE}`);
    if (await isFolder(gone)) await rm(gone, { recursive: true, force: true, maxRetries: 2 });
  }
}

async function cachesSize(folder: string): Promise<number> {
  let bytes = 0;
  for (const cache of CACHES) {
    if (await isFolder(join(folder, cache))) bytes += await sizeOf(join(folder, cache));
  }
  return bytes;
}

/** A real folder: a link or a junction is not followed, and so never cleared. */
async function isFolder(path: string): Promise<boolean> {
  try {
    const found = await lstat(path);
    return found.isDirectory() && !found.isSymbolicLink();
  } catch {
    return false;
  }
}

async function sizeOf(folder: string): Promise<number> {
  let bytes = 0;
  for (const entry of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) bytes += await sizeOf(path);
    else if (entry.isFile())
      bytes += await stat(path).then(
        (s) => s.size,
        () => 0,
      );
  }
  return bytes;
}
