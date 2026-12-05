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
];
