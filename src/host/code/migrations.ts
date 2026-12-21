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
  {
    // One request on several tools: the group, and one row per run (a thread, or the reason it
    // did not start). Added beside the tables above; nothing of theirs changes.
    name: 'create-code-groups',
    up: `
      CREATE TABLE code_groups (
        group_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        title TEXT NOT NULL,
        base_commit TEXT NOT NULL,
        base_ref TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        settled_at INTEGER
      ) STRICT;

      CREATE TABLE code_group_runs (
        run_id TEXT PRIMARY KEY,
        group_id TEXT NOT NULL,
        position INTEGER NOT NULL,
        thread_id TEXT,
        provider_id TEXT NOT NULL,
        model TEXT,
        failure TEXT,
        kept INTEGER NOT NULL DEFAULT 0,
        answer TEXT
      ) STRICT;
      CREATE INDEX code_group_runs_group ON code_group_runs (group_id, position);
      CREATE INDEX code_group_runs_thread ON code_group_runs (thread_id);
    `,
  },
  {
    // What deleted and archived threads leave to do on disk, written down before anything goes
    // so a start after a quit in the middle finishes it (`removals.ts`). Added beside the
    // tables above; nothing of theirs changes.
    name: 'create-code-removals',
    up: `
      CREATE TABLE code_removals (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        thread_id TEXT NOT NULL,
        mode TEXT NOT NULL,
        kind TEXT,
        folder TEXT,
        repository INTEGER NOT NULL DEFAULT 0,
        drop_folder INTEGER NOT NULL DEFAULT 0,
        aside TEXT,
        state TEXT NOT NULL DEFAULT 'waiting',
        error TEXT,
        told INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      ) STRICT;
      CREATE INDEX code_removals_thread ON code_removals (thread_id);
    `,
  },
  {
    // The undos of a thread's file changes and the snapshots of what each one overwrote
    // (`undos.ts`). Added beside the tables above; nothing of theirs changes.
    name: 'create-code-undos',
    up: `
      CREATE TABLE code_undos (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL,
        turns TEXT NOT NULL,
        kept TEXT NOT NULL,
        paths TEXT NOT NULL,
        reverses TEXT,
        at INTEGER NOT NULL,
        told INTEGER NOT NULL DEFAULT 0
      ) STRICT;
      CREATE INDEX code_undos_thread ON code_undos (thread_id);
    `,
  },
];
