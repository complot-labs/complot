import type { Migration } from '../kernel/migrations';

export const settingsMigrations: readonly Migration[] = [
  {
    name: 'create-settings-values',
    up: `
      CREATE TABLE settings_values (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      ) STRICT;
    `,
  },
  {
    // The side panel of Agents gets its own open state and width. One pair was kept for both
    // sections until now: what was saved there is where Agents starts from, and Code keeps it.
    name: 'agents-panel-of-its-own',
    up: `
      INSERT OR IGNORE INTO settings_values (key, value, updated_at)
        SELECT 'workspace.agentsPanelOpen', value, updated_at
        FROM settings_values WHERE key = 'workspace.panelOpen';
      INSERT OR IGNORE INTO settings_values (key, value, updated_at)
        SELECT 'workspace.agentsPanelWidth', value, updated_at
        FROM settings_values WHERE key = 'workspace.panelWidth';
    `,
  },
];
