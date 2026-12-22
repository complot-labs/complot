import type {
  PendingMessage,
  ThreadWorkspace,
  TurnRecord,
  WorkspaceFailure,
  WorkspaceKind,
  WorkspaceStep,
} from '../../shared/code';
import type { ChangeTotals } from '../../shared/git';
import type { Database } from '../kernel/database';

interface WorkspaceRow {
  thread_id: string;
  project_id: string | null;
  kind: string;
  folder: string | null;
  repository: number;
  branch: string | null;
  base_ref: string | null;
  wanted_base: string | null;
  state: string;
  step: string | null;
  failure: string | null;
  pending: string | null;
  pinned: number;
  changes: string | null;
  active_at: number;
}

interface TurnRow {
  turn_id: string;
  thread_id: string;
  root: string;
  before_snapshot: string;
  after_snapshot: string | null;
  started_at: number;
  changes: string | null;
}

const WORKSPACE_COLUMNS =
  'thread_id, project_id, kind, folder, repository, branch, base_ref, wanted_base, state, step, failure, pending, pinned, changes, active_at';

function parse<T>(json: string | null): T | null {
  if (json === null) return null;
  try {
    return JSON.parse(json) as T;
  } catch {
    return null;
  }
}

function toWorkspace(row: WorkspaceRow): ThreadWorkspace {
  return {
    threadId: row.thread_id,
    projectId: row.project_id,
    kind: row.kind as WorkspaceKind,
    folder: row.folder,
    repository: row.repository === 1,
    branch: row.branch,
    baseRef: row.base_ref,
    state: row.state as ThreadWorkspace['state'],
    step: row.step as WorkspaceStep | null,
    failure: parse<WorkspaceFailure>(row.failure),
    pending: parse<PendingMessage>(row.pending),
    pinned: row.pinned === 1,
    changes: parse<NonNullable<ThreadWorkspace['changes']>>(row.changes),
    activeAt: row.active_at,
  };
}

function toTurn(row: TurnRow): TurnRecord {
  return {
    threadId: row.thread_id,
    turnId: row.turn_id,
    before: row.before_snapshot,
    after: row.after_snapshot,
    startedAt: row.started_at,
    changes: parse<ChangeTotals>(row.changes),
    // Said by `undos.ts`, which the service reads beside this.
    undone: null,
  };
}

/** The `code_*` tables. */
export class CodeStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  workspaces(): ThreadWorkspace[] {
    const rows = this.#db
      .prepare(`SELECT ${WORKSPACE_COLUMNS} FROM code_threads ORDER BY created_at ASC`)
      .all() as unknown as WorkspaceRow[];
    return rows.map(toWorkspace);
  }

  workspace(threadId: string): ThreadWorkspace | null {
    const row = this.#db
      .prepare(`SELECT ${WORKSPACE_COLUMNS} FROM code_threads WHERE thread_id = ?`)
      .get(threadId) as unknown as WorkspaceRow | undefined;
    return row === undefined ? null : toWorkspace(row);
  }

  /** The base branch the person asked for when the thread started (`null`: the default). */
  wantedBase(threadId: string): string | null {
    const row = this.#db
      .prepare('SELECT wanted_base FROM code_threads WHERE thread_id = ?')
      .get(threadId) as { wanted_base: string | null } | undefined;
    return row?.wanted_base ?? null;
  }

  insert(workspace: ThreadWorkspace, wantedBase: string | null, now: number): void {
    this.#db
      .prepare(
        `INSERT INTO code_threads (${WORKSPACE_COLUMNS}, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(...this.#values(workspace, wantedBase), now);
  }

  save(workspace: ThreadWorkspace): void {
    this.#db
      .prepare(
        `UPDATE code_threads SET project_id = ?, kind = ?, folder = ?, repository = ?, branch = ?,
           base_ref = ?, state = ?, step = ?, failure = ?, pending = ?, pinned = ?, changes = ?,
           active_at = ?
         WHERE thread_id = ?`,
      )
      .run(
        workspace.projectId,
        workspace.kind,
        workspace.folder,
        workspace.repository ? 1 : 0,
        workspace.branch,
        workspace.baseRef,
        workspace.state,
        workspace.step,
        workspace.failure === null ? null : JSON.stringify(workspace.failure),
        workspace.pending === null ? null : JSON.stringify(workspace.pending),
        workspace.pinned ? 1 : 0,
        workspace.changes === null ? null : JSON.stringify(workspace.changes),
        workspace.activeAt,
        workspace.threadId,
      );
  }

  #values(workspace: ThreadWorkspace, wantedBase: string | null): (string | number | null)[] {
    return [
      workspace.threadId,
      workspace.projectId,
      workspace.kind,
      workspace.folder,
      workspace.repository ? 1 : 0,
      workspace.branch,
      workspace.baseRef,
      wantedBase,
      workspace.state,
      workspace.step,
      workspace.failure === null ? null : JSON.stringify(workspace.failure),
      workspace.pending === null ? null : JSON.stringify(workspace.pending),
      workspace.pinned ? 1 : 0,
      workspace.changes === null ? null : JSON.stringify(workspace.changes),
      workspace.activeAt,
    ];
  }

  remove(threadId: string): void {
    this.#db.prepare('DELETE FROM code_threads WHERE thread_id = ?').run(threadId);
    this.#db.prepare('DELETE FROM code_turns WHERE thread_id = ?').run(threadId);
    this.#db.prepare('DELETE FROM code_drafts WHERE key = ?').run(threadId);
  }

  // ---------------------------------------------------------------- turns

  turns(threadId: string): TurnRecord[] {
    const rows = this.#db
      .prepare(
        `SELECT turn_id, thread_id, root, before_snapshot, after_snapshot, started_at, changes
         FROM code_turns WHERE thread_id = ? ORDER BY started_at ASC, rowid ASC`,
      )
      .all(threadId) as unknown as TurnRow[];
    return rows.map(toTurn);
  }

  turn(turnId: string): (TurnRecord & { readonly root: string }) | null {
    const row = this.#db
      .prepare(
        `SELECT turn_id, thread_id, root, before_snapshot, after_snapshot, started_at, changes
         FROM code_turns WHERE turn_id = ?`,
      )
      .get(turnId) as unknown as TurnRow | undefined;
    return row === undefined ? null : { ...toTurn(row), root: row.root };
  }

  insertTurn(record: TurnRecord, root: string): void {
    this.#db
      .prepare(
        `INSERT OR IGNORE INTO code_turns (turn_id, thread_id, root, before_snapshot, after_snapshot, started_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(record.turnId, record.threadId, root, record.before, record.after, record.startedAt);
  }

  endTurn(turnId: string, after: string, at: number, changes: ChangeTotals | null): void {
    this.#db
      .prepare(
        'UPDATE code_turns SET after_snapshot = ?, ended_at = ?, changes = ? WHERE turn_id = ?',
      )
      .run(after, at, changes === null ? null : JSON.stringify(changes), turnId);
  }

  /** Turns a previous run left open: they will never get their second snapshot. */
  openTurns(): TurnRecord[] {
    const rows = this.#db
      .prepare(
        `SELECT turn_id, thread_id, root, before_snapshot, after_snapshot, started_at, changes
         FROM code_turns WHERE after_snapshot IS NULL`,
      )
      .all() as unknown as TurnRow[];
    return rows.map(toTurn);
  }

  // --------------------------------------------------------------- drafts

  drafts(): Record<string, unknown> {
    const rows = this.#db.prepare('SELECT key, draft FROM code_drafts').all() as unknown as {
      key: string;
      draft: string;
    }[];
    const drafts: Record<string, unknown> = {};
    for (const row of rows) {
      const draft = parse<unknown>(row.draft);
      if (draft !== null) drafts[row.key] = draft;
    }
    return drafts;
  }

  setDraft(key: string, draft: string | null, now: number): void {
    if (draft === null) {
      this.#db.prepare('DELETE FROM code_drafts WHERE key = ?').run(key);
      return;
    }
    this.#db
      .prepare(
        `INSERT INTO code_drafts (key, draft, updated_at) VALUES (?, ?, ?)
         ON CONFLICT (key) DO UPDATE SET draft = excluded.draft, updated_at = excluded.updated_at`,
      )
      .run(key, draft, now);
  }
}
