import type { PolicyMode } from '../../shared/browser';
import type { CodeAccess, CodeResult, Goal, GoalTask, TaskOwner } from '../../shared/goals';
import type { ProviderId } from '../../shared/sessions';
import { type Database, transaction } from '../kernel/database';
import type { Migration } from '../kernel/migrations';

export const goalsMigrations: readonly Migration[] = [
  {
    // A plan, its tasks (`data`: JSON, a `TaskRecord` without its number), the chief's reading
    // under way (`wake`: JSON), the threads of Code agents started, and what each agent may do
    // in Code: `goals_code_agents` its switch and its tool, `goals_code_projects` the projects
    // the person said yes to.
    name: 'goals',
    up: `
      CREATE TABLE goals_goals (
        id TEXT PRIMARY KEY,
        agent_id TEXT NOT NULL,
        thread_id TEXT NOT NULL,
        item_id TEXT,
        title TEXT NOT NULL,
        state TEXT NOT NULL,
        level TEXT NOT NULL,
        wake TEXT,
        held TEXT,
        news TEXT NOT NULL DEFAULT '[]',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        ended_at INTEGER
      ) STRICT;
      CREATE INDEX goals_goals_state ON goals_goals(state, updated_at);
      CREATE TABLE goals_tasks (
        goal_id TEXT NOT NULL,
        number INTEGER NOT NULL,
        data TEXT NOT NULL,
        PRIMARY KEY (goal_id, number)
      ) STRICT;
      CREATE TABLE goals_code_work (
        id TEXT PRIMARY KEY,
        agent_id TEXT NOT NULL,
        thread_id TEXT,
        project_id TEXT NOT NULL,
        goal_id TEXT,
        task INTEGER,
        state TEXT NOT NULL,
        data TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      ) STRICT;
      CREATE INDEX goals_code_work_thread ON goals_code_work(thread_id);
      CREATE INDEX goals_code_work_state ON goals_code_work(state);
      CREATE TABLE goals_code_agents (
        agent_id TEXT PRIMARY KEY,
        on_off INTEGER,
        provider_id TEXT,
        controls TEXT
      ) STRICT;
      CREATE TABLE goals_code_projects (
        agent_id TEXT NOT NULL,
        project_id TEXT NOT NULL,
        name TEXT NOT NULL,
        allowed_at INTEGER NOT NULL,
        PRIMARY KEY (agent_id, project_id)
      ) STRICT;
    `,
  },
  {
    // What a plan that ended leaves for the person (`needs`: JSON, a line each), and the item
    // of the chief's last word.
    name: 'goals-needs',
    up: `
      ALTER TABLE goals_goals ADD COLUMN needs TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE goals_goals ADD COLUMN word_item_id TEXT;
    `,
  },
];

// ------------------------------------------------------------------- plans

/** A task as kept: what the interface reads, plus what running it needs. */
export interface TaskRecord extends Omit<GoalTask, 'hold'> {
  /** Who else may take it when its owner cannot, in order. */
  readonly others: readonly TaskOwner[];
  /** Its result goes to the tasks after it at once; the chief reads it at the end. */
  readonly readAtEnd: boolean;
  /** A Code task opens a pull request when its work is done. */
  readonly pullRequest: boolean;
  /** What does it now: the delegation, or the work in Code. */
  readonly delegationId: string | null;
  readonly workId: string | null;
  /** Times it failed on its own since the chief or the person last changed it. */
  readonly failures: number;
  /** Times the chief sent it back. */
  readonly sentBack: number;
  /** What to tell its owner when it starts again: why the last try did not count. */
  readonly again: { readonly why: string; readonly by: 'app' | 'chief' | 'person' } | null;
  /** The next start goes on in the same conversation, with what its owner already did. */
  readonly goesOn: boolean;
  /** Words of the person its owner has not heard yet. */
  readonly unheard: readonly string[];
  /** The person put it in Code themselves: no question for the project. */
  readonly byPerson: boolean;
  /** The chief was told how it ended, when it did not end well. */
  readonly told: boolean;
}

/** The chief's reading under way. */
export interface Wake {
  readonly step: 'check' | 'end';
  /** The tasks it was given to read, with when each result came. */
  readonly tasks: readonly { readonly number: number; readonly endedAt: number }[];
  readonly at: number;
}

export interface GoalRecord extends Omit<Goal, 'tasks' | 'reading' | 'held' | 'asks'> {
  /** The strictest level of the turns that asked for it: nothing it starts works looser. */
  readonly level: PolicyMode;
  readonly tasks: readonly TaskRecord[];
  readonly wake: Wake | null;
  readonly held: {
    readonly error: string | null;
    /** Tried again by itself then; `null`: when the person asks. */
    readonly until: number | null;
    /** Readings that failed in a row, a plan limit aside. */
    readonly tries: number;
  } | null;
  /** What the person changed since the chief last read the plan, for the chief. */
  readonly news: readonly string[];
}

interface GoalRow {
  id: string;
  agent_id: string;
  thread_id: string;
  item_id: string | null;
  title: string;
  state: string;
  level: string;
  wake: string | null;
  held: string | null;
  news: string;
  needs: string;
  word_item_id: string | null;
  created_at: number;
  updated_at: number;
  ended_at: number | null;
}

/** Plans that ended and are kept, so an old conversation still shows its plan. */
const KEPT = 200;

export class GoalStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  #tasks(goalId: string): TaskRecord[] {
    const rows = this.#db
      .prepare('SELECT number, data FROM goals_tasks WHERE goal_id = ? ORDER BY number')
      .all(goalId) as unknown as { number: number; data: string }[];
    return rows.map((row) => ({
      ...(JSON.parse(row.data) as Omit<TaskRecord, 'number'>),
      number: row.number,
    }));
  }

  #goal(row: GoalRow): GoalRecord {
    return {
      id: row.id,
      agentId: row.agent_id,
      threadId: row.thread_id,
      itemId: row.item_id,
      title: row.title,
      state: row.state as Goal['state'],
      level: row.level as PolicyMode,
      wake: row.wake === null ? null : (JSON.parse(row.wake) as Wake),
      held: row.held === null ? null : (JSON.parse(row.held) as GoalRecord['held']),
      news: JSON.parse(row.news) as string[],
      needs: JSON.parse(row.needs) as string[],
      wordItemId: row.word_item_id,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      endedAt: row.ended_at,
      tasks: this.#tasks(row.id),
    };
  }

  get(id: string): GoalRecord | null {
    const row = this.#db.prepare('SELECT * FROM goals_goals WHERE id = ?').get(id) as
      | GoalRow
      | undefined;
    return row === undefined ? null : this.#goal(row);
  }

  running(): GoalRecord[] {
    const rows = this.#db
      .prepare("SELECT * FROM goals_goals WHERE state = 'running' ORDER BY created_at")
      .all() as unknown as GoalRow[];
    return rows.map((row) => this.#goal(row));
  }

  /** Plans that ended and still leave something for the person, oldest first. */
  owed(): GoalRecord[] {
    const rows = this.#db
      .prepare(
        "SELECT * FROM goals_goals WHERE state != 'running' AND needs != '[]' ORDER BY ended_at",
      )
      .all() as unknown as GoalRow[];
    return rows.map((row) => this.#goal(row));
  }

  /** The latest plans, those that run first. */
  list(limit: number): GoalRecord[] {
    const rows = this.#db
      .prepare(
        `SELECT * FROM goals_goals
         ORDER BY CASE WHEN state = 'running' THEN 0 ELSE 1 END, created_at DESC LIMIT ?`,
      )
      .all(limit) as unknown as GoalRow[];
    return rows.map((row) => this.#goal(row));
  }

  /** Writes the plan, and of its tasks only those that changed since `before`. */
  save(goal: GoalRecord, before: GoalRecord | null): void {
    transaction(this.#db, () => {
      this.#db
        .prepare(
          `INSERT INTO goals_goals (id, agent_id, thread_id, item_id, title, state, level, wake, held, news,
             needs, word_item_id, created_at, updated_at, ended_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (id) DO UPDATE SET agent_id = excluded.agent_id, thread_id = excluded.thread_id,
             item_id = excluded.item_id, title = excluded.title, state = excluded.state,
             level = excluded.level,
             wake = excluded.wake, held = excluded.held, news = excluded.news,
             needs = excluded.needs, word_item_id = excluded.word_item_id,
             updated_at = excluded.updated_at, ended_at = excluded.ended_at`,
        )
        .run(
          goal.id,
          goal.agentId,
          goal.threadId,
          goal.itemId,
          goal.title,
          goal.state,
          goal.level,
          goal.wake === null ? null : JSON.stringify(goal.wake),
          goal.held === null ? null : JSON.stringify(goal.held),
          JSON.stringify(goal.news),
          JSON.stringify(goal.needs),
          goal.wordItemId,
          goal.createdAt,
          goal.updatedAt,
          goal.endedAt,
        );
      const known = new Map((before?.tasks ?? []).map((task) => [task.number, task]));
      const put = this.#db.prepare(
        `INSERT INTO goals_tasks (goal_id, number, data) VALUES (?, ?, ?)
         ON CONFLICT (goal_id, number) DO UPDATE SET data = excluded.data`,
      );
      for (const task of goal.tasks) {
        if (known.get(task.number) === task) continue;
        const { number, ...data } = task;
        put.run(goal.id, number, JSON.stringify(data));
      }
    });
  }

  remove(id: string): void {
    transaction(this.#db, () => {
      this.#db.prepare('DELETE FROM goals_tasks WHERE goal_id = ?').run(id);
      this.#db.prepare('DELETE FROM goals_goals WHERE id = ?').run(id);
    });
  }

  /** Lets the oldest ended plans go past the ones that are kept. */
  trim(): readonly string[] {
    const rows = this.#db
      .prepare(
        `SELECT id FROM goals_goals WHERE state != 'running'
         ORDER BY created_at DESC LIMIT -1 OFFSET ?`,
      )
      .all(KEPT) as unknown as { id: string }[];
    for (const row of rows) this.remove(row.id);
    return rows.map((row) => row.id);
  }
}

// ------------------------------------------------------------ work in Code

/** A thread of Code an agent started, followed until it ends. */
export interface CodeWork {
  readonly id: string;
  readonly agentId: string;
  /** `null` until its thread exists. */
  readonly threadId: string | null;
  readonly projectId: string;
  readonly projectName: string;
  readonly goalId: string | null;
  readonly task: number | null;
  readonly title: string;
  /** The conversation its result goes back to, when it is not a plan's. */
  readonly fromThreadId: string | null;
  /**
   * `working`: its thread runs, or waits for the person. `checking`: the project's checks run.
   * `limited`: its tool is at its plan's limit (it goes on at `until`) or signed out. The rest: over.
   */
  readonly state: 'working' | 'checking' | 'limited' | 'answered' | 'failed' | 'stopped';
  readonly until: number | null;
  readonly turnId: string | null;
  /** Its thread's last words. */
  readonly text: string;
  readonly error: string | null;
  /** What it made, once it is over. */
  readonly code: CodeResult | null;
  /** Times the app sent it on by itself: a failed turn, failed checks. */
  readonly pushes: number;
  readonly createdAt: number;
  readonly updatedAt: number;
}

interface WorkRow {
  id: string;
  agent_id: string;
  thread_id: string | null;
  project_id: string;
  goal_id: string | null;
  task: number | null;
  state: string;
  data: string;
  created_at: number;
  updated_at: number;
}

const OPEN = "('working', 'checking', 'limited')";

export class CodeWorkStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  /** Threads whose latest work for an agent is over and came back. */
  answered(): CodeWork[] {
    const rows = this.#db
      .prepare(
        `SELECT * FROM goals_code_work AS work
         WHERE state = 'answered' AND thread_id IS NOT NULL AND NOT EXISTS (
           SELECT 1 FROM goals_code_work AS later
           WHERE later.thread_id = work.thread_id AND later.id != work.id
             AND later.created_at > work.created_at)
         ORDER BY updated_at`,
      )
      .all() as unknown as WorkRow[];
    return rows.map((row) => this.#work(row));
  }

  #work(row: WorkRow): CodeWork {
    const data = JSON.parse(row.data) as Pick<
      CodeWork,
      | 'projectName'
      | 'title'
      | 'fromThreadId'
      | 'until'
      | 'turnId'
      | 'text'
      | 'error'
      | 'code'
      | 'pushes'
    >;
    return {
      ...data,
      id: row.id,
      agentId: row.agent_id,
      threadId: row.thread_id,
      projectId: row.project_id,
      goalId: row.goal_id,
      task: row.task,
      state: row.state as CodeWork['state'],
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  #all(where: string, ...values: (string | number)[]): CodeWork[] {
    const rows = this.#db
      .prepare(`SELECT * FROM goals_code_work ${where}`)
      .all(...values) as unknown as WorkRow[];
    return rows.map((row) => this.#work(row));
  }

  get(id: string): CodeWork | null {
    return this.#all('WHERE id = ?', id)[0] ?? null;
  }

  open(): CodeWork[] {
    return this.#all(`WHERE state IN ${OPEN} ORDER BY created_at`);
  }

  /** The latest work of a thread. */
  ofThread(threadId: string): CodeWork | null {
    return this.#all('WHERE thread_id = ? ORDER BY created_at DESC LIMIT 1', threadId)[0] ?? null;
  }

  /** What an agent last started in a project from one conversation, to go on with. */
  lastOf(agentId: string, projectId: string, fromThreadId: string): CodeWork | null {
    return (
      this.#all(
        'WHERE agent_id = ? AND project_id = ? AND thread_id IS NOT NULL ORDER BY created_at DESC LIMIT 50',
        agentId,
        projectId,
      ).find((work) => work.fromThreadId === fromThreadId) ?? null
    );
  }

  /** Every thread an agent started, the latest work of each. */
  started(): CodeWork[] {
    const latest = new Map<string, CodeWork>();
    for (const work of this.#all('WHERE thread_id IS NOT NULL ORDER BY created_at')) {
      latest.set(work.threadId as string, work);
    }
    return [...latest.values()];
  }

  startedSince(agentId: string, since: number): number {
    const row = this.#db
      .prepare('SELECT COUNT(*) AS n FROM goals_code_work WHERE agent_id = ? AND created_at > ?')
      .get(agentId, since) as { n: number };
    return row.n;
  }

  save(work: CodeWork): void {
    const { projectName, title, fromThreadId, until, turnId, text, error, code, pushes } = work;
    this.#db
      .prepare(
        `INSERT INTO goals_code_work (id, agent_id, thread_id, project_id, goal_id, task, state, data,
           created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET thread_id = excluded.thread_id, state = excluded.state,
           data = excluded.data, updated_at = excluded.updated_at`,
      )
      .run(
        work.id,
        work.agentId,
        work.threadId,
        work.projectId,
        work.goalId,
        work.task,
        work.state,
        JSON.stringify({
          projectName,
          title,
          fromThreadId,
          until,
          turnId,
          text,
          error,
          code,
          pushes,
        }),
        work.createdAt,
        work.updatedAt,
      );
  }

  forgetThread(threadId: string): void {
    this.#db.prepare('DELETE FROM goals_code_work WHERE thread_id = ?').run(threadId);
  }
}

// --------------------------------------------------------- what is allowed

export interface CodeAccessRecord {
  /** `null`: never set (the chief may, any other agent may not). */
  readonly on: boolean | null;
  readonly projects: CodeAccess['projects'];
  readonly tool: CodeAccess['tool'];
}

export class CodeAccessStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  get(agentId: string): CodeAccessRecord {
    const row = this.#db
      .prepare('SELECT * FROM goals_code_agents WHERE agent_id = ?')
      .get(agentId) as
      | { on_off: number | null; provider_id: string | null; controls: string | null }
      | undefined;
    const projects = this.#db
      .prepare(
        'SELECT project_id, name FROM goals_code_projects WHERE agent_id = ? ORDER BY allowed_at',
      )
      .all(agentId) as unknown as { project_id: string; name: string }[];
    return {
      on: row?.on_off == null ? null : row.on_off === 1,
      projects: projects.map((entry) => ({ projectId: entry.project_id, name: entry.name })),
      tool:
        row?.provider_id == null
          ? null
          : {
              providerId: row.provider_id as ProviderId,
              controls: JSON.parse(row.controls ?? '{}') as Record<string, string>,
            },
    };
  }

  setOn(agentId: string, on: boolean): void {
    this.#db
      .prepare(
        `INSERT INTO goals_code_agents (agent_id, on_off) VALUES (?, ?)
         ON CONFLICT (agent_id) DO UPDATE SET on_off = excluded.on_off`,
      )
      .run(agentId, on ? 1 : 0);
  }

  setTool(agentId: string, tool: CodeAccess['tool']): void {
    this.#db
      .prepare(
        `INSERT INTO goals_code_agents (agent_id, provider_id, controls) VALUES (?, ?, ?)
         ON CONFLICT (agent_id) DO UPDATE SET provider_id = excluded.provider_id,
           controls = excluded.controls`,
      )
      .run(agentId, tool?.providerId ?? null, tool === null ? null : JSON.stringify(tool.controls));
  }

  allow(agentId: string, projectId: string, name: string, now: number): void {
    this.#db
      .prepare(
        `INSERT INTO goals_code_projects (agent_id, project_id, name, allowed_at) VALUES (?, ?, ?, ?)
         ON CONFLICT (agent_id, project_id) DO UPDATE SET name = excluded.name`,
      )
      .run(agentId, projectId, name, now);
  }

  disallow(agentId: string, projectId: string): void {
    this.#db
      .prepare('DELETE FROM goals_code_projects WHERE agent_id = ? AND project_id = ?')
      .run(agentId, projectId);
  }

  forgetAgent(agentId: string): void {
    this.#db.prepare('DELETE FROM goals_code_projects WHERE agent_id = ?').run(agentId);
    this.#db.prepare('DELETE FROM goals_code_agents WHERE agent_id = ?').run(agentId);
  }

  forgetProject(projectId: string): void {
    this.#db.prepare('DELETE FROM goals_code_projects WHERE project_id = ?').run(projectId);
  }
}
