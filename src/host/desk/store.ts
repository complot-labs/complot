import { DESK_LIMITS, DESK_TOOLS, type DeskToolId } from '../../shared/desk';
import type { Database } from '../kernel/database';
import type { Migration } from '../kernel/migrations';

/** Append-only. */
export const deskMigrations: readonly Migration[] = [
  {
    name: 'create-desk',
    up: `
      CREATE TABLE desk_terminals (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        tool TEXT,
        name TEXT,
        topic TEXT,
        cwd TEXT NOT NULL,
        own_copy INTEGER NOT NULL DEFAULT 0,
        branch TEXT,
        base_ref TEXT,
        conversation TEXT,
        said INTEGER NOT NULL DEFAULT 0,
        thread_id TEXT,
        unread INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        active_at INTEGER NOT NULL,
        closed_at INTEGER
      ) STRICT;
      CREATE INDEX desk_terminals_project ON desk_terminals (project_id, closed_at);
      CREATE TABLE desk_layouts (
        place TEXT PRIMARY KEY,
        layout TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      ) STRICT;
    `,
  },
  {
    name: 'desk-returns',
    up: `
      ALTER TABLE desk_terminals ADD COLUMN running INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE desk_terminals ADD COLUMN at_work INTEGER NOT NULL DEFAULT 0;
      CREATE TABLE desk_run (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        young INTEGER NOT NULL,
        falls INTEGER NOT NULL
      ) STRICT;
    `,
  },
  {
    name: 'desk-hidden',
    up: 'ALTER TABLE desk_terminals ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;',
  },
];

/** A terminal as it is remembered: what brings it back, never what was said in it. */
export interface Kept {
  readonly id: string;
  readonly projectId: string;
  readonly tool: DeskToolId | null;
  /** The person's name for it. */
  name: string | null;
  /** What the tool last called its conversation. */
  topic: string | null;
  cwd: string;
  /** `cwd` is a copy made for this terminal, which goes with it when nothing would be lost. */
  ownCopy: boolean;
  branch: string | null;
  baseRef: string | null;
  /** The tool's own id for the conversation it is in; null: none, or not known for certain. */
  conversation: string | null;
  /** Something was said in it: the tool has something to bring back. */
  said: boolean;
  /** The chat thread this conversation came from. */
  threadId: string | null;
  unread: boolean;
  /** Its program runs, or did when the app closed: it comes back by itself. */
  running: boolean;
  /** It was in the middle of a turn when that was last written. */
  atWork: boolean;
  /** Off the screen until the person asks for it. */
  hidden: boolean;
  readonly createdAt: number;
  activeAt: number;
  closedAt: number | null;
}

interface Row {
  id: string;
  project_id: string;
  tool: string | null;
  name: string | null;
  topic: string | null;
  cwd: string;
  own_copy: number;
  branch: string | null;
  base_ref: string | null;
  conversation: string | null;
  said: number;
  thread_id: string | null;
  unread: number;
  running: number;
  at_work: number;
  hidden: number;
  created_at: number;
  active_at: number;
  closed_at: number | null;
}

function toKept(row: Row): Kept | null {
  if (row.tool !== null && !(DESK_TOOLS as readonly string[]).includes(row.tool)) return null;
  return {
    id: row.id,
    projectId: row.project_id,
    tool: row.tool as DeskToolId | null,
    name: row.name,
    topic: row.topic,
    cwd: row.cwd,
    ownCopy: row.own_copy === 1,
    branch: row.branch,
    baseRef: row.base_ref,
    conversation: row.conversation,
    said: row.said === 1,
    threadId: row.thread_id,
    unread: row.unread === 1,
    running: row.running === 1,
    atWork: row.at_work === 1,
    hidden: row.hidden === 1,
    createdAt: row.created_at,
    activeAt: row.active_at,
    closedAt: row.closed_at,
  };
}

export class DeskStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  /** Every terminal, the closed ones that can come back too, oldest first. */
  all(): Kept[] {
    const rows = this.#db
      .prepare('SELECT * FROM desk_terminals ORDER BY created_at ASC, rowid ASC')
      .all() as unknown as Row[];
    return rows.map(toKept).filter((kept) => kept !== null);
  }

  save(kept: Kept): void {
    this.#db
      .prepare(
        `INSERT INTO desk_terminals (id, project_id, tool, name, topic, cwd, own_copy, branch, base_ref,
           conversation, said, thread_id, unread, running, at_work, hidden,
           created_at, active_at, closed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET name = excluded.name, topic = excluded.topic,
           cwd = excluded.cwd, own_copy = excluded.own_copy, branch = excluded.branch,
           base_ref = excluded.base_ref, conversation = excluded.conversation,
           said = excluded.said, thread_id = excluded.thread_id, unread = excluded.unread,
           running = excluded.running, at_work = excluded.at_work,
           hidden = excluded.hidden,
           active_at = excluded.active_at, closed_at = excluded.closed_at`,
      )
      .run(
        kept.id,
        kept.projectId,
        kept.tool,
        kept.name,
        kept.topic,
        kept.cwd,
        kept.ownCopy ? 1 : 0,
        kept.branch,
        kept.baseRef,
        kept.conversation,
        kept.said ? 1 : 0,
        kept.threadId,
        kept.unread ? 1 : 0,
        kept.running ? 1 : 0,
        kept.atWork ? 1 : 0,
        kept.hidden ? 1 : 0,
        kept.createdAt,
        kept.activeAt,
        kept.closedAt,
      );
  }

  /**
   * The app has just opened. How many times in a row before this one it closed by itself within
   * its first minute (`settled`).
   */
  opened(): number {
    const before = this.#db.prepare('SELECT young, falls FROM desk_run WHERE id = 1').get() as
      | { young: number; falls: number }
      | undefined;
    const falls = before?.young === 1 ? before.falls + 1 : 0;
    this.#keepRun(1, falls);
    return falls;
  }

  /** It is past its first minute, or it closes as it was asked to. */
  settled(): void {
    this.#keepRun(0, 0);
  }

  #keepRun(young: number, falls: number): void {
    this.#db
      .prepare(
        `INSERT INTO desk_run (id, young, falls) VALUES (1, ?, ?)
         ON CONFLICT (id) DO UPDATE SET young = excluded.young, falls = excluded.falls`,
      )
      .run(young, falls);
  }

  remove(id: string): void {
    this.#db.prepare('DELETE FROM desk_terminals WHERE id = ?').run(id);
  }

  /** The layout of a place as it was saved; null when none was, or it cannot be read. */
  layout(place: string): unknown {
    const row = this.#db.prepare('SELECT layout FROM desk_layouts WHERE place = ?').get(place) as
      | { layout: string }
      | undefined;
    if (row === undefined) return null;
    try {
      return JSON.parse(row.layout) as unknown;
    } catch {
      return null;
    }
  }

  saveLayout(place: string, layout: unknown, now: number): void {
    this.#db
      .prepare(
        `INSERT INTO desk_layouts (place, layout, updated_at) VALUES (?, ?, ?)
         ON CONFLICT (place) DO UPDATE SET layout = excluded.layout, updated_at = excluded.updated_at`,
      )
      .run(place, JSON.stringify(layout), now);
  }

  removeLayout(place: string): void {
    this.#db.prepare('DELETE FROM desk_layouts WHERE place = ?').run(place);
  }
}

/** The closed ones of a project that may come back, latest first. */
export function closedOf(all: Iterable<Kept>, projectId: string): Kept[] {
  return [...all]
    .filter((kept) => kept.projectId === projectId && kept.closedAt !== null)
    .sort((a, b) => (b.closedAt ?? 0) - (a.closedAt ?? 0))
    .slice(0, DESK_LIMITS.closed);
}
