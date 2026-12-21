import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import type { Logger } from '../../node/log';
import type { StartedThread, StartThreadParams, ThreadWorkspace } from '../../shared/code';
import {
  type DiscardPreview,
  type GroupRun,
  MAX_RUNS,
  type RunFailure,
  type RunGroup,
  type RunResult,
  runsToDiscard,
  type StartGroupParams,
} from '../../shared/code-groups';
import { RpcError } from '../../shared/rpc/errors';
import type { ProviderLimits, SessionControl } from '../../shared/sessions';
import { type Database, transaction } from '../kernel/database';
import type { HostServices } from '../services';
import type { SessionsEvent } from '../sessions/engine/service';

/** The start of an answer kept for the compare screen. */
const ANSWER_LIMIT = 2000;
/** A request's first line, as the group's name. */
const TITLE_LIMIT = 120;

interface GroupRow {
  group_id: string;
  project_id: string;
  title: string;
  base_commit: string;
  base_ref: string;
  created_at: number;
  settled_at: number | null;
}

interface RunRow {
  run_id: string;
  group_id: string;
  position: number;
  thread_id: string | null;
  provider_id: string;
  model: string | null;
  failure: string | null;
  kept: number;
  answer: string | null;
}

function parseFailure(json: string | null): RunFailure | null {
  if (json === null) return null;
  try {
    const value = JSON.parse(json) as RunFailure;
    return typeof value?.code === 'string' ? value : null;
  } catch {
    return null;
  }
}

function toRun(row: RunRow): GroupRun {
  return {
    id: row.run_id,
    threadId: row.thread_id,
    providerId: row.provider_id,
    model: row.model,
    failure: parseFailure(row.failure),
    kept: row.kept === 1,
  };
}

/** The `code_groups` and `code_group_runs` tables. */
export class GroupStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  #runs(groupId: string): GroupRun[] {
    const rows = this.#db
      .prepare('SELECT * FROM code_group_runs WHERE group_id = ? ORDER BY position ASC')
      .all(groupId) as unknown as RunRow[];
    return rows.map(toRun);
  }

  #toGroup(row: GroupRow): RunGroup {
    return {
      id: row.group_id,
      projectId: row.project_id,
      title: row.title,
      baseCommit: row.base_commit,
      baseRef: row.base_ref,
      createdAt: row.created_at,
      settledAt: row.settled_at,
      runs: this.#runs(row.group_id),
    };
  }

  /** Every group that is not over, oldest first. */
  open(): RunGroup[] {
    const rows = this.#db
      .prepare('SELECT * FROM code_groups WHERE settled_at IS NULL ORDER BY created_at ASC')
      .all() as unknown as GroupRow[];
    return rows.map((row) => this.#toGroup(row));
  }

  group(groupId: string): RunGroup | null {
    const row = this.#db.prepare('SELECT * FROM code_groups WHERE group_id = ?').get(groupId) as
      | GroupRow
      | undefined;
    return row === undefined ? null : this.#toGroup(row);
  }

  /** The open group a thread is a run of. */
  groupOfThread(threadId: string): RunGroup | null {
    const row = this.#db
      .prepare(
        `SELECT g.* FROM code_groups g JOIN code_group_runs r ON r.group_id = g.group_id
         WHERE r.thread_id = ? AND g.settled_at IS NULL`,
      )
      .get(threadId) as GroupRow | undefined;
    return row === undefined ? null : this.#toGroup(row);
  }

  insertGroup(group: Omit<RunGroup, 'runs'>): void {
    this.#db
      .prepare(
        `INSERT INTO code_groups (group_id, project_id, title, base_commit, base_ref, created_at, settled_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        group.id,
        group.projectId,
        group.title,
        group.baseCommit,
        group.baseRef,
        group.createdAt,
        group.settledAt,
      );
  }

  insertRun(groupId: string, position: number, run: GroupRun): void {
    this.#db
      .prepare(
        `INSERT INTO code_group_runs (run_id, group_id, position, thread_id, provider_id, model, failure, kept)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        run.id,
        groupId,
        position,
        run.threadId,
        run.providerId,
        run.model,
        run.failure === null ? null : JSON.stringify(run.failure),
        run.kept ? 1 : 0,
      );
  }

  /** The start of a run's last answer. False when the thread is no run of an open group. */
  setAnswer(threadId: string, text: string): boolean {
    const result = this.#db
      .prepare(
        `UPDATE code_group_runs SET answer = ? WHERE thread_id = ? AND group_id IN
           (SELECT group_id FROM code_groups WHERE settled_at IS NULL)`,
      )
      .run(text.slice(0, ANSWER_LIMIT), threadId);
    return Number(result.changes) > 0;
  }

  answer(runId: string): string | null {
    const row = this.#db
      .prepare('SELECT answer FROM code_group_runs WHERE run_id = ?')
      .get(runId) as { answer: string | null } | undefined;
    return row?.answer ?? null;
  }

  /** The runs kept and the group over, in one write. */
  settle(groupId: string, kept: readonly string[], at: number): void {
    transaction(this.#db, () => {
      const mark = this.#db.prepare(
        'UPDATE code_group_runs SET kept = 1 WHERE group_id = ? AND run_id = ?',
      );
      for (const runId of kept) mark.run(groupId, runId);
      this.#db.prepare('UPDATE code_groups SET settled_at = ? WHERE group_id = ?').run(at, groupId);
    });
  }

  /** Time a thread's finished turns took, and when the turn under way started. */
  turnTimes(threadId: string): { readonly workedMs: number; readonly runningSince: number | null } {
    const row = this.#db
      .prepare(
        `SELECT COALESCE(SUM(CASE WHEN ended_at IS NOT NULL THEN ended_at - started_at END), 0) AS worked,
                MAX(CASE WHEN after_snapshot IS NULL THEN started_at END) AS open
         FROM code_turns WHERE thread_id = ?`,
      )
      .get(threadId) as { worked: number | null; open: number | null } | undefined;
    return { workedMs: Math.max(0, row?.worked ?? 0), runningSince: row?.open ?? null };
  }
}

/** The first line of a request, as the name of its group; empty when it has no words. */
export function requestTitle(text: string): string {
  const line =
    text
      .split(/\r?\n/)
      .map((part) => part.trim())
      .find((part) => part !== '') ?? '';
  return line.length > TITLE_LIMIT ? `${line.slice(0, TITLE_LIMIT - 1).trimEnd()}\u2026` : line;
}

/** The chosen model's name among a tool's controls, exactly as the tool reports it. */
export function modelLabel(controls: readonly SessionControl[]): string | null {
  const model = controls.find((control) => control.role === 'model');
  if (model === undefined) return null;
  return model.options.find((option) => option.id === model.value)?.label ?? model.value;
}

/** Why a tool cannot take a run now: not ready, or at its plan's limit. Null: it can. */
export function refusalOf(
  providerId: string,
  ready: boolean,
  limits: readonly ProviderLimits[],
): RunFailure | null {
  if (!ready) return { code: 'notReady', message: providerId };
  const entry = limits.find((candidate) => candidate.providerId === providerId);
  if (entry === undefined) return null;
  if (entry.refusal != null) return { code: 'limit', message: entry.refusal.text };
  if (entry.state === 'reached') return { code: 'limit', message: '' };
  return null;
}

export interface GroupsOptions {
  readonly store: GroupStore;
  readonly log: Logger;
  readonly emit: (group: RunGroup) => void;
  readonly now: () => number;
  readonly sessions: () => HostServices['sessions'];
  readonly git: () => HostServices['git'];
  readonly projects: () => HostServices['projects'];
  /** Starts one run: an ordinary thread, in a new worktree cut at the commit it is given. */
  readonly startThread: (params: StartThreadParams) => Promise<StartedThread>;
  readonly workspace: (threadId: string) => ThreadWorkspace | null;
  /** Stops, archives and deletes the worktree of a run that was not kept. */
  readonly discard: (threadId: string) => Promise<void>;
  /** Repeats work while another action of the app holds the repository. */
  readonly whenFree: <T>(work: () => Promise<T>) => Promise<T>;
}

/**
 * Requests sent to several tools at once. A group is a list of ordinary
 * threads that share a first message and a commit; this class starts them,
 * measures them against that commit, and ends the group when one is kept.
 */
export class Groups {
  readonly #o: GroupsOptions;
  #unsubscribe: (() => void) | null = null;
  #stopped = false;

  constructor(options: GroupsOptions) {
    this.#o = options;
  }

  start(): void {
    this.#unsubscribe = this.#o.sessions().subscribe((event) => this.#onSessions(event));
  }

  stop(): void {
    this.#stopped = true;
    this.#unsubscribe?.();
    this.#unsubscribe = null;
  }

  #onSessions(event: SessionsEvent): void {
    if (this.#stopped) return;
    if (event.type === 'turnEnded') {
      const text = event.outcome.text.trim();
      if (text !== '') this.#o.store.setAnswer(event.outcome.threadId, text);
    } else if (event.type === 'threadRemoved') {
      // A group whose every run was deleted is over: nothing is left to compare.
      const group = this.#o.store.groupOfThread(event.threadId);
      if (group === null) return;
      const sessions = this.#o.sessions();
      const left = group.runs.some(
        (run) =>
          run.threadId !== null &&
          run.threadId !== event.threadId &&
          sessions.thread({ id: run.threadId }) !== null,
      );
      if (left) return;
      this.#o.store.settle(group.id, [], this.#o.now());
      const settled = this.#o.store.group(group.id);
      if (settled !== null) this.#o.emit(settled);
    }
  }

  list(): RunGroup[] {
    return this.#o.store.open();
  }

  #require(groupId: string): RunGroup {
    const group = this.#o.store.group(groupId);
    if (group === null) throw new RpcError('code.not_found', 'There is no such group', { groupId });
    return group;
  }

  /**
   * One thread per choice, each in a worktree of its own cut from the same
   * commit, all started at once with the same message and attachments. A
   * choice whose tool is not ready or is at its plan's limit, or that fails
   * to start, stays in the group with its reason: the others start.
   */
  async startGroup(params: StartGroupParams): Promise<RunGroup> {
    if (params.runs.length < 2 || params.runs.length > MAX_RUNS) {
      throw new RpcError('invalid_params', `A group has 2 to ${MAX_RUNS} runs`);
    }
    const projects = this.#o.projects();
    await projects.whenDetected(params.projectId);
    const project = await projects.get(params.projectId);
    if (!project.exists) {
      throw new RpcError('code.folder_missing', 'The project folder no longer exists', {
        path: project.path,
      });
    }
    if (!project.git.isRepository) {
      throw new RpcError('code.not_repository', 'This project has no git repository');
    }
    // One commit for every run, read once: a base that moves meanwhile moves none of them.
    const git = this.#o.git();
    const { base, head } = await this.#o.whenFree(() =>
      git.resolveBase(project.path, params.baseRef),
    );
    const sessions = this.#o.sessions();
    const limits = sessions.limits();
    const group: Omit<RunGroup, 'runs'> = {
      id: randomUUID(),
      projectId: project.id,
      title: requestTitle(params.firstMessage),
      baseCommit: head,
      baseRef: base,
      createdAt: this.#o.now(),
      settledAt: null,
    };
    this.#o.store.insertGroup(group);
    await Promise.all(
      params.runs.map(async (choice, position) => {
        const refused = refusalOf(choice.providerId, sessions.isReady(choice.providerId), limits);
        const model = await sessions
          .controls({ providerId: choice.providerId, values: choice.controls })
          .then(modelLabel, () => null);
        let run: GroupRun = {
          id: randomUUID(),
          threadId: null,
          providerId: choice.providerId,
          model,
          failure: refused,
          kept: false,
        };
        if (refused === null) {
          try {
            const started = await this.#o.startThread({
              projectId: project.id,
              workspace: 'worktree',
              baseRef: head,
              providerId: choice.providerId,
              // Each run its own tool's values, as chosen for it: nothing is taken from another.
              controls: choice.controls,
              firstMessage: params.firstMessage,
              attachments: params.attachments,
            });
            run = { ...run, id: started.thread.id, threadId: started.thread.id };
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            run = { ...run, failure: { code: 'failed', message: message.slice(0, 500) } };
            this.#o.log.warn('a run of a group did not start', {
              providerId: choice.providerId,
              code: error instanceof RpcError ? error.code : 'unknown',
            });
          }
        }
        if (!this.#stopped) this.#o.store.insertRun(group.id, position, run);
      }),
    );
    const made = this.#require(group.id);
    if (!this.#stopped) this.#o.emit(made);
    return made;
  }

  /** What each started run changed since the group's commit, and how long it has worked. */
  async results(groupId: string): Promise<RunResult[]> {
    const group = this.#require(groupId);
    const git = this.#o.git();
    const started = group.runs.filter(
      (run): run is GroupRun & { threadId: string } => run.threadId !== null,
    );
    return Promise.all(
      started.map(async (run): Promise<RunResult> => {
        const times = this.#o.store.turnTimes(run.threadId);
        const answer = this.#o.store.answer(run.id);
        const workspace = this.#o.workspace(run.threadId);
        const folder = workspace?.folder ?? null;
        const empty = { files: 0, added: 0, removed: 0 };
        if (folder === null || !existsSync(folder)) {
          return {
            runId: run.id,
            threadId: run.threadId,
            totals: empty,
            files: [],
            ...times,
            answer,
            // Its worktree is gone, not still being made: what it changed is not "nothing".
            unreadable: folder !== null || workspace?.state === 'ready',
          };
        }
        try {
          const summary = await git.diff(folder, {
            kind: 'snapshots',
            from: group.baseCommit,
            to: null,
          });
          return {
            runId: run.id,
            threadId: run.threadId,
            totals: summary.totals,
            files: summary.files,
            ...times,
            answer,
            unreadable: false,
          };
        } catch (error) {
          this.#o.log.info('a run could not be measured', {
            code: error instanceof RpcError ? error.code : 'unknown',
          });
          return {
            runId: run.id,
            threadId: run.threadId,
            totals: empty,
            files: [],
            ...times,
            answer,
            unreadable: true,
          };
        }
      }),
    );
  }

  #keepSet(group: RunGroup, keep: readonly string[]): Set<string> {
    const started = new Set(group.runs.flatMap((run) => (run.threadId === null ? [] : [run.id])));
    const wanted = new Set(keep);
    if (wanted.size === 0 || [...wanted].some((id) => !started.has(id))) {
      throw new RpcError('invalid_params', 'Keep one or more runs of this group');
    }
    return wanted;
  }

  /** What keeping `keep` would delete, said before it is done. */
  async discardPreview(groupId: string, keep: readonly string[]): Promise<DiscardPreview[]> {
    const group = this.#require(groupId);
    const leaving = runsToDiscard(group, this.#keepSet(group, keep));
    const git = this.#o.git();
    return Promise.all(
      leaving.map(async (run): Promise<DiscardPreview> => {
        const threadId = run.threadId as string;
        const workspace = this.#o.workspace(threadId);
        const folder =
          workspace?.kind === 'worktree' &&
          workspace.folder !== null &&
          existsSync(workspace.folder)
            ? workspace.folder
            : null;
        let files: number | null = 0;
        if (folder !== null) {
          files = await git
            .diff(folder, { kind: 'snapshots', from: group.baseCommit, to: null })
            .then(
              (summary) => summary.totals.files,
              // Not read is not empty: the question says so in place of the count.
              () => null,
            );
        }
        return {
          runId: run.id,
          threadId,
          path: folder,
          branch: folder === null ? null : (workspace?.branch ?? null),
          files,
        };
      }),
    );
  }

  /**
   * Keeps `keep` as ordinary threads; every other started run is stopped,
   * archived and its worktree and branch deleted. The group is then over.
   */
  async keep(groupId: string, keep: readonly string[]): Promise<void> {
    const group = this.#require(groupId);
    if (group.settledAt !== null) return;
    const wanted = this.#keepSet(group, keep);
    for (const run of runsToDiscard(group, wanted)) {
      if (this.#stopped) return;
      try {
        await this.#o.discard(run.threadId as string);
      } catch (error) {
        this.#o.log.warn('a run that was not kept was not put away', {
          code: error instanceof RpcError ? error.code : 'unknown',
        });
      }
    }
    if (this.#stopped) return;
    this.#o.store.settle(group.id, [...wanted], this.#o.now());
    const settled = this.#o.store.group(group.id);
    if (settled !== null) this.#o.emit(settled);
  }
}
