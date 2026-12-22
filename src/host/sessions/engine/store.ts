import { ownWords } from '../../../shared/own-words';
import type {
  Attachment,
  ContextUsage,
  Item,
  LapsedAsk,
  MessageOrigin,
  ProviderLimits,
  QueuedMessage,
  Thread,
  ThreadScope,
  ThreadState,
  ToolCommand,
} from '../../../shared/sessions';
import { type Database, transaction } from '../../kernel/database';

/** A thread as stored: the public shape plus what only the engine needs. */
export interface ThreadRecord {
  readonly id: string;
  readonly scope: ThreadScope;
  title: string;
  titleSource: Thread['titleSource'];
  /** Changes only when the thread goes on with another tool in place (`moveThread`). */
  providerId: string;
  controls: Readonly<Record<string, string>>;
  cwd: string;
  instructions: string | null;
  /** The tool's own conversation id, for resume. */
  providerSessionId: string | null;
  /** A conversation id to branch from on the next open (forked threads). */
  forkOf: string | null;
  state: ThreadState;
  pendingRequestId: string | null;
  /** What waited for the person when the app closed, until they act on it (`Thread.lapsed`). */
  lapsed: LapsedAsk | null;
  unread: boolean;
  preview: string | null;
  context: ContextUsage | null;
  readonly createdAt: number;
  updatedAt: number;
  archivedAt: number | null;
}

interface ThreadRow {
  id: string;
  scope_kind: string;
  scope_id: string | null;
  title: string;
  title_source: string;
  provider_id: string;
  controls: string;
  cwd: string;
  instructions: string | null;
  provider_session_id: string | null;
  fork_of: string | null;
  state: string;
  pending_request_id: string | null;
  lapsed: string | null;
  unread: number;
  preview: string | null;
  context: string | null;
  created_at: number;
  updated_at: number;
  archived_at: number | null;
}

export interface TurnRecord {
  readonly id: string;
  readonly threadId: string;
  readonly status: 'running' | 'completed' | 'interrupted' | 'failed';
  readonly model: string | null;
  readonly startedAt: number;
  readonly endedAt: number | null;
}

/** How far a thread is read for its first words: past a few messages of pictures alone, no further. */
const ASKED_MAX = 12;

/**
 * What the first of these messages that has words asks, for a title: never the names of what it
 * attaches. `null` when none has any.
 */
function askedIn(rows: readonly { readonly data: string }[]): string | null {
  for (const row of rows) {
    const item = JSON.parse(row.data) as Item;
    if (item.kind !== 'user') continue;
    const words = ownWords(item.text, item.attachments);
    if (words.trim() !== '') return words;
  }
  return null;
}

function scopeColumns(scope: ThreadScope): [string, string | null] {
  switch (scope.kind) {
    case 'project':
      return ['project', scope.projectId];
    case 'agent':
      return ['agent', scope.agentId];
    default:
      return ['scratch', null];
  }
}

function scopeOf(kind: string, id: string | null): ThreadScope {
  if (kind === 'project' && id !== null) return { kind: 'project', projectId: id };
  if (kind === 'agent' && id !== null) return { kind: 'agent', agentId: id };
  return { kind: 'scratch' };
}

function parseJson<T>(text: string | null, fallback: T): T {
  if (text === null) return fallback;
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}

function toRecord(row: ThreadRow): ThreadRecord {
  return {
    id: row.id,
    scope: scopeOf(row.scope_kind, row.scope_id),
    title: row.title,
    titleSource: row.title_source as Thread['titleSource'],
    providerId: row.provider_id,
    controls: parseJson<Record<string, string>>(row.controls, {}),
    cwd: row.cwd,
    instructions: row.instructions,
    providerSessionId: row.provider_session_id,
    forkOf: row.fork_of,
    state: row.state as ThreadState,
    pendingRequestId: row.pending_request_id,
    lapsed: parseJson<LapsedAsk | null>(row.lapsed, null),
    unread: row.unread === 1,
    preview: row.preview,
    context: parseJson<ContextUsage | null>(row.context, null),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    archivedAt: row.archived_at,
  };
}

/**
 * Everything the sessions domain keeps in SQLite. Synchronous and small: the
 * engine decides when to write (it coalesces streaming text before it gets here).
 */
export class SessionStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  transaction<T>(work: () => T): T {
    return transaction(this.#db, work);
  }

  // ------------------------------------------------------------- threads

  insertThread(thread: ThreadRecord): void {
    const [kind, scopeId] = scopeColumns(thread.scope);
    this.#db
      .prepare(
        `INSERT INTO sessions_threads (id, scope_kind, scope_id, title, title_source, provider_id,
          controls, cwd, instructions, provider_session_id, fork_of, state, pending_request_id,
          lapsed, unread, preview, context, created_at, updated_at, archived_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        thread.id,
        kind,
        scopeId,
        thread.title,
        thread.titleSource,
        thread.providerId,
        JSON.stringify(thread.controls),
        thread.cwd,
        thread.instructions,
        thread.providerSessionId,
        thread.forkOf,
        thread.state,
        thread.pendingRequestId,
        thread.lapsed === null ? null : JSON.stringify(thread.lapsed),
        thread.unread ? 1 : 0,
        thread.preview,
        thread.context === null ? null : JSON.stringify(thread.context),
        thread.createdAt,
        thread.updatedAt,
        thread.archivedAt,
      );
  }

  saveThread(thread: ThreadRecord): void {
    this.#db
      .prepare(
        `UPDATE sessions_threads SET title = ?, title_source = ?, provider_id = ?, controls = ?,
          cwd = ?, instructions = ?, provider_session_id = ?, fork_of = ?, state = ?,
          pending_request_id = ?, lapsed = ?, unread = ?, preview = ?, context = ?, updated_at = ?,
          archived_at = ?
         WHERE id = ?`,
      )
      .run(
        thread.title,
        thread.titleSource,
        thread.providerId,
        JSON.stringify(thread.controls),
        thread.cwd,
        thread.instructions,
        thread.providerSessionId,
        thread.forkOf,
        thread.state,
        thread.pendingRequestId,
        thread.lapsed === null ? null : JSON.stringify(thread.lapsed),
        thread.unread ? 1 : 0,
        thread.preview,
        thread.context === null ? null : JSON.stringify(thread.context),
        thread.updatedAt,
        thread.archivedAt,
        thread.id,
      );
  }

  getThread(id: string): ThreadRecord | undefined {
    const row = this.#db.prepare('SELECT * FROM sessions_threads WHERE id = ?').get(id) as
      | ThreadRow
      | undefined;
    return row === undefined ? undefined : toRecord(row);
  }

  listThreads(scope: ThreadScope | null, archived: boolean): ThreadRecord[] {
    const archivedClause = archived ? 'archived_at IS NOT NULL' : 'archived_at IS NULL';
    let rows: ThreadRow[];
    if (scope === null) {
      rows = this.#db
        .prepare(`SELECT * FROM sessions_threads WHERE ${archivedClause} ORDER BY updated_at DESC`)
        .all() as unknown as ThreadRow[];
    } else {
      const [kind, scopeId] = scopeColumns(scope);
      rows = this.#db
        .prepare(
          `SELECT * FROM sessions_threads WHERE scope_kind = ? AND scope_id IS ? AND ${archivedClause}
           ORDER BY updated_at DESC`,
        )
        .all(kind, scopeId) as unknown as ThreadRow[];
    }
    return rows.map(toRecord);
  }

  /** Threads left running or waiting by a host that stopped. */
  listBusyThreads(): ThreadRecord[] {
    const rows = this.#db
      .prepare(`SELECT * FROM sessions_threads WHERE state IN ('running', 'waiting')`)
      .all() as unknown as ThreadRow[];
    return rows.map(toRecord);
  }

  /** Threads with something that lapsed when the app closed and still waits for the person. */
  lapsedThreads(): string[] {
    const rows = this.#db
      .prepare('SELECT id FROM sessions_threads WHERE lapsed IS NOT NULL')
      .all() as unknown as { id: string }[];
    return rows.map((row) => row.id);
  }

  deleteThread(id: string): void {
    this.#db.prepare('DELETE FROM sessions_threads WHERE id = ?').run(id);
  }

  /**
   * The thread moved to another tool: its next new session hears the conversation so far. One
   * already waiting stays (it names the tool the conversation ran on before any move).
   */
  setCarry(threadId: string, fromProvider: string): void {
    this.#db
      .prepare('INSERT OR IGNORE INTO sessions_carry (thread_id, from_provider) VALUES (?, ?)')
      .run(threadId, fromProvider);
  }

  /** The tool the thread ran on before it moved, while its new session has not heard it. */
  carryOf(threadId: string): string | null {
    const row = this.#db
      .prepare('SELECT from_provider FROM sessions_carry WHERE thread_id = ?')
      .get(threadId) as unknown as { from_provider: string } | undefined;
    return row?.from_provider ?? null;
  }

  clearCarry(threadId: string): void {
    this.#db.prepare('DELETE FROM sessions_carry WHERE thread_id = ?').run(threadId);
  }

  // --------------------------------------------------------------- items

  maxSeq(threadId: string): number {
    const row = this.#db
      .prepare('SELECT MAX(seq) AS seq FROM sessions_items WHERE thread_id = ?')
      .get(threadId) as { seq: number | null } | undefined;
    return row?.seq ?? 0;
  }

  insertItem(threadId: string, item: Item): void {
    this.#db
      .prepare(
        'INSERT INTO sessions_items (thread_id, seq, id, turn_id, kind, data) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(threadId, item.seq, item.id, item.turnId, item.kind, JSON.stringify(item));
  }

  saveItem(threadId: string, item: Item): void {
    this.#db
      .prepare('UPDATE sessions_items SET data = ? WHERE thread_id = ? AND id = ?')
      .run(JSON.stringify(item), threadId, item.id);
  }

  getItem(threadId: string, id: string): Item | undefined {
    const row = this.#db
      .prepare('SELECT data FROM sessions_items WHERE thread_id = ? AND id = ?')
      .get(threadId, id) as { data: string } | undefined;
    return row === undefined ? undefined : (JSON.parse(row.data) as Item);
  }

  /** Newest last. `beforeSeq: null` reads the latest page. */
  readItems(
    threadId: string,
    beforeSeq: number | null,
    limit: number,
  ): { items: Item[]; hasMore: boolean } {
    const rows = this.#db
      .prepare(
        `SELECT data FROM sessions_items WHERE thread_id = ? AND seq < ? ORDER BY seq DESC LIMIT ?`,
      )
      .all(threadId, beforeSeq ?? Number.MAX_SAFE_INTEGER, limit + 1) as { data: string }[];
    const hasMore = rows.length > limit;
    const items = rows
      .slice(0, limit)
      .reverse()
      .map((row) => JSON.parse(row.data) as Item);
    return { items, hasMore };
  }

  /**
   * The person's messages and the answers whose stored form matches every pattern (SQL `LIKE`,
   * escaped with a backslash), newest first: what a search then reads in full.
   */
  itemsLike(threadId: string, patterns: readonly string[], limit: number): Item[] {
    const like = patterns.map(() => "AND data LIKE ? ESCAPE '\\'").join(' ');
    const rows = this.#db
      .prepare(
        `SELECT data FROM sessions_items
          WHERE thread_id = ? AND kind IN ('user', 'text') ${like} ORDER BY seq DESC LIMIT ?`,
      )
      .all(threadId, ...patterns, limit) as { data: string }[];
    return rows.map((row) => JSON.parse(row.data) as Item);
  }

  /** Every item of the thread, in order (forks copy them). */
  allItems(threadId: string): Item[] {
    const rows = this.#db
      .prepare('SELECT data FROM sessions_items WHERE thread_id = ? ORDER BY seq')
      .all(threadId) as { data: string }[];
    return rows.map((row) => JSON.parse(row.data) as Item);
  }

  itemsOfTurn(threadId: string, turnId: string): Item[] {
    const rows = this.#db
      .prepare('SELECT data FROM sessions_items WHERE thread_id = ? AND turn_id = ? ORDER BY seq')
      .all(threadId, turnId) as { data: string }[];
    return rows.map((row) => JSON.parse(row.data) as Item);
  }

  /** The first words the person wrote in a thread, for titles. */
  firstUserText(threadId: string): string | null {
    const rows = this.#db
      .prepare(
        `SELECT data FROM sessions_items WHERE thread_id = ? AND kind = 'user' ORDER BY seq LIMIT ?`,
      )
      .all(threadId, ASKED_MAX) as { data: string }[];
    return askedIn(rows);
  }

  /**
   * The first words the thread was sent in a turn of its own, for titles. A fork's
   * copied messages belong to its source's turns, so they are passed over.
   */
  firstOwnUserText(threadId: string): string | null {
    const rows = this.#db
      .prepare(
        `SELECT i.data FROM sessions_items i
           JOIN sessions_turns t ON t.id = i.turn_id AND t.thread_id = i.thread_id
          WHERE i.thread_id = ? AND i.kind = 'user' ORDER BY i.seq LIMIT ?`,
      )
      .all(threadId, ASKED_MAX) as { data: string }[];
    return askedIn(rows);
  }

  /** Whether the thread ran a turn of its own other than `turnId`. */
  hasOtherTurn(threadId: string, turnId: string): boolean {
    return (
      this.#db
        .prepare('SELECT 1 FROM sessions_turns WHERE thread_id = ? AND id <> ? LIMIT 1')
        .get(threadId, turnId) !== undefined
    );
  }

  // --------------------------------------------------------------- turns

  hasTurn(id: string): boolean {
    return this.#db.prepare('SELECT 1 FROM sessions_turns WHERE id = ?').get(id) !== undefined;
  }

  insertTurn(turn: TurnRecord): void {
    this.#db
      .prepare(
        'INSERT INTO sessions_turns (id, thread_id, status, model, started_at, ended_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(turn.id, turn.threadId, turn.status, turn.model, turn.startedAt, turn.endedAt);
  }

  endTurn(id: string, status: TurnRecord['status'], model: string | null, endedAt: number): void {
    this.#db
      .prepare('UPDATE sessions_turns SET status = ?, model = ?, ended_at = ? WHERE id = ?')
      .run(status, model, endedAt, id);
  }

  runningTurns(threadId: string): TurnRecord[] {
    const rows = this.#db
      .prepare(
        `SELECT id, thread_id, status, model, started_at, ended_at FROM sessions_turns
         WHERE thread_id = ? AND status = 'running'`,
      )
      .all(threadId) as {
      id: string;
      thread_id: string;
      status: TurnRecord['status'];
      model: string | null;
      started_at: number;
      ended_at: number | null;
    }[];
    return rows.map((row) => ({
      id: row.id,
      threadId: row.thread_id,
      status: row.status,
      model: row.model,
      startedAt: row.started_at,
      endedAt: row.ended_at,
    }));
  }

  // --------------------------------------------------------------- queue

  listQueue(threadId: string): QueuedMessage[] {
    const rows = this.#db
      .prepare(
        'SELECT id, text, attachments, origin FROM sessions_queue WHERE thread_id = ? ORDER BY position, created_at',
      )
      .all(threadId) as { id: string; text: string; attachments: string; origin: string | null }[];
    return rows.map((row) => {
      const origin = row.origin === null ? null : parseJson<MessageOrigin | null>(row.origin, null);
      return {
        id: row.id,
        text: row.text,
        attachments: parseJson<Attachment[]>(row.attachments, []),
        ...(origin === null ? {} : { origin }),
      };
    });
  }

  enqueue(threadId: string, message: QueuedMessage, at: number): void {
    const row = this.#db
      .prepare('SELECT MAX(position) AS position FROM sessions_queue WHERE thread_id = ?')
      .get(threadId) as { position: number | null } | undefined;
    this.#db
      .prepare(
        'INSERT INTO sessions_queue (id, thread_id, position, text, attachments, created_at, origin) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        message.id,
        threadId,
        (row?.position ?? 0) + 1,
        message.text,
        JSON.stringify(message.attachments),
        at,
        message.origin == null ? null : JSON.stringify(message.origin),
      );
  }

  /** Rewrites a queued message in its place; `attachments: null` leaves those it has. */
  updateQueued(
    threadId: string,
    id: string,
    text: string,
    attachments: readonly Attachment[] | null = null,
  ): boolean {
    const result = this.#db
      .prepare(
        'UPDATE sessions_queue SET text = ?, attachments = COALESCE(?, attachments) WHERE thread_id = ? AND id = ?',
      )
      .run(text, attachments === null ? null : JSON.stringify(attachments), threadId, id);
    return result.changes > 0;
  }

  removeQueued(threadId: string, id: string): boolean {
    const result = this.#db
      .prepare('DELETE FROM sessions_queue WHERE thread_id = ? AND id = ?')
      .run(threadId, id);
    return result.changes > 0;
  }

  /** Puts a thread's queue in this order (ids not listed keep their place after these). */
  orderQueue(threadId: string, ids: readonly string[]): void {
    const set = this.#db.prepare(
      'UPDATE sessions_queue SET position = ? WHERE thread_id = ? AND id = ?',
    );
    for (const [index, id] of ids.entries()) set.run(index + 1, threadId, id);
  }

  moveQueuedFirst(threadId: string, id: string): void {
    const row = this.#db
      .prepare('SELECT MIN(position) AS position FROM sessions_queue WHERE thread_id = ?')
      .get(threadId) as { position: number | null } | undefined;
    this.#db
      .prepare('UPDATE sessions_queue SET position = ? WHERE thread_id = ? AND id = ?')
      .run((row?.position ?? 0) - 1, threadId, id);
  }

  // ----------------------------------------------------- provider memory

  providerDefaults(providerId: string): Record<string, string> {
    const row = this.#db
      .prepare('SELECT controls FROM sessions_provider_defaults WHERE provider_id = ?')
      .get(providerId) as { controls: string } | undefined;
    return row === undefined ? {} : parseJson<Record<string, string>>(row.controls, {});
  }

  setProviderDefaults(providerId: string, controls: Readonly<Record<string, string>>): void {
    this.#db
      .prepare(
        `INSERT INTO sessions_provider_defaults (provider_id, controls, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(provider_id) DO UPDATE SET controls = excluded.controls, updated_at = excluded.updated_at`,
      )
      .run(providerId, JSON.stringify(controls), Date.now());
  }

  /** The last list of its own commands a tool reported, or null when it never did. */
  providerCommands(providerId: string): ToolCommand[] | null {
    const row = this.#db
      .prepare('SELECT data FROM sessions_provider_commands WHERE provider_id = ?')
      .get(providerId) as { data: string } | undefined;
    return row === undefined ? null : parseJson<ToolCommand[] | null>(row.data, null);
  }

  setProviderCommands(providerId: string, commands: readonly ToolCommand[]): void {
    this.#db
      .prepare(
        `INSERT INTO sessions_provider_commands (provider_id, data, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(provider_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
      )
      .run(providerId, JSON.stringify(commands), Date.now());
  }

  /** Last limits per provider. The account label is never stored. */
  allLimits(): ProviderLimits[] {
    const rows = this.#db.prepare('SELECT data FROM sessions_limits').all() as { data: string }[];
    return rows.map((row) => JSON.parse(row.data) as ProviderLimits);
  }

  setLimits(limits: ProviderLimits): void {
    const stored: ProviderLimits = { ...limits, account: null };
    this.#db
      .prepare(
        `INSERT INTO sessions_limits (provider_id, data, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(provider_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
      )
      .run(limits.providerId, JSON.stringify(stored), Date.now());
  }
}
