import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Logger } from '../../node/log';
import { startKernel } from '../kernel/kernel';
import { setDriverLoadersForTests } from '../sessions';
import { Copies, DAY_MS, ROOM_LEFT } from './copies';
import { DailyCopy } from './daily';
import { faultOf, StorageError } from './fault';
import { finishRestore, restoreCopy } from './restore';
import { writeCopy } from './snapshot';

const silent: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => silent,
};

beforeAll(() => setDriverLoadersForTests({}));
afterAll(() => setDriverLoadersForTests(null));

const folders: string[] = [];
const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const task of cleanup.splice(0).reverse()) await task();
  for (const folder of folders.splice(0)) {
    rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

function folder(): string {
  const dir = mkdtempSync(join(tmpdir(), 'complot-storage-'));
  folders.push(dir);
  return dir;
}

/** A database of the app with one setting changed, closed. */
async function seeded(version?: string): Promise<string> {
  const dir = folder();
  const kernel = await startKernel({ dataDir: dir, log: silent, ...(version ? { version } : {}) });
  kernel.settings.set({ key: 'general.language', value: 'es' });
  await kernel.stop();
  return dir;
}

const names = (dir: string): string[] =>
  existsSync(join(dir, 'copies')) ? readdirSync(join(dir, 'copies')).sort() : [];

const copiesOf = (dir: string, now?: () => number) =>
  new Copies({
    dataDir: dir,
    log: silent,
    freeBytes: () => ROOM_LEFT * 4,
    ...(now ? { now } : {}),
  });

const languageIn = (file: string): unknown => {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return db.prepare("SELECT value FROM settings_values WHERE key = 'general.language'").get();
  } finally {
    db.close();
  }
};

// Whole databases are opened, copied and checked: slow on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

describe('copies of the database', () => {
  it('are whole while the app goes on writing, with what the log still holds', async () => {
    const dir = folder();
    const db = new DatabaseSync(join(dir, 'complot.db'));
    cleanup.push(() => db.close());
    db.exec('PRAGMA journal_mode = WAL; CREATE TABLE t (n INTEGER) STRICT;');
    db.exec('INSERT INTO t VALUES (1), (2)');
    const target = join(dir, 'copy.db');
    await writeCopy(join(dir, 'complot.db'), target);
    db.exec('INSERT INTO t VALUES (3)');
    const copy = new DatabaseSync(target, { readOnly: true });
    expect(copy.prepare('SELECT COUNT(*) AS n FROM t').get()).toEqual({ n: 2 });
    copy.close();
  });

  it('are never made from a damaged database, and nothing unfinished stays', async () => {
    const dir = folder();
    writeFileSync(join(dir, 'complot.db'), 'this is not a database at all, only some words');
    expect(await copiesOf(dir).day()).toBe(false);
    expect(names(dir)).toEqual([]);
  });

  it('keep the last three, and nothing of another name is touched', async () => {
    const dir = await seeded();
    let at = Date.UTC(2026, 11, 1, 8, 0, 0);
    const copies = new Copies({
      dataDir: dir,
      log: silent,
      now: () => at,
      freeBytes: () => ROOM_LEFT * 4,
      write: async (source, target) => copyFileSync(source, target),
    });
    mkdirSync(join(dir, 'copies'), { recursive: true });
    const others = ['mine.db', 'complot-20200101-000000-day.db.bak', 'complot.db'];
    for (const name of others) writeFileSync(join(dir, 'copies', name), 'mine');
    mkdirSync(join(dir, 'copies', 'complot-20200101-000000-day.db'));
    for (let day = 0; day < 5; day++) {
      expect(await copies.day()).toBe(true);
      at += DAY_MS;
    }
    expect(names(dir)).toEqual(
      [
        ...others,
        // A folder of that name is not a copy: it stays.
        'complot-20200101-000000-day.db',
        'complot-20261203-080000-day.db',
        'complot-20261204-080000-day.db',
        'complot-20261205-080000-day.db',
      ].sort(),
    );
  });

  it('are not made on a nearly full disk, nor when it fills on the way; the older ones stay', async () => {
    const dir = await seeded();
    expect(await copiesOf(dir, () => Date.UTC(2026, 11, 1)).day()).toBe(true);
    const nearlyFull = new Copies({ dataDir: dir, log: silent, freeBytes: () => ROOM_LEFT });
    expect(await nearlyFull.day()).toBe(false);
    const fills = new Copies({
      dataDir: dir,
      log: silent,
      freeBytes: () => ROOM_LEFT * 4,
      write: async (_source, target) => {
        writeFileSync(target, 'half of it');
        throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' });
      },
    });
    expect(await fills.day()).toBe(false);
    expect(names(dir)).toEqual(['complot-20261201-000000-day.db']);
  });

  it('are made once before the first migration of a version, and never with nothing to migrate', async () => {
    const dir = await seeded('1.0.0');
    // A new database has nothing to keep, and a start with nothing to do copies nothing.
    const again = await startKernel({ dataDir: dir, log: silent, version: '1.0.1' });
    await again.stop();
    expect(names(dir)).toEqual([]);

    // The ledger as an older version left it: the last step of one domain is still to come.
    const db = new DatabaseSync(join(dir, 'complot.db'));
    db.exec("DELETE FROM _migrations WHERE domain = 'dock' AND version > 0");
    db.exec('DROP TABLE IF EXISTS dock_layouts; DROP TABLE IF EXISTS dock_history');
    db.close();
    const failed = await startKernel({ dataDir: dir, log: silent, version: '1.0.2' }).then(
      (kernel) => kernel.stop(),
      () => undefined,
    );
    expect(failed).toBeUndefined();
    expect(names(dir)).toHaveLength(1);
    expect(names(dir)[0]).toMatch(/^complot-\d{8}-\d{6}-before-1[.]0[.]2[.]db$/);
  });
});

describe('a database that cannot be used', () => {
  it('is said as damaged, and a copy put back in its place starts; the failed one is kept', async () => {
    const dir = await seeded();
    const copies = copiesOf(dir);
    expect(await copies.day()).toBe(true);
    const damaged = Buffer.from('damaged by something else entirely, not a database');
    writeFileSync(join(dir, 'complot.db'), damaged);

    const error = await startKernel({ dataDir: dir, log: silent }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(StorageError);
    const fault = faultOf(error, copies.list());
    expect(fault).toMatchObject({ kind: 'damaged', refused: null });
    expect(fault.copies).toHaveLength(1);
    // Nothing was touched by failing.
    expect(readFileSync(join(dir, 'complot.db')).equals(damaged)).toBe(true);

    const name = fault.copies[0]?.name ?? '';
    expect(await restoreCopy(name, { dataDir: dir, copies, log: silent })).toBeNull();
    // The database, with whatever log stood beside it.
    const aside = readdirSync(join(dir, 'set-aside')).filter((file) => file.endsWith('.db'));
    expect(aside).toHaveLength(1);
    expect(readFileSync(join(dir, 'set-aside', aside[0] ?? '')).equals(damaged)).toBe(true);
    // The copy is still there, and the app starts on what it held.
    expect(copies.list()).toHaveLength(1);
    const kernel = await startKernel({ dataDir: dir, log: silent });
    expect(kernel.settings.get('general.language')).toBe('es');
    await kernel.stop();
  });

  it('is said as an update that failed when a migration throws, with its data as it was', async () => {
    const dir = await seeded();
    const db = new DatabaseSync(join(dir, 'complot.db'));
    // The last step of a domain, still to come, finds its table there already: it throws.
    db.exec("DELETE FROM _migrations WHERE domain = 'settings'");
    db.close();
    const error = await startKernel({ dataDir: dir, log: silent, version: '2.0.0' }).catch(
      (e: unknown) => e,
    );
    expect(faultOf(error, []).kind).toBe('update');
    expect(names(dir)).toHaveLength(1);
    expect(languageIn(join(dir, 'complot.db'))).toEqual({ value: '"es"' });
    // Tried again: the copy of this version is there already, no other takes a place.
    await startKernel({ dataDir: dir, log: silent, version: '2.0.0' }).catch(() => undefined);
    expect(names(dir)).toHaveLength(1);
  });

  it('is said as a full disk when that is why', () => {
    const full = Object.assign(new Error('database or disk is full'), { errcode: 13 });
    expect(faultOf(new StorageError('full', full), []).kind).toBe('full');
  });
});

describe('a restore that cannot be done', () => {
  it('changes nothing: a name that is not a copy, a damaged copy, no room', async () => {
    const dir = await seeded();
    let at = Date.UTC(2026, 11, 1);
    const copies = copiesOf(dir, () => at);
    await copies.day();
    at += DAY_MS;
    const bad = 'complot-20261202-000000-day.db';
    writeFileSync(join(dir, 'copies', bad), 'not a database');
    const before = readFileSync(join(dir, 'complot.db'));
    const options = { dataDir: dir, copies, log: silent };

    expect(await restoreCopy('../complot.db', options)).toBe('failed');
    expect(await restoreCopy(bad, options)).toBe('damaged');
    const full = {
      ...options,
      copyFile: (_from: string, to: string) => {
        writeFileSync(to, 'half');
        throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' });
      },
    };
    expect(await restoreCopy('complot-20261201-000000-day.db', full)).toBe('full');
    expect(readFileSync(join(dir, 'complot.db')).equals(before)).toBe(true);
    expect(readdirSync(dir)).not.toContain('complot.db.restoring');
    expect(readdirSync(dir)).not.toContain('set-aside');
  });

  it('is finished at the next start when it stopped after the failed one was moved away', () => {
    const dir = folder();
    writeFileSync(join(dir, 'complot.db.restoring'), 'whole');
    finishRestore(dir, silent);
    expect(readFileSync(join(dir, 'complot.db'), 'utf8')).toBe('whole');
    // With a database in place, what a stopped restore left is never put over it.
    writeFileSync(join(dir, 'complot.db.restoring'), 'other');
    finishRestore(dir, silent);
    expect(readFileSync(join(dir, 'complot.db'), 'utf8')).toBe('whole');
  });
});

describe('the copy of the day', () => {
  const hour = 60 * 60_000;

  function daily(made = true) {
    let due = true;
    let quiet = false;
    let count = 0;
    const copy = new DailyCopy({
      copies: {
        dayDue: () => due,
        day: async () => {
          count++;
          due = !made;
          return made;
        },
      },
      quiet: () => quiet,
      log: silent,
    });
    return {
      copy,
      count: () => count,
      rest: () => {
        quiet = true;
      },
    };
  }

  it('waits for a moment with nothing at work, but not for ever', async () => {
    const calm = daily();
    await calm.copy.look(0);
    expect(calm.count()).toBe(0);
    calm.rest();
    await calm.copy.look(hour);
    expect(calm.count()).toBe(1);

    const busy = daily();
    await busy.copy.look(0);
    await busy.copy.look(5 * hour);
    expect(busy.count()).toBe(0);
    await busy.copy.look(6 * hour);
    expect(busy.count()).toBe(1);
  });

  it('that could not be made is not tried at every look', async () => {
    const full = daily(false);
    full.rest();
    await full.copy.look(0);
    await full.copy.look(hour);
    expect(full.count()).toBe(1);
    await full.copy.look(25 * hour);
    expect(full.count()).toBe(2);
  });
});
