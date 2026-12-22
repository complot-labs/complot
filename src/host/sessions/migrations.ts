import type { Migration } from '../kernel/migrations';

/** Schema of the sessions domain. Append-only (see kernel/migrations.ts). */
export const sessionsMigrations: readonly Migration[] = [
  {
    name: 'threads-items-turns-queue',
    up: `
      CREATE TABLE sessions_threads (
        id TEXT PRIMARY KEY,
        scope_kind TEXT NOT NULL,
        scope_id TEXT,
        title TEXT NOT NULL,
        title_source TEXT NOT NULL,
        provider_id TEXT NOT NULL,
        controls TEXT NOT NULL,
        cwd TEXT NOT NULL,
        instructions TEXT,
        provider_session_id TEXT,
        fork_of TEXT,
        state TEXT NOT NULL,
        pending_request_id TEXT,
        unread INTEGER NOT NULL DEFAULT 0,
        preview TEXT,
        context TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        archived_at INTEGER
      ) STRICT;
      CREATE INDEX sessions_threads_scope
        ON sessions_threads (scope_kind, scope_id, updated_at);

      CREATE TABLE sessions_items (
        thread_id TEXT NOT NULL REFERENCES sessions_threads (id) ON DELETE CASCADE,
        seq INTEGER NOT NULL,
        id TEXT NOT NULL UNIQUE,
        turn_id TEXT,
        kind TEXT NOT NULL,
        data TEXT NOT NULL,
        PRIMARY KEY (thread_id, seq)
      ) STRICT;
      CREATE INDEX sessions_items_turn ON sessions_items (thread_id, turn_id);

      CREATE TABLE sessions_turns (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL REFERENCES sessions_threads (id) ON DELETE CASCADE,
        status TEXT NOT NULL,
        model TEXT,
        started_at INTEGER NOT NULL,
        ended_at INTEGER
      ) STRICT;
      CREATE INDEX sessions_turns_thread ON sessions_turns (thread_id, started_at);

      CREATE TABLE sessions_queue (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL REFERENCES sessions_threads (id) ON DELETE CASCADE,
        position INTEGER NOT NULL,
        text TEXT NOT NULL,
        attachments TEXT NOT NULL,
        created_at INTEGER NOT NULL
      ) STRICT;
      CREATE INDEX sessions_queue_thread ON sessions_queue (thread_id, position);

      CREATE TABLE sessions_provider_defaults (
        provider_id TEXT PRIMARY KEY,
        controls TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      ) STRICT;

      CREATE TABLE sessions_limits (
        provider_id TEXT PRIMARY KEY,
        data TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      ) STRICT;
    `,
  },
  {
    // The last list of its own commands each tool reported: a thread not started yet offers it.
    name: 'provider-commands',
    up: `
      CREATE TABLE sessions_provider_commands (
        provider_id TEXT PRIMARY KEY,
        data TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      ) STRICT;
    `,
  },
  {
    // Who a queued message came from (another agent, a routine), kept with it: after a
    // restart a routine's fire is not mistaken for the person's own message.
    name: 'queue-origins',
    up: `ALTER TABLE sessions_queue ADD COLUMN origin TEXT;`,
  },
  {
    // A thread moved to another tool in place: its next new session hears the conversation so
    // far (`from_provider`: the tool it ran on until then). Gone once that session has it.
    name: 'thread-carry',
    up: `
      CREATE TABLE sessions_carry (
        thread_id TEXT PRIMARY KEY REFERENCES sessions_threads (id) ON DELETE CASCADE,
        from_provider TEXT NOT NULL
      ) STRICT;
    `,
  },
  {
    // What a thread's tool was asking when the app closed (`Thread.lapsed`, as JSON), until the
    // person answers it, has it asked again or lets it go.
    name: 'thread-lapsed',
    up: `ALTER TABLE sessions_threads ADD COLUMN lapsed TEXT;`,
  },
];
