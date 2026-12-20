/**
 * Added accounts over the migration and in use: a database from the build that first had
 * accounts (2932c1f: names only) gains the homes' tables and keeps its names; a home's folder is
 * made inside the app's accounts folder, keeps its path, and only such a folder is ever deleted;
 * a conversation keeps the account it began with.
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { OWN_HOME } from '../../shared/accounts';
import { openDatabase } from '../kernel/database';
import { runMigrations } from '../kernel/migrations';
import { HomeStore } from './homes';
import { accountsMigrations, LabelStore } from './labels';

const silent = { debug() {}, info() {}, warn() {}, error() {} } as never;
const folders: string[] = [];

afterEach(() => {
  for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function dataDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'complot-homes-'));
  folders.push(dir);
  return dir;
}

function migrated(dir: string) {
  const db = openDatabase(join(dir, 'complot.db'));
  runMigrations(db, [{ domain: 'accounts', migrations: accountsMigrations }], silent);
  return db;
}

describe('added accounts', () => {
  it('migrate onto the database of the first build with accounts, keeping its names', () => {
    const dir = dataDir();
    const before = openDatabase(join(dir, 'complot.db'));
    // That build's list: the names' table alone.
    runMigrations(
      before,
      [{ domain: 'accounts', migrations: accountsMigrations.slice(0, 1) }],
      silent,
    );
    new LabelStore(before).set('codex', 'mail:0011223344556677', 'Main');
    before.close();

    const after = migrated(dir);
    expect(new LabelStore(after).list()).toEqual([
      { providerId: 'codex', key: 'mail:0011223344556677', label: 'Main' },
    ]);
    const homes = new HomeStore(after, dir);
    expect(homes.list()).toEqual([]);
    expect(homes.defaults()).toEqual({});
    expect(
      runMigrations(after, [{ domain: 'accounts', migrations: accountsMigrations }], silent),
    ).toBe(0);
    after.close();
  });

  it('get a folder of their own that keeps its path over a restart, and hold no address', () => {
    const dir = dataDir();
    const db = migrated(dir);
    const homes = new HomeStore(db, dir, () => 1000);
    const home = homes.create('codex', 'a1b2c3d4');
    const folder = join(dir, 'accounts', 'codex', 'a1b2c3d4');
    expect(homes.folderOf(home.id)).toBe(folder);
    // The tool needs it to exist before it starts there (Codex refuses a missing CODEX_HOME).
    expect(existsSync(folder)).toBe(true);
    homes.read(home.id, {
      state: 'ready',
      account: 'ana.lopez@example.com',
      plan: 'Plus',
      reason: null,
    });
    expect(homes.get(home.id)).toMatchObject({ state: 'ready', account: 'ana.lopez@example.com' });
    db.close();

    const again = openDatabase(join(dir, 'complot.db'));
    const reopened = new HomeStore(again, dir);
    expect(reopened.folderOf('a1b2c3d4')).toBe(folder);
    // Who is in is asked of the tool again: the address was never written down.
    expect(reopened.get('a1b2c3d4')).toMatchObject({ state: 'checking', account: null });
    const dump = JSON.stringify(again.prepare('SELECT * FROM accounts_homes').all());
    expect(dump).not.toContain('@');
    again.close();
  });

  it('delete only the folder the app made, and send new conversations back to the own account', () => {
    const dir = dataDir();
    const db = migrated(dir);
    const homes = new HomeStore(db, dir);
    const home = homes.create('claude', 'cafe0001');
    writeFileSync(join(homes.folderOf(home.id) ?? '', 'settings.json'), '{}');
    homes.setDefault('claude', home.id);
    expect(homes.defaultOf('claude')).toBe(home.id);
    homes.remove(home.id);
    expect(existsSync(join(dir, 'accounts', 'claude', 'cafe0001'))).toBe(false);
    expect(homes.get(home.id)).toMatchObject({ removed: true });
    expect(homes.folderOf(home.id)).toBeNull();
    expect(homes.defaultOf('claude')).toBe(OWN_HOME);

    // A row that names a folder outside the app's own is refused, and that folder stays.
    const outside = join(dir, 'elsewhere');
    mkdirSync(outside);
    db.prepare(
      'INSERT INTO accounts_homes (id, provider_id, folder, created_at, removed_at) VALUES (?, ?, ?, ?, NULL)',
    ).run('feed0002', 'claude', outside, 1);
    expect(() => homes.remove('feed0002')).toThrow(/not one the app made/);
    expect(existsSync(outside)).toBe(true);
    db.close();
  });

  it('keep the account a conversation began with', () => {
    const dir = dataDir();
    const db = migrated(dir);
    const homes = new HomeStore(db, dir);
    const home = homes.create('grok', 'beef0003');
    expect(homes.adopt('t1', 'grok', OWN_HOME, false)).toBe(true);
    // Seen again: the first record stands.
    expect(homes.adopt('t1', 'grok', home.id, false)).toBe(false);
    // Picked before its first message: allowed.
    expect(homes.choose('t1', 'grok', home.id)).toBe(true);
    expect(homes.threadHomes()).toEqual({ t1: home.id });
    homes.begin('t1');
    expect(homes.choose('t1', 'grok', OWN_HOME)).toBe(false);
    expect(homes.threadHome('t1')).toEqual({ homeId: home.id, begun: true });
    // Removing the account leaves its conversations pointing at it.
    homes.remove(home.id);
    expect(homes.threadHome('t1')?.homeId).toBe(home.id);
    expect(homes.forget('t1')).toBe(true);
    expect(homes.threadHomes()).toEqual({});
    db.close();
  });

  it('tell the account a conversation ran on before, so it can say it goes on with another', () => {
    const dir = dataDir();
    const db = migrated(dir);
    const homes = new HomeStore(db, dir);
    const home = homes.create('grok', 'beef0004');
    // First session: nothing before.
    expect(homes.ranOn('t1', 'grok', OWN_HOME)).toBeNull();
    expect(homes.ranOn('t1', 'grok', OWN_HOME)).toBe(OWN_HOME);
    // The account in use changed: the one before is told, and the new one kept.
    expect(homes.ranOn('t1', 'grok', home.id)).toBe(OWN_HOME);
    expect(homes.threadHome('t1')).toEqual({ homeId: home.id, begun: true });
    // Moved to another tool: its accounts are another tool's, nothing to compare.
    expect(homes.ranOn('t1', 'codex', OWN_HOME)).toBeNull();
    db.close();
  });

  it("keep an agent's account for its tool, and drop it with the account, over a database without agents", () => {
    const dir = dataDir();
    const before = openDatabase(join(dir, 'complot.db'));
    // The build before agents had their own account: names, homes, defaults, threads.
    runMigrations(
      before,
      [{ domain: 'accounts', migrations: accountsMigrations.slice(0, 2) }],
      silent,
    );
    const earlier = new HomeStore(before, dir);
    const kept = earlier.create('claude', 'aa11bb22');
    earlier.setDefault('claude', kept.id);
    before.close();

    const db = migrated(dir);
    const homes = new HomeStore(db, dir);
    expect(homes.defaultOf('claude')).toBe('aa11bb22');
    expect(homes.agentHomes()).toEqual({});
    homes.setAgentHome('agent-1', 'claude', 'aa11bb22');
    expect(homes.agentHome('agent-1', 'claude')).toBe('aa11bb22');
    // Moved to another tool: that tool's account for new conversations, not this one.
    expect(homes.agentHome('agent-1', 'codex')).toBeNull();
    homes.remove('aa11bb22');
    expect(homes.agentHome('agent-1', 'claude')).toBeNull();
    expect(homes.agentHomes()).toEqual({});
    db.close();
  });

  it("keep an added account's usage apart, with its refusal until a turn completes", () => {
    const dir = dataDir();
    const db = migrated(dir);
    const homes = new HomeStore(db, dir, () => 1_000);
    const home = homes.create('codex', 'cc33dd44');
    expect(homes.get(home.id)?.limits).toBeNull();
    const figure = {
      providerId: 'codex',
      account: null,
      state: 'ok' as const,
      windows: [],
      updatedAt: 900,
      unavailable: null,
    };
    homes.setUsage(home.id, figure);
    homes.refused(home.id, 'Usage limit reached.');
    expect(homes.get(home.id)?.limits?.refusal).toEqual({
      text: 'Usage limit reached.',
      at: 1_000,
    });
    expect(homes.turnCompleted(home.id)).toBe(true);
    expect(homes.get(home.id)?.limits?.refusal).toBeNull();
    homes.usageFailed(home.id, 'codex', 'It did not answer');
    expect(homes.get(home.id)?.limits).toMatchObject({
      updatedAt: 900,
      error: 'It did not answer',
    });
    expect(homes.usageCheckedAt(home.id)).toBe(1_000);
    homes.remove(home.id);
    expect(homes.get(home.id)?.limits).toBeNull();
    db.close();
  });

  it("keeps a fork in its source's account, for good when it carries the conversation", () => {
    const dir = dataDir();
    const db = migrated(dir);
    const store = new HomeStore(db, dir);
    const home = store.create('claude', 'f00d0004');
    store.adopt('source', 'claude', home.id, true);
    expect(store.adoptFork('fork', 'claude', 'source', true)).toBe(true);
    expect(store.threadHome('fork')).toEqual({ homeId: home.id, begun: true });
    // Its conversation is only in that home: no other account can take it.
    expect(store.choose('fork', 'claude', OWN_HOME)).toBe(false);
    // A fork of a thread that never reached the tool carries nothing yet: it may still change.
    store.adopt('fresh', 'claude', home.id, false);
    expect(store.adoptFork('fresh-fork', 'claude', 'fresh', false)).toBe(true);
    expect(store.threadHome('fresh-fork')).toEqual({ homeId: home.id, begun: false });
    expect(store.choose('fresh-fork', 'claude', OWN_HOME)).toBe(true);
    // A source with no account recorded leaves the fork to the usual start.
    expect(store.adoptFork('stray', 'claude', 'unknown', true)).toBe(false);
    expect(store.threadHome('stray')).toBeNull();
    db.close();
  });
});
