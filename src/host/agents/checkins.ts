import type {
  AgentStatus,
  AttentionItem,
  CheckIn,
  CheckInCause,
  CheckInFact,
} from '../../shared/agents';
import type { Database } from '../kernel/database';

/**
 * One reason to check in, keyed so it is written at most once: the same
 * question waiting, the same failed turn, the same limit, the same sign-out.
 */
export interface Cause {
  readonly key: string;
  readonly fact: CheckInFact;
}

/** What waits on the person and blocks work; offers (proposals) and paused routines do not. */
const BLOCKING = new Set<AttentionItem['kind']>(['question', 'approval', 'takeOver']);

/**
 * Causes the attention list holds at `now`: blocking items that waited past
 * the threshold, and tools that are signed out (at once). `text` is filled in
 * by the engine in the person's language.
 */
export function attentionCauses(
  items: readonly AttentionItem[],
  now: number,
  thresholdMs: number,
  seen: (key: string) => boolean,
): Cause[] {
  const causes: Cause[] = [];
  for (const item of items) {
    let key: string | null = null;
    let cause: CheckInCause | null = null;
    if (BLOCKING.has(item.kind) && now - item.since >= thresholdMs) {
      key = `waiting:${item.key}`;
      cause = 'waiting';
    } else if (item.kind === 'signedOut') {
      key = `signedOut:${item.subjectId}:${item.since}`;
      cause = 'signedOut';
    }
    if (key === null || cause === null || seen(key)) continue;
    causes.push({
      key,
      fact: {
        cause,
        agentId: item.agentId,
        threadId: item.threadId,
        itemId: item.itemId,
        subjectId: item.subjectId,
        since: item.since,
        text: item.text,
      },
    });
  }
  return causes;
}

/** When the next blocking item passes the threshold, if one will. */
export function nextWait(
  items: readonly AttentionItem[],
  thresholdMs: number,
  seen: (key: string) => boolean,
): number | null {
  let next: number | null = null;
  for (const item of items) {
    if (!BLOCKING.has(item.kind) || seen(`waiting:${item.key}`)) continue;
    const at = item.since + thresholdMs;
    if (next === null || at < next) next = at;
  }
  return next;
}

/** A specialist at its plan limit: one cause per limit (a new reset time is a new one). */
export function statusCause(status: AgentStatus): Cause | null {
  if (status.state !== 'limited') return null;
  return {
    key: `limited:${status.agentId}:${status.resetsAt ?? 'unknown'}`,
    fact: {
      cause: 'limited',
      agentId: status.agentId,
      threadId: status.threadId ?? null,
      itemId: null,
      subjectId: status.agentId,
      since: 0,
      text: '',
    },
  };
}

interface Row {
  id: string;
  agent_id: string;
  thread_id: string;
  item_id: string;
  facts: string;
  created_at: number;
}

const toCheckIn = (row: Row): CheckIn => ({
  id: row.id,
  agentId: row.agent_id,
  threadId: row.thread_id,
  itemId: row.item_id,
  facts: JSON.parse(row.facts) as CheckInFact[],
  createdAt: row.created_at,
});

/** Causes kept this long, so the table stays small; a cause older than that cannot recur. */
const CAUSES_KEPT_MS = 30 * 24 * 3_600_000;
const CHECK_INS_KEPT = 200;

/** Check-ins written and the causes already handled (written, or seen by the person). */
export class CheckInStore {
  readonly #db: Database;
  /** The handled causes, read once: checked on every scheduler arm. */
  readonly #seen = new Set<string>();

  constructor(db: Database) {
    this.#db = db;
  }

  load(now: number): void {
    this.#db.prepare('DELETE FROM agents_checkin_causes WHERE at < ?').run(now - CAUSES_KEPT_MS);
    const rows = this.#db.prepare('SELECT key FROM agents_checkin_causes').all() as unknown as {
      key: string;
    }[];
    for (const row of rows) this.#seen.add(row.key);
  }

  seen(key: string): boolean {
    return this.#seen.has(key);
  }

  /** Marks causes handled; `checkInId: null` when the person was already looking. */
  mark(keys: readonly string[], checkInId: string | null, at: number): void {
    const insert = this.#db.prepare(
      'INSERT OR IGNORE INTO agents_checkin_causes (key, checkin_id, at) VALUES (?, ?, ?)',
    );
    for (const key of keys) {
      this.#seen.add(key);
      insert.run(key, checkInId, at);
    }
  }

  insert(checkIn: CheckIn): void {
    this.#db
      .prepare(
        `INSERT INTO agents_checkins (id, agent_id, thread_id, item_id, facts, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        checkIn.id,
        checkIn.agentId,
        checkIn.threadId,
        checkIn.itemId,
        JSON.stringify(checkIn.facts),
        checkIn.createdAt,
      );
    this.#db
      .prepare(
        `DELETE FROM agents_checkins WHERE id NOT IN (
           SELECT id FROM agents_checkins ORDER BY created_at DESC, rowid DESC LIMIT ?)`,
      )
      .run(CHECK_INS_KEPT);
  }

  get(id: string): CheckIn | null {
    const row = this.#db.prepare('SELECT * FROM agents_checkins WHERE id = ?').get(id) as
      | Row
      | undefined;
    return row === undefined ? null : toCheckIn(row);
  }

  /** One of its lines says more now (`facts` is the whole list). */
  setFacts(id: string, facts: readonly CheckInFact[]): void {
    this.#db
      .prepare('UPDATE agents_checkins SET facts = ? WHERE id = ?')
      .run(JSON.stringify(facts), id);
  }

  /** Newest first. */
  list(limit: number): CheckIn[] {
    const rows = this.#db
      .prepare('SELECT * FROM agents_checkins ORDER BY created_at DESC, rowid DESC LIMIT ?')
      .all(limit) as unknown as Row[];
    return rows.map(toCheckIn);
  }
}
