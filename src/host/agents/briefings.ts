import type { Briefing, BriefingItem } from '../../shared/agents';
import type { Database } from '../kernel/database';

interface Row {
  id: string;
  agent_id: string;
  routine_id: string | null;
  run_id: string | null;
  thread_id: string | null;
  turn_id: string | null;
  item_id: string | null;
  since: number;
  until: number;
  state: string;
  needs_you: string;
  error: string | null;
  created_at: number;
  ended_at: number | null;
}

function toBriefing(row: Row): Briefing {
  return {
    id: row.id,
    agentId: row.agent_id,
    routineId: row.routine_id,
    runId: row.run_id,
    threadId: row.thread_id,
    turnId: row.turn_id,
    itemId: row.item_id,
    since: row.since,
    until: row.until,
    state: row.state as Briefing['state'],
    needsYou: JSON.parse(row.needs_you) as BriefingItem[],
    error: row.error,
    createdAt: row.created_at,
    endedAt: row.ended_at,
  };
}

/** Briefings kept; older ones are dropped. */
const KEPT = 200;

/** The briefings the chief of staff made. */
export class BriefingStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  get(id: string): Briefing | null {
    const row = this.#db.prepare('SELECT * FROM agents_briefings WHERE id = ?').get(id) as
      | Row
      | undefined;
    return row === undefined ? null : toBriefing(row);
  }

  /** Newest first. */
  list(limit: number): Briefing[] {
    const rows = this.#db
      .prepare('SELECT * FROM agents_briefings ORDER BY created_at DESC, rowid DESC LIMIT ?')
      .all(limit) as unknown as Row[];
    return rows.map(toBriefing);
  }

  /** The one being written, if any. */
  writing(): Briefing | null {
    const row = this.#db
      .prepare("SELECT * FROM agents_briefings WHERE state = 'writing' LIMIT 1")
      .get() as Row | undefined;
    return row === undefined ? null : toBriefing(row);
  }

  /** Where the last briefing's facts ended: the next one starts there. */
  lastUntil(): number | null {
    const row = this.#db
      .prepare(
        "SELECT MAX(until) AS at FROM agents_briefings WHERE state IN ('nothingNew', 'done')",
      )
      .get() as { at: number | null };
    return row.at;
  }

  /** The turns briefings spent: the engine's own, never news. */
  turnIds(): Set<string> {
    const rows = this.#db
      .prepare('SELECT turn_id FROM agents_briefings WHERE turn_id IS NOT NULL')
      .all() as unknown as { turn_id: string }[];
    return new Set(rows.map((row) => row.turn_id));
  }

  insert(briefing: Briefing): void {
    this.#db
      .prepare(
        `INSERT INTO agents_briefings (id, agent_id, routine_id, run_id, thread_id, turn_id, item_id,
           since, until, state, needs_you, error, created_at, ended_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        briefing.id,
        briefing.agentId,
        briefing.routineId,
        briefing.runId,
        briefing.threadId,
        briefing.turnId,
        briefing.itemId,
        briefing.since,
        briefing.until,
        briefing.state,
        JSON.stringify(briefing.needsYou),
        briefing.error,
        briefing.createdAt,
        briefing.endedAt,
      );
    this.#db
      .prepare(
        `DELETE FROM agents_briefings WHERE id NOT IN (
           SELECT id FROM agents_briefings ORDER BY created_at DESC, rowid DESC LIMIT ?)`,
      )
      .run(KEPT);
  }

  save(briefing: Briefing): void {
    this.#db
      .prepare(
        `UPDATE agents_briefings SET turn_id = ?, item_id = ?, state = ?, error = ?, ended_at = ?
         WHERE id = ?`,
      )
      .run(
        briefing.turnId,
        briefing.itemId,
        briefing.state,
        briefing.error,
        briefing.endedAt,
        briefing.id,
      );
  }

  /** At startup: briefings a previous host was writing will not finish. */
  abandon(now: number, error: string): Briefing[] {
    const rows = this.#db
      .prepare("SELECT * FROM agents_briefings WHERE state = 'writing'")
      .all() as unknown as Row[];
    const ended = rows.map((row) => ({
      ...toBriefing(row),
      state: 'failed' as const,
      error,
      endedAt: now,
    }));
    for (const briefing of ended) this.save(briefing);
    return ended;
  }
}
