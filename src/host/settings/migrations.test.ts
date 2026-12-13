import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Logger } from '../../node/log';
import { openDatabase } from '../kernel/database';
import { runMigrations } from '../kernel/migrations';
import { settingsMigrations } from './migrations';
import { SettingsStore } from './store';

const silent: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => silent,
};

const dirs: string[] = [];
const databases: { close(): void }[] = [];
function tempDb(): string {
  const dir = mkdtempSync(join(tmpdir(), 'complot-settings-'));
  dirs.push(dir);
  return join(dir, 'complot.db');
}
afterEach(() => {
  for (const db of databases.splice(0)) db.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A database as the build before this change left it: its one settings migration, and values. */
function oldDatabase(file: string, values: Readonly<Record<string, unknown>>): void {
  const db = openDatabase(file);
  runMigrations(db, [{ domain: 'settings', migrations: settingsMigrations.slice(0, 1) }], silent);
  const put = db.prepare('INSERT INTO settings_values (key, value, updated_at) VALUES (?, ?, ?)');
  for (const [key, value] of Object.entries(values)) put.run(key, JSON.stringify(value), 1);
  db.close();
}

function opened(file: string): SettingsStore {
  const db = openDatabase(file);
  databases.push(db);
  runMigrations(db, [{ domain: 'settings', migrations: settingsMigrations }], silent);
  return new SettingsStore(db, silent);
}

describe('the side panel of Agents after the update', () => {
  it('starts as the person left the one panel both sections shared', () => {
    const file = tempDb();
    oldDatabase(file, { 'workspace.panelOpen': true, 'workspace.panelWidth': 912 });
    const settings = opened(file);
    expect(settings.get('workspace.agentsPanelOpen')).toBe(true);
    expect(settings.get('workspace.agentsPanelWidth')).toBe(912);
    // Code keeps what it had.
    expect(settings.get('workspace.panelOpen')).toBe(true);
    expect(settings.get('workspace.panelWidth')).toBe(912);
  });

  it('takes the defaults when nothing was saved, and then each section keeps its own', () => {
    const file = tempDb();
    oldDatabase(file, { 'workspace.section': 'agents' });
    const settings = opened(file);
    expect(settings.get('workspace.agentsPanelOpen')).toBe(false);
    expect(settings.get('workspace.agentsPanelWidth')).toBe(0);
    settings.set({ key: 'workspace.agentsPanelWidth', value: 520 });
    settings.set({ key: 'workspace.panelWidth', value: 700 });
    expect(settings.get('workspace.agentsPanelWidth')).toBe(520);
    expect(settings.get('workspace.panelWidth')).toBe(700);
  });
});
