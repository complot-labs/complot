import {
  ROUTINE_TARGETS,
  type Routine,
  type RoutineRun,
  type RoutineSchedule,
  type RoutineTarget,
  type RunOutcome,
  type ToolWait,
} from '../../shared/agents';
import { type EndedBy, type Ending, type Life, parseLife } from '../../shared/routine-life';
import type { Database } from '../kernel/database';
import { endInstant } from './schedule';

/** Runs kept per routine; older ones are dropped. */
export const RUNS_KEPT = 200;

/** Where a routine runs, read from storage or a file; anything else is the main conversation. */
export function routineTarget(raw: unknown): RoutineTarget {
  return ROUTINE_TARGETS.find((target) => target === raw) ?? 'main';
}

/**
 * A run that waits for its tool: it runs once when that is over, whatever number of its times
 * passed meanwhile (`times`), the first of them being `since`.
 */
export interface WaitingRun extends ToolWait {
  readonly since: number;
  readonly times: number;
}

/** A routine as stored: the contract's shape without `running`, plus its interval anchor. */
export interface RoutineRecord
  extends Omit<Routine, 'running' | 'reason' | 'life' | 'ended' | 'waits'> {
  readonly waits?: WaitingRun | null;
  /** When an interval without allowed hours started counting. */
  readonly anchor: number;
  readonly reason: string | null;
  readonly life: Life | null;
  readonly ended: Ending | null;
  /** Runs and time with nothing to tell, for the one question "keep it?". */
  readonly quiet: { readonly since: number; readonly runs: number };
  /** When "keep it?" was asked, and the notice that asks it (`threadId:itemId`). */
  readonly asked: { readonly at: number; readonly notice: string | null } | null;
}

/** The fields a record gets when nothing about its life is known (older code, tests). */
export function noLife(
  createdAt: number,
): Pick<RoutineRecord, 'reason' | 'life' | 'ended' | 'quiet' | 'asked'> {
  return {
    reason: null,
    life: null,
    ended: null,
    quiet: { since: createdAt, runs: 0 },
    asked: null,
  };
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
  reason?: string | null;
  life?: string | null;
  ends_at?: number | null;
  ended_at?: number | null;
  ended_by?: string | null;
  ended_reason?: string | null;
  quiet_since?: number | null;
  quiet_runs?: number | null;
  asked_at?: number | null;
  asked_notice?: string | null;
  waits?: string | null;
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
  news?: number | null;
  held_reason?: string | null;
  held_since?: number | null;
}

const ENDED_BY: readonly EndedBy[] = ['date', 'agent', 'person', 'ran'];

function lifeOf(text: string | null | undefined): Life | null {
  if (text === null || text === undefined) return null;
  try {
    return parseLife(JSON.parse(text));
  } catch {
    // A life that does not read is no life: the agent records it again on its next run.
    return null;
  }
}

function waitsOf(text: string | null | undefined): WaitingRun | null {
  if (text === null || text === undefined) return null;
  try {
    const value = JSON.parse(text) as Partial<WaitingRun>;
    if (value.for !== 'limit' && value.for !== 'signIn') return null;
    if (typeof value.since !== 'number') return null;
    return {
      for: value.for,
      until: typeof value.until === 'number' ? value.until : null,
      since: value.since,
      times: typeof value.times === 'number' ? value.times : 1,
    };
  } catch {
    return null;
  }
}

function toRecord(row: RoutineRow): RoutineRecord {
  const endedBy = ENDED_BY.find((by) => by === row.ended_by) ?? null;
  return {
    id: row.id,
    agentId: row.agent_id,
    name: row.name,
    instruction: row.instruction,
    schedule: JSON.parse(row.schedule) as RoutineSchedule,
    timeZone: row.time_zone,
    target: routineTarget(row.target),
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
    reason: row.reason ?? null,
    life: lifeOf(row.life),
    ended:
      row.ended_at === null || row.ended_at === undefined || endedBy === null
        ? null
        : { at: row.ended_at, by: endedBy, reason: row.ended_reason ?? '' },
    quiet: { since: row.quiet_since ?? row.created_at, runs: row.quiet_runs ?? 0 },
    asked:
      row.asked_at === null || row.asked_at === undefined
        ? null
        : { at: row.asked_at, notice: row.asked_notice ?? null },
    waits: waitsOf(row.waits),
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
    news: row.news === 1,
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
  'reason',
  'life',
  'ends_at',
  'ended_at',
  'ended_by',
  'ended_reason',
  'quiet_since',
  'quiet_runs',
  'asked_at',
  'asked_notice',
  'waits',
] as const;

/**
 * The instant an `until` life ends, for the engine's one timer. A one-time routine has none:
 * it ends when it ran (the scheduler marks it finished).
 */
function endsAtOf(r: RoutineRecord): number | null {
  if (r.life?.kind !== 'until' || r.schedule.kind === 'once') return null;
  return endInstant(r.life.at, r.timeZone);
}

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
    r.reason,
    r.life === null ? null : JSON.stringify(r.life),
    endsAtOf(r),
    r.ended?.at ?? null,
    r.ended?.by ?? null,
    r.ended?.reason ?? null,
    r.quiet.since,
    r.quiet.runs,
    r.asked?.at ?? null,
    r.asked?.notice ?? null,
    r.waits == null ? null : JSON.stringify(r.waits),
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

  /**
   * Active routines of agents that are not paused: what the scheduler watches. With `now`, one
   * whose end has passed is left out: it does not run again (the engine ends it on the same timer).
   */
  schedulable(now: number | null = null): RoutineRecord[] {
    const rows = (now === null
      ? this.#db
          .prepare(
            `SELECT r.* FROM agents_routines r JOIN agents_agents a ON a.id = r.agent_id
               WHERE r.active = 1 AND a.paused = 0`,
          )
          .all()
      : this.#db
          .prepare(
            `SELECT r.* FROM agents_routines r JOIN agents_agents a ON a.id = r.agent_id
               WHERE r.active = 1 AND a.paused = 0 AND r.ended_at IS NULL
                 AND (r.ends_at IS NULL OR r.ends_at >= ?)`,
          )
          .all(now)) as unknown as RoutineRow[];
    return rows.map(toRecord);
  }

  /** The earliest end of a routine that has not ended yet, paused or not. */
  nextEnd(): number | null {
    const row = this.#db
      .prepare(
        'SELECT MIN(ends_at) AS at FROM agents_routines WHERE ended_at IS NULL AND ends_at IS NOT NULL',
      )
      .get() as { at: number | null } | undefined;
    return row?.at ?? null;
  }

  /** Routines whose end has come (or passed) and that have not ended yet. */
  endsDue(now: number): RoutineRecord[] {
    const rows = this.#db
      .prepare(
        'SELECT * FROM agents_routines WHERE ended_at IS NULL AND ends_at IS NOT NULL AND ends_at <= ?',
      )
      .all(now) as unknown as RoutineRow[];
    return rows.map(toRecord);
  }

  /** Ended routines (and one-time routines that ran) older than `before`: their keep is over. */
  expired(before: number): RoutineRecord[] {
    const rows = this.#db
      .prepare(
        `SELECT * FROM agents_routines WHERE (ended_at IS NOT NULL AND ended_at < ?)
           OR (ended_at IS NULL AND active = 0 AND paused_reason = 'finished' AND updated_at < ?)`,
      )
      .all(before, before) as unknown as RoutineRow[];
    return rows.map(toRecord);
  }

  /** `until` lives stored before their end instant was: it is computed and kept. */
  fillEnds(): void {
    const rows = this.#db
      .prepare(
        "SELECT * FROM agents_routines WHERE ends_at IS NULL AND ended_at IS NULL AND life LIKE '%until%'",
      )
      .all() as unknown as RoutineRow[];
    for (const row of rows) {
      const record = toRecord(row);
      const at = endsAtOf(record);
      if (at !== null) {
        this.#db.prepare('UPDATE agents_routines SET ends_at = ? WHERE id = ?').run(at, record.id);
      }
    }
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

  /** Removes a routine and its runs; the conversations made for those runs, to delete with them. */
  remove(id: string): string[] {
    const conversations = this.freshOf(id);
    this.#db.prepare('DELETE FROM agents_routines WHERE id = ?').run(id);
    return conversations;
  }

  /** The run made this conversation for itself alone. */
  markFresh(runId: string, threadId: string): void {
    this.#db
      .prepare('UPDATE agents_runs SET thread_id = ?, fresh = 1 WHERE id = ?')
      .run(threadId, runId);
  }

  /** The conversations made for a routine's runs, that nobody else wrote in. */
  freshOf(routineId: string): string[] {
    const rows = this.#db
      .prepare(
        'SELECT thread_id AS id FROM agents_runs WHERE routine_id = ? AND fresh = 1 AND thread_id IS NOT NULL',
      )
      .all(routineId) as unknown as { id: string }[];
    return rows.map((row) => row.id);
  }

  /** The routine whose run made this conversation, if one did. */
  routineOfRun(threadId: string): string | null {
    const row = this.#db
      .prepare('SELECT routine_id AS id FROM agents_runs WHERE thread_id = ? AND fresh = 1')
      .get(threadId) as { id: string } | undefined;
    return row?.id ?? null;
  }

  /**
   * The person wrote in a run's conversation: it is the agent's from now on, and no longer goes
   * with the run. False when it was not a run's.
   */
  keepConversation(threadId: string): boolean {
    const done = this.#db
      .prepare('UPDATE agents_runs SET fresh = 0 WHERE thread_id = ? AND fresh = 1')
      .run(threadId);
    return Number(done.changes) > 0;
  }

  /** Adds a run and drops the oldest past `RUNS_KEPT`; the conversations made for those, to delete. */
  addRun(run: RoutineRun): string[] {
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
    const dropped = this.#db
      .prepare(
        `DELETE FROM agents_runs WHERE routine_id = ? AND id NOT IN (
           SELECT id FROM agents_runs WHERE routine_id = ? ORDER BY scheduled_for DESC, rowid DESC LIMIT ?)
         RETURNING thread_id AS id, fresh`,
      )
      .all(run.routineId, run.routineId, RUNS_KEPT) as unknown as {
      id: string | null;
      fresh: number;
    }[];
    return dropped.flatMap((row) => (row.fresh === 1 && row.id !== null ? [row.id] : []));
  }

  /** One run as stored (with what the run told the person). */
  run(id: string): RoutineRun | null {
    const row = this.#db.prepare('SELECT * FROM agents_runs WHERE id = ?').get(id) as
      | RunRow
      | undefined;
    return row === undefined ? null : toRun(row);
  }

  /** The run told or asked the person something. */
  markNews(runId: string): void {
    this.#db.prepare('UPDATE agents_runs SET news = 1 WHERE id = ?').run(runId);
  }

  /** The last `limit` runs of every routine, newest first, in one read. */
  lastRuns(limit: number): Map<string, RoutineRun[]> {
    const rows = this.#db
      .prepare(
        `SELECT * FROM (
           SELECT *, ROW_NUMBER() OVER (
             PARTITION BY routine_id ORDER BY scheduled_for DESC, rowid DESC) AS place
           FROM agents_runs)
         WHERE place <= ? ORDER BY routine_id, place`,
      )
      .all(limit) as unknown as RunRow[];
    const out = new Map<string, RoutineRun[]>();
    for (const row of rows) {
      const list = out.get(row.routine_id) ?? [];
      list.push(toRun(row));
      out.set(row.routine_id, list);
    }
    return out;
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
