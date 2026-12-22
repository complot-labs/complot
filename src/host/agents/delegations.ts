import type {
  AgentStatus,
  Delegation,
  DelegationReason,
  DelegationState,
} from '../../shared/agents';
import type { Database } from '../kernel/database';

interface Row {
  id: string;
  from_agent_id: string;
  to_agent_id: string;
  to_name: string;
  task: string;
  task_key: string;
  depth: number;
  state: string;
  from_thread_id: string | null;
  from_item_id: string | null;
  to_thread_id: string | null;
  to_item_id: string | null;
  to_turn_id: string | null;
  reply: string | null;
  reason: string | null;
  error: string | null;
  tool_error: string | null;
  resets_at: number | null;
  created_at: number;
  updated_at: number;
  ended_at: number | null;
  parent_id: string | null;
  plan: number;
}

function toDelegation(row: Row): Delegation {
  return {
    id: row.id,
    fromAgentId: row.from_agent_id,
    toAgentId: row.to_agent_id,
    toName: row.to_name,
    task: row.task,
    state: row.state as DelegationState,
    fromThreadId: row.from_thread_id,
    fromItemId: row.from_item_id,
    toThreadId: row.to_thread_id,
    toItemId: row.to_item_id,
    toTurnId: row.to_turn_id,
    reply: row.reply,
    reason: row.reason as DelegationReason | null,
    error: row.error,
    toolError: row.tool_error,
    resetsAt: row.resets_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    endedAt: row.ended_at,
    parentId: row.parent_id ?? null,
    ...(row.plan === 1 ? { plan: true } : {}),
  };
}

export const OPEN_STATES: readonly DelegationState[] = ['sent', 'working'];

export function isOpen(delegation: Delegation): boolean {
  return OPEN_STATES.includes(delegation.state);
}

/** The same task in other words is still the same task: case, spacing and end punctuation do not count. */
export function taskKey(task: string): string {
  return task
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[\s.!?;:,]+$/, '');
}

/** The first line of a task, short, for a notice. */
export function taskLine(task: string, limit = 120): string {
  const line = (task.split(/\r?\n/).find((l) => l.trim() !== '') ?? '').trim();
  return line.length <= limit ? line : `${line.slice(0, limit - 1)}…`;
}

/** Why a task was not taken or did not finish: the code, and the sentence for the assigning agent. */
export interface Refusal {
  readonly reason: DelegationReason;
  readonly error: string;
  readonly resetsAt: number | null;
}

/**
 * Why a specialist cannot take a task now: it is paused, or its tool's plan
 * limit is reached (with when it resets). The sentence is for the assigning
 * agent; the person reads the reason from the code.
 */
export function refusalOf(
  name: string,
  paused: boolean,
  status: Pick<AgentStatus, 'state' | 'resetsAt'> | null,
): Refusal | null {
  if (paused) return { reason: 'paused', error: `${name} is paused.`, resetsAt: null };
  if (status?.state === 'limited') {
    return {
      reason: 'limited',
      error:
        status.resetsAt === null
          ? `${name} is at its plan limit.`
          : `${name} is at its plan limit until ${new Date(status.resetsAt).toISOString()}.`,
      resetsAt: status.resetsAt,
    };
  }
  return null;
}

/** How a turn that ended without an answer reads, for the assigning agent and as a code. */
export function failureOf(
  status: 'interrupted' | 'cancelled' | 'failed',
  toolError: string | null,
  /** It never started: the turn ahead of it in the queue ended so. */
  dropped: 'failed' | 'interrupted' | null = null,
): {
  readonly reason: DelegationReason;
  readonly error: string;
  readonly toolError: string | null;
} {
  if (status === 'interrupted') {
    return { reason: 'stopped', error: 'The turn was stopped before it finished', toolError: null };
  }
  if (dropped !== null) {
    return {
      reason: 'notStarted',
      error: `The task did not start: the turn before it ${dropped === 'failed' ? 'failed' : 'was stopped'}. Assign it again if it is still needed`,
      toolError: null,
    };
  }
  if (status === 'cancelled') {
    return {
      reason: 'cancelled',
      error: 'The task was taken off the queue before it started',
      toolError: null,
    };
  }
  const own = toolError === null || toolError.trim() === '' ? null : toolError;
  return { reason: 'failed', error: own ?? 'The turn failed', toolError: own };
}

/** The sentence for tasks a previous host was waiting on when the app closed. */
export const APP_STOPPED = 'Complot stopped before the answer came';

/** A delegation as stored: the contract's shape plus what the limits need. */
export interface DelegationRecord extends Delegation {
  readonly taskKey: string;
  /** Its place in a chain of agents handing work on (1 when the person started it). */
  readonly depth: number;
}

/** Tasks the chief of staff handed to specialists. */
export class DelegationStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  get(id: string): Delegation | null {
    const row = this.#db.prepare('SELECT * FROM agents_delegations WHERE id = ?').get(id) as
      | Row
      | undefined;
    return row === undefined ? null : toDelegation(row);
  }

  /** Open ones first, then the newest; with an agent, those it gave or took. */
  list(agentId: string | null, limit = 100): Delegation[] {
    const order = `ORDER BY CASE WHEN state IN ('sent', 'working') THEN 0 ELSE 1 END, created_at DESC, rowid DESC LIMIT ?`;
    const rows = (agentId === null
      ? this.#db.prepare(`SELECT * FROM agents_delegations ${order}`).all(limit)
      : this.#db
          .prepare(
            `SELECT * FROM agents_delegations WHERE from_agent_id = ? OR to_agent_id = ? ${order}`,
          )
          .all(agentId, agentId, limit)) as unknown as Row[];
    return rows.map(toDelegation);
  }

  /** Open tasks an agent has from one assigner. */
  openBetween(fromAgentId: string, toAgentId: string): Delegation[] {
    const rows = this.#db
      .prepare(
        `SELECT * FROM agents_delegations WHERE from_agent_id = ? AND to_agent_id = ?
         AND state IN ('sent', 'working') ORDER BY created_at`,
      )
      .all(fromAgentId, toAgentId) as unknown as Row[];
    return rows.map(toDelegation);
  }

  /** An open delegation of the same task, with whichever agent. */
  openWithKey(key: string): Delegation | null {
    const row = this.#db
      .prepare(
        `SELECT * FROM agents_delegations WHERE task_key = ? AND state IN ('sent', 'working')
         ORDER BY created_at LIMIT 1`,
      )
      .get(key) as Row | undefined;
    return row === undefined ? null : toDelegation(row);
  }

  /** Open delegations delivered into a conversation (the specialist's side). */
  openInto(threadId: string): Delegation[] {
    const rows = this.#db
      .prepare(
        `SELECT * FROM agents_delegations WHERE to_thread_id = ? AND state IN ('sent', 'working')
         ORDER BY created_at`,
      )
      .all(threadId) as unknown as Row[];
    return rows.map(toDelegation);
  }

  /** How deep in a chain a conversation is through the tasks it is working on (0: none). */
  depthOf(threadId: string): number {
    const row = this.#db
      .prepare(
        `SELECT MAX(depth) AS depth FROM agents_delegations
         WHERE to_thread_id = ? AND state IN ('sent', 'working')`,
      )
      .get(threadId) as { depth: number | null };
    return row.depth ?? 0;
  }

  /** Tasks an agent handed on in the hour before `now` (not refused ones, nor a plan's: it has ceilings of its own). */
  sentInHour(agentId: string, now: number): number {
    const row = this.#db
      .prepare(
        `SELECT COUNT(*) AS n FROM agents_delegations
         WHERE from_agent_id = ? AND created_at > ? AND state != 'refused' AND plan = 0`,
      )
      .get(agentId, now - 3_600_000) as { n: number };
    return row.n;
  }

  insert(record: DelegationRecord): void {
    this.#db
      .prepare(
        `INSERT INTO agents_delegations (id, from_agent_id, to_agent_id, to_name, task, task_key,
           depth, state, from_thread_id, from_item_id, to_thread_id, to_item_id, to_turn_id,
           reply, reason, error, tool_error, resets_at, created_at, updated_at, ended_at, parent_id, plan)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.id,
        record.fromAgentId,
        record.toAgentId,
        record.toName,
        record.task,
        record.taskKey,
        record.depth,
        record.state,
        record.fromThreadId,
        record.fromItemId,
        record.toThreadId,
        record.toItemId,
        record.toTurnId,
        record.reply,
        record.reason,
        record.error,
        record.toolError,
        record.resetsAt,
        record.createdAt,
        record.updatedAt,
        record.endedAt,
        record.parentId ?? null,
        record.plan === true ? 1 : 0,
      );
  }

  save(delegation: Delegation): void {
    this.#db
      .prepare(
        `UPDATE agents_delegations SET state = ?, from_thread_id = ?, from_item_id = ?,
           to_thread_id = ?, to_item_id = ?, to_turn_id = ?, reply = ?, reason = ?, error = ?,
           tool_error = ?, resets_at = ?, updated_at = ?, ended_at = ? WHERE id = ?`,
      )
      .run(
        delegation.state,
        delegation.fromThreadId,
        delegation.fromItemId,
        delegation.toThreadId,
        delegation.toItemId,
        delegation.toTurnId,
        delegation.reply,
        delegation.reason,
        delegation.error,
        delegation.toolError,
        delegation.resetsAt,
        delegation.updatedAt,
        delegation.endedAt,
        delegation.id,
      );
  }

  /** Every open task, oldest first: what a previous host left running is picked up again. */
  open(): Delegation[] {
    const rows = this.#db
      .prepare(
        "SELECT * FROM agents_delegations WHERE state IN ('sent', 'working') ORDER BY created_at, rowid",
      )
      .all() as unknown as Row[];
    return rows.map(toDelegation);
  }

  /** A task and its follow-ups, in the order they were handed out. */
  chain(rootId: string): Delegation[] {
    const rows = this.#db
      .prepare(
        `SELECT * FROM agents_delegations WHERE id = ? OR parent_id = ?
         ORDER BY created_at, rowid`,
      )
      .all(rootId, rootId) as unknown as Row[];
    return rows.map(toDelegation);
  }

  /**
   * The task an assigner last handed one agent that a follow-up can continue: the latest
   * that was taken (not refused), as the first of its chain.
   */
  lastTaken(fromAgentId: string, toAgentId: string): Delegation | null {
    const row = this.#db
      .prepare(
        `SELECT * FROM agents_delegations WHERE from_agent_id = ? AND to_agent_id = ?
           AND state != 'refused' ORDER BY created_at DESC, rowid DESC LIMIT 1`,
      )
      .get(fromAgentId, toAgentId) as Row | undefined;
    if (row === undefined) return null;
    const found = toDelegation(row);
    return found.parentId === null || found.parentId === undefined
      ? found
      : (this.get(found.parentId) ?? found);
  }
}
