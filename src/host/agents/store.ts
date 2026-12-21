import {
  AGENT_TOOLS,
  type Agent,
  type AgentColor,
  type AgentFolder,
  type AgentTool,
  type SpendingRule,
} from '../../shared/agents';
import type { PolicyMode } from '../../shared/browser';
import { type Database, transaction } from '../kernel/database';

interface AgentRow {
  id: string;
  name: string;
  role: string;
  color: string;
  face_seed: string;
  instructions: string;
  provider_id: string;
  controls: string;
  browser_mode: string;
  tools: string;
  workspace: string;
  folders: string;
  main_thread_id: string | null;
  created_by: string | null;
  paused: number;
  pinned: number;
  sort: number;
  created_at: number;
  updated_at: number;
  is_primary: number;
  spending: string;
  person_setup: number;
}

function toAgent(row: AgentRow): Agent {
  const stored = JSON.parse(row.tools) as Partial<Record<AgentTool, boolean>>;
  const tools = Object.fromEntries(
    AGENT_TOOLS.map((tool) => [tool, stored[tool] === true]),
  ) as Record<AgentTool, boolean>;
  return {
    id: row.id,
    name: row.name,
    role: row.role,
    color: row.color as AgentColor,
    faceSeed: row.face_seed,
    instructions: row.instructions,
    providerId: row.provider_id,
    controls: JSON.parse(row.controls) as Record<string, string>,
    browserMode: row.browser_mode as PolicyMode,
    // Anything not known reads as the careful choice.
    spending: (row.spending === 'never' || row.spending === 'without'
      ? row.spending
      : 'ask') as SpendingRule,
    tools,
    workspace: row.workspace,
    folders: JSON.parse(row.folders) as AgentFolder[],
    mainThreadId: row.main_thread_id,
    createdBy: row.created_by,
    paused: row.paused === 1,
    pinned: row.pinned === 1,
    order: row.sort,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    primary: row.is_primary === 1,
    personSetup: row.person_setup === 1,
  };
}

function toRow(agent: Agent): AgentRow {
  return {
    id: agent.id,
    name: agent.name,
    role: agent.role,
    color: agent.color,
    face_seed: agent.faceSeed,
    instructions: agent.instructions,
    provider_id: agent.providerId,
    controls: JSON.stringify(agent.controls),
    browser_mode: agent.browserMode,
    tools: JSON.stringify(agent.tools),
    workspace: agent.workspace,
    folders: JSON.stringify(agent.folders),
    main_thread_id: agent.mainThreadId,
    created_by: agent.createdBy,
    paused: agent.paused ? 1 : 0,
    pinned: agent.pinned ? 1 : 0,
    sort: agent.order,
    created_at: agent.createdAt,
    updated_at: agent.updatedAt,
    is_primary: agent.primary ? 1 : 0,
    spending: agent.spending,
    person_setup: agent.personSetup === true ? 1 : 0,
  };
}

const COLUMNS = [
  'id',
  'name',
  'role',
  'color',
  'face_seed',
  'instructions',
  'provider_id',
  'controls',
  'browser_mode',
  'tools',
  'workspace',
  'folders',
  'main_thread_id',
  'created_by',
  'paused',
  'pinned',
  'sort',
  'created_at',
  'updated_at',
  'is_primary',
  'spending',
  'person_setup',
] as const;

/** The agents table, and a small key-value table for the domain's own state. */
export class AgentStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  list(): Agent[] {
    const rows = this.#db
      .prepare(
        'SELECT * FROM agents_agents ORDER BY is_primary DESC, pinned DESC, sort, created_at',
      )
      .all() as unknown as AgentRow[];
    return rows.map(toAgent);
  }

  get(id: string): Agent | null {
    const row = this.#db.prepare('SELECT * FROM agents_agents WHERE id = ?').get(id) as
      | AgentRow
      | undefined;
    return row === undefined ? null : toAgent(row);
  }

  insert(agent: Agent): void {
    const row = toRow(agent);
    this.#db
      .prepare(
        `INSERT INTO agents_agents (${COLUMNS.join(', ')}) VALUES (${COLUMNS.map(() => '?').join(', ')})`,
      )
      .run(...COLUMNS.map((column) => row[column]));
  }

  save(agent: Agent): void {
    const row = toRow(agent);
    // The lead is moved only by setPrimary: a stale copy saved later never takes it back.
    const set = COLUMNS.filter((column) => column !== 'id' && column !== 'is_primary');
    this.#db
      .prepare(`UPDATE agents_agents SET ${set.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`)
      .run(...set.map((column) => row[column]), agent.id);
  }

  remove(id: string): void {
    transaction(this.#db, () => {
      // Children go explicitly too, so the full-text index hears every delete.
      this.#db.prepare('DELETE FROM agents_memories WHERE agent_id = ?').run(id);
      this.#db.prepare('DELETE FROM agents_routines WHERE agent_id = ?').run(id);
      this.#db.prepare('DELETE FROM agents_questions WHERE agent_id = ?').run(id);
      this.#db
        .prepare('DELETE FROM agents_messages WHERE from_agent_id = ? OR to_agent_id = ?')
        .run(id, id);
      this.#db.prepare('DELETE FROM agents_app_grants WHERE target = ?').run(`agent:${id}`);
      this.#db
        .prepare('DELETE FROM agents_delegations WHERE from_agent_id = ? OR to_agent_id = ?')
        .run(id, id);
      this.#db.prepare('DELETE FROM agents_proposals WHERE agent_id = ?').run(id);
      this.#db.prepare('DELETE FROM agents_briefings WHERE agent_id = ?').run(id);
      this.#db.prepare('DELETE FROM agents_agents WHERE id = ?').run(id);
    });
  }

  /** Makes one agent the lead (or none), in one step. */
  setPrimary(id: string | null, now: number): void {
    transaction(this.#db, () => {
      this.#db
        .prepare('UPDATE agents_agents SET is_primary = 0, updated_at = ? WHERE is_primary = 1')
        .run(now);
      if (id !== null) {
        this.#db
          .prepare('UPDATE agents_agents SET is_primary = 1, updated_at = ? WHERE id = ?')
          .run(now, id);
      }
    });
  }

  primary(): Agent | null {
    const row = this.#db.prepare('SELECT * FROM agents_agents WHERE is_primary = 1').get() as
      | AgentRow
      | undefined;
    return row === undefined ? null : toAgent(row);
  }

  nextOrder(): number {
    const row = this.#db.prepare('SELECT MAX(sort) AS top FROM agents_agents').get() as {
      top: number | null;
    };
    return (row.top ?? -1) + 1;
  }

  setOrder(ids: readonly string[], now: number): void {
    transaction(this.#db, () => {
      const update = this.#db.prepare(
        'UPDATE agents_agents SET sort = ?, updated_at = ? WHERE id = ?',
      );
      for (const [index, id] of ids.entries()) update.run(index, now, id);
    });
  }

  names(): Map<string, string> {
    const rows = this.#db.prepare('SELECT id, name FROM agents_agents').all() as unknown as {
      id: string;
      name: string;
    }[];
    return new Map(rows.map((row) => [row.id, row.name]));
  }

  state(key: string): string | null {
    const row = this.#db.prepare('SELECT value FROM agents_state WHERE key = ?').get(key) as
      | { value: string }
      | undefined;
    return row?.value ?? null;
  }

  setState(key: string, value: string): void {
    this.#db
      .prepare(
        'INSERT INTO agents_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      )
      .run(key, value);
  }
}
