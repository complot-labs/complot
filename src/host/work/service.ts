import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import type { Logger } from '../../node/log';
import { isBad } from '../../shared/checks';
import type { ThreadWorkspace } from '../../shared/code';
import { wordsOf } from '../../shared/find';
import type { ChangeTotals } from '../../shared/git';
import type { PullRequestSummary, RepoRef } from '../../shared/hosting';
import type { Project } from '../../shared/projects';
import { RpcError } from '../../shared/rpc/errors';
import { type Item, type PersonRequest, requestStands, type Thread } from '../../shared/sessions';
import type {
  BaseState,
  FoundItem,
  FoundWords,
  Issue,
  LocalMerge,
  StartListParams,
  TaskList,
  ThreadWork,
  WorkDomain,
} from '../../shared/work';
import { isTheirsToTakeHome } from '../../shared/work-home';
import type { GitRunner } from '../git/runner';
import type { Database } from '../kernel/database';
import type { HostServices } from '../services';
import { asState, forwardBase, readBase } from './base';
import { type BranchFacts, homeNames, leftUnfinished, readBranches } from './facts';
import { findInThread, findWords, likePattern } from './find';
import { applyMerge, Blocked, findBase, type Prepared, prepareMerge, undoMerge } from './merge';
import { issueFor, type PlaceClaim, TaskQueue, TaskStore, yieldsPlace } from './tasks';

type Events = WorkDomain['events'];

/** How many of a conversation's latest items are looked through for what it asks. */
const ASK_WITHIN = 200;
const DAY_MS = 24 * 60 * 60_000;

interface MergeRow {
  id: string;
  thread_id: string;
  root: string;
  base: string;
  branch: string | null;
  head_commit: string;
  before_commit: string;
  after_commit: string;
  files: number;
  at: number;
  undone_at: number | null;
}

/** The `work_pulls` and `work_merges` tables. */
export class WorkStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  pulls(): Map<string, PullRequestSummary> {
    const rows = this.#db.prepare('SELECT thread_id, data FROM work_pulls').all() as unknown as {
      thread_id: string;
      data: string;
    }[];
    const pulls = new Map<string, PullRequestSummary>();
    for (const row of rows) {
      try {
        pulls.set(row.thread_id, JSON.parse(row.data) as PullRequestSummary);
      } catch {
        // Read again from the code host.
      }
    }
    return pulls;
  }

  savePull(threadId: string, pull: PullRequestSummary, at: number): void {
    this.#db
      .prepare(
        `INSERT INTO work_pulls (thread_id, data, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(thread_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
      )
      .run(threadId, JSON.stringify(pull), at);
  }

  addMerge(row: MergeRow): void {
    this.#db
      .prepare(
        `INSERT INTO work_merges (id, thread_id, root, base, branch, head_commit, before_commit, after_commit, files, at, undone_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        row.id,
        row.thread_id,
        row.root,
        row.base,
        row.branch,
        row.head_commit,
        row.before_commit,
        row.after_commit,
        row.files,
        row.at,
        row.undone_at,
      );
  }

  merge(id: string): MergeRow | null {
    return (
      (this.#db.prepare('SELECT * FROM work_merges WHERE id = ?').get(id) as unknown as
        | MergeRow
        | undefined) ?? null
    );
  }

  /** The latest merge of each thread that was not taken back. */
  merges(): Map<string, MergeRow> {
    const rows = this.#db
      .prepare('SELECT * FROM work_merges WHERE undone_at IS NULL ORDER BY at ASC')
      .all() as unknown as MergeRow[];
    return new Map(rows.map((row) => [row.thread_id, row]));
  }

  undone(id: string, at: number): void {
    this.#db.prepare('UPDATE work_merges SET undone_at = ? WHERE id = ?').run(at, id);
  }

  removeThread(threadId: string): void {
    this.#db.prepare('DELETE FROM work_pulls WHERE thread_id = ?').run(threadId);
    this.#db.prepare('DELETE FROM work_merges WHERE thread_id = ?').run(threadId);
    this.#db.prepare('DELETE FROM work_issues WHERE thread_id = ?').run(threadId);
  }
}

/** What whoever else sets threads to work (`goals`) says of them. */
export interface ThreadSharer {
  /** The places its threads take, and whether it has more to start. */
  readonly claim: () => PlaceClaim;
  /** A place came free, or a list left it one: it starts what it can. */
  readonly freed: () => void;
  /** An agent started this thread and neither it nor its plan goes on with it. */
  readonly handed: (threadId: string) => boolean;
}

/**
 * The one ceiling on threads the app sets to work by itself, and where the work of one stands,
 * for whoever else sets threads to work (`goals`).
 */
export interface ThreadPlaces {
  /** One more thread of the other may work now: there is a place, and it is not a list's turn. */
  mayTake(): boolean;
  /** It is a list's turn, and there is a place. */
  listsGo(): void;
  /** Joins the count. No list starts a thread before this: the count would be short. */
  share(other: ThreadSharer): void;
  /** What the other says of a thread changed. */
  tell(threadId: string): void;
  /** Asks git where these threads' branches stand; `changed` says it. */
  read(threadIds: readonly string[]): void;
  /** What the thread made waits for the person to take it home (`isTheirsToTakeHome`). */
  isTheirs(threadId: string): boolean;
}

export interface WorkServiceOptions {
  readonly db: Database;
  readonly log: Logger;
  readonly emit: <E extends keyof Events & string>(event: E, payload: Events[E]) => void;
  readonly together: () => number;
  readonly sessions: HostServices['sessions'];
  readonly code: HostServices['code'];
  readonly git: HostServices['git'];
  readonly projects: Pick<HostServices['projects'], 'get' | 'whenDetected'>;
  readonly hosting: Pick<
    HostServices['hosting'],
    'links' | 'summary' | 'openIssues' | 'isConnected' | 'setIssueSource'
  >;
  readonly checks: HostServices['checks'];
  readonly now?: () => number;
}

const toMerge = (row: MergeRow): LocalMerge => ({
  id: row.id,
  threadId: row.thread_id,
  base: row.base,
  at: row.at,
  files: row.files,
});

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * What many threads have in common for the person who runs them: where each one's work stands,
 * merging it into its base on this computer, a list of tasks started a few at a time, and words
 * found in conversations. Everything about one thread stays where it was (`code`, `ship`,
 * `checks`, `hosting`): this reads it together.
 */
export class WorkService {
  readonly #o: WorkServiceOptions;
  readonly #store: WorkStore;
  readonly #now: () => number;
  readonly #taskStore: TaskStore;
  #sharer: ThreadSharer | null = null;
  readonly #tasks: TaskQueue;
  readonly #pulls: Map<string, PullRequestSummary>;
  readonly #merges: Map<string, MergeRow>;
  /** What git said of each worktree the last time it was read. */
  readonly #facts = new Map<string, BranchFacts & { readonly unfinished: boolean }>();
  /** The project folder's uncommitted work, by the one thread it is told of. */
  readonly #folders = new Map<string, ChangeTotals>();
  readonly #told = new Map<string, string>();
  readonly #asked = new Set<string>();
  #reading = false;
  #finding = 0;
  #stopped = false;

  constructor(options: WorkServiceOptions) {
    this.#o = options;
    this.#now = options.now ?? Date.now;
    this.#store = new WorkStore(options.db);
    this.#pulls = this.#store.pulls();
    this.#merges = this.#store.merges();
    this.#taskStore = new TaskStore(options.db);
    this.#tasks = new TaskQueue({
      store: this.#taskStore,
      others: () => this.#sharer?.claim() ?? null,
      freed: () => this.#sharer?.freed(),
      log: options.log,
      emit: (list) => {
        if (!this.#stopped) options.emit('tasksChanged', list);
      },
      together: options.together,
      startThread: (params) => options.code.startThread(params),
      thread: (id) => options.sessions.thread({ id }),
      workspace: (id) => options.code.workspace(id),
      isReady: (id) => options.sessions.isReady(id),
      limits: () => options.sessions.limits(),
      now: this.#now,
    });
  }

  start(): () => void {
    const off = this.#o.sessions.subscribe((event) => {
      if (this.#stopped) return;
      if (event.type === 'threadRemoved') this.#forget(event.threadId);
      if (event.type !== 'itemsChanged' && event.type !== 'commandsChanged') this.#tasks.pump();
    });
    this.#o.hosting.setIssueSource((repo, branch) => this.issueOf(repo, branch));
    this.#tasks.pump();
    return off;
  }

  stop(): void {
    this.#stopped = true;
    this.#tasks.stop();
  }

  // --------------------------------------------------------- one thread's work

  #view(threadId: string): ThreadWork {
    const facts = this.#facts.get(threadId);
    const merge = this.#merges.get(threadId);
    const checks = this.#o.checks.latest(threadId);
    return {
      threadId,
      base: facts?.base ?? null,
      head: facts?.head ?? null,
      ahead: facts?.ahead ?? null,
      unpushed: facts?.unpushed ?? null,
      unfinished: facts?.unfinished ?? false,
      pull: this.#pulls.get(threadId) ?? null,
      checks:
        checks === null
          ? null
          : {
              turnId: checks.turnId,
              state: checks.state,
              failed: checks.results.filter((it) => isBad(it.status)).map((it) => it.name),
              sentAt: checks.sentAt,
            },
      merged: merge === undefined ? null : toMerge(merge),
      folder: this.#folders.get(threadId) ?? null,
      ...(this.#sharer?.handed(threadId) === true ? { handed: true } : {}),
    };
  }

  /** Says a thread's work when it is not what was said last. */
  tell(threadId: string): void {
    if (this.#stopped || this.#codeThread(threadId) === null) return;
    const view = this.#view(threadId);
    const said = JSON.stringify(view);
    if (this.#told.get(threadId) === said) return;
    this.#told.set(threadId, said);
    this.#o.emit('changed', view);
  }

  #codeThread(threadId: string): Thread | null {
    const thread = this.#o.sessions.thread({ id: threadId });
    return thread === null || thread.scope.kind === 'agent' ? null : thread;
  }

  #forget(threadId: string): void {
    this.#pulls.delete(threadId);
    this.#merges.delete(threadId);
    this.#facts.delete(threadId);
    this.#folders.delete(threadId);
    this.#told.delete(threadId);
    this.#store.removeThread(threadId);
  }

  #threads(archived: boolean): Thread[] {
    return this.#o.sessions
      .threads({ scope: null, archived })
      .filter((thread) => thread.scope.kind !== 'agent');
  }

  overview(): readonly ThreadWork[] {
    const today = this.#now() - DAY_MS;
    const late = this.#threads(true).filter((thread) => {
      const merged = this.#merges.get(thread.id)?.at ?? this.#pulls.get(thread.id)?.mergedAt ?? 0;
      return merged > today;
    });
    void this.#missingPulls();
    return [...this.#threads(false), ...late].map((thread) => this.#view(thread.id));
  }

  /** The pull requests linked before this was kept: read once from the code host. */
  async #missingPulls(): Promise<void> {
    if (!this.#o.hosting.isConnected()) return;
    for (const link of this.#o.hosting.links(null)) {
      if (this.#stopped) return;
      if (link.state !== 'watching' || this.#pulls.has(link.threadId)) continue;
      const thread = this.#codeThread(link.threadId);
      if (thread === null || thread.archivedAt !== null) continue;
      try {
        this.pullSeen(link.threadId, await this.#o.hosting.summary(link.repo, link.number));
      } catch {
        // Offline or refused: the watch says it when it reads it.
        return;
      }
    }
  }

  pullSeen(threadId: string, pull: PullRequestSummary): void {
    if (this.#stopped || this.#codeThread(threadId) === null) return;
    this.#pulls.set(threadId, pull);
    this.#store.savePull(threadId, pull, this.#now());
    this.tell(threadId);
  }

  // --------------------------------------------------------- what git knows

  read(threadIds: readonly string[]): void {
    for (const id of threadIds) this.#asked.add(id);
    if (this.#reading || this.#stopped) return;
    this.#reading = true;
    void this.#readAsked()
      .catch((error: unknown) => {
        if (!this.#stopped) this.#o.log.info('worktrees not read', { error: errorText(error) });
      })
      .finally(() => {
        this.#reading = false;
        if (this.#asked.size > 0) this.read([]);
      });
  }

  async #readAsked(): Promise<void> {
    const byProject = new Map<string, { worktrees: ThreadWorkspace[]; roots: ThreadWorkspace[] }>();
    for (const id of this.#asked) {
      const thread = this.#codeThread(id);
      const workspace = this.#o.code.workspace(id);
      if (thread === null || workspace === null || workspace.projectId === null) continue;
      if (thread.archivedAt !== null || !workspace.repository) continue;
      const kept = byProject.get(workspace.projectId) ?? { worktrees: [], roots: [] };
      byProject.set(workspace.projectId, kept);
      if (workspace.kind === 'worktree' && workspace.branch !== null)
        kept.worktrees.push(workspace);
      else if (workspace.kind === 'root') kept.roots.push(workspace);
    }
    this.#asked.clear();
    const git = await this.#o.git.git();
    for (const [projectId, { worktrees, roots }] of byProject) {
      if (this.#stopped) return;
      const project = await this.#o.projects.get(projectId).catch(() => null);
      if (project === null || !project.exists) continue;
      // One repository that cannot be read keeps none of the others from being read.
      await this.#readWorktrees(git, project, worktrees).catch(() => undefined);
      if (roots.length > 0) await this.#readFolder(project, roots).catch(() => undefined);
    }
  }

  async #readWorktrees(
    git: GitRunner,
    project: Project,
    worktrees: readonly ThreadWorkspace[],
  ): Promise<void> {
    if (worktrees.length === 0) return;
    const facts = await readBranches(
      git,
      project.git.root ?? project.path,
      worktrees.map((workspace) => ({
        threadId: workspace.threadId,
        branch: workspace.branch as string,
        bases: this.#homes(project, workspace),
      })),
    );
    if (this.#stopped) return;
    for (const fact of facts) {
      const folder = this.#o.code.workspace(fact.threadId)?.folder ?? null;
      this.#facts.set(fact.threadId, {
        ...fact,
        unfinished: folder !== null && existsSync(folder) && leftUnfinished(folder),
      });
      this.tell(fact.threadId);
    }
  }

  #homes(project: Project, workspace: ThreadWorkspace): string[] {
    return homeNames(
      workspace.baseRef,
      project.settings.baseBranch,
      project.git.defaultBranch,
    ).filter((name) => name !== workspace.branch);
  }

  /**
   * The project's own folder: what it holds uncommitted is told of the thread that changed files
   * there last, so one folder is one line however many threads work in it.
   */
  async #readFolder(project: Project, roots: readonly ThreadWorkspace[]): Promise<void> {
    const changed = roots
      .map((workspace) => ({
        workspace,
        at: this.#o.code
          .turns(workspace.threadId)
          .reduce((last, turn) => ((turn.changes?.files ?? 0) > 0 ? turn.startedAt : last), 0),
      }))
      .filter((entry) => entry.at > 0)
      .sort((a, b) => b.at - a.at)[0]?.workspace;
    const totals = changed === undefined ? null : (await this.#o.git.status(project.path)).totals;
    if (this.#stopped) return;
    for (const { threadId } of roots) {
      const mine = threadId === changed?.threadId && totals !== null && totals.files > 0;
      if (mine) this.#folders.set(threadId, totals);
      else this.#folders.delete(threadId);
      this.tell(threadId);
    }
  }

  // ----------------------------------------------------------------- asking

  ask(threadId: string): PersonRequest | null {
    const thread = this.#codeThread(threadId);
    // What it was asking when the app closed waits as well, on a card of its own.
    const requestId = thread?.pendingRequestId ?? thread?.lapsed?.requestId ?? null;
    if (thread === null || requestId === null) return null;
    const { items } = this.#o.sessions.items({ threadId, beforeSeq: null, limit: ASK_WITHIN });
    for (let at = items.length - 1; at >= 0; at--) {
      const item = items[at] as Item;
      if (item.kind === 'request' && item.request.id === requestId) {
        return requestStands(item.request) ? item.request : null;
      }
    }
    return null;
  }

  // ---------------------------------------------------------------- merging

  /**
   * The thread's worktree, at rest and whole, or why its work cannot go home now. `folder` is null
   * for a thread that rests without one (it was archived and came back): its branch is enough.
   */
  #place(threadId: string): { workspace: ThreadWorkspace; folder: string | null } {
    const thread = this.#codeThread(threadId);
    if (thread === null) throw new RpcError('work.not_found', 'There is no such thread');
    if (thread.state === 'running' || thread.state === 'waiting') {
      throw new Blocked({ kind: 'running' });
    }
    const workspace = this.#o.code.workspace(threadId);
    const there = workspace?.folder ?? null;
    const folder = there !== null && existsSync(there) ? there : null;
    if (
      workspace === null ||
      workspace.kind !== 'worktree' ||
      workspace.state !== 'ready' ||
      workspace.projectId === null ||
      (folder === null && workspace.branch === null)
    ) {
      throw new Blocked({ kind: 'noBase' });
    }
    if (folder !== null && leftUnfinished(folder))
      throw new Blocked({ kind: 'unfinished', where: 'thread' });
    return { workspace, folder };
  }

  /** The merge as it stands now, and a folder of the repository to run git in. */
  async #prepare(threadId: string): Promise<Prepared & { readonly cwd: string }> {
    const { workspace, folder } = this.#place(threadId);
    const project = await this.#o.projects.get(workspace.projectId as string);
    const git = await this.#o.git.git();
    const cwd = folder ?? project.git.root ?? project.path;
    const base = await findBase(git, cwd, this.#homes(project, workspace), workspace.branch);
    if (base === null) throw new Blocked({ kind: 'noBase' });
    const ref = folder === null ? `refs/heads/${workspace.branch}` : 'HEAD';
    const found = await git.run({
      cwd,
      args: ['rev-parse', '--verify', '--quiet', ref],
      okCodes: [0, 1, 128],
    });
    const head = found.stdout.toString('utf8').trim();
    if (head === '') throw new Blocked({ kind: 'nothing' }, base.name);
    return { ...(await prepareMerge(git, cwd, base, head)), cwd };
  }

  async merge(threadId: string, only: readonly string[] | null = null): Promise<LocalMerge> {
    const { workspace, folder } = this.#place(threadId);
    // Read now: a file written a moment ago is part of the work, and goes along.
    const status = folder === null ? null : await this.#o.git.status(folder, true);
    if ((status?.conflicts ?? 0) > 0) throw new Blocked({ kind: 'unfinished', where: 'thread' });
    const loose = (status?.totals.files ?? 0) > 0;
    // Everything that would stop it is known before anything is committed.
    const first = await this.#prepare(threadId);
    if (first.block !== null && !(first.block.kind === 'nothing' && loose)) {
      throw new Blocked(first.block, first.base.name);
    }
    if (folder !== null && loose) await this.#commit(folder, only);
    const label = `merge ${workspace.branch ?? ''}`.trim();
    try {
      const done = await this.#o.git.inFolder(
        first.base.folder ?? first.cwd,
        label,
        async (git) => {
          // Read again inside the lock: this is what is merged, and what it was checked against.
          const plan = await this.#prepare(threadId);
          const message = `Merge branch '${workspace.branch ?? plan.head.slice(0, 7)}'`;
          const after = await applyMerge(git, plan.cwd, plan, message);
          return { plan, after };
        },
      );
      const row: MergeRow = {
        id: randomUUID(),
        thread_id: threadId,
        root: done.plan.base.folder ?? done.plan.cwd,
        base: done.plan.base.name,
        branch: workspace.branch,
        head_commit: done.plan.head,
        before_commit: done.plan.base.commit,
        after_commit: done.after,
        files: done.plan.totals.files,
        at: this.#now(),
        undone_at: null,
      };
      this.#store.addMerge(row);
      this.#merges.set(threadId, row);
      this.#o.log.info('merged on this computer', { threadId, forward: done.plan.forward });
      // The answer comes when the window already knows it: the thread's line moves with it.
      this.#stands(threadId, row.base, row.head_commit, 0);
      await this.#o.code.recountChanges(threadId).catch(() => undefined);
      this.tell(threadId);
      return toMerge(row);
    } catch (error) {
      // What was loose may have been committed on the way.
      void this.#o.code.recountChanges(threadId).catch(() => undefined);
      throw held(error, first.base.name);
    } finally {
      this.#readAlong(workspace.projectId, threadId);
    }
  }

  /** Commits what the worktree holds, on the thread's own branch, with a written message. */
  async #commit(folder: string, only: readonly string[] | null): Promise<void> {
    try {
      const { commitMessage } = await this.#o.git.draftTexts(folder, 'commitMessage', only);
      if (commitMessage === null) throw new RpcError('git.failed', 'No message was written');
      await this.#o.git.commit(folder, commitMessage, only, false, false, null);
    } catch (error) {
      const shape = RpcError.toShape(error);
      throw new RpcError('work.commit_failed', shape.message, {
        code: shape.code,
        data: shape.data ?? null,
      });
    }
  }

  /** Where a thread's branch stands, known from what was just done to it. */
  #stands(threadId: string, base: string, head: string, ahead: number): void {
    const { unfinished = false, unpushed = null } = this.#facts.get(threadId) ?? {};
    this.#facts.set(threadId, { threadId, base, head, ahead, unpushed, unfinished });
  }

  async undoMerge(id: string): Promise<void> {
    const row = this.#store.merge(id);
    if (row === null || row.undone_at !== null) {
      throw new RpcError('work.not_found', 'There is no such merge');
    }
    const projectId = this.#o.code.workspace(row.thread_id)?.projectId ?? null;
    const git = await this.#o.git.git();
    // The folder it was merged in, or the project's: any folder of the repository will do.
    const project =
      projectId === null ? null : await this.#o.projects.get(projectId).catch(() => null);
    const root = existsSync(row.root) ? row.root : (project?.path ?? row.root);
    const base = await findBase(git, root, [row.base], null);
    if (base === null) throw new Blocked({ kind: 'moved' });
    let ahead = 0;
    try {
      ahead = await this.#o.git.inFolder(base.folder ?? root, 'undo merge', async (runner) => {
        await undoMerge(runner, root, base, {
          before: row.before_commit,
          after: row.after_commit,
          branch: row.branch,
          head: row.head_commit,
        });
        const range = `${row.before_commit}..${row.head_commit}`;
        return Number(await runner.text(root, ['rev-list', '--count', range]));
      });
    } catch (error) {
      throw held(error, row.base);
    }
    this.#store.undone(id, this.#now());
    // Its work is to be done again: a thread put away because it was home comes back.
    if (this.#codeThread(row.thread_id)?.archivedAt != null) {
      await this.#o.sessions.updateThread({
        id: row.thread_id,
        archived: false,
        title: null,
        controls: null,
        cwd: null,
        unread: null,
      });
    }
    const before = this.#store.merges().get(row.thread_id);
    if (before === undefined) this.#merges.delete(row.thread_id);
    else this.#merges.set(row.thread_id, before);
    this.#stands(row.thread_id, row.base, row.head_commit, ahead);
    this.#readAlong(projectId, row.thread_id);
    this.tell(row.thread_id);
  }

  /** A base that moved is another distance for every thread of the project that was read. */
  #readAlong(projectId: string | null, threadId: string): void {
    if (projectId === null || this.#stopped) return;
    const known = [...this.#facts.keys()].filter(
      (id) => this.#o.code.workspace(id)?.projectId === projectId,
    );
    this.read([...known, ...this.#folders.keys(), threadId]);
  }

  // --------------------------------------------------------- the latest base

  async #baseBranch(project: Project, baseRef: string | null): Promise<string | null> {
    if (!project.exists || !project.git.isRepository) return null;
    if (baseRef !== null) return baseRef;
    return (await this.#o.git.folderHead(project.path))?.branch ?? null;
  }

  async base(projectId: string, baseRef: string | null): Promise<BaseState | null> {
    const project = await this.#o.projects.get(projectId);
    const branch = await this.#baseBranch(project, baseRef);
    if (branch === null) return null;
    const git = await this.#o.git.git();
    return asState(projectId, await readBase(git, project.git.root ?? project.path, branch));
  }

  async updateBase(projectId: string, baseRef: string | null): Promise<BaseState | null> {
    const project = await this.#o.projects.get(projectId);
    const branch = await this.#baseBranch(project, baseRef);
    if (branch === null) return null;
    const root = project.git.root ?? project.path;
    const git = await this.#o.git.git();
    // The folder that shows the branch is the one that is written, and the one that is locked.
    const shown = (await findBase(git, root, [branch], null))?.folder ?? root;
    try {
      const read = await this.#o.git.inFolder(shown, 'update base', (runner, _paths, signal) =>
        forwardBase(runner, root, branch, signal),
      );
      return asState(projectId, read);
    } catch (error) {
      throw held(error, branch);
    }
  }

  // -------------------------------------------------------- several at once

  async startList(params: StartListParams): Promise<TaskList> {
    // A project added a moment ago may still be read.
    await this.#o.projects.whenDetected(params.projectId);
    const project = await this.#o.projects.get(params.projectId);
    if (!project.exists) {
      throw new RpcError('code.folder_missing', 'The project folder no longer exists', {
        path: project.path,
      });
    }
    if (!project.git.isRepository) {
      throw new RpcError('code.not_repository', 'This project has no git repository');
    }
    // Each thread starts from the branch's last commit. The folder's uncommitted work stays in
    // the folder: brought into every copy, it would come home once with each of them.
    const baseRef =
      (await this.#baseBranch(project, params.baseRef)) ??
      (await this.#o.git.folderHead(project.path))?.head ??
      null;
    const { repo } = project.git;
    return this.#tasks.add(
      { ...params, baseRef },
      repo === null ? null : `${repo.owner}/${repo.name}`,
    );
  }

  /** The issue that a pull request from this branch closes: the one its thread was started for. */
  issueOf(repo: RepoRef, branch: string): number | null {
    return issueFor(
      this.#taskStore.issues(),
      `${repo.owner}/${repo.name}`,
      (threadId) => this.#o.code.workspace(threadId)?.branch === branch,
    );
  }

  tasks(): TaskList {
    return this.#tasks.list();
  }

  dropTasks(ids: readonly string[]): TaskList {
    return this.#tasks.drop(ids);
  }

  resumeTasks(): TaskList {
    return this.#tasks.resume();
  }

  pump(): void {
    this.#tasks.pump();
  }

  /** There is a place, and whose it is by turns. */
  #placeFor(whose: 'lists' | 'other'): boolean {
    const mine = this.#tasks.atWork();
    const other = this.#sharer?.claim().atWork ?? 0;
    if (mine + other >= this.#o.together()) return false;
    const lists = yieldsPlace('plan', other, { atWork: mine, wants: this.#tasks.wants() });
    return whose === 'lists' ? lists : !lists;
  }

  places(): ThreadPlaces {
    return {
      mayTake: () => this.#placeFor('other'),
      // Only when it is theirs: a list that is woken for a place it leaves to the other would
      // wake it back.
      listsGo: () => {
        if (this.#placeFor('lists')) this.#tasks.pump();
      },
      share: (other) => {
        this.#sharer = other;
        this.#tasks.pump();
      },
      tell: (threadId) => this.tell(threadId),
      read: (threadIds) => this.read(threadIds),
      isTheirs: (threadId) => {
        const thread = this.#codeThread(threadId);
        if (thread === null || this.#sharer?.handed(threadId) !== true) return false;
        return isTheirsToTakeHome(thread, this.#o.code.workspace(threadId), this.#view(threadId));
      },
    };
  }

  projectRemoved(projectId: string): void {
    this.#tasks.dropProject(projectId);
  }

  async issues(projectId: string): Promise<readonly Issue[]> {
    const project = await this.#o.projects.get(projectId);
    const { repo } = project.git;
    if (repo === null) throw new RpcError('hosting.no_repository', 'The project has no code host');
    return this.#o.hosting.openIssues(repo);
  }

  // ---------------------------------------------------------------- finding

  async find(query: string): Promise<readonly FoundWords[]> {
    const run = ++this.#finding;
    const at = (thread: Thread): number =>
      this.#o.code.workspace(thread.id)?.activeAt ?? thread.updatedAt;
    const latest = (list: Thread[]): Thread[] => list.sort((a, b) => at(b) - at(a));
    return findWords(
      {
        threads: () => [...latest(this.#threads(false)), ...latest(this.#threads(true))],
        items: (threadId, patterns, limit) =>
          this.#o.sessions.itemsLike?.(threadId, patterns, limit) ?? [],
        over: () => this.#stopped || run !== this.#finding,
      },
      query,
    );
  }

  findIn(threadId: string, query: string): readonly FoundItem[] {
    if (this.#codeThread(threadId) === null || query.trim() === '') return [];
    const patterns = wordsOf(query).map(likePattern);
    return findInThread(this.#o.sessions.itemsLike?.(threadId, patterns, 2000) ?? [], query);
  }
}

/** A thread at work in the folder, in this domain's words. */
function held(error: unknown, base: string): unknown {
  return error instanceof RpcError && error.code === 'git.folder_busy'
    ? new Blocked({ kind: 'folderBusy' }, base)
    : error;
}
