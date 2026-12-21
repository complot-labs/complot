import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Logger } from '../../node/log';
import { CACHES, type ProfileUse, trimCaches } from './cache-trim';

const silent: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => silent,
};

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

const KEPT = [
  'Network/Cookies',
  'Local Storage/leveldb/000003.log',
  'IndexedDB/https_example.com_0.indexeddb.leveldb/000003.log',
  'Service Worker/CacheStorage/index.txt',
  'Session Storage/000003.log',
  'Preferences',
];

function profile(root: string, name: string, bytes: number): string {
  const folder = join(root, name);
  const put = (path: string, size: number): void => {
    mkdirSync(join(folder, path, '..'), { recursive: true });
    writeFileSync(join(folder, path), Buffer.alloc(size));
  };
  put('Cache/Cache_Data/f_000001', bytes);
  put('Code Cache/js/abc_0', 10);
  for (const path of KEPT) put(path, 1000);
  return folder;
}

function setup(use: Record<string, ProfileUse> = {}) {
  const root = mkdtempSync(join(tmpdir(), 'profiles-'));
  folders.push(root);
  const cleared: string[] = [];
  const trim = () =>
    trimCaches({
      root,
      log: silent,
      limit: 500,
      use: (name) => use[name] ?? 'closed',
      clear: async (name) => {
        cleared.push(name);
      },
    });
  return { root, trim, cleared };
}

describe("the ceiling of an agent's browser caches", () => {
  it('clears the caches over it and nothing else of the profile', async () => {
    const { root, trim } = setup();
    const big = profile(root, 'agent-big', 600);
    const small = profile(root, 'agent-small', 100);
    expect(await trim()).toEqual(['agent-big']);
    for (const cache of CACHES) {
      expect(existsSync(join(big, cache))).toBe(false);
      expect(existsSync(join(big, `${cache}.trimmed`))).toBe(false);
    }
    // Sign-ins and what the sites stored are all there.
    for (const path of KEPT) expect(existsSync(join(big, path))).toBe(true);
    expect(existsSync(join(small, 'Cache/Cache_Data/f_000001'))).toBe(true);
  });

  it('never touches a profile that is not an agent’s, nor one with a page awake', async () => {
    const { root, trim, cleared } = setup({ 'agent-awake': 'busy' });
    const person = profile(root, 'browser-person', 600);
    const other = profile(root, 'agent-Not An Agent', 600);
    const awake = profile(root, 'agent-awake', 600);
    expect(await trim()).toEqual([]);
    expect(cleared).toEqual([]);
    for (const folder of [person, other, awake]) {
      expect(existsSync(join(folder, 'Cache/Cache_Data/f_000001'))).toBe(true);
    }
  });

  it('leaves an open profile with no page awake to the browser engine', async () => {
    const { root, trim, cleared } = setup({ 'agent-open': 'resting' });
    const folder = profile(root, 'agent-open', 600);
    expect(await trim()).toEqual(['agent-open']);
    expect(cleared).toEqual(['agent-open']);
    // Its files are the engine's while it is open: none was moved or deleted here.
    expect(existsSync(join(folder, 'Cache/Cache_Data/f_000001'))).toBe(true);
  });

  it('leaves alone a profile a page opened in while it was measured', async () => {
    const { root } = setup();
    const folder = profile(root, 'agent-late', 600);
    const answers: ProfileUse[] = ['closed', 'busy'];
    const trimmed = await trimCaches({
      root,
      log: silent,
      limit: 500,
      use: () => answers.shift() ?? 'busy',
      clear: async () => undefined,
    });
    expect(trimmed).toEqual([]);
    expect(existsSync(join(folder, 'Cache/Cache_Data/f_000001'))).toBe(true);
  });

  it('finishes what a stop halfway left', async () => {
    const { root, trim } = setup();
    const folder = profile(root, 'agent-half', 100);
    mkdirSync(join(folder, 'Cache.trimmed'));
    writeFileSync(join(folder, 'Cache.trimmed', 'f_000001'), 'x');
    await trim();
    expect(existsSync(join(folder, 'Cache.trimmed'))).toBe(false);
    expect(existsSync(join(folder, 'Cache/Cache_Data/f_000001'))).toBe(true);
  });
});
