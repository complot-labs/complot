/**
 * The names of accounts over the migration: a database made by the code before accounts existed
 * (2af5dd9, 99c4231: no `accounts` domain at all) gains its table and loses nothing; a name
 * survives a restart and a sign-out of the same account.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { accountKey } from '../../shared/accounts';
import { openDatabase } from '../kernel/database';
import { runMigrations } from '../kernel/migrations';
import { settingsMigrations } from '../settings/migrations';
import { accountsMigrations, LabelStore } from './labels';

const silent = { debug() {}, info() {}, warn() {}, error() {} } as never;
const folders: string[] = [];

afterEach(() => {
  for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function databaseFile(): string {
  const dir = mkdtempSync(join(tmpdir(), 'complot-labels-'));
  folders.push(dir);
  return join(dir, 'complot.db');
}

describe('account names', () => {
  it('migrate onto a database from before accounts, keeping what was there', () => {
    const file = databaseFile();
    const before = openDatabase(file);
    // What the earlier builds left: their own domains' tables, written to.
    runMigrations(before, [{ domain: 'settings', migrations: settingsMigrations }], silent);
    const tables = (db: ReturnType<typeof openDatabase>) =>
      (
        db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as {
          name: string;
        }[]
      ).map((row) => row.name);
    const old = tables(before);
    const ledger = before.prepare('SELECT domain, version, name FROM _migrations').all();
    before.close();

    const after = openDatabase(file);
    runMigrations(
      after,
      [
        { domain: 'settings', migrations: settingsMigrations },
        { domain: 'accounts', migrations: accountsMigrations },
      ],
      silent,
    );
    expect(tables(after)).toEqual(
      [
        ...old,
        'accounts_agents',
        'accounts_defaults',
        'accounts_homes',
        'accounts_labels',
        'accounts_threads',
      ].sort(),
    );
    const kept = after
      .prepare("SELECT domain, version, name FROM _migrations WHERE domain != 'accounts'")
      .all();
    expect(kept).toEqual(ledger);
    // Run again at the next start: nothing changes.
    expect(
      runMigrations(after, [{ domain: 'accounts', migrations: accountsMigrations }], silent),
    ).toBe(0);
    after.close();
  });

  it('are kept by tool and key, outlive a restart, and go when emptied', () => {
    const file = databaseFile();
    const key = accountKey('codex', 'ana.lopez@example.com');
    const first = openDatabase(file);
    runMigrations(first, [{ domain: 'accounts', migrations: accountsMigrations }], silent);
    const store = new LabelStore(first);
    expect(store.set('codex', key, '  Main \n', 1)).toEqual([
      { providerId: 'codex', key, label: 'Main' },
    ]);
    store.set('cursor', key, 'Work', 2);
    first.close();

    // A restart; then the same account signs in again: its key is the same, so is its name.
    const second = openDatabase(file);
    runMigrations(second, [{ domain: 'accounts', migrations: accountsMigrations }], silent);
    const again = new LabelStore(second);
    const signedInAgain = accountKey('codex', 'Ana.Lopez@example.com');
    expect(again.list().find((entry) => entry.key === signedInAgain)?.label).toBe('Main');
    expect(again.set('codex', key, 'Main 2', 3).map((entry) => entry.label)).toEqual([
      'Main 2',
      'Work',
    ]);
    expect(again.set('codex', key, '   ', 4)).toEqual([
      { providerId: 'cursor', key, label: 'Work' },
    ]);
    // The address itself is nowhere in the database.
    const raw = JSON.stringify(second.prepare('SELECT * FROM accounts_labels').all());
    expect(raw).not.toContain('example.com');
    second.close();
  });
});
