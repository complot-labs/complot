import type { Database } from '../kernel/database';

/**
 * The undos of a thread's file changes, one row each (`code_undos`). An undo overwrites files, so
 * the folder as it stood just before is kept as a snapshot and the row says which: putting that
 * back is the same act the other way, and leaves a row of its own that names the one it reverses.
 * Rows are only ever added; which turns stand undone now is read from the whole list.
 */

export interface UndoRecord {
  readonly id: string;
  readonly threadId: string;
  /** The turns whose changes it is about, oldest first. */
  readonly turns: readonly string[];
  /** The snapshot of the folder as it was just before: what putting it back brings. */
  readonly kept: string;
  /** The files it wrote or removed, relative to the repository. */
  readonly paths: readonly string[];
  /** The record this one put back; null for an undo of turns. */
  readonly reverses: string | null;
  readonly at: number;
}

interface Row {
  id: string;
  thread_id: string;
  turns: string;
  kept: string;
  paths: string;
  reverses: string | null;
  at: number;
}

const list = (json: string): string[] => {
  try {
    const value = JSON.parse(json) as unknown;
    return Array.isArray(value) ? value.filter((item) => typeof item === 'string') : [];
  } catch {
    return [];
  }
};

const toRecord = (row: Row): UndoRecord => ({
  id: row.id,
  threadId: row.thread_id,
  turns: list(row.turns),
  kept: row.kept,
  paths: list(row.paths),
  reverses: row.reverses,
  at: row.at,
});

const COLUMNS = 'id, thread_id, turns, kept, paths, reverses, at';

/** The `code_undos` table. */
export class UndoStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  add(record: UndoRecord): void {
    this.#db
      .prepare(`INSERT INTO code_undos (${COLUMNS}, told) VALUES (?, ?, ?, ?, ?, ?, ?, 0)`)
      .run(
        record.id,
        record.threadId,
        JSON.stringify(record.turns),
        record.kept,
        JSON.stringify(record.paths),
        record.reverses,
        record.at,
      );
  }

  find(id: string): UndoRecord | null {
    const row = this.#db.prepare(`SELECT ${COLUMNS} FROM code_undos WHERE id = ?`).get(id) as
      | Row
      | undefined;
    return row === undefined ? null : toRecord(row);
  }

  /** Oldest first. */
  ofThread(threadId: string): UndoRecord[] {
    const rows = this.#db
      .prepare(`SELECT ${COLUMNS} FROM code_undos WHERE thread_id = ? ORDER BY rowid ASC`)
      .all(threadId) as unknown as Row[];
    return rows.map(toRecord);
  }

  /** What the thread's tool has not heard of yet, oldest first. */
  untold(threadId: string): UndoRecord[] {
    const rows = this.#db
      .prepare(
        `SELECT ${COLUMNS} FROM code_undos WHERE thread_id = ? AND told = 0 ORDER BY rowid ASC`,
      )
      .all(threadId) as unknown as Row[];
    return rows.map(toRecord);
  }

  told(ids: readonly string[]): void {
    const mark = this.#db.prepare('UPDATE code_undos SET told = 1 WHERE id = ?');
    for (const id of ids) mark.run(id);
  }

  removeThread(threadId: string): void {
    this.#db.prepare('DELETE FROM code_undos WHERE thread_id = ?').run(threadId);
  }
}

/** The records that still hold: nothing later that holds itself put them back. */
function holding(records: readonly UndoRecord[]): UndoRecord[] {
  const reversed = new Set<string>();
  const holds: UndoRecord[] = [];
  for (let at = records.length - 1; at >= 0; at--) {
    const record = records[at] as UndoRecord;
    if (reversed.has(record.id)) continue;
    holds.unshift(record);
    if (record.reverses !== null) reversed.add(record.reverses);
  }
  return holds;
}

/** Whether an undo holds still: it was not put back since. */
export function holds(records: readonly UndoRecord[], id: string): boolean {
  return holding(records).some((record) => record.id === id);
}

/** By turn, the undo that holds for it: the one to put back. A turn that is not undone is absent. */
export function undoneTurns(records: readonly UndoRecord[]): ReadonlyMap<string, string> {
  const undone = new Map<string, string>();
  for (const record of holding(records)) {
    if (record.reverses !== null) continue;
    for (const turn of record.turns) undone.set(turn, record.id);
  }
  return undone;
}

/** Names said in one line; past these the line counts. */
const NAMED = 30;

const names = (paths: readonly string[]): string => {
  const said = paths.slice(0, NAMED).join(', ');
  return paths.length > NAMED ? `${said} and ${paths.length - NAMED} more` : said;
};

/**
 * What the thread's tool hears with its next message about the files the person put back since
 * its last one: it still believes its edits are there. `untold`: the records it has not heard of,
 * `all`: every record of the thread. Null when, all told, no file moved.
 */
export function undoNote(untold: readonly UndoRecord[], all: readonly UndoRecord[]): string | null {
  const byId = new Map(all.map((record) => [record.id, record]));
  /** Whether the record took the tool's changes away, or brought them again. */
  const takesAway = (record: UndoRecord): boolean => {
    let away = true;
    let at: UndoRecord | undefined = record;
    while (at !== undefined && at.reverses !== null) {
      away = !away;
      at = byId.get(at.reverses);
    }
    return away;
  };
  const now = new Map<string, 'gone' | 'there'>();
  for (const record of untold) {
    const next = takesAway(record) ? 'gone' : 'there';
    for (const path of record.paths) {
      const before = now.get(path);
      // Undone and put back between two messages: for the tool nothing happened.
      if (before !== undefined && before !== next) now.delete(path);
      else now.set(path, next);
    }
  }
  const gone = [...now].flatMap(([path, state]) => (state === 'gone' ? [path] : [])).sort();
  const there = [...now].flatMap(([path, state]) => (state === 'there' ? [path] : [])).sort();
  if (gone.length === 0 && there.length === 0) return null;
  const parts = [
    ...(gone.length === 0
      ? []
      : [`undid changes of yours: ${names(gone)} went back to how they were before them`]),
    ...(there.length === 0 ? [] : [`put these files back with your changes: ${names(there)}`]),
  ];
  return `(From the app: the person ${parts.join(', and ')}. Read them again before you edit them.)`;
}
