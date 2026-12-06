import type { ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Logger } from '../../node/log';
import type {
  BranchInfo,
  BranchList,
  CleanupResult,
  CommitMessage,
  CommitResult,
  CreateWorktreeResult,
  DiffFile,
  DiffScope,
  DiffSummary,
  DraftTexts,
  FileContent,
  FileDiff,
  GitDomain,
  GitIdentity,
  GitInstallation,
  GitStatus,
  HunkRef,
  PullResult,
  PushResult,
  RemoveWorktreeResult,
  RepoInfo,
  RestoreResult,
  ShipFacts,
  ShipOptions,
  ShipPhase,
  ShipPlan,
  ShipResult,
  ShipStep,
  Snapshot,
  WorktreeInfo,
  WorktreeUsage,
} from '../../shared/git';
import type { PullRequestSummary, RepoRef } from '../../shared/hosting';
import { RpcError } from '../../shared/rpc/errors';
import type { Database } from '../kernel/database';
import { branchExists, checkBranchName, freeBranchName, listBranches, slugify } from './branches';
import {
  backupFiles,
  commit,
  discardFiles,
  discardHunk,
  readIdentity,
  stageHunk,
  stagePaths,
  unstageHunk,
  unstagePaths,
  writeIdentity,
} from './commit';
import { type DiffContext, diffSummary, fileContent, fileDiff } from './diff';
import { locateGit } from './locate';
import type { OsBridge } from './os-bridge';
import { parseRawNumstat } from './parse';
import { decide } from './plan';
import { existingRefs, inspectRepo, type RepoPaths, repoPaths, requirePaths } from './repo';
import { GitRunner } from './runner';
import {
  captureWorkingTree,
  planRestore,
  pruneSnapshots,
  restoreSnapshot,
  takeSnapshot,
} from './snapshots';
import { readStatus } from './status';
import { fetchRemote, pull, push } from './sync';
import {
  branchInput,
  type ChangeDigest,
  cleanSubject,
  commitInput,
  generateOrNull,
  plainBranchName,
  plainCommitMessage,
  plainPullRequest,
  pullRequestInput,
  readPullRequestTemplate,
  type TextWriter,
} from './texts';
import { isInside, samePath } from './validate';
import { TreeWatcher } from './watcher';
import {
  cleanupWorktree,
  copyConfiguredFiles,
  listWorktrees,
  removeWorktree,
  startSetupScript,
  stopSetup,
  WorktreeStore,
  worktreePath,
  worktreeUsage,
} from './worktrees';

type Events = GitDomain['events'];

/** What the git service needs from the hosting domain. */
export interface HostingForGit {
  isConnected(): boolean;
  pullRequestForBranch(repo: RepoRef, branch: string): Promise<PullRequestSummary | null>;
  openPullRequest(params: {
    repo: RepoRef;
    head: string;
    base: string;
    title: string;
    body: string;
    draft: boolean;
  }): Promise<{ pullRequest: PullRequestSummary; existing: boolean }>;
  mergePullRequest(params: {
    repo: RepoRef;
    number: number;
    expectedHead: string | null;
  }): Promise<PullRequestSummary>;
  linkThread(threadId: string, repo: RepoRef, number: number): Promise<void>;
  /** A token for pushing to GitHub over https, or `null`. Never logged. */
  pushToken(): Promise<string | null>;
  draftByDefault(): boolean;
  /** A branch was just pushed: forget cached pull request state and look again soon. */
  afterPush(repo: RepoRef, branch: string): void;
}

/** What the git service needs from the projects domain. */
export interface ProjectsForGit {
  forFolder(folder: string): {
    readonly name: string;
    readonly baseBranch: string | null;
    readonly setupScript: string | null;
    readonly copyFiles: readonly string[];
  } | null;
}

export interface GitServiceOptions {
  readonly dataDir: string;
  readonly db: Database;
  readonly log: Logger;
  readonly emit: <E extends keyof Events & string>(event: E, payload: Events[E]) => void;
  readonly busy: (label: string) => () => void;
  readonly settings: {
    branchPrefix(): string;
    fetchMinutes(): number;
    worktreeCleanup(): 'whenSafe' | 'never';
  };
  readonly writer: () => TextWriter | null;
  readonly hosting: () => HostingForGit | null;
  readonly projects: () => ProjectsForGit | null;
  readonly os: OsBridge | null;
  /** Environment for git (tests isolate the global config here). */
  readonly env?: NodeJS.ProcessEnv;
}

interface Tracked {
  readonly paths: RepoPaths;
  refs: number;
  fetchRefs: number;
  lastFetch: number;
  release: () => void;
  last: string | null;
}

interface Operation {
  readonly root: string;
  readonly controller: AbortController;
}

const INSPECT_TTL_MS = 3000;
const PATHS_TTL_MS = 60_000;

export class GitService {
  readonly #options: GitServiceOptions;
  readonly #log: Logger;
  readonly #store: WorktreeStore;
  #installation: Promise<GitInstallation> | null = null;
  #runner: GitRunner | null = null;
  #watcher: TreeWatcher | null = null;
  readonly #inspectCache = new Map<string, { at: number; info: Promise<RepoInfo> }>();
  readonly #pathsCache = new Map<string, { at: number; paths: RepoPaths }>();
  readonly #refWrites = new Map<string, Promise<void>>();
  readonly #locks = new Map<string, string>();
  readonly #operations = new Map<string, Operation>();
  readonly #holds = new Map<number, { folder: string; label: string }>();
  #nextHold = 1;
  readonly #tracked = new Map<string, Tracked>();
  readonly #peerWatches = new Map<string, Map<string, () => void>>();
  readonly #setups = new Map<string, ChildProcess>();
  readonly #setupEnds = new Map<string, Promise<number | null>>();
  #fetchTimer: ReturnType<typeof setInterval> | undefined;

  constructor(options: GitServiceOptions) {
    this.#options = options;
    this.#log = options.log;
    this.#store = new WorktreeStore(options.db);
  }

  // ------------------------------------------------------------ plumbing

  installation(): Promise<GitInstallation> {
    this.#installation ??= locateGit(this.#options.env ?? process.env);
    return this.#installation;
  }

  async git(): Promise<GitRunner> {
    if (this.#runner) return this.#runner;
    const found = await this.installation();
    if (!found.found || found.path === null) {
      this.#installation = null;
      throw new RpcError('git.not_found', 'Git is not installed or could not be found', {
        searched: found.searched,
      });
    }
    this.#runner = new GitRunner(found.path, this.#options.env ?? process.env);
    return this.#runner;
  }

  get #tempDir(): string {
    return join(this.#options.dataDir, 'tmp', 'git');
  }

  /**
   * Where a folder's repository lives. Kept for a minute (each git start costs
   * tens of milliseconds on Windows) and dropped as soon as its folders vanish.
   */
  async #paths(folder: string, fresh = false): Promise<RepoPaths> {
    const key = folder.toLowerCase();
    const hit = this.#pathsCache.get(key);
    if (
      !fresh &&
      hit !== undefined &&
      Date.now() - hit.at < PATHS_TTL_MS &&
      existsSync(hit.paths.gitDir) &&
      existsSync(hit.paths.root)
    ) {
      return hit.paths;
    }
    this.#pathsCache.delete(key);
    const paths = await requirePaths(await this.git(), folder);
    if (this.#pathsCache.size > 256) this.#pathsCache.clear();
    this.#pathsCache.set(key, { at: Date.now(), paths });
    return paths;
  }

  async #context(folder: string): Promise<{ git: GitRunner; paths: RepoPaths }> {
    const git = await this.git();
    return { git, paths: await this.#paths(folder) };
  }

  /** Runs `work` as the only app action in this working tree, holding the quit prompt. */
  async #exclusive<T>(
    root: string,
    label: string,
    operationId: string | null,
    work: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    const key = root.toLowerCase();
    const running = this.#locks.get(key);
    if (running !== undefined) {
      throw new RpcError('git.busy', 'Another git action is running in this repository', {
        running,
      });
    }
    this.#locks.set(key, label);
    const release = this.#options.busy(`git: ${label}`);
    const controller = new AbortController();
    const id = operationId ?? randomUUID();
    const startedAt = Date.now();
    let cancelledAt = 0;
    controller.signal.addEventListener('abort', () => {
      cancelledAt = Date.now();
    });
    this.#operations.set(id, { root, controller });
    try {
      return await work(controller.signal);
    } catch (error) {
      if (cancelledAt > 0) await this.#clearCancelledLock(root, startedAt, cancelledAt);
      throw error;
    } finally {
      this.#operations.delete(id);
      this.#locks.delete(key);
      release();
      this.#invalidate(root);
      void this.#refresh(root);
    }
  }

  /**
   * A git process stopped mid-write (a commit whose hook was running) cannot
   * remove its `index.lock`. The lock is removed only when it appeared while
   * this cancelled action ran; a lock from any other time is left alone.
   */
  async #clearCancelledLock(root: string, startedAt: number, cancelledAt: number): Promise<void> {
    try {
      const paths = await repoPaths(await this.git(), root);
      if (paths === null) return;
      const lock = join(paths.gitDir, 'index.lock');
      const info = await stat(lock).catch(() => null);
      if (info === null) return;
      if (info.mtimeMs < startedAt - 1000 || info.mtimeMs > cancelledAt + 1000) return;
      await rm(lock, { force: true });
      this.#log.info('removed the index lock a cancelled git action left', { root });
    } catch (error) {
      this.#log.warn('could not check the index lock after a cancel', {
        root,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  isBusy(root: string): boolean {
    return this.#locks.has(root.toLowerCase());
  }

  cancel(operationId: string): boolean {
    const operation = this.#operations.get(operationId);
    if (operation === undefined) return false;
    operation.controller.abort();
    return true;
  }

  /**
   * A thread working in a folder holds it, so a branch switch there is
   * refused while it works. Returns the release function.
   */
  holdFolder(folder: string, label: string): () => void {
    const id = this.#nextHold++;
    this.#holds.set(id, { folder, label });
    return () => {
      this.#holds.delete(id);
    };
  }

  #holdersOf(root: string): string[] {
    return [...this.#holds.values()]
      .filter((hold) => isInside(root, hold.folder))
      .map((hold) => hold.label);
  }

  #invalidate(root: string): void {
    for (const [key, value] of this.#inspectCache) {
      void value.info.then(
        (info) => {
          if (info.root !== null && samePath(info.root, root)) this.#inspectCache.delete(key);
        },
        () => this.#inspectCache.delete(key),
      );
    }
  }

  // ------------------------------------------------------------- reading

  /** What the folder is. Cached for a few seconds; `fresh` reads it again (plans and ship do). */
  async inspect(folder: string, fresh = false): Promise<RepoInfo> {
    const key = folder.toLowerCase();
    const cached = this.#inspectCache.get(key);
    if (!fresh && cached && Date.now() - cached.at < INSPECT_TTL_MS) return cached.info;
    const info = (async () => {
      const git = await this.git();
      const recent = this.#pathsCache.get(key);
      const reuse = recent !== undefined && Date.now() - recent.at < 1000;
      const paths = await this.#paths(folder, fresh && !reuse).catch((error: unknown) => {
        if (error instanceof RpcError && error.code === 'git.not_repository') return null;
        throw error;
      });
      return paths === null ? inspectRepo(git, folder) : inspectRepo(git, folder, paths);
    })();
    this.#inspectCache.set(key, { at: Date.now(), info });
    info.catch(() => this.#inspectCache.delete(key));
    return info;
  }

  async status(folder: string): Promise<GitStatus> {
    const { git, paths } = await this.#context(folder);
    return readStatus(git, folder, paths);
  }

  async #diffContext(folder: string): Promise<DiffContext> {
    const { git, paths } = await this.#context(folder);
    return { git, paths, tempDir: this.#tempDir, branchBase: () => this.#baseRef(folder, paths) };
  }

  async diff(folder: string, scope: DiffScope): Promise<DiffSummary> {
    const context = await this.#diffContext(folder);
    if (scope.kind === 'snapshots') await this.#snapshotRefs(context.paths.root);
    return diffSummary(context, scope);
  }

  async fileDiff(
    folder: string,
    scope: DiffScope,
    path: string,
    options: { force: boolean; context: number; ignoreWhitespace: boolean },
  ): Promise<FileDiff> {
    const context = await this.#diffContext(folder);
    if (scope.kind === 'snapshots') await this.#snapshotRefs(context.paths.root);
    return fileDiff(context, scope, path, options);
  }

  async fileContent(
    folder: string,
    ref: string | null,
    path: string,
    force: boolean,
  ): Promise<FileContent> {
    const { git, paths } = await this.#context(folder);
    if (ref?.startsWith('refs/complot/')) await this.#snapshotRefs(paths.root);
    return fileContent(git, paths.root, ref, path, force);
  }

  async log(
    folder: string,
    ref: string | null,
    onlyBranch: boolean,
    limit: number,
  ): Promise<{ sha: string; subject: string; author: string; at: number }[]> {
    const { git, paths } = await this.#context(folder);
    const head = ref ?? 'HEAD';
    if (
      !(await git.ok(paths.root, [
        'rev-parse',
        '--verify',
        '--quiet',
        '--end-of-options',
        `${head}^{commit}`,
      ]))
    ) {
      return [];
    }
    const base = onlyBranch ? await this.#baseRef(folder, paths) : null;
    const text = await git.text(paths.root, [
      'log',
      `-n${limit}`,
      '--format=%H%x1f%s%x1f%an%x1f%ct%x1e',
      '--end-of-options',
      ...(base ? [`${base}..${head}`] : [head]),
      '--',
    ]);
    return text
      .split('\x1e')
      .map((record) => record.trim())
      .filter((record) => record !== '')
      .map((record) => {
        const [sha = '', subject = '', author = '', at = '0'] = record.split('\x1f');
        return { sha, subject, author, at: Number(at) * 1000 };
      });
  }

  /** The ref this branch is compared with: its worktree base, the project base, the remote default. */
  async #baseRef(
    folder: string,
    paths: RepoPaths,
    known?: { branch: string | null },
  ): Promise<string | null> {
    const git = await this.git();
    const record = this.#store.find(paths.root);
    const info = await this.inspect(folder);
    const remote = info.primaryRemote;
    const candidates: string[] = [];
    if (record?.baseRef) candidates.push(record.baseRef);
    const project = this.#options.projects()?.forFolder(info.mainRoot ?? paths.root);
    if (project?.baseBranch) {
      if (remote) candidates.push(`${remote}/${project.baseBranch}`);
      candidates.push(project.baseBranch);
    }
    if (info.defaultBranch) {
      if (remote) candidates.push(`${remote}/${info.defaultBranch}`);
      candidates.push(info.defaultBranch);
    }
    const branch =
      known !== undefined
        ? (known.branch ?? '')
        : (await git.text(paths.root, ['branch', '--show-current'])).trim();
    const wanted = candidates.filter((candidate) => candidate !== branch);
    if (wanted.length === 0) return null;
    const refs = wanted.flatMap((candidate) => [
      `refs/heads/${candidate}`,
      `refs/remotes/${candidate}`,
    ]);
    const found = await existingRefs(git, paths.root, refs);
    for (const candidate of wanted) {
      if (found.has(`refs/heads/${candidate}`) || found.has(`refs/remotes/${candidate}`))
        return candidate;
      // A recorded base can be any revision (a commit id): check that one directly.
      if (candidate === record?.baseRef) {
        const ok = await git.ok(paths.root, [
          'rev-parse',
          '--verify',
          '--quiet',
          '--end-of-options',
          `${candidate}^{commit}`,
        ]);
        if (ok) return candidate;
      }
    }
    return null;
  }

  // ------------------------------------------------------------ watching

  /** Follows a folder: status refreshes on file changes; with `fetch`, the remote is fetched now and then. */
  track(folder: string, options: { fetch: boolean }): () => void {
    let released = false;
    let release: (() => void) | null = null;
    void (async () => {
      try {
        const paths = await this.#paths(folder);
        if (released) return;
        const key = paths.root.toLowerCase();
        let tracked = this.#tracked.get(key);
        if (tracked === undefined) {
          const watcher = this.#ensureWatcher(await this.git());
          tracked = {
            paths,
            refs: 0,
            fetchRefs: 0,
            lastFetch: Date.now(),
            release: watcher.watch(paths),
            last: null,
          };
          this.#tracked.set(key, tracked);
        }
        tracked.refs++;
        if (options.fetch) tracked.fetchRefs++;
        this.#ensureFetchTimer();
        const entry = tracked;
        release = () => {
          entry.refs--;
          if (options.fetch) entry.fetchRefs--;
          if (entry.refs <= 0) {
            entry.release();
            this.#tracked.delete(key);
          }
        };
      } catch (error) {
        this.#log.debug('folder not tracked', {
          error: error instanceof Error ? error.message : String(error),
        });
      }
    })();
    return () => {
      if (released) return;
      released = true;
      release?.();
    };
  }

  /** Replaces the set of folders a peer (a window) looks at. */
  watchFor(peerId: string, folders: readonly string[]): void {
    const current = this.#peerWatches.get(peerId) ?? new Map<string, () => void>();
    const wanted = new Set(folders.slice(0, 64).map((folder) => folder.toLowerCase()));
    for (const [key, release] of current) {
      if (!wanted.has(key)) {
        release();
        current.delete(key);
      }
    }
    for (const folder of folders.slice(0, 64)) {
      const key = folder.toLowerCase();
      if (!current.has(key)) current.set(key, this.track(folder, { fetch: false }));
    }
    if (current.size === 0) this.#peerWatches.delete(peerId);
    else this.#peerWatches.set(peerId, current);
  }

  #ensureWatcher(git: GitRunner): TreeWatcher {
    this.#watcher ??= new TreeWatcher(
      git,
      (root) => void this.#refresh(root),
      (root, error) => this.#log.warn('watch failed', { root, error }),
    );
    return this.#watcher;
  }

  async #refresh(root: string): Promise<void> {
    const tracked = this.#tracked.get(root.toLowerCase());
    if (tracked === undefined) return;
    this.#invalidate(root);
    try {
      const status = await readStatus(await this.git(), root, tracked.paths);
      const { updatedAt: _ignored, ...comparable } = status;
      const fingerprint = JSON.stringify(comparable);
      if (fingerprint === tracked.last) return;
      tracked.last = fingerprint;
      this.#options.emit('statusChanged', status);
    } catch (error) {
      this.#log.debug('status refresh failed', {
        root,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  #ensureFetchTimer(): void {
    if (this.#fetchTimer !== undefined) return;
    this.#fetchTimer = setInterval(() => void this.#fetchDue(), 60_000);
    this.#fetchTimer.unref?.();
  }

  async #fetchDue(): Promise<void> {
    const minutes = this.#options.settings.fetchMinutes();
    if (minutes <= 0) return;
    const now = Date.now();
    for (const tracked of this.#tracked.values()) {
      if (tracked.fetchRefs <= 0 || now - tracked.lastFetch < minutes * 60_000) continue;
      if (this.isBusy(tracked.paths.root)) continue;
      tracked.lastFetch = now;
      try {
        const info = await this.inspect(tracked.paths.root);
        if (info.primaryRemote === null) continue;
        await fetchRemote(await this.git(), tracked.paths.root, info.primaryRemote);
        this.#options.emit('fetched', { root: tracked.paths.root, at: Date.now() });
        await this.#refresh(tracked.paths.root);
      } catch (error) {
        this.#log.debug('background fetch failed', {
          root: tracked.paths.root,
          code: error instanceof RpcError ? error.code : 'unknown',
        });
      }
    }
  }

  // ----------------------------------------------------------- snapshots

  async snapshot(folder: string, threadId: string): Promise<Snapshot> {
    const { git, paths } = await this.#context(folder);
    const { snapshot, refWritten } = await takeSnapshot(git, paths, threadId, this.#tempDir);
    const key = paths.root.toLowerCase();
    const before = this.#refWrites.get(key) ?? Promise.resolve();
    const pending = Promise.all([before, refWritten]).then(
      () => undefined,
      (error: unknown) => {
        this.#log.warn('a snapshot ref was not written', {
          root: paths.root,
          error: error instanceof Error ? error.message : String(error),
        });
      },
    );
    this.#refWrites.set(key, pending);
    void pending.then(() => {
      if (this.#refWrites.get(key) === pending) this.#refWrites.delete(key);
    });
    return snapshot;
  }

  /** Waits for snapshot refs still being written in this repository. */
  async #snapshotRefs(root: string): Promise<void> {
    await this.#refWrites.get(root.toLowerCase());
  }

  async restoreSnapshot(
    folder: string,
    snapshot: string,
    only: readonly string[] | null,
  ): Promise<RestoreResult> {
    const { git, paths } = await this.#context(folder);
    await this.#snapshotRefs(paths.root);
    return this.#exclusive(paths.root, 'restore', null, () =>
      restoreSnapshot(git, paths, snapshot, only, this.#tempDir, async (files) => {
        await this.#trash(paths.root, files);
      }),
    );
  }

  /** What `restoreSnapshot` would put back now, without doing it. */
  async previewRestore(
    folder: string,
    snapshot: string,
    only: readonly string[] | null,
  ): Promise<RestoreResult> {
    const { git, paths } = await this.#context(folder);
    await this.#snapshotRefs(paths.root);
    const { restored, removed } = await planRestore(git, paths, snapshot, only, this.#tempDir);
    return { restored, removed };
  }

  async pruneSnapshots(folder: string, threadIds: readonly string[]): Promise<number> {
    const { git, paths } = await this.#context(folder);
    await this.#snapshotRefs(paths.root);
    return pruneSnapshots(git, paths.root, threadIds);
  }

  /** Moves files to the recycle bin; without one, keeps a copy under the data folder. */
  async #trash(root: string, files: readonly string[]): Promise<string | null> {
    const existing = files.filter((file) => existsSync(file));
    if (existing.length === 0) return null;
    const bridge = this.#options.os;
    const left: string[] = [];
    if (bridge) {
      for (const file of existing) {
        try {
          await bridge.trash(file);
        } catch {
          left.push(file);
        }
      }
    } else {
      left.push(...existing);
    }
    if (left.length === 0) return null;
    const backup = join(
      this.#options.dataDir,
      'discarded',
      new Date().toISOString().replace(/[:.]/g, '-'),
    );
    await backupFiles(root, left, backup);
    return backup;
  }

  // ------------------------------------------------------------ branches

  async branches(folder: string): Promise<BranchList> {
    const { git, paths } = await this.#context(folder);
    const [branches, info] = await Promise.all([
      listBranches(git, paths.root),
      this.inspect(folder),
    ]);
    return {
      current: branches.find((branch) => branch.current)?.name ?? null,
      defaultBranch: info.defaultBranch,
      branches,
    };
  }

  async createBranch(
    folder: string,
    name: string,
    from: string | null,
    checkout: boolean,
  ): Promise<BranchInfo> {
    const { git, paths } = await this.#context(folder);
    const clean = await checkBranchName(git, paths.root, name);
    if (await branchExists(git, paths.root, clean)) {
      throw new RpcError('git.branch_exists', 'A branch with that name already exists', {
        name: clean,
      });
    }
    await this.#exclusive(paths.root, 'branch', null, async () => {
      if (checkout) {
        this.#refuseIfHeld(paths.root);
        await git.run({
          cwd: paths.root,
          args: ['switch', '--no-track', '-c', clean, ...(from ? ['--end-of-options', from] : [])],
        });
      } else {
        await git.run({
          cwd: paths.root,
          args: ['branch', '--no-track', '--', clean, ...(from ? [from] : [])],
        });
      }
    });
    const created = (await listBranches(git, paths.root)).find(
      (branch) => branch.kind === 'local' && branch.name === clean,
    );
    if (!created) throw new RpcError('git.failed', 'The branch was not created');
    return created;
  }

  #refuseIfHeld(root: string): void {
    const holders = this.#holdersOf(root);
    if (holders.length > 0) {
      throw new RpcError('git.folder_busy', 'A running thread is working in this folder', {
        holders,
      });
    }
  }

  async switchBranch(folder: string, name: string): Promise<GitStatus> {
    const { git, paths } = await this.#context(folder);
    this.#refuseIfHeld(paths.root);
    await this.#exclusive(paths.root, 'switch', null, async () => {
      // No implicit stash: uncommitted changes to tracked files stop the switch.
      const before = await readStatus(git, folder, paths);
      const tracked = before.files.filter(
        (file) => file.staged !== null || (file.unstaged !== null && file.unstaged !== 'untracked'),
      );
      if (tracked.length > 0) {
        throw new RpcError('git.dirty', 'Commit or discard the changes before switching branches', {
          files: tracked.length,
        });
      }
      if (await branchExists(git, paths.root, name)) {
        await git.run({ cwd: paths.root, args: ['switch', '--', name] });
        return;
      }
      // A remote branch (`origin/x`): make a local branch that tracks it.
      const remoteRef = await existingRefs(git, paths.root, [`refs/remotes/${name}`]);
      if (remoteRef.size === 0)
        throw new RpcError('git.branch_not_found', 'The branch does not exist', { name });
      const local = name.split('/').slice(1).join('/');
      if (await branchExists(git, paths.root, local)) {
        await git.run({ cwd: paths.root, args: ['switch', '--', local] });
      } else {
        await git.run({
          cwd: paths.root,
          args: ['switch', '--track', '-c', local, '--end-of-options', name],
        });
      }
    });
    return readStatus(git, folder, paths);
  }

  async renameBranch(folder: string, from: string, to: string): Promise<void> {
    const { git, paths } = await this.#context(folder);
    const clean = await checkBranchName(git, paths.root, to);
    await this.#exclusive(paths.root, 'rename', null, async () => {
      await git.run({ cwd: paths.root, args: ['branch', '-m', '--', from, clean] });
    });
  }

  async deleteBranch(folder: string, name: string, force: boolean, remote: boolean): Promise<void> {
    const { git, paths } = await this.#context(folder);
    await this.#exclusive(paths.root, 'delete branch', null, async (signal) => {
      if (remote) {
        const [remoteName, ...rest] = name.split('/');
        if (!remoteName || rest.length === 0) {
          throw new RpcError('git.invalid_argument', 'A remote branch is named remote/branch', {
            name,
          });
        }
        await git.run({
          cwd: paths.root,
          args: ['push', '--delete', '--', remoteName, rest.join('/')],
          signal,
          timeoutMs: 120_000,
        });
        return;
      }
      await git.run({ cwd: paths.root, args: ['branch', force ? '-D' : '-d', '--', name] });
    });
  }

  // ----------------------------------------------------------- worktrees

  async worktrees(folder: string): Promise<WorktreeInfo[]> {
    const { git, paths } = await this.#context(folder);
    return listWorktrees(git, paths.root, this.#store);
  }

  async createWorktree(params: {
    folder: string;
    operationId: string | null;
    slug: string;
    baseRef: string | null;
    threadId: string | null;
    fetch: boolean;
  }): Promise<CreateWorktreeResult> {
    const git = await this.git();
    const info = await this.inspect(params.folder);
    if (!info.isRepository || info.root === null) {
      throw new RpcError('git.not_repository', 'This folder is not inside a git repository', {
        folder: params.folder,
      });
    }
    const mainRoot = info.mainRoot ?? info.root;
    const operationId = params.operationId ?? randomUUID();
    const project =
      this.#options.projects()?.forFolder(mainRoot) ??
      this.#options.projects()?.forFolder(params.folder) ??
      null;
    const remote = info.primaryRemote;

    return this.#exclusive(mainRoot, 'worktree', operationId, async (signal) => {
      // Base: what the caller named, else the project's base, else the remote default (fetched first).
      let base = params.baseRef;
      let fetched = false;
      if (base === null) {
        const branch = project?.baseBranch ?? info.defaultBranch;
        if (remote !== null && branch !== null) {
          if (params.fetch) {
            try {
              await fetchRemote(git, mainRoot, remote, {
                signal,
                refspec: `+refs/heads/${branch}:refs/remotes/${remote}/${branch}`,
              });
              fetched = true;
            } catch (error) {
              this.#log.info('fetch before worktree failed; using what is local', {
                code: error instanceof RpcError ? error.code : 'unknown',
              });
            }
          }
          const remoteRef = `${remote}/${branch}`;
          const has = await existingRefs(git, mainRoot, [`refs/remotes/${remoteRef}`]);
          base = has.size > 0 ? remoteRef : branch;
        } else {
          base = branch ?? 'HEAD';
        }
      } else if (params.fetch && remote !== null && base.startsWith(`${remote}/`)) {
        const branch = base.slice(remote.length + 1);
        try {
          await fetchRemote(git, mainRoot, remote, {
            signal,
            refspec: `+refs/heads/${branch}:refs/remotes/${base}`,
          });
          fetched = true;
        } catch {
          // Offline: the local copy of the remote branch is used.
        }
      }
      if (
        !(await git.ok(mainRoot, [
          'rev-parse',
          '--verify',
          '--quiet',
          '--end-of-options',
          `${base}^{commit}`,
        ]))
      ) {
        throw new RpcError('git.branch_not_found', 'The base branch does not exist', { ref: base });
      }

      const slug = slugify(params.slug) || 'work';
      const prefix = this.#options.settings.branchPrefix().trim();
      const wanted = await checkBranchName(git, mainRoot, `${prefix}${slug}`);
      const branch = await freeBranchName(git, mainRoot, wanted, remote);
      const path = worktreePath(this.#options.dataDir, mainRoot, branch);
      const adding = performance.now();
      await git.run({
        cwd: mainRoot,
        args: ['worktree', 'add', '--no-track', '-b', branch, '--', path, base],
        signal,
        timeoutMs: 10 * 60_000,
      });
      const addMs = Math.round(performance.now() - adding);
      this.#store.add({
        path,
        repoRoot: mainRoot,
        branch,
        baseRef: base,
        threadId: params.threadId,
        createdAt: Date.now(),
      });
      const copying = performance.now();
      const copied = project
        ? await copyConfiguredFiles(git, mainRoot, path, project.copyFiles)
        : [];
      const copyMs = Math.round(performance.now() - copying);
      const setup = project?.setupScript?.trim()
        ? this.#runSetup(project.setupScript, path, mainRoot)
        : 'none';
      const worktree = (await listWorktrees(git, mainRoot, this.#store)).find((item) =>
        samePath(item.path, path),
      );
      if (!worktree) throw new RpcError('git.failed', 'The worktree was not created');
      this.#log.info('worktree created', { addMs, copyMs, copied: copied.length, setup });
      return { operationId, worktree, branch, baseRef: base, fetched, copied, setup };
    });
  }

  #runSetup(script: string, path: string, projectRoot: string): 'running' {
    const release = this.#options.busy('git: setup script');
    const ended = Promise.withResolvers<number | null>();
    const child = startSetupScript(script, path, projectRoot, {
      output: (text) => this.#options.emit('setupOutput', { path, text }),
      finished: (exitCode) => {
        this.#setups.delete(path.toLowerCase());
        this.#setupEnds.delete(path.toLowerCase());
        release();
        this.#options.emit('setupFinished', { path, exitCode });
        ended.resolve(exitCode);
      },
    });
    this.#setups.set(path.toLowerCase(), child);
    this.#setupEnds.set(path.toLowerCase(), ended.promise);
    return 'running';
  }

  /**
   * For other host domains: resolves with the exit code when the setup script
   * running in a worktree ends (`null` when it could not run or was stopped),
   * and at once with `undefined` when none is running there.
   */
  setupEnd(path: string): Promise<number | null | undefined> {
    return this.#setupEnds.get(path.toLowerCase()) ?? Promise.resolve(undefined);
  }

  /** Stops the setup script running in a worktree, when there is one. */
  stopSetup(path: string): void {
    const setup = this.#setups.get(path.toLowerCase());
    if (setup) stopSetup(setup);
  }

  async removeWorktree(
    path: string,
    force: boolean,
    deleteBranch: 'ifMerged' | 'always' | 'never',
  ): Promise<RemoveWorktreeResult> {
    const git = await this.git();
    const holders = this.#holdersOf(path);
    if (holders.length > 0) {
      throw new RpcError('git.folder_busy', 'A running thread is working in this worktree', {
        holders,
      });
    }
    const setup = this.#setups.get(path.toLowerCase());
    if (setup) stopSetup(setup);
    const record = this.#store.find(path);
    const lockRoot = record?.repoRoot ?? path;
    return this.#exclusive(lockRoot, 'remove worktree', null, () =>
      removeWorktree(git, this.#store, path, { force, deleteBranch, mergedHead: null }),
    );
  }

  /** Applies the cleanup policy to a thread's worktree (merged pull request or archived thread). */
  async cleanupWorktree(path: string, mergedHead: string | null): Promise<CleanupResult> {
    const git = await this.git();
    const record = this.#store.find(path);
    if (record === null) return { removed: false, reason: 'notManaged', branchDeleted: false };
    if (this.#holdersOf(path).length > 0)
      return { removed: false, reason: 'unsafe', branchDeleted: false };
    return this.#exclusive(record.repoRoot, 'cleanup worktree', null, () =>
      cleanupWorktree(git, this.#store, path, this.#options.settings.worktreeCleanup(), mergedHead),
    );
  }

  async pruneWorktrees(folder: string): Promise<number> {
    const { git, paths } = await this.#context(folder);
    const mainRoot = (await this.inspect(folder)).mainRoot ?? paths.root;
    const before = (await listWorktrees(git, paths.root, this.#store)).filter(
      (item) => item.prunable,
    ).length;
    await git.run({ cwd: paths.root, args: ['worktree', 'prune'] });
    for (const record of this.#store.all()) {
      if (samePath(record.repoRoot, mainRoot) && !existsSync(record.path))
        this.#store.remove(record.path);
    }
    return before;
  }

  async worktreeUsage(folder: string): Promise<WorktreeUsage> {
    const info = await this.inspect(folder);
    if (!info.isRepository || info.root === null) return { totalBytes: 0, worktrees: [] };
    return worktreeUsage(this.#store, info.mainRoot ?? info.root);
  }

  // ----------------------------------------------------------- committing

  async identity(folder: string): Promise<GitIdentity> {
    const { git, paths } = await this.#context(folder);
    return readIdentity(git, paths.root);
  }

  async setIdentity(
    folder: string,
    name: string,
    email: string,
    scope: 'repository' | 'global',
  ): Promise<GitIdentity> {
    const { git, paths } = await this.#context(folder);
    return writeIdentity(git, paths.root, name, email, scope);
  }

  async stage(
    folder: string,
    paths: readonly string[] | null,
    hunk: HunkRef | null,
  ): Promise<void> {
    const { git, paths: repo } = await this.#context(folder);
    await this.#exclusive(repo.root, 'stage', null, async () => {
      if (hunk) await stageHunk(git, repo.root, hunk);
      else await stagePaths(git, repo.root, paths);
    });
  }

  async unstage(
    folder: string,
    paths: readonly string[] | null,
    hunk: HunkRef | null,
  ): Promise<void> {
    const { git, paths: repo } = await this.#context(folder);
    const unborn = !(await git.ok(repo.root, ['rev-parse', '--verify', '--quiet', 'HEAD']));
    await this.#exclusive(repo.root, 'unstage', null, async () => {
      if (hunk) await unstageHunk(git, repo.root, hunk);
      else await unstagePaths(git, repo.root, paths, unborn);
    });
  }

  async commit(
    folder: string,
    message: CommitMessage,
    paths: readonly string[] | null,
    amend: boolean,
    force: boolean,
    operationId: string | null,
  ): Promise<CommitResult> {
    const { git, paths: repo } = await this.#context(folder);
    const id = operationId ?? randomUUID();
    return this.#exclusive(repo.root, 'commit', id, async (signal) => {
      if (amend && !force) {
        // Any remote branch holding the last commit means it was published.
        const holders = await git.run({
          cwd: repo.root,
          args: ['branch', '--remotes', '--contains', 'HEAD', '--format=%(refname:short)'],
          okCodes: [0, 1, 128, 129],
          signal,
        });
        const remotes = holders.stdout.toString('utf8').trim();
        if (holders.code === 0 && remotes !== '') {
          throw new RpcError('git.amend_pushed', 'The last commit is already on a remote', {
            remotes: remotes.split(/\r?\n/).slice(0, 5),
          });
        }
      }
      const files = paths === null ? null : await this.#withRenameSources(folder, paths);
      const result = await commit(git, repo.root, message, files, amend, {
        signal,
        onOutput: (stream, text) =>
          this.#options.emit('output', { operationId: id, folder, stream, text }),
      });
      const branch = (await git.text(repo.root, ['branch', '--show-current'])).trim();
      return {
        operationId: id,
        sha: result.sha,
        subject: result.subject,
        branch: branch || null,
        output: result.output,
      };
    });
  }

  /** Adds the old path of each renamed file, so a commit of the new path carries the rename. */
  async #withRenameSources(folder: string, paths: readonly string[]): Promise<string[]> {
    const status = await this.status(folder);
    const wanted = new Set(paths);
    const result = new Set(paths);
    for (const file of status.files) {
      if (wanted.has(file.path) && file.oldPath) result.add(file.oldPath);
    }
    return [...result];
  }

  async discard(
    folder: string,
    paths: readonly string[],
    hunk: HunkRef | null,
  ): Promise<{ discarded: string[]; backup: string | null }> {
    const { git, paths: repo } = await this.#context(folder);
    return this.#exclusive(repo.root, 'discard', null, async () => {
      if (hunk) {
        const file = join(repo.root, hunk.path);
        const backupDir = join(
          this.#options.dataDir,
          'discarded',
          new Date().toISOString().replace(/[:.]/g, '-'),
        );
        if (existsSync(file)) {
          await mkdir(join(backupDir, hunk.path, '..'), { recursive: true });
          await copyFile(file, join(backupDir, hunk.path));
        }
        await discardHunk(git, repo.root, hunk);
        return { discarded: [hunk.path], backup: existsSync(backupDir) ? backupDir : null };
      }
      const unborn = !(await git.ok(repo.root, ['rev-parse', '--verify', '--quiet', 'HEAD']));
      const files = await this.#withRenameSources(folder, paths);
      const backup = await discardFiles(git, repo.root, files, unborn, (absolute) =>
        this.#trash(repo.root, absolute),
      );
      return { discarded: files, backup };
    });
  }

  // -------------------------------------------------------------- syncing

  async fetch(folder: string): Promise<number> {
    const { git, paths } = await this.#context(folder);
    const info = await this.inspect(folder);
    if (info.primaryRemote === null)
      throw new RpcError('git.no_remote', 'This repository has no remote');
    const remote = info.primaryRemote;
    await this.#exclusive(paths.root, 'fetch', null, (signal) =>
      fetchRemote(git, paths.root, remote, { signal }),
    );
    const tracked = this.#tracked.get(paths.root.toLowerCase());
    if (tracked) tracked.lastFetch = Date.now();
    return Date.now();
  }

  async #push(
    git: GitRunner,
    folder: string,
    paths: RepoPaths,
    signal: AbortSignal,
    operationId: string,
  ): Promise<{
    remote: string;
    branch: string;
    upstreamSet: boolean;
    usedHostingCredential: boolean;
    output: string;
  }> {
    const root = paths.root;
    const info = await this.inspect(folder);
    const status = await readStatus(git, folder, paths);
    if (status.branch === null)
      throw new RpcError('git.failed', 'A detached HEAD cannot be pushed; create a branch first');
    const remoteName = status.upstream?.split('/')[0] ?? info.primaryRemote;
    const remote = info.remotes.find((item) => item.name === remoteName) ?? null;
    if (remote === null)
      throw new RpcError('git.no_remote', 'This repository has no remote to push to');
    const hosting = this.#options.hosting();
    const result = await push(git, root, {
      remote: remote.name,
      remoteUrl: remote.pushUrl,
      branch: status.branch,
      upstream: status.upstreamGone ? null : status.upstream,
      signal,
      onOutput: (stream, text) =>
        this.#options.emit('output', { operationId, folder, stream, text }),
      credential: hosting ? { token: () => hosting.pushToken() } : undefined,
    });
    if (hosting && remote.repo) hosting.afterPush(remote.repo, status.branch);
    return { remote: remote.name, branch: status.branch, ...result };
  }

  async push(folder: string, operationId: string | null): Promise<PushResult> {
    const { git, paths } = await this.#context(folder);
    const id = operationId ?? randomUUID();
    return this.#exclusive(paths.root, 'push', id, async (signal) => {
      const result = await this.#push(git, folder, paths, signal, id);
      return { operationId: id, ...result };
    });
  }

  async pull(folder: string, operationId: string | null): Promise<PullResult> {
    const { git, paths } = await this.#context(folder);
    const id = operationId ?? randomUUID();
    return this.#exclusive(paths.root, 'pull', id, async (signal) => {
      const status = await readStatus(git, folder, paths);
      if (status.upstream === null || status.upstreamGone) {
        throw new RpcError('git.no_upstream', 'This branch does not track a remote branch');
      }
      const remote = status.upstream.split('/')[0] ?? 'origin';
      const result = await pull(git, paths.root, remote, status.upstream, signal);
      return { operationId: id, ...result };
    });
  }

  // ------------------------------------------------------------ the plan

  async nextStep(folder: string): Promise<ShipPlan> {
    const now = Date.now();
    const git = await this.git();
    let paths: RepoPaths;
    try {
      paths = await this.#paths(folder, true);
    } catch (error) {
      if (error instanceof RpcError && error.code === 'git.not_repository') {
        return decide({ folder, isRepository: false, busy: false, facts: emptyFacts(), now });
      }
      throw error;
    }
    // The repository and its status are read side by side.
    const [info, status] = await Promise.all([
      this.inspect(folder, true),
      readStatus(git, folder, paths),
    ]);
    const facts = await this.#facts(git, folder, paths, info, status);
    return decide({ folder, isRepository: true, busy: this.isBusy(paths.root), facts, now });
  }

  async #facts(
    git: GitRunner,
    folder: string,
    paths: RepoPaths,
    info: RepoInfo,
    status: GitStatus,
  ): Promise<ShipFacts> {
    const remote = info.primaryRemote;
    // The hosting lookup runs while git counts commits.
    const hosting = this.#options.hosting();
    const lookup = (async (): Promise<{
      pullRequest: PullRequestSummary | null;
      known: boolean;
    }> => {
      if (
        info.repo === null ||
        status.branch === null ||
        hosting === null ||
        !hosting.isConnected()
      ) {
        return { pullRequest: null, known: false };
      }
      try {
        return {
          pullRequest: await hosting.pullRequestForBranch(info.repo, status.branch),
          known: true,
        };
      } catch (error) {
        this.#log.debug('pull request lookup failed', {
          code: error instanceof RpcError ? error.code : 'unknown',
        });
        return { pullRequest: null, known: false };
      }
    })();
    const baseRef =
      status.head === null ? null : await this.#baseRef(folder, paths, { branch: status.branch });
    const [aheadOfBase, unpublished, { pullRequest, known }] = await Promise.all([
      baseRef === null || status.head === null
        ? Promise.resolve(null)
        : git
            .text(paths.root, ['rev-list', '--count', `${baseRef}..HEAD`])
            .then((text) => Number(text.trim()) || 0),
      status.head === null || remote === null
        ? Promise.resolve(0)
        : git
            .text(paths.root, ['rev-list', '--count', 'HEAD', '--not', '--remotes'])
            .then((text) => Number(text.trim()) || 0),
      lookup,
    ]);
    return {
      root: paths.root,
      branch: status.branch,
      head: status.head,
      defaultBranch: info.defaultBranch,
      onDefault: status.branch !== null && status.branch === info.defaultBranch,
      upstream: status.upstream,
      upstreamGone: status.upstreamGone,
      ahead: status.ahead,
      behind: status.behind,
      remote,
      changes: status.totals,
      conflicts: status.conflicts,
      operation: status.operation,
      baseRef,
      aheadOfBase,
      unpublished,
      repo: info.repo,
      connected: hosting?.isConnected() ?? false,
      pullRequest,
      pullRequestKnown: known,
    };
  }

  // ---------------------------------------------------------- the texts

  async #digest(
    git: GitRunner,
    folder: string,
    paths: RepoPaths,
    only: readonly string[] | null,
    kind: 'commit' | 'branch',
  ): Promise<ChangeDigest> {
    const status = await readStatus(git, folder, paths);
    const base = kind === 'branch' ? await this.#baseRef(folder, paths) : null;
    let from: string;
    let to: string;
    if (kind === 'commit') {
      to = (await captureWorkingTree(git, paths, this.#tempDir)).tree;
      from =
        status.head ??
        (
          await git.text(paths.root, ['hash-object', '-t', 'tree', '--stdin'], { input: '' })
        ).trim();
    } else {
      to = 'HEAD';
      from = base ? (await git.text(paths.root, ['merge-base', base, 'HEAD'])).trim() : 'HEAD';
    }
    const pathspec = only === null ? [] : only.map((path) => `:(literal)${path}`);
    const [summary, patch, recent, commits, template] = await Promise.all([
      git.text(paths.root, [
        'diff',
        '--raw',
        '--numstat',
        '-z',
        '--find-renames',
        '--no-ext-diff',
        from,
        to,
        '--',
        ...pathspec,
      ]),
      git.run({
        cwd: paths.root,
        args: [
          'diff',
          '--no-ext-diff',
          '--no-color',
          '--find-renames',
          '-U2',
          from,
          to,
          '--',
          ...pathspec,
        ],
        maxBytes: 64_000,
      }),
      git.text(paths.root, ['log', '-n20', '--no-merges', '--format=%s']).catch(() => ''),
      kind === 'branch' && base
        ? git
            .text(paths.root, ['log', '-n50', '--reverse', '--format=%s', `${base}..HEAD`])
            .catch(() => '')
        : Promise.resolve(''),
      kind === 'branch' ? readPullRequestTemplate(paths.root) : Promise.resolve(null),
    ]);
    const parsed = parseRawNumstat(summary);
    const counts = new Map(parsed.numstat.map((entry) => [entry.path, entry]));
    const files: DiffFile[] = parsed.raw.map((entry) => ({
      path: entry.path,
      oldPath: entry.oldPath,
      status: entry.status,
      added: counts.get(entry.path)?.added ?? null,
      removed: counts.get(entry.path)?.removed ?? null,
      binary: counts.get(entry.path)?.binary ?? false,
    }));
    const lines = (text: string) => text.split(/\r?\n/).filter((line) => line.trim() !== '');
    return {
      branch: status.branch,
      files,
      patch: patch.stdout.toString('utf8'),
      recentSubjects: lines(recent),
      branchCommits: lines(commits),
      template,
    };
  }

  async #commitMessage(
    digest: ChangeDigest,
    signal?: AbortSignal,
  ): Promise<{ message: CommitMessage; model: boolean }> {
    const generated = await generateOrNull(
      this.#options.writer(),
      { purpose: 'commitMessage', input: commitInput(digest), cwd: null },
      signal,
    );
    if (generated)
      return {
        message: { subject: cleanSubject(generated.title), body: generated.body },
        model: true,
      };
    return { message: plainCommitMessage(digest.files), model: false };
  }

  async #branchName(
    digest: ChangeDigest,
    subject: string | null,
    signal?: AbortSignal,
  ): Promise<{ name: string; model: boolean }> {
    const generated = await generateOrNull(
      this.#options.writer(),
      { purpose: 'branchName', input: branchInput(digest, subject), cwd: null },
      signal,
    );
    const fromModel = generated ? slugify(generated.title, 48) : '';
    if (fromModel !== '') return { name: fromModel, model: true };
    return { name: plainBranchName(subject, digest.files), model: false };
  }

  async #pullRequestText(
    digest: ChangeDigest,
    branch: string,
    signal?: AbortSignal,
  ): Promise<{ title: string; body: string; model: boolean }> {
    const generated = await generateOrNull(
      this.#options.writer(),
      { purpose: 'pullRequest', input: pullRequestInput(digest), cwd: null },
      signal,
    );
    if (generated)
      return { title: cleanSubject(generated.title), body: generated.body, model: true };
    return { ...plainPullRequest(branch, digest.branchCommits, digest.template), model: false };
  }

  async draftTexts(
    folder: string,
    purpose: 'branchName' | 'commitMessage' | 'pullRequest',
    only: readonly string[] | null,
  ): Promise<DraftTexts> {
    const { git, paths } = await this.#context(folder);
    if (purpose === 'pullRequest') {
      const digest = await this.#digest(git, folder, paths, null, 'branch');
      const text = await this.#pullRequestText(digest, digest.branch ?? 'work');
      return {
        branchName: null,
        commitMessage: null,
        pullRequest: { title: text.title, body: text.body },
        source: text.model ? 'model' : 'plain',
      };
    }
    const digest = await this.#digest(git, folder, paths, only, 'commit');
    if (purpose === 'commitMessage') {
      const { message, model } = await this.#commitMessage(digest);
      return {
        branchName: null,
        commitMessage: message,
        pullRequest: null,
        source: model ? 'model' : 'plain',
      };
    }
    const { name, model } = await this.#branchName(digest, null);
    return {
      branchName: name,
      commitMessage: null,
      pullRequest: null,
      source: model ? 'model' : 'plain',
    };
  }

  /** The branch a pull request from `branch` targets. */
  async #pullRequestBase(
    folder: string,
    paths: RepoPaths,
    info: RepoInfo,
    branch: string,
  ): Promise<string> {
    const base = await this.#baseRef(folder, paths);
    const remote = info.primaryRemote;
    let name = base ?? info.defaultBranch ?? 'main';
    if (remote !== null && name.startsWith(`${remote}/`)) name = name.slice(remote.length + 1);
    if (name === branch && info.defaultBranch) name = info.defaultBranch;
    return name;
  }

  // ------------------------------------------------------------- shipping

  async ship(folder: string, plan: ShipPlan, options: ShipOptions): Promise<ShipResult> {
    const action = plan.action;
    if (action === 'sync' || action === 'nothing') {
      throw new RpcError('git.not_automatic', `"${action}" is never run automatically`, { action });
    }
    const operationId = options.operationId ?? randomUUID();
    const { git, paths } = await this.#context(folder);
    const steps: ShipStep[] = [];
    let current: ShipPhase | null = null;
    const progress = (
      phase: ShipPhase,
      state: 'started' | 'done' | 'failed' | 'skipped',
      detail: string | null = null,
    ) => {
      current = state === 'started' ? phase : null;
      if (state !== 'started') steps.push({ phase, state, detail });
      this.#options.emit('shipProgress', { operationId, folder, phase, state, detail });
    };
    let branch: string | null = plan.facts.branch;
    let committed: { sha: string; subject: string } | null = null;
    let pushed = false;
    let pullRequest: PullRequestSummary | null = plan.facts.pullRequest;
    let failure: ShipResult['error'] = null;

    try {
      await this.#exclusive(paths.root, `ship ${action}`, operationId, async (signal) => {
        let status = await readStatus(git, folder, paths);
        if (status.branch !== plan.facts.branch) {
          throw new RpcError(
            'git.branch_changed',
            'The branch changed since the plan was made; nothing was changed',
            {
              expected: plan.facts.branch,
              actual: status.branch,
            },
          );
        }
        const info = await this.inspect(folder, true);
        const hosting = this.#options.hosting();
        const commits =
          action === 'commit' || action === 'commitPush' || action === 'commitPushOpen';
        const pushes =
          action === 'commitPush' ||
          action === 'commitPushOpen' ||
          action === 'push' ||
          action === 'pushOpen' ||
          action === 'open';
        const opens = action === 'commitPushOpen' || action === 'pushOpen' || action === 'open';
        const changed = status.totals.files > 0;
        const newBranch = commits && changed && (options.newBranch ?? plan.newBranch);

        // naming
        let message = options.commitMessage;
        let branchName = options.branchName;
        if (commits && changed && (message === null || (newBranch && branchName === null))) {
          progress('naming', 'started');
          const digest = await this.#digest(git, folder, paths, options.paths, 'commit');
          if (message === null) message = (await this.#commitMessage(digest, signal)).message;
          if (newBranch && branchName === null)
            branchName = (await this.#branchName(digest, message.subject, signal)).name;
          progress('naming', 'done', message.subject);
        }

        // branching
        if (newBranch) {
          progress('branching', 'started');
          const prefix = this.#options.settings.branchPrefix().trim();
          const slug = slugify(branchName ?? '') || plainBranchName(message?.subject ?? null, []);
          const wanted = await checkBranchName(git, paths.root, `${prefix}${slug}`);
          const name = await freeBranchName(git, paths.root, wanted, info.primaryRemote);
          await git.run({ cwd: paths.root, args: ['switch', '--no-track', '-c', name], signal });
          branch = name;
          progress('branching', 'done', name);
        }

        // committing
        if (commits) {
          if (!changed) progress('committing', 'skipped');
          else {
            progress('committing', 'started');
            const files =
              options.paths === null ? null : await this.#withRenameSources(folder, options.paths);
            const result = await commit(
              git,
              paths.root,
              message ?? plainCommitMessage([]),
              files,
              false,
              {
                signal,
                onOutput: (stream, text) =>
                  this.#options.emit('output', { operationId, folder, stream, text }),
              },
            );
            committed = { sha: result.sha, subject: result.subject };
            progress('committing', 'done', result.subject);
          }
        }

        // pulling
        if (action === 'pull') {
          progress('pulling', 'started');
          if (status.upstream === null)
            throw new RpcError('git.no_upstream', 'This branch does not track a remote branch');
          const remote = status.upstream.split('/')[0] ?? 'origin';
          const result = await pull(git, paths.root, remote, status.upstream, signal);
          progress('pulling', 'done', result.to);
        }

        // pushing
        const onDefault = branch !== null && branch === info.defaultBranch;
        if (pushes) {
          status = await readStatus(git, folder, paths);
          const needed = status.upstream === null || status.upstreamGone || status.ahead > 0;
          if (!needed) progress('pushing', 'skipped');
          else {
            progress('pushing', 'started');
            const result = await this.#push(git, folder, paths, signal, operationId);
            pushed = true;
            progress('pushing', 'done', `${result.remote}/${result.branch}`);
          }
        }

        // opening
        if (opens) {
          if (onDefault || info.repo === null || branch === null) progress('opening', 'skipped');
          else {
            progress('opening', 'started');
            if (hosting === null)
              throw new RpcError('hosting.not_connected', 'GitHub is not connected', {
                reason: 'never',
              });
            const base = await this.#pullRequestBase(folder, paths, info, branch);
            let text = options.pullRequest;
            if (text === null) {
              const digest = await this.#digest(git, folder, paths, null, 'branch');
              const written = await this.#pullRequestText(digest, branch, signal);
              text = { title: written.title, body: written.body };
            }
            const opened = await hosting.openPullRequest({
              repo: info.repo,
              head: branch,
              base,
              title: text.title,
              body: text.body,
              draft: options.draft ?? hosting.draftByDefault(),
            });
            pullRequest = opened.pullRequest;
            if (options.threadId)
              await hosting.linkThread(options.threadId, info.repo, opened.pullRequest.number);
            progress('opening', 'done', opened.pullRequest.url);
          }
        }

        // merging
        if (action === 'merge') {
          const target = plan.facts.pullRequest;
          if (target === null || info.repo === null || hosting === null) {
            throw new RpcError('hosting.not_found', 'There is no pull request to merge');
          }
          progress('merging', 'started');
          pullRequest = await hosting.mergePullRequest({
            repo: info.repo,
            number: target.number,
            expectedHead: target.headSha,
          });
          progress('merging', 'done', pullRequest.url);
        }
      });
    } catch (error) {
      const shape = RpcError.toShape(error);
      if (current !== null) progress(current, 'failed', shape.message);
      failure = { code: shape.code, message: shape.message, data: shape.data ?? null };
    }
    const next = await this.nextStep(folder);
    const result: ShipResult = {
      operationId,
      action,
      ok: failure === null,
      steps,
      branch,
      commit: committed,
      pushed,
      pullRequest: next.facts.pullRequest ?? pullRequest,
      error: failure,
      next,
    };
    this.#options.emit('shipFinished', result);
    return result;
  }

  // ------------------------------------------------------------- shutdown

  shutdown(): void {
    clearInterval(this.#fetchTimer);
    this.#watcher?.stopAll();
    for (const operation of this.#operations.values()) operation.controller.abort();
    for (const child of this.#setups.values()) stopSetup(child);
  }
}

function emptyFacts(): ShipFacts {
  return {
    root: null,
    branch: null,
    head: null,
    defaultBranch: null,
    onDefault: false,
    upstream: null,
    upstreamGone: false,
    ahead: 0,
    behind: 0,
    remote: null,
    changes: { files: 0, added: 0, removed: 0 },
    conflicts: 0,
    operation: null,
    baseRef: null,
    aheadOfBase: null,
    unpublished: 0,
    repo: null,
    connected: false,
    pullRequest: null,
    pullRequestKnown: false,
  };
}
