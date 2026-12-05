import type { AgentMessage } from '../../shared/agents';
import type { Database } from '../kernel/database';

interface Row {
  id: string;
  from_agent_id: string;
  to_agent_id: string;
  text: string;
  depth: number;
  thread_id: string | null;
  sender_thread_id: string | null;
  state: string;
  reply: string | null;
  error: string | null;
  sent_at: number;
  replied_at: number | null;
}

function toMessage(row: Row): AgentMessage {
  return {
    id: row.id,
    fromAgentId: row.from_agent_id,
    toAgentId: row.to_agent_id,
    text: row.text,
    depth: row.depth,
    threadId: row.thread_id,
    state: row.state as AgentMessage['state'],
    reply: row.reply,
    error: row.error,
    sentAt: row.sent_at,
    repliedAt: row.replied_at,
  };
}

/** Why a message may not be sent, for the sending agent. */
export type Refusal =
  | { readonly code: 'depth'; readonly limit: number }
  | { readonly code: 'rate'; readonly limit: number };

/** Messages between agents, and the two limits that keep them from looping. */
export class MessageStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  get(id: string): AgentMessage | null {
    const row = this.#db.prepare('SELECT * FROM agents_messages WHERE id = ?').get(id) as
      | Row
      | undefined;
    return row === undefined ? null : toMessage(row);
  }

  /** Sent and received, newest first. */
  list(agentId: string, limit: number): AgentMessage[] {
    const rows = this.#db
      .prepare(
        `SELECT * FROM agents_messages WHERE from_agent_id = ? OR to_agent_id = ?
         ORDER BY sent_at DESC, rowid DESC LIMIT ?`,
      )
      .all(agentId, agentId, limit) as unknown as Row[];
    return rows.map(toMessage);
  }

  /**
   * How deep in a chain a conversation is: the deepest message still being
   * handled in it (0 when the person or a routine started the work).
   */
  depthOf(threadId: string): number {
    const row = this.#db
      .prepare(
        "SELECT MAX(depth) AS depth FROM agents_messages WHERE thread_id = ? AND state = 'delivering'",
      )
      .get(threadId) as { depth: number | null };
    return row.depth ?? 0;
  }

  /** Messages an agent sent in the hour before `now` (refused ones do not count). */
  sentInHour(agentId: string, now: number): number {
    const row = this.#db
      .prepare(
        `SELECT COUNT(*) AS n FROM agents_messages
         WHERE from_agent_id = ? AND sent_at > ? AND state != 'refused'`,
      )
      .get(agentId, now - 3_600_000) as { n: number };
    return row.n;
  }

  /**
   * Checks both limits for a new message from a conversation. `other` is the
   * rest of the traffic between agents the limits share (tasks handed on,
   * mentions in a room): the deepest chain it holds the conversation in, and
   * how many it sent this hour.
   */
  check(
    agentId: string,
    senderThreadId: string | null,
    now: number,
    limits: { readonly depth: number; readonly perHour: number },
    other: { readonly depth: number; readonly sent: number } = { depth: 0, sent: 0 },
  ): { readonly depth: number; readonly refusal: Refusal | null } {
    const own = senderThreadId === null ? 0 : this.depthOf(senderThreadId);
    const depth = Math.max(own, other.depth) + 1;
    if (depth > limits.depth) return { depth, refusal: { code: 'depth', limit: limits.depth } };
    if (this.sentInHour(agentId, now) + other.sent >= limits.perHour) {
      return { depth, refusal: { code: 'rate', limit: limits.perHour } };
    }
    return { depth, refusal: null };
  }

  add(message: AgentMessage, senderThreadId: string | null): void {
    this.#db
      .prepare(
        `INSERT INTO agents_messages (id, from_agent_id, to_agent_id, text, depth, thread_id,
           sender_thread_id, state, reply, error, sent_at, replied_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        message.id,
        message.fromAgentId,
        message.toAgentId,
        message.text,
        message.depth,
        message.threadId,
        senderThreadId,
        message.state,
        message.reply,
        message.error,
        message.sentAt,
        message.repliedAt,
      );
  }

  save(message: AgentMessage): void {
    this.#db
      .prepare(
        `UPDATE agents_messages SET thread_id = ?, state = ?, reply = ?, error = ?, replied_at = ?
         WHERE id = ?`,
      )
      .run(
        message.threadId,
        message.state,
        message.reply,
        message.error,
        message.repliedAt,
        message.id,
      );
  }

  senderThread(id: string): string | null {
    const row = this.#db
      .prepare('SELECT sender_thread_id FROM agents_messages WHERE id = ?')
      .get(id) as { sender_thread_id: string | null } | undefined;
    return row?.sender_thread_id ?? null;
  }

  /** At startup: replies a previous host waited for will never come. */
  abandon(now: number): AgentMessage[] {
    const rows = this.#db
      .prepare("SELECT * FROM agents_messages WHERE state = 'delivering'")
      .all() as unknown as Row[];
    this.#db
      .prepare(
        "UPDATE agents_messages SET state = 'noReply', replied_at = ? WHERE state = 'delivering'",
      )
      .run(now);
    return rows.map((row) => ({ ...toMessage(row), state: 'noReply', repliedAt: now }));
  }
}
