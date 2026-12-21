import { readdir, readFile, stat } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import {
  type FolderFiles,
  isPageFile,
  readWebProject,
  type WebProject,
} from '../../shared/preview';

/** What the preview reads of a folder: small files only, a bounded number of names. */

const FILE_LIMIT = 1024 * 1024;
/** Folders a page of the project never lives in. */
const SKIP = new Set(['node_modules', 'bower_components', 'vendor', 'target', '__pycache__']);
/** How deep, and how many entries, a look for pages written by a command goes. */
const PAGE_DEPTH = 3;
const PAGE_ENTRIES = 3000;

async function json(path: string): Promise<unknown> {
  try {
    const text = await readFile(path, 'utf8');
    return text.length > FILE_LIMIT ? null : (JSON.parse(text) as unknown);
  } catch {
    return null;
  }
}

/** A folder's `package.json`, `app.json` and first-level names; null when it cannot be read. */
export async function readFolder(root: string): Promise<FolderFiles | null> {
  let names: string[];
  try {
    names = (await readdir(root)).slice(0, 2000);
  } catch {
    return null;
  }
  const lower = new Set(names.map((name) => name.toLowerCase()));
  return {
    root,
    manifest: lower.has('package.json') ? await json(join(root, 'package.json')) : null,
    appJson: lower.has('app.json') ? await json(join(root, 'app.json')) : null,
    names,
  };
}

/**
 * The web project the turn worked in: the nearest folder, from each changed
 * file up to the thread's folder, that is a web project (a monorepo's app);
 * else the thread's folder itself. Null when there is none.
 */
export async function webProjectFor(
  folder: string,
  changed: readonly string[],
): Promise<WebProject | null> {
  const looked = new Map<string, Promise<WebProject | null>>();
  const look = (dir: string): Promise<WebProject | null> => {
    const key = dir.toLowerCase();
    let known = looked.get(key);
    if (known === undefined) {
      known = readFolder(dir).then((files) => (files === null ? null : readWebProject(files)));
      looked.set(key, known);
    }
    return known;
  };
  for (const file of changed.slice(0, 50)) {
    let dir = dirname(file);
    for (let depth = 0; depth < 8; depth++) {
      const rel = relative(folder, dir);
      if (rel.startsWith('..') || /^[a-z]:/i.test(rel)) break;
      const project = await look(dir);
      if (project !== null) return project;
      if (rel === '') break;
      dir = dirname(dir);
    }
  }
  return look(folder);
}

/**
 * The page files under a folder written since a moment (a command may write
 * one without an edit step): absolute paths, the newest last.
 */
export async function pagesWrittenSince(folder: string, since: number): Promise<string[]> {
  const found: { path: string; at: number }[] = [];
  let entries = 0;
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > PAGE_DEPTH || entries > PAGE_ENTRIES) return;
    let list: import('node:fs').Dirent[];
    try {
      list = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of list) {
      if (++entries > PAGE_ENTRIES) return;
      if (entry.name.startsWith('.') || SKIP.has(entry.name)) continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) await walk(path, depth + 1);
      else if (entry.isFile() && isPageFile(entry.name)) {
        const info = await stat(path).catch(() => null);
        if (info !== null && info.mtimeMs >= since) found.push({ path, at: info.mtimeMs });
      }
    }
  };
  await walk(folder, 0);
  return found.sort((a, b) => a.at - b.at).map((item) => item.path);
}
