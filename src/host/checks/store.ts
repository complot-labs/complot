import {
  CHECKS_LIMITS,
  type CheckResult,
  type ChecksConfig,
  NO_CHECKS_CONFIG,
  type OwnCheck,
  type TurnChecks,
} from '../../shared/checks';
import type { Database } from '../kernel/database';
import type { Migration } from '../kernel/migrations';

export const checksMigrations: readonly Migration[] = [
  {
    name: 'runs-and-projects',
    up: `
      CREATE TABLE checks_runs (
        turn_id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL,
        folder TEXT NOT NULL,
        tree TEXT,
        state TEXT NOT NULL,
        started_at INTEGER NOT NULL,
        ended_at INTEGER,
        sent_at INTEGER,
        tests_left INTEGER NOT NULL,
        results TEXT NOT NULL,
        output TEXT NOT NULL
      ) STRICT;
      CREATE INDEX checks_runs_thread ON checks_runs (thread_id, started_at);
      CREATE INDEX checks_runs_tree ON checks_runs (folder, tree);
      CREATE TABLE checks_projects (
        project_id TEXT PRIMARY KEY,
        config TEXT NOT NULL
      ) STRICT;
    `,
  },
];

/** A turn's checks as kept: what the interface reads, plus where they ran. */
export interface RunRecord extends TurnChecks {
  readonly folder: string;
  /** The folder's content when they ran (its snapshot tree); null for a run on a press. */
  readonly tree: string | null;
  /** What each check printed, by check id, colours kept; cut to what is worth keeping. */
  readonly output: Readonly<Record<string, string>>;
}

/** Turns of one thread whose checks are kept. */
const KEPT_PER_THREAD = 30;
/** What is kept of a passed check's output, and of a failed one's. */
const KEEP_PASSED = 4 * 1024;
const KEEP_FAILED = 48 * 1024;

function keep(output: Readonly<Record<string, string>>, results: readonly CheckResult[]) {
  const kept: Record<string, string> = {};
  for (const result of results) {
    const text = output[result.id];
    if (text === undefined) continue;
    const limit = result.status === 'passed' ? KEEP_PASSED : KEEP_FAILED;
    kept[result.id] = text.length > limit ? text.slice(text.length - limit) : text;
  }
  return kept;
}

function parseJson<T>(text: unknown, fallback: T): T {
  try {
    return JSON.parse(String(text)) as T;
  } catch {
    return fallback;
  }
}

function toRecord(row: Record<string, unknown>): RunRecord {
  const state = String(row.state);
  return {
    threadId: String(row.thread_id),
    turnId: String(row.turn_id),
    folder: String(row.folder),
    tree: row.tree === null ? null : String(row.tree),
    state: state === 'running' || state === 'stopped' ? state : 'done',
    startedAt: Number(row.started_at),
    endedAt: row.ended_at === null ? null : Number(row.ended_at),
    sentAt: row.sent_at === null ? null : Number(row.sent_at),
    testsLeft: Number(row.tests_left),
    results: parseJson<CheckResult[]>(row.results, []),
    output: parseJson<Record<string, string>>(row.output, {}),
  };
}

const COLUMNS =
  'turn_id, thread_id, folder, tree, state, started_at, ended_at, sent_at, tests_left, results, output';

function cleanConfig(raw: unknown): ChecksConfig {
  if (typeof raw !== 'object' || raw === null) return NO_CHECKS_CONFIG;
  const value = raw as Record<string, unknown>;
  const removed = Array.isArray(value.removed)
    ? value.removed.filter((id): id is string => typeof id === 'string').slice(0, 100)
    : [];
  const own = Array.isArray(value.own)
    ? value.own
        .filter(
          (entry): entry is OwnCheck =>
            typeof entry === 'object' &&
            entry !== null &&
            typeof (entry as OwnCheck).name === 'string' &&
            typeof (entry as OwnCheck).command === 'string',
        )
        .slice(0, CHECKS_LIMITS.ownChecks)
    : [];
  return {
    removed,
    own,
    testsAfterTurn: value.testsAfterTurn === true,
    sendFailures: value.sendFailures === true,
  };
}

/** The `checks_*` tables. */
export class ChecksStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  /** Runs a previous start of the app left going: nothing of them runs any more. */
  settleInterrupted(now: number): void {
    const rows = this.#db
      .prepare(`SELECT ${COLUMNS} FROM checks_runs WHERE state = 'running'`)
      .all() as Record<string, unknown>[];
    for (const row of rows) {
      const record = toRecord(row);
      this.save({
        ...record,
        state: 'stopped',
        endedAt: now,
        results: record.results.map((result) =>
          result.status === 'waiting' || result.status === 'running'
            ? { ...result, status: 'stopped' }
            : result,
        ),
      });
    }
  }

  get(turnId: string): RunRecord | null {
    const row = this.#db
      .prepare(`SELECT ${COLUMNS} FROM checks_runs WHERE turn_id = ?`)
      .get(turnId) as Record<string, unknown> | undefined;
    return row === undefined ? null : toRecord(row);
  }

  /** A thread's turns with checks, oldest first. */
  ofThread(threadId: string): RunRecord[] {
    const rows = this.#db
      .prepare(`SELECT ${COLUMNS} FROM checks_runs WHERE thread_id = ? ORDER BY started_at, rowid`)
      .all(threadId) as Record<string, unknown>[];
    return rows.map(toRecord);
  }

  /** The checks of a thread's latest turn that has any, without what they printed. */
  latest(threadId: string): RunRecord | null {
    const row = this.#db
      .prepare(
        `SELECT turn_id, thread_id, folder, tree, state, started_at, ended_at, sent_at, tests_left,
           results, '{}' AS output
         FROM checks_runs WHERE thread_id = ? ORDER BY started_at DESC, rowid DESC LIMIT 1`,
      )
      .get(threadId) as Record<string, unknown> | undefined;
    return row === undefined ? null : toRecord(row);
  }

  /** Finished runs of the same folder at the same content, newest first. */
  sameContent(folder: string, tree: string): RunRecord[] {
    const rows = this.#db
      .prepare(
        `SELECT ${COLUMNS} FROM checks_runs WHERE folder = ? AND tree = ? AND state = 'done'
         ORDER BY started_at DESC LIMIT 5`,
      )
      .all(folder, tree) as Record<string, unknown>[];
    return rows.map(toRecord);
  }

  save(record: RunRecord): void {
    this.#db
      .prepare(
        `INSERT INTO checks_runs (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (turn_id) DO UPDATE SET
           thread_id = excluded.thread_id, folder = excluded.folder, tree = excluded.tree,
           state = excluded.state, started_at = excluded.started_at, ended_at = excluded.ended_at,
           sent_at = excluded.sent_at, tests_left = excluded.tests_left,
           results = excluded.results, output = excluded.output`,
      )
      .run(
        record.turnId,
        record.threadId,
        record.folder,
        record.tree,
        record.state,
        record.startedAt,
        record.endedAt,
        record.sentAt,
        record.testsLeft,
        JSON.stringify(record.results),
        JSON.stringify(keep(record.output, record.results)),
      );
    // A thread keeps the checks of its latest turns.
    this.#db
      .prepare(
        `DELETE FROM checks_runs WHERE thread_id = ? AND turn_id NOT IN (
           SELECT turn_id FROM checks_runs WHERE thread_id = ? ORDER BY started_at DESC LIMIT ?)`,
      )
      .run(record.threadId, record.threadId, KEPT_PER_THREAD);
  }

  remove(turnId: string): void {
    this.#db.prepare('DELETE FROM checks_runs WHERE turn_id = ?').run(turnId);
  }

  removeThread(threadId: string): void {
    this.#db.prepare('DELETE FROM checks_runs WHERE thread_id = ?').run(threadId);
  }

  config(projectId: string): ChecksConfig {
    const row = this.#db
      .prepare('SELECT config FROM checks_projects WHERE project_id = ?')
      .get(projectId) as { config: string } | undefined;
    return row === undefined ? NO_CHECKS_CONFIG : cleanConfig(parseJson(row.config, null));
  }

  setConfig(projectId: string, config: ChecksConfig): void {
    this.#db
      .prepare(
        `INSERT INTO checks_projects (project_id, config) VALUES (?, ?)
         ON CONFLICT (project_id) DO UPDATE SET config = excluded.config`,
      )
      .run(projectId, JSON.stringify(cleanConfig(config)));
  }

  removeProject(projectId: string): void {
    this.#db.prepare('DELETE FROM checks_projects WHERE project_id = ?').run(projectId);
  }
}
