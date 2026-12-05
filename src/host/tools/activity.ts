import type { ToolActivity, ToolOutcome } from '../../shared/tools';
import type { Database } from '../kernel/database';
import type { Migration } from '../kernel/migrations';

export const toolsMigrations: readonly Migration[] = [
  {
    name: 'activity',
    up: `
      CREATE TABLE tools_activity (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        at INTEGER NOT NULL,
        session_key TEXT NOT NULL,
        label TEXT NOT NULL,
        toolset TEXT NOT NULL,
        tool TEXT NOT NULL,
        target TEXT,
        outcome TEXT NOT NULL,
        duration_ms INTEGER NOT NULL,
        error TEXT
      ) STRICT;
      CREATE INDEX tools_activity_session ON tools_activity (session_key, id);
    `,
  },
];

/** Rows kept; older calls are dropped. */
const KEEP = 5000;
const PRUNE_EVERY = 200;
const TEXT_MAX = 300;

export type NewActivity = Omit<ToolActivity, 'id'>;

/** The record of every tool call. Never stores page text, typed text or secrets. */
export class ActivityLog {
  readonly #db: Database;
  #sincePrune = 0;

  constructor(db: Database) {
    this.#db = db;
  }

  add(entry: NewActivity): ToolActivity {
    const clean: NewActivity = {
      ...entry,
      label: clip(entry.label),
      target: entry.target === null ? null : clip(entry.target),
      error: entry.error === null ? null : clip(entry.error),
    };
    const result = this.#db
      .prepare(
        `INSERT INTO tools_activity
           (at, session_key, label, toolset, tool, target, outcome, duration_ms, error)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        clean.at,
        clean.sessionKey,
        clean.label,
        clean.toolset,
        clean.tool,
        clean.target,
        clean.outcome,
        Math.round(clean.durationMs),
        clean.error,
      );
    if (++this.#sincePrune >= PRUNE_EVERY) {
      this.#sincePrune = 0;
      this.#db
        .prepare('DELETE FROM tools_activity WHERE id <= (SELECT MAX(id) FROM tools_activity) - ?')
        .run(KEEP);
    }
    return { ...clean, id: Number(result.lastInsertRowid) };
  }

  list(params: {
    readonly sessionKey: string | null;
    readonly limit: number;
    readonly beforeId: number | null;
  }): ToolActivity[] {
    const before = params.beforeId ?? Number.MAX_SAFE_INTEGER;
    const rows =
      params.sessionKey === null
        ? this.#db
            .prepare('SELECT * FROM tools_activity WHERE id < ? ORDER BY id DESC LIMIT ?')
            .all(before, params.limit)
        : this.#db
            .prepare(
              'SELECT * FROM tools_activity WHERE session_key = ? AND id < ? ORDER BY id DESC LIMIT ?',
            )
            .all(params.sessionKey, before, params.limit);
    return rows.map((row) => ({
      id: Number(row.id),
      at: Number(row.at),
      sessionKey: String(row.session_key),
      label: String(row.label),
      toolset: String(row.toolset),
      tool: String(row.tool),
      target: row.target === null ? null : String(row.target),
      outcome: String(row.outcome) as ToolOutcome,
      durationMs: Number(row.duration_ms),
      error: row.error === null ? null : String(row.error),
    }));
  }
}

function clip(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > TEXT_MAX ? `${line.slice(0, TEXT_MAX - 1)}…` : line;
}
