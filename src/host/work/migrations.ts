import type { Migration } from '../kernel/migrations';

/** Append-only. */
export const workMigrations: readonly Migration[] = [
  {
    name: 'create-work',
    up: `
      CREATE TABLE work_pulls (
        thread_id TEXT PRIMARY KEY,
        data TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      ) STRICT;

      CREATE TABLE work_merges (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL,
        root TEXT NOT NULL,
        base TEXT NOT NULL,
        branch TEXT,
        head_commit TEXT NOT NULL,
        before_commit TEXT NOT NULL,
        after_commit TEXT NOT NULL,
        files INTEGER NOT NULL,
        at INTEGER NOT NULL,
        undone_at INTEGER
      ) STRICT;
      CREATE INDEX work_merges_thread ON work_merges (thread_id, at);

      CREATE TABLE work_tasks (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        provider_id TEXT NOT NULL,
        title TEXT NOT NULL,
        text TEXT NOT NULL,
        controls TEXT NOT NULL,
        base_ref TEXT,
        thread_id TEXT,
        created_at INTEGER NOT NULL,
        started_at INTEGER
      ) STRICT;
    `,
  },
  {
    // The issue a thread was started for, as `owner/name#number`.
    name: 'issues-of-threads',
    up: `
      ALTER TABLE work_tasks ADD COLUMN issue TEXT;

      CREATE TABLE work_issues (
        thread_id TEXT PRIMARY KEY,
        issue TEXT NOT NULL
      ) STRICT;
    `,
  },
];
