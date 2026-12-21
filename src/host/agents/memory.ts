import type { Memory, MemoryKind } from '../../shared/agents';
import type { Database } from '../kernel/database';

/** Longest fact, in characters. */
export const MEMORY_TEXT_LIMIT = 1000;
/** Most facts one agent keeps; past it, `remember` asks the agent to forget something first. */
export const MEMORY_COUNT_LIMIT = 5000;

interface MemoryRow {
  seq: number;
  id: string;
  agent_id: string;
  text: string;
  kind: string;
  origin: string;
  thread_id: string | null;
  notice_item_id: string | null;
  created_at: number;
  updated_at: number;
  last_used_at: number | null;
}

function toMemory(row: MemoryRow): Memory {
  return {
    id: row.id,
    agentId: row.agent_id,
    text: row.text,
    kind: row.kind as MemoryKind,
    origin: row.origin === 'person' ? 'person' : 'agent',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastUsedAt: row.last_used_at,
    threadId: row.thread_id,
  };
}

/**
 * A full-text query from free words: every word as a prefix, any of them may
 * match, best matches first. Punctuation never reaches the query syntax.
 */
export function ftsQuery(text: string): string | null {
  const words = (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
    .filter((word) => word.length > 1)
    .slice(0, 24);
  if (words.length === 0) return null;
  return [...new Set(words)].map((word) => `"${word}"*`).join(' OR ');
}

/** One agent's remembered facts, with full-text search. */
export class MemoryStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  get(id: string): Memory | null {
    const row = this.#db.prepare('SELECT * FROM agents_memories WHERE id = ?').get(id) as
      | MemoryRow
      | undefined;
    return row === undefined ? null : toMemory(row);
  }

  count(agentId: string): number {
    const row = this.#db
      .prepare('SELECT COUNT(*) AS n FROM agents_memories WHERE agent_id = ?')
      .get(agentId) as { n: number };
    return row.n;
  }

  /** The same text (any case and spacing) already kept by this agent. */
  findSame(agentId: string, text: string): Memory | null {
    const wanted = normalize(text);
    if (ftsQuery(text) === null) return null;
    return (
      this.list(agentId, text, 20, 0).memories.find((m) => normalize(m.text) === wanted) ?? null
    );
  }

  add(input: {
    readonly agentId: string;
    readonly text: string;
    readonly kind: MemoryKind;
    readonly origin: 'agent' | 'person';
    readonly threadId: string | null;
    readonly now: number;
  }): Memory {
    const id = crypto.randomUUID();
    this.#db
      .prepare(
        `INSERT INTO agents_memories
           (id, agent_id, text, kind, origin, thread_id, created_at, updated_at, last_used_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      )
      .run(
        id,
        input.agentId,
        input.text,
        input.kind,
        input.origin,
        input.threadId,
        input.now,
        input.now,
      );
    return this.get(id) as Memory;
  }

  update(
    id: string,
    change: { text: string | null; kind: MemoryKind | null },
    now: number,
  ): Memory | null {
    const current = this.get(id);
    if (current === null) return null;
    this.#db
      .prepare('UPDATE agents_memories SET text = ?, kind = ?, updated_at = ? WHERE id = ?')
      .run(change.text ?? current.text, change.kind ?? current.kind, now, id);
    return this.get(id);
  }

  remove(id: string): Memory | null {
    const current = this.get(id);
    if (current === null) return null;
    this.#db.prepare('DELETE FROM agents_memories WHERE id = ?').run(id);
    return current;
  }

  setNoticeItem(id: string, itemId: string): void {
    this.#db.prepare('UPDATE agents_memories SET notice_item_id = ? WHERE id = ?').run(itemId, id);
  }

  noticeItem(id: string): string | null {
    const row = this.#db
      .prepare('SELECT notice_item_id AS item FROM agents_memories WHERE id = ?')
      .get(id) as { item: string | null } | undefined;
    return row?.item ?? null;
  }

  markUsed(ids: readonly string[], now: number): void {
    const update = this.#db.prepare('UPDATE agents_memories SET last_used_at = ? WHERE id = ?');
    for (const id of ids) update.run(now, id);
  }

  /** Newest first; with a query, the best matches first. */
  list(
    agentId: string,
    query: string | null,
    limit: number,
    offset: number,
  ): { memories: Memory[]; total: number } {
    const match = query === null ? null : ftsQuery(query);
    if (query !== null && match === null) return { memories: [], total: 0 };
    if (match === null) {
      const rows = this.#db
        .prepare(
          'SELECT * FROM agents_memories WHERE agent_id = ? ORDER BY created_at DESC, seq DESC LIMIT ? OFFSET ?',
        )
        .all(agentId, limit, offset) as unknown as MemoryRow[];
      return { memories: rows.map(toMemory), total: this.count(agentId) };
    }
    const rows = this.#db
      .prepare(
        `SELECT m.* FROM agents_memories_fts f JOIN agents_memories m ON m.seq = f.rowid
         WHERE agents_memories_fts MATCH ? AND m.agent_id = ?
         ORDER BY bm25(agents_memories_fts), m.created_at DESC LIMIT ? OFFSET ?`,
      )
      .all(match, agentId, limit, offset) as unknown as MemoryRow[];
    const total = this.#db
      .prepare(
        `SELECT COUNT(*) AS n FROM agents_memories_fts f JOIN agents_memories m ON m.seq = f.rowid
         WHERE agents_memories_fts MATCH ? AND m.agent_id = ?`,
      )
      .get(match, agentId) as { n: number };
    return { memories: rows.map(toMemory), total: total.n };
  }

  /**
   * The facts placed in a session's instructions: those that match the
   * conversation's subject first, then the most recently written, as many as
   * fit in `budget` characters. The rest stay reachable with `recall`. The
   * same facts in the same order until one is written, changed or forgotten:
   * a recall moves nothing (`composeInstructions` says why).
   */
  forInstructions(
    agentId: string,
    subject: string | null,
    budget: number,
  ): { included: Memory[]; omitted: number } {
    const total = this.count(agentId);
    if (total === 0 || budget <= 0) return { included: [], omitted: total };
    const relevant = subject === null ? [] : this.list(agentId, subject, 30, 0).memories;
    const recent = (
      this.#db
        .prepare(
          `SELECT * FROM agents_memories WHERE agent_id = ?
           ORDER BY updated_at DESC, seq DESC LIMIT 300`,
        )
        .all(agentId) as unknown as MemoryRow[]
    ).map(toMemory);
    const seen = new Set<string>();
    const included: Memory[] = [];
    let used = 0;
    for (const memory of [...relevant, ...recent]) {
      if (seen.has(memory.id)) continue;
      seen.add(memory.id);
      const cost = memory.text.length + 16;
      if (used + cost > budget) continue;
      used += cost;
      included.push(memory);
    }
    return { included, omitted: total - included.length };
  }
}

function normalize(text: string): string {
  return text.trim().replace(/\s+/g, ' ').toLowerCase();
}
