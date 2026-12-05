import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Logger } from '../../node/log';
import { openDatabase } from './database';
import { MigrationError, runMigrations } from './migrations';

const silent: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => silent,
};

const dirs: string[] = [];
function tempDb() {
  const dir = mkdtempSync(join(tmpdir(), 'complot-unit-'));
  dirs.push(dir);
  return join(dir, 'test.db');
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('database', () => {
  it('opens in WAL mode with foreign keys on', () => {
    const db = openDatabase(tempDb());
    expect(db.prepare('PRAGMA journal_mode').get()).toEqual({ journal_mode: 'wal' });
    expect(db.prepare('PRAGMA foreign_keys').get()).toEqual({ foreign_keys: 1 });
    db.close();
  });
});

describe('migrations', () => {
  const first = { name: 'create', up: 'CREATE TABLE notes_items (id INTEGER PRIMARY KEY) STRICT;' };
  const second = { name: 'add-title', up: 'ALTER TABLE notes_items ADD COLUMN title TEXT;' };

  it('applies each domain in order, once', () => {
    const file = tempDb();
    let db = openDatabase(file);
    expect(runMigrations(db, [{ domain: 'notes', migrations: [first] }], silent)).toBe(1);
    db.close();
    db = openDatabase(file);
    expect(runMigrations(db, [{ domain: 'notes', migrations: [first, second] }], silent)).toBe(1);
    expect(runMigrations(db, [{ domain: 'notes', migrations: [first, second] }], silent)).toBe(0);
    db.prepare('INSERT INTO notes_items (title) VALUES (?)').run('hello');
    db.close();
  });

  it('refuses a renamed or reordered migration', () => {
    const db = openDatabase(tempDb());
    runMigrations(db, [{ domain: 'notes', migrations: [first] }], silent);
    expect(() =>
      runMigrations(db, [{ domain: 'notes', migrations: [{ ...second, name: 'other' }] }], silent),
    ).toThrow(MigrationError);
    db.close();
  });

  it('rolls back a failing migration with its ledger row', () => {
    const db = openDatabase(tempDb());
    const broken = { name: 'broken', up: 'CREATE TABLE notes_x (a); THIS IS NOT SQL;' };
    expect(() => runMigrations(db, [{ domain: 'notes', migrations: [broken] }], silent)).toThrow();
    expect(
      db.prepare("SELECT name FROM sqlite_master WHERE name = 'notes_x'").get(),
    ).toBeUndefined();
    expect(db.prepare('SELECT COUNT(*) AS n FROM _migrations').get()).toEqual({ n: 0 });
    db.close();
  });

  it('keeps domains independent', () => {
    const db = openDatabase(tempDb());
    const applied = runMigrations(
      db,
      [
        { domain: 'notes', migrations: [first] },
        {
          domain: 'tags',
          migrations: [{ name: 'create', up: 'CREATE TABLE tags_items (id INTEGER) STRICT;' }],
        },
      ],
      silent,
    );
    expect(applied).toBe(2);
    db.close();
  });
});
