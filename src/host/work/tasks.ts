import { randomUUID } from 'node:crypto';
import type { Logger } from '../../node/log';
import type { StartedThread, StartThreadParams, ThreadWorkspace } from '../../shared/code';
import type { ProviderLimits, Thread } from '../../shared/sessions';
import type { StartListParams, TaskHold, TaskList, WaitingTask } from '../../shared/work';
import type { Database } from '../kernel/database';

/**
 * A list of tasks, each an ordinary thread in a worktree of its own, a few at a time.
 *
 * What starts processes here is bounded: at most `together` threads are at work at once, those of
 * lists and those of the plans of agents (`others`) counted as one.
 * One that waits for the person's answer keeps its place, because it goes on the moment they
 * answer. A place is free again when the thread's first turn has ended, whatever it ended in.
 * Nothing starts while the tool is at its plan's limit or not ready, and after two in a row that
 * failed at once nothing more starts until the person says so. The list is kept in the database:
 * what still waits when the app is closed goes on at the next start.
 */

/** Failures in a row after which the list stops by itself. */
const FAILURES = 2;
/** A turn that fails this soon did no work: the next would fail the same way. */
const AT_ONCE_MS = 60_000;

interface Row {
  id: string;
  project_id: string;
  provider_id: string;
  title: string;
  text: string;
  controls: string;
  base_ref: string | null;
  thread_id: string | null;
  created_at: number;
  started_at: number | null;
  issue: string | null;
}

export class TaskStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  add(row: Row): void {
    this.#db
      .prepare(
        `INSERT INTO work_tasks (id, project_id, provider_id, title, text, controls, base_ref, thread_id, created_at, started_at, issue)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        row.id,
        row.project_id,
        row.provider_id,
        row.title,
        row.text,
        row.controls,
        row.base_ref,
        row.thread_id,
        row.created_at,
        row.started_at,
        row.issue,
      );
  }

  waiting(): Row[] {
    return this.#db
      .prepare('SELECT * FROM work_tasks WHERE thread_id IS NULL ORDER BY rowid ASC')
      .all() as unknown as Row[];
  }

  /** Started, and their first turn is not known to have ended. */
  going(): Row[] {
    return this.#db
      .prepare('SELECT * FROM work_tasks WHERE thread_id IS NOT NULL ORDER BY rowid ASC')
      .all() as unknown as Row[];
  }

  started(id: string, threadId: string, at: number): void {
    this.#db
      .prepare('UPDATE work_tasks SET thread_id = ?, started_at = ? WHERE id = ?')
      .run(threadId, at, id);
    this.#db
      .prepare(
        `INSERT OR REPLACE INTO work_issues (thread_id, issue)
         SELECT thread_id, issue FROM work_tasks WHERE id = ? AND issue IS NOT NULL`,
      )
      .run(id);
  }

  /** The threads that were started for an issue, with it as `owner/name#number`. */
  issues(): { thread_id: string; issue: string }[] {
    return this.#db.prepare('SELECT thread_id, issue FROM work_issues').all() as unknown as {
      thread_id: string;
      issue: string;
    }[];
  }

  remove(id: string): void {
    this.#db.prepare('DELETE FROM work_tasks WHERE id = ?').run(id);
  }

  removeProject(projectId: string): void {
    this.#db
      .prepare('DELETE FROM work_tasks WHERE project_id = ? AND thread_id IS NULL')
      .run(projectId);
  }
}

/** The issue of `repo` (`owner/name`) that one of these threads was started for, or null. */
export function issueFor(
  kept: readonly { readonly thread_id: string; readonly issue: string }[],
  repo: string,
  isIts: (threadId: string) => boolean,
): number | null {
  const name = `${repo}#`.toLowerCase();
  const found = kept.find(
    (entry) => entry.issue.toLowerCase().startsWith(name) && isIts(entry.thread_id),
  );
  return found === undefined ? null : Number(found.issue.slice(name.length)) || null;
}

/** What one of the two that share the ceiling takes of it, and whether it has more to start now. */
export interface PlaceClaim {
  readonly atWork: number;
  readonly wants: boolean;
}

/**
 * Whether a free place is left to the other. Lists and plans take turns: it goes to the one with
 * fewer threads at work, and between equals to the plan. One of the two never yields, so a place
 * somebody wants is always taken.
 */
export function yieldsPlace(kind: 'list' | 'plan', mine: number, other: PlaceClaim): boolean {
  return other.wants && (kind === 'plan' ? mine > other.atWork : mine >= other.atWork);
}

export interface TaskQueueOptions {
  readonly store: TaskStore;
  readonly log: Logger;
  readonly emit: (list: TaskList) => void;
  readonly together: () => number;
  /**
   * What something else has at work under the same ceiling; `null` while it has not said yet (the
   * app is starting): nothing starts before it has.
   */
  readonly others?: () => PlaceClaim | null;
  /** A place came free, or is left to the other: it takes it now. */
  readonly freed?: () => void;
  readonly startThread: (params: StartThreadParams) => Promise<StartedThread>;
  readonly thread: (threadId: string) => Thread | null;
  readonly workspace: (threadId: string) => ThreadWorkspace | null;
  readonly isReady: (providerId: string) => boolean;
  readonly limits: () => readonly ProviderLimits[];
  readonly now?: () => number;
}

const NOBODY: PlaceClaim = { atWork: 0, wants: false };

/** When a tool at its plan's limit takes turns again; undefined: it is not at its limit. */
export function limitOf(
  providerId: string,
  limits: readonly ProviderLimits[],
): number | null | undefined {
  const entry = limits.find((candidate) => candidate.providerId === providerId);
  if (entry === undefined) return undefined;
  if (entry.refusal == null && entry.state !== 'reached') return undefined;
  const full = entry.windows.filter((window) => window.usedPercent >= 100);
  const resets = full.flatMap((window) => (window.resetsAt === null ? [] : [window.resetsAt]));
  return resets.length === 0 ? null : Math.max(...resets);
}

export class TaskQueue {
  readonly #o: TaskQueueOptions;
  readonly #now: () => number;
  /** Failed at once, one after another. */
  #failures = 0;
  #pumping = false;
  #again = false;
  #stopped = false;
  #told = '';
  /** Threads of lists at work, as last counted. */
  #going = 0;
  /** A thread that is being started: its place is taken before it has a row of its own. */
  #starting = 0;
  #timer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: TaskQueueOptions) {
    this.#o = options;
    this.#now = options.now ?? Date.now;
  }

  stop(): void {
    this.#stopped = true;
    if (this.#timer !== null) clearTimeout(this.#timer);
  }

  list(): TaskList {
    const waiting = this.#o.store.waiting();
    return { waiting: waiting.map(toTask), hold: this.#holdOf(waiting) };
  }

  /** `repo`: the repository its issues are of, as `owner/name`. */
  add(params: StartListParams, repo: string | null = null): TaskList {
    const at = this.#now();
    for (const task of params.tasks) {
      this.#o.store.add({
        id: randomUUID(),
        project_id: params.projectId,
        provider_id: params.providerId,
        title: task.title,
        text: task.text,
        controls: JSON.stringify(params.controls),
        base_ref: params.baseRef,
        thread_id: null,
        created_at: at,
        started_at: null,
        issue: repo === null || task.issue === undefined ? null : `${repo}#${task.issue}`,
      });
    }
    // A new list is the person's word to go on.
    this.#failures = 0;
    this.pump();
    return this.list();
  }

  drop(ids: readonly string[]): TaskList {
    const waiting = new Set(this.#o.store.waiting().map((row) => row.id));
    for (const id of ids) if (waiting.has(id)) this.#o.store.remove(id);
    this.#tell();
    return this.list();
  }

  dropProject(projectId: string): void {
    this.#o.store.removeProject(projectId);
    this.#tell();
  }

  resume(): TaskList {
    this.#failures = 0;
    this.pump();
    return this.list();
  }

  /** Starts what there is room for. Called whenever something a start depends on changed. */
  pump(): void {
    if (this.#stopped) return;
    if (this.#pumping) {
      this.#again = true;
      return;
    }
    this.#pumping = true;
    void this.#fill()
      .catch((error: unknown) => {
        this.#o.log.warn('the task list stood still', { error: String(error) });
      })
      .finally(() => {
        this.#pumping = false;
        this.#tell();
        this.#count();
        if (this.#again) {
          this.#again = false;
          this.pump();
        }
      });
  }

  async #fill(): Promise<void> {
    this.#settle();
    for (;;) {
      if (this.#stopped) return;
      const waiting = this.#o.store.waiting();
      const next = waiting[0];
      if (next === undefined || this.#holdOf(waiting) !== null) return;
      const others = this.#o.others === undefined ? NOBODY : this.#o.others();
      if (others === null || this.atWork() + others.atWork >= this.#o.together()) return;
      if (yieldsPlace('list', this.atWork(), others)) {
        this.#o.freed?.();
        return;
      }
      this.#starting = 1;
      this.#going = Math.max(this.#going, this.atWork());
      try {
        const { thread } = await this.#o.startThread({
          projectId: next.project_id,
          workspace: 'worktree',
          baseRef: next.base_ref,
          providerId: next.provider_id,
          controls: parseControls(next.controls),
          firstMessage: next.text,
          attachments: [],
        });
        if (this.#stopped) return;
        this.#o.store.started(next.id, thread.id, this.#now());
      } catch (error) {
        if (this.#stopped) return;
        // Not started at all (the project's folder is gone): it stays first in line, and the
        // list stops instead of trying the same thing for ever.
        this.#failures = FAILURES;
        this.#o.log.warn('a task did not start', { error: String(error) });
        return;
      } finally {
        this.#starting = 0;
      }
      this.#tell();
    }
  }

  /** How many threads of lists are at work: the places they take. */
  atWork(): number {
    return this.#o.store.going().length + this.#starting;
  }

  /** It would start a thread now if there were a place. */
  wants(): boolean {
    const waiting = this.#o.store.waiting();
    return waiting.length > 0 && this.#holdOf(waiting) === null;
  }

  #count(): void {
    if (this.#stopped) return;
    const before = this.#going;
    this.#going = this.atWork();
    if (this.#going < before) this.#o.freed?.();
  }

  /** Frees the places of threads whose first turn has ended, or that are gone. */
  #settle(): void {
    for (const row of this.#o.store.going()) {
      const threadId = row.thread_id as string;
      const thread = this.#o.thread(threadId);
      const workspace = this.#o.workspace(threadId);
      if (thread === null || thread.archivedAt !== null) {
        this.#o.store.remove(row.id);
        continue;
      }
      if (workspace?.state === 'preparing') continue;
      if (workspace?.state === 'failed' || thread.state === 'failed') {
        this.#o.store.remove(row.id);
        const soon = this.#now() - (row.started_at ?? 0) < AT_ONCE_MS;
        this.#failures = soon ? this.#failures + 1 : 0;
        continue;
      }
      if (thread.state === 'running' || thread.state === 'waiting') continue;
      // At rest: before its first message reached the tool, or after its first turn.
      if (thread.preview === null && this.#now() - (row.started_at ?? 0) < AT_ONCE_MS) continue;
      this.#o.store.remove(row.id);
      this.#failures = 0;
    }
  }

  #holdOf(waiting: readonly Row[]): TaskHold | null {
    const next = waiting[0];
    if (next === undefined) return null;
    if (this.#failures >= FAILURES) return { kind: 'failures' };
    const providerId = next.provider_id;
    const resetsAt = limitOf(providerId, this.#o.limits());
    if (resetsAt !== undefined) {
      this.#wakeAt(resetsAt);
      return { kind: 'limit', providerId, resetsAt };
    }
    return this.#o.isReady(providerId) ? null : { kind: 'notReady', providerId };
  }

  /** The limit lifts at a known moment, and nothing else may say so then. */
  #wakeAt(at: number | null): void {
    if (this.#timer !== null || at === null || this.#stopped) return;
    const wait = Math.min(Math.max(at - this.#now(), 0) + 5000, 2 ** 31 - 1);
    this.#timer = setTimeout(() => {
      this.#timer = null;
      this.pump();
    }, wait);
    this.#timer.unref?.();
  }

  #tell(): void {
    if (this.#stopped) return;
    const list = this.list();
    const said = JSON.stringify(list);
    if (said === this.#told) return;
    this.#told = said;
    this.#o.emit(list);
  }
}

function parseControls(json: string): Record<string, string> {
  try {
    return JSON.parse(json) as Record<string, string>;
  } catch {
    return {};
  }
}

const toTask = (row: Row): WaitingTask => ({
  id: row.id,
  projectId: row.project_id,
  providerId: row.provider_id,
  title: row.title,
  createdAt: row.created_at,
});
