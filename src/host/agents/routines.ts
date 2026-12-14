import type { Routine, RoutineRun, RoutineSchedule, RunOutcome } from '../../shared/agents';
import type { Database } from '../kernel/database';

/** Runs kept per routine; older ones are dropped. */
export const RUNS_KEPT = 200;

/** A routine as stored: the contract's shape without `running`, plus its interval anchor. */
export interface RoutineRecord extends Omit<Routine, 'running'> {
  /** When an interval without allowed hours started counting. */
  readonly anchor: number;
}

interface RoutineRow {
  id: string;
  agent_id: string;
  name: string;
  instruction: string;
  schedule: string;
  time_zone: string;
  target: string;
  thread_id: string | null;
  active: number;
  paused_reason: string | null;
  created_by: string;
  anchor: number;
  next_run_at: number | null;
  last_run_at: number | null;
  last_outcome: string | null;
  failures: number;
  briefing: number;
  created_at: number;
  updated_at: number;
}

interface RunRow {
  id: string;
  routine_id: string;
  agent_id: string;
  thread_id: string | null;
  turn_id: string | null;
  scheduled_for: number;
  started_at: number | null;
  ended_at: number | null;
  outcome: string;
  catch_up: number;
  missed_count: number;
  error: string | null;
  nothing_new: number;
  held_reason?: string | null;
  held_since?: number | null;
}

function toRecord(row: RoutineRow): RoutineRecord {
  return {
    id: row.id,
    agentId: row.agent_id,
    name: row.name,
    instruction: row.instruction,
    schedule: JSON.parse(row.schedule) as RoutineSchedule,
    timeZone: row.time_zone,
    target: row.target === 'own' ? 'own' : 'main',
    threadId: row.thread_id,
    active: row.active === 1,
    pausedReason: row.paused_reason as RoutineRecord['pausedReason'],
    createdBy: row.created_by === 'agent' ? 'agent' : 'person',
    anchor: row.anchor,
    nextRunAt: row.next_run_at,
    lastRunAt: row.last_run_at,
    lastOutcome: row.last_outcome as RunOutcome | null,
    failures: row.failures,
    briefing: row.briefing === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toRun(row: RunRow): RoutineRun {
  return {
    id: row.id,
    routineId: row.routine_id,
    agentId: row.agent_id,
    threadId: row.thread_id,
    turnId: row.turn_id,
    scheduledFor: row.scheduled_for,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    outcome: row.outcome as RoutineRun['outcome'],
    catchUp: row.catch_up === 1,
    missedCount: row.missed_count,
    error: row.error,
    nothingNew: row.nothing_new === 1,
    heldBy:
      row.held_reason === 'running' || row.held_reason === 'waiting'
        ? { reason: row.held_reason, since: row.held_since ?? row.scheduled_for }
        : null,
  };
}

const ROUTINE_COLUMNS = [
  'id',
  'agent_id',
  'name',
  'instruction',
  'schedule',
  'time_zone',
  'target',
  'thread_id',
  'active',
  'paused_reason',
  'created_by',
  'anchor',
  'next_run_at',
  'last_run_at',
  'last_outcome',
  'failures',
  'briefing',
  'created_at',
  'updated_at',
] as const;

function routineValues(r: RoutineRecord): (string | number | null)[] {
  return [
    r.id,
    r.agentId,
    r.name,
    r.instruction,
    JSON.stringify(r.schedule),
    r.timeZone,
    r.target,
    r.threadId,
    r.active ? 1 : 0,
    r.pausedReason,
    r.createdBy,
    r.anchor,
    r.nextRunAt,
    r.lastRunAt,
    r.lastOutcome,
    r.failures,
    r.briefing ? 1 : 0,
    r.createdAt,
    r.updatedAt,
  ];
}

export class RoutineStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  list(agentId: string | null): RoutineRecord[] {
    const rows = (agentId === null
      ? this.#db.prepare('SELECT * FROM agents_routines ORDER BY created_at').all()
      : this.#db
          .prepare('SELECT * FROM agents_routines WHERE agent_id = ? ORDER BY created_at')
          .all(agentId)) as unknown as RoutineRow[];
    return rows.map(toRecord);
  }

  /** Active routines of agents that are not paused: what the scheduler watches. */
  schedulable(): RoutineRecord[] {
    const rows = this.#db
      .prepare(
        `SELECT r.* FROM agents_routines r JOIN agents_agents a ON a.id = r.agent_id
         WHERE r.active = 1 AND a.paused = 0`,
      )
      .all() as unknown as RoutineRow[];
    return rows.map(toRecord);
  }

  get(id: string): RoutineRecord | null {
    const row = this.#db.prepare('SELECT * FROM agents_routines WHERE id = ?').get(id) as
      | RoutineRow
      | undefined;
    return row === undefined ? null : toRecord(row);
  }

  insert(record: RoutineRecord): void {
    this.#db
      .prepare(
        `INSERT INTO agents_routines (${ROUTINE_COLUMNS.join(', ')}) VALUES (${ROUTINE_COLUMNS.map(() => '?').join(', ')})`,
      )
      .run(...routineValues(record));
  }

  save(record: RoutineRecord): void {
    const values = routineValues(record);
    this.#db
      .prepare(
        `UPDATE agents_routines SET ${ROUTINE_COLUMNS.slice(1)
          .map((c) => `${c} = ?`)
          .join(', ')} WHERE id = ?`,
      )
      .run(...values.slice(1), record.id);
  }

  remove(id: string): void {
    this.#db.prepare('DELETE FROM agents_routines WHERE id = ?').run(id);
  }

  addRun(run: RoutineRun): void {
    this.#db
      .prepare(
        `INSERT INTO agents_runs (id, routine_id, agent_id, thread_id, turn_id, scheduled_for,
           started_at, ended_at, outcome, catch_up, missed_count, error, nothing_new, held_reason,
           held_since)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        run.id,
        run.routineId,
        run.agentId,
        run.threadId,
        run.turnId,
        run.scheduledFor,
        run.startedAt,
        run.endedAt,
        run.outcome,
        run.catchUp ? 1 : 0,
        run.missedCount,
        run.error,
        run.nothingNew ? 1 : 0,
        run.heldBy?.reason ?? null,
        run.heldBy?.since ?? null,
      );
    // Bounded history per routine.
    this.#db
      .prepare(
        `DELETE FROM agents_runs WHERE routine_id = ? AND id NOT IN (
           SELECT id FROM agents_runs WHERE routine_id = ? ORDER BY scheduled_for DESC, rowid DESC LIMIT ?)`,
      )
      .run(run.routineId, run.routineId, RUNS_KEPT);
  }

  saveRun(run: RoutineRun): void {
    this.#db
      .prepare(
        `UPDATE agents_runs SET thread_id = ?, turn_id = ?, started_at = ?, ended_at = ?, outcome = ?,
           error = ?, nothing_new = ? WHERE id = ?`,
      )
      .run(
        run.threadId,
        run.turnId,
        run.startedAt,
        run.endedAt,
        run.outcome,
        run.error,
        run.nothingNew ? 1 : 0,
        run.id,
      );
  }

  runs(routineId: string, limit: number): RoutineRun[] {
    const rows = this.#db
      .prepare(
        'SELECT * FROM agents_runs WHERE routine_id = ? ORDER BY scheduled_for DESC, rowid DESC LIMIT ?',
      )
      .all(routineId, limit) as unknown as RunRow[];
    return rows.map(toRun);
  }

  /** Runs a previous host left running. */
  unfinishedRuns(): RoutineRun[] {
    const rows = this.#db
      .prepare("SELECT * FROM agents_runs WHERE outcome = 'running'")
      .all() as unknown as RunRow[];
    return rows.map(toRun);
  }
}
