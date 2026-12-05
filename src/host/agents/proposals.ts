import type { Proposal, ProposedAgent, ProposedRoutine } from '../../shared/agents';
import type { Database } from '../kernel/database';

/** An open proposal left unanswered this long expires quietly. */
export const PROPOSAL_TTL_MS = 7 * 24 * 3_600_000;
/** A proposed team has two to this many members. */
export const TEAM_LIMIT = 5;

interface Row {
  id: string;
  agent_id: string;
  kind: string;
  body: string;
  state: string;
  thread_id: string | null;
  item_id: string | null;
  created: string;
  created_at: number;
  answered_at: number | null;
  expires_at: number;
}

interface Body {
  readonly routine: ProposedRoutine | null;
  readonly agents: readonly ProposedAgent[];
}

function toProposal(row: Row): Proposal {
  const body = JSON.parse(row.body) as Body;
  return {
    id: row.id,
    agentId: row.agent_id,
    kind: row.kind as Proposal['kind'],
    routine: body.routine,
    agents: body.agents,
    state: row.state as Proposal['state'],
    threadId: row.thread_id,
    itemId: row.item_id,
    created: JSON.parse(row.created) as string[],
    createdAt: row.created_at,
    answeredAt: row.answered_at,
    expiresAt: row.expires_at,
  };
}

/** What agents offered the person: routines, agents, teams. */
export class ProposalStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  get(id: string): Proposal | null {
    const row = this.#db.prepare('SELECT * FROM agents_proposals WHERE id = ?').get(id) as
      | Row
      | undefined;
    return row === undefined ? null : toProposal(row);
  }

  /** Open ones first, then the newest; with an agent, those it made. */
  list(agentId: string | null, limit = 100): Proposal[] {
    const order = `ORDER BY CASE WHEN state = 'open' THEN 0 ELSE 1 END, created_at DESC, rowid DESC LIMIT ?`;
    const rows = (agentId === null
      ? this.#db.prepare(`SELECT * FROM agents_proposals ${order}`).all(limit)
      : this.#db
          .prepare(`SELECT * FROM agents_proposals WHERE agent_id = ? ${order}`)
          .all(agentId, limit)) as unknown as Row[];
    return rows.map(toProposal);
  }

  open(): Proposal[] {
    const rows = this.#db
      .prepare("SELECT * FROM agents_proposals WHERE state = 'open' ORDER BY created_at")
      .all() as unknown as Row[];
    return rows.map(toProposal);
  }

  /** Open proposals whose time ran out by `now`. */
  due(now: number): Proposal[] {
    const rows = this.#db
      .prepare("SELECT * FROM agents_proposals WHERE state = 'open' AND expires_at <= ?")
      .all(now) as unknown as Row[];
    return rows.map(toProposal);
  }

  /** When the next open proposal expires. */
  nextExpiry(): number | null {
    const row = this.#db
      .prepare("SELECT MIN(expires_at) AS at FROM agents_proposals WHERE state = 'open'")
      .get() as { at: number | null };
    return row.at;
  }

  insert(proposal: Proposal): void {
    this.#db
      .prepare(
        `INSERT INTO agents_proposals (id, agent_id, kind, body, state, thread_id, item_id, created,
           created_at, answered_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        proposal.id,
        proposal.agentId,
        proposal.kind,
        JSON.stringify({ routine: proposal.routine, agents: proposal.agents } satisfies Body),
        proposal.state,
        proposal.threadId,
        proposal.itemId,
        JSON.stringify(proposal.created),
        proposal.createdAt,
        proposal.answeredAt,
        proposal.expiresAt,
      );
  }

  save(proposal: Proposal): void {
    this.#db
      .prepare(
        `UPDATE agents_proposals SET state = ?, item_id = ?, created = ?, answered_at = ?
         WHERE id = ?`,
      )
      .run(
        proposal.state,
        proposal.itemId,
        JSON.stringify(proposal.created),
        proposal.answeredAt,
        proposal.id,
      );
  }
}
