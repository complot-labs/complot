/**
 * Accounts the person added: for a tool whose maker documents a home of its own for a second
 * account (`HOME_TOOLS`), a folder inside the app's data folder that the tool is started in, with
 * the one variable its maker documents (`plans.ts`). The tool's own home is never moved, copied or
 * changed. What is kept here: each home's folder (its path never changes once made, since Codex
 * keys a sign-in in the credential store by it), which home a tool's new conversations use, and
 * which home each conversation began in. Never the account's address: who is signed in is asked
 * of the tool and held in memory only.
 */
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { type AccountDefaults, type AccountHome, OWN_HOME } from '../../shared/accounts';
import type { ProviderLimits } from '../../shared/sessions';
import type { Database } from '../kernel/database';
import { removeAddedHome } from './links';

export const homesMigrations = [
  {
    name: 'create-accounts-homes',
    up: `
      CREATE TABLE accounts_homes (
        id TEXT PRIMARY KEY,
        provider_id TEXT NOT NULL,
        folder TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        removed_at INTEGER
      );
      CREATE TABLE accounts_defaults (
        provider_id TEXT PRIMARY KEY,
        home_id TEXT NOT NULL
      );
      CREATE TABLE accounts_threads (
        thread_id TEXT PRIMARY KEY,
        provider_id TEXT NOT NULL,
        home_id TEXT NOT NULL,
        begun INTEGER NOT NULL DEFAULT 0
      );
    `,
  },
  {
    // The account an agent's conversations start in, chosen for the agent.
    name: 'create-accounts-agents',
    up: `
      CREATE TABLE accounts_agents (
        agent_id TEXT PRIMARY KEY,
        provider_id TEXT NOT NULL,
        home_id TEXT NOT NULL
      );
    `,
  },
];

interface HomeRow {
  readonly id: string;
  readonly provider_id: string;
  readonly folder: string;
  readonly created_at: number;
  readonly removed_at: number | null;
}

/** Who is signed in to a home, as the tool said when last asked (memory only). */
export interface HomeReading {
  readonly state: AccountHome['state'];
  readonly account: string | null;
  readonly plan: string | null;
  readonly reason: string | null;
}

const UNREAD: HomeReading = { state: 'checking', account: null, plan: null, reason: null };

export class HomeStore {
  readonly #db: Database;
  /** `<data folder>/accounts`: every home the app makes is inside it, and only those are deleted. */
  readonly #root: string;
  readonly #readings = new Map<string, HomeReading>();
  /** Each added account's usage, as its tool reported it (memory only, like the readings). */
  readonly #usage = new Map<string, ProviderLimits>();
  /** What a tool said when it refused a turn of an added account on its limit. */
  readonly #refusals = new Map<string, { text: string; at: number }>();
  readonly #now: () => number;

  constructor(db: Database, dataDir: string, now: () => number = Date.now) {
    this.#db = db;
    this.#root = resolve(dataDir, 'accounts');
    this.#now = now;
  }

  #rows(): HomeRow[] {
    return this.#db
      .prepare(
        'SELECT id, provider_id, folder, created_at, removed_at FROM accounts_homes ORDER BY created_at, id',
      )
      .all() as unknown as HomeRow[];
  }

  #row(id: string): HomeRow | null {
    const row = this.#db
      .prepare(
        'SELECT id, provider_id, folder, created_at, removed_at FROM accounts_homes WHERE id = ?',
      )
      .get(id) as unknown as HomeRow | undefined;
    return row ?? null;
  }

  #toHome(row: HomeRow): AccountHome {
    const reading = this.#readings.get(row.id) ?? UNREAD;
    return {
      id: row.id,
      providerId: row.provider_id,
      createdAt: row.created_at,
      removed: row.removed_at !== null,
      ...(row.removed_at === null
        ? reading
        : { state: 'signedOut' as const, account: null, plan: null, reason: null }),
      limits: row.removed_at === null ? this.#limitsOf(row.id) : null,
    };
  }

  #limitsOf(id: string): ProviderLimits | null {
    const usage = this.#usage.get(id);
    const refusal = this.#refusals.get(id) ?? null;
    if (usage === undefined) return null;
    return usage.windows.length > 0 ? usage : { ...usage, refusal };
  }

  /** The usage the tool reported for this account (it replaces the last figure). */
  setUsage(id: string, limits: ProviderLimits): void {
    this.#usage.set(id, limits);
  }

  /** The last ask brought no figure: the one before it stays, with when and why. */
  usageFailed(id: string, providerId: string, error: string): void {
    const before = this.#usage.get(id);
    this.#usage.set(id, {
      ...(before ?? {
        providerId,
        account: null,
        state: 'unknown' as const,
        windows: [],
        updatedAt: null,
        unavailable: null,
      }),
      checkedAt: this.#now(),
      error,
    });
  }

  /** When the account's usage was last asked for; `null` when never. */
  usageCheckedAt(id: string): number | null {
    return this.#usage.get(id)?.checkedAt ?? null;
  }

  refused(id: string, text: string): void {
    this.#refusals.set(id, { text, at: this.#now() });
  }

  /** A turn completed: what the tool refused before no longer holds. */
  turnCompleted(id: string): boolean {
    return this.#refusals.delete(id);
  }

  list(): AccountHome[] {
    return this.#rows().map((row) => this.#toHome(row));
  }

  get(id: string): AccountHome | null {
    const row = this.#row(id);
    return row === null ? null : this.#toHome(row);
  }

  /** The folder of a home that is still there; `null` for one removed or unknown. */
  folderOf(id: string): string | null {
    const row = this.#row(id);
    return row === null || row.removed_at !== null ? null : row.folder;
  }

  providerOf(id: string): string | null {
    return this.#row(id)?.provider_id ?? null;
  }

  /** Makes the folder of a new home (the tool needs it to exist) and keeps it. */
  create(providerId: string, id: string = crypto.randomUUID().slice(0, 8)): AccountHome {
    const folder = join(this.#root, providerId, id);
    mkdirSync(folder, { recursive: true });
    this.#db
      .prepare(
        'INSERT INTO accounts_homes (id, provider_id, folder, created_at, removed_at) VALUES (?, ?, ?, ?, NULL)',
      )
      .run(id, providerId, folder, this.#now());
    this.#readings.set(id, { ...UNREAD, state: 'signedOut' });
    const home = this.get(id);
    if (home === null) throw new Error('The account could not be kept');
    return home;
  }

  read(id: string, reading: HomeReading): void {
    this.#readings.set(id, reading);
  }

  /**
   * Marks a home removed and deletes its folder: only a folder inside the app's own accounts
   * folder, its links removed as links (`removeAddedHome`), never the tool's own home.
   */
  remove(id: string): void {
    const row = this.#row(id);
    if (row === null || row.removed_at !== null) return;
    // Links go as links; nothing whose real path is outside the folder is deleted.
    removeAddedHome(row.folder, this.#root);
    this.#db.prepare('UPDATE accounts_homes SET removed_at = ? WHERE id = ?').run(this.#now(), id);
    this.#readings.delete(id);
    this.#usage.delete(id);
    this.#refusals.delete(id);
    // New conversations go back to the tool's own account.
    this.#db.prepare('DELETE FROM accounts_defaults WHERE home_id = ?').run(id);
    // An agent that used it starts its next conversations in the tool's account for new ones.
    this.#db.prepare('DELETE FROM accounts_agents WHERE home_id = ?').run(id);
  }

  // ------------------------------------------------------------------ defaults

  defaults(): AccountDefaults {
    const rows = this.#db
      .prepare('SELECT provider_id, home_id FROM accounts_defaults')
      .all() as unknown as { provider_id: string; home_id: string }[];
    return Object.fromEntries(rows.map((row) => [row.provider_id, row.home_id]));
  }

  defaultOf(providerId: string): string {
    return this.defaults()[providerId] ?? OWN_HOME;
  }

  setDefault(providerId: string, homeId: string): AccountDefaults {
    if (homeId === OWN_HOME) {
      this.#db.prepare('DELETE FROM accounts_defaults WHERE provider_id = ?').run(providerId);
    } else {
      this.#db
        .prepare(
          `INSERT INTO accounts_defaults (provider_id, home_id) VALUES (?, ?)
           ON CONFLICT (provider_id) DO UPDATE SET home_id = excluded.home_id`,
        )
        .run(providerId, homeId);
    }
    return this.defaults();
  }

  // ------------------------------------------------------------------ conversations

  threadHomes(): Readonly<Record<string, string>> {
    const rows = this.#db
      .prepare('SELECT thread_id, home_id FROM accounts_threads')
      .all() as unknown as { thread_id: string; home_id: string }[];
    return Object.fromEntries(rows.map((row) => [row.thread_id, row.home_id]));
  }

  threadHome(threadId: string): { homeId: string; begun: boolean } | null {
    const row = this.#db
      .prepare('SELECT home_id, begun FROM accounts_threads WHERE thread_id = ?')
      .get(threadId) as unknown as { home_id: string; begun: number } | undefined;
    return row === undefined ? null : { homeId: row.home_id, begun: row.begun === 1 };
  }

  /** Records a conversation's account when it is first seen; one already recorded stays. */
  adopt(threadId: string, providerId: string, homeId: string, begun: boolean): boolean {
    const result = this.#db
      .prepare(
        'INSERT OR IGNORE INTO accounts_threads (thread_id, provider_id, home_id, begun) VALUES (?, ?, ?, ?)',
      )
      .run(threadId, providerId, homeId, begun ? 1 : 0);
    return Number(result.changes) > 0;
  }

  /**
   * A fork's account: its source's, since the conversation it goes on with lives in the home the
   * source ran in. When it carries that conversation it can never change (it has begun there).
   * False when the source has no account recorded, or the fork has one already.
   */
  adoptFork(forkId: string, providerId: string, sourceId: string, carries: boolean): boolean {
    const source = this.threadHome(sourceId);
    if (source === null) return false;
    return this.adopt(forkId, providerId, source.homeId, carries);
  }

  /** Changes the account of a conversation that has not begun; false once it has. */
  choose(threadId: string, providerId: string, homeId: string): boolean {
    const current = this.threadHome(threadId);
    if (current?.begun === true) return false;
    this.#db
      .prepare(
        `INSERT INTO accounts_threads (thread_id, provider_id, home_id, begun) VALUES (?, ?, ?, 0)
         ON CONFLICT (thread_id) DO UPDATE SET home_id = excluded.home_id, provider_id = excluded.provider_id`,
      )
      .run(threadId, providerId, homeId);
    return true;
  }

  /**
   * A session of the conversation opens on this account: kept, and the account it opened on
   * before returned (`null` the first time, or when it ran on another tool then).
   */
  ranOn(threadId: string, providerId: string, homeId: string): string | null {
    const before = this.#db
      .prepare('SELECT provider_id, home_id FROM accounts_threads WHERE thread_id = ?')
      .get(threadId) as unknown as { provider_id: string; home_id: string } | undefined;
    this.#db
      .prepare(
        `INSERT INTO accounts_threads (thread_id, provider_id, home_id, begun) VALUES (?, ?, ?, 1)
         ON CONFLICT (thread_id) DO UPDATE SET home_id = excluded.home_id, provider_id = excluded.provider_id`,
      )
      .run(threadId, providerId, homeId);
    return before === undefined || before.provider_id !== providerId ? null : before.home_id;
  }

  /** The tool now holds the conversation's history in its home: its account cannot change. */
  begin(threadId: string): void {
    this.#db.prepare('UPDATE accounts_threads SET begun = 1 WHERE thread_id = ?').run(threadId);
  }

  // -------------------------------------------------------------------- agents

  /** The account each agent's new conversations start in, by agent id (agents with their own). */
  agentHomes(): Readonly<Record<string, string>> {
    const rows = this.#db
      .prepare('SELECT agent_id, home_id FROM accounts_agents')
      .all() as unknown as { agent_id: string; home_id: string }[];
    return Object.fromEntries(rows.map((row) => [row.agent_id, row.home_id]));
  }

  /** The account a new conversation of the agent starts in, for its tool now; `null`: none chosen. */
  agentHome(agentId: string, providerId: string): string | null {
    const row = this.#db
      .prepare('SELECT provider_id, home_id FROM accounts_agents WHERE agent_id = ?')
      .get(agentId) as unknown as { provider_id: string; home_id: string } | undefined;
    // An agent moved to another tool starts in that tool's account for new conversations.
    return row === undefined || row.provider_id !== providerId ? null : row.home_id;
  }

  setAgentHome(agentId: string, providerId: string, homeId: string): void {
    this.#db
      .prepare(
        `INSERT INTO accounts_agents (agent_id, provider_id, home_id) VALUES (?, ?, ?)
         ON CONFLICT (agent_id) DO UPDATE SET provider_id = excluded.provider_id, home_id = excluded.home_id`,
      )
      .run(agentId, providerId, homeId);
  }

  forget(threadId: string): boolean {
    const result = this.#db
      .prepare('DELETE FROM accounts_threads WHERE thread_id = ?')
      .run(threadId);
    return Number(result.changes) > 0;
  }
}
