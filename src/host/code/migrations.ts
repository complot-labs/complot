import type { Migration } from '../kernel/migrations';

/** Append-only. */
export const codeMigrations: readonly Migration[] = [
  {
    name: 'create-code',
    up: `
      CREATE TABLE code_threads (
        thread_id TEXT PRIMARY KEY,
        project_id TEXT,
        kind TEXT NOT NULL,
        folder TEXT,
        repository INTEGER NOT NULL DEFAULT 0,
        branch TEXT,
        base_ref TEXT,
        wanted_base TEXT,
        state TEXT NOT NULL,
        step TEXT,
        failure TEXT,
        pending TEXT,
        pinned INTEGER NOT NULL DEFAULT 0,
        changes TEXT,
        active_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      ) STRICT;

      CREATE TABLE code_turns (
        turn_id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL,
        root TEXT NOT NULL,
        before_snapshot TEXT NOT NULL,
        after_snapshot TEXT,
        started_at INTEGER NOT NULL,
        ended_at INTEGER,
        changes TEXT
      ) STRICT;
      CREATE INDEX code_turns_thread ON code_turns (thread_id, started_at);

      CREATE TABLE code_drafts (
        key TEXT PRIMARY KEY,
        draft TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      ) STRICT;
    `,
  },
];
