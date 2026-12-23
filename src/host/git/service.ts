import type { ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, renameSync, rmdirSync, statSync } from 'node:fs';
import { copyFile, mkdir, rm, stat } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { basename, join } from 'node:path';
import type { Logger } from '../../node/log';
import type {
  AbortableOperation,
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
  FolderHead,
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
  type BroughtChanges,
  bringPaths,
  copyEnvironmentFiles,
  type FolderChanges,
  listEnvironmentFiles,
  readFolder,
} from './bring';
import { onlyBrought } from './brought';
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
import { type DiffContext, diffSummary, fileContent, fileDiff, pictureAt } from './diff';
import { locateGit } from './locate';
import type { OsBridge } from './os-bridge';
import { parseRawNumstat } from './parse';
import { decide } from './plan';
import {
  configValue,
  currentBranch,
  existingRefs,
  inspectRepo,
  type RepoPaths,
  repoPaths,
  requirePaths,
} from './repo';
import { GitRunner } from './runner';
import {
  captureWorkingTree,
  planRestore,
  pruneSnapshots,
  type RestoreStep,
  restoreSteps,
  takeSnapshot,
} from './snapshots';
import { readOperation, readStatus } from './status';
import { fetchRemote, pull, push, quietFetchEnv } from './sync';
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
  branchSlug,
  checkedOut,
  cleanupWorktree,
  copyConfiguredFiles,
  forgetWorktree,
  freeNameAmong,
  isWorktree,
  listWorktrees,
  mainRootOf,
  nameRefPatterns,
  removeWorktree,
  SPARE_BRANCH,
  SPARE_LEAF,
  type SpareWorktree,
  startSetupScript,
  stopSetup,
  type WorktreeRecord,
  WorktreeStore,
  worktreePath,
  worktreeRisk,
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
  /** How often it is looked whether a background fetch is due (tests make it short). */
  readonly fetchLookMs?: number;
}

/** A thread's worktree after `remakeWorktree`. */
export interface RemadeWorktree {
  readonly path: string;
  readonly branch: string | null;
  readonly baseRef: string | null;
  /** On the thread's own branch, or at its commit; false: on a new branch from the base. */
  readonly own: boolean;
  /** False when it was there already: another thread that shares the folder made it. */
  readonly made: boolean;
  readonly setup: CreateWorktreeResult['setup'];
}

interface Tracked {
  readonly paths: RepoPaths;
  refs: number;
  release: () => void;
  last: string | null;
  /** When the read last published began: a read that began before it says less. */
  publishedAt: number;
}

interface Operation {
  readonly root: string;
  readonly controller: AbortController;
}

/**
 * What the next step needs besides the status, for a followed folder. Files that change do not
 * change it: it stands until something of git's own moves (a commit, a fetch, the settings).
 */
interface StandingFacts {
  readonly at: number;
  readonly info: RepoInfo;
  readonly paths: RepoPaths;
  readonly head: string | null;
  readonly branch: string | null;
  readonly upstream: string | null;
  readonly ahead: number;
  readonly behind: number;
  /** The base the project's settings named then. */
  readonly projectBase: string | null;
  readonly baseRef: string | null;
  readonly aheadOfBase: number | null;
  readonly unpublished: number;
}

/** What a branch has beyond the base its worktree was cut from. */
interface BeyondBase {
  readonly baseRef: string;
  readonly aheadOfBase: number;
  readonly unpublished: number;
}

/** The longest the next step waits for a branch being made; read without it after. */
const BRANCH_WAIT_MS = 10_000;

/** Waits for `done`, but no longer than this. */
async function withinMs(done: Promise<void>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    done,
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, ms);
      timer.unref?.();
    }),
  ]);
  clearTimeout(timer);
}

const INSPECT_TTL_MS = 3000;
/**
 * How long a followed folder's status answers whoever asks after it was read, while nothing
 * in its tree or done here has changed since. A thread that opens asks it of several parts at
 * once (its header's branch, the git action, the Files tab, the sidebar's change count).
 */
const STATUS_SHARED_MS = 1000;
/** Standing facts are read again after this however still the repository looks. */
const FACTS_TTL_MS = 60_000;
/** How often it is looked whether the project on screen is due a fetch. */
const FETCH_LOOK_MS = 60_000;

/** When anyone, the person included, last fetched there; 0 when never. */
function fetchedAt(paths: RepoPaths): number {
  const at = (dir: string): number => {
    try {
      return statSync(join(dir, 'FETCH_HEAD')).mtimeMs;
    } catch {
      return 0;
    }
  };
  return Math.max(at(paths.gitDir), at(paths.commonDir));
}

/** Processes that write a worktree made ahead: half the machine. */
const CHECKOUT_WORKERS = Math.max(1, Math.floor(availableParallelism() / 2));

const baseMissing = (ref: string): RpcError =>
  new RpcError('git.branch_not_found', 'The base branch does not exist', { ref });
const PATHS_TTL_MS = 60_000;

export class GitService {
  readonly #options: GitServiceOptions;
  readonly #log: Logger;
  readonly #store: WorktreeStore;
  #installation: Promise<GitInstallation> | null = null;
  #runner: GitRunner | null = null;
  #watcher: TreeWatcher | null = null;
  readonly #inspectCache = new Map<string, { at: number; info: Promise<RepoInfo> }>();
  /** Status reads by folder: under way (`done` null), or ended at `done`. */
  readonly #statusReads = new Map<string, { done: number | null; read: Promise<GitStatus> }>();
  readonly #pathsCache = new Map<string, { at: number; paths: RepoPaths }>();
  readonly #refWrites = new Map<string, Promise<void>>();
  readonly #locks = new Map<string, string>();
  /** Locks held by quiet work (a worktree made ahead of a thread), which steps aside. */
  readonly #quiet = new Map<
    string,
    { readonly controller: AbortController; readonly done: Promise<void> }
  >();
  readonly #operations = new Map<string, Operation>();
  readonly #holds = new Map<number, { folder: string; label: string }>();
  #nextHold = 1;
  readonly #tracked = new Map<string, Tracked>();
  readonly #peerWatches = new Map<string, Map<string, () => void>>();
  readonly #setups = new Map<string, ChildProcess>();
  readonly #setupEnds = new Map<string, Promise<number | null>>();
  readonly #standing = new Map<string, StandingFacts>();
  /** Worktrees a thread took before git made their branch, until it stands (`branchSpare`). */
  readonly #branching = new Map<string, Promise<void>>();
  /** Bumped when something of git's own moved: facts read across it are not kept. */
  #moves = 0;
  /** The folder of the project each peer shows, for the background fetch. */
  readonly #fetchFolders = new Map<string, string>();
  /** When the app last tried a background fetch, by repository. */
  readonly #fetchTried = new Map<string, number>();
  #fetchTimer: ReturnType<typeof setTimeout> | undefined;
  /** When it was last looked whether a fetch is due: a window that comes and goes waits no longer. */
  #fetchLookedAt = Date.now();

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

  /**
   * Runs `work` as the only app action in this working tree, holding the quit
   * prompt. `quiet` work (what the app does ahead of time, as a worktree for
   * the next thread) is not work in progress: it holds nothing, it does not
   * make the repository look busy, and it steps aside for any other action,
   * which stops it and runs once it has let go. Two quiet ones refuse each
   * other as usual (`git.busy`). `signal` stops the work from outside.
   */
  async #exclusive<T>(
    root: string,
    label: string,
    operationId: string | null,
    work: (signal: AbortSignal) => Promise<T>,
    options: { readonly quiet?: boolean; readonly signal?: AbortSignal } = {},
  ): Promise<T> {
    const key = root.toLowerCase();
    const quiet = options.quiet === true;
    const yielding = this.#quiet.get(key);
    if (yielding !== undefined && !quiet) {
      yielding.controller.abort();
      await yielding.done;
    }
    const running = this.#locks.get(key);
    if (running !== undefined) {
      throw new RpcError('git.busy', 'Another git action is running in this repository', {
        running,
      });
    }
    if (options.signal?.aborted === true) throw new RpcError('git.cancelled', 'Stopped');
    this.#locks.set(key, label);
    const release = quiet ? () => undefined : this.#options.busy(`git: ${label}`);
    const controller = new AbortController();
    const ended = Promise.withResolvers<void>();
    if (quiet) this.#quiet.set(key, { controller, done: ended.promise });
    const outside = options.signal;
    const stop = (): void => controller.abort();
    outside?.addEventListener('abort', stop, { once: true });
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
      outside?.removeEventListener('abort', stop);
      this.#operations.delete(id);
      this.#locks.delete(key);
      if (quiet && this.#quiet.get(key)?.controller === controller) this.#quiet.delete(key);
      release();
      ended.resolve();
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
    const key = root.toLowerCase();
    return this.#locks.has(key) && !this.#quiet.has(key);
  }

  /**
   * Runs another domain's own git steps (`host/work`) as the only action of the app in the
   * working tree a folder belongs to. Refused while a thread works there (`git.folder_busy`).
   */
  async inFolder<T>(
    folder: string,
    label: string,
    work: (git: GitRunner, paths: RepoPaths, signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    const { git, paths } = await this.#context(folder);
    return this.#exclusive(paths.root, label, null, (signal) => {
      this.#refuseIfHeld(paths.root);
      return work(git, paths, signal);
    });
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
    // Something changed in a repository: the next reader of any status reads it anew.
    this.#statusReads.clear();
    this.#standing.clear();
    this.#moves++;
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

  /**
   * The folder's status. Whoever asks while a read of it is under way gets that same answer;
   * so does whoever asks within a moment of its end when the folder's tree is followed (each
   * change there, or done here, reads it anew: `#invalidate`). One read of git serves every
   * part that asks at once; a folder nobody follows is read for each one who asks after.
   * `fresh`: for who asks once and is not told of what comes after (a merge about to take the
   * folder's work): a read that begins now, never one that may have passed a file just written.
   */
  async status(folder: string, fresh = false): Promise<GitStatus> {
    const key = folder.toLowerCase();
    const shared = this.#statusReads.get(key);
    const stands =
      !fresh &&
      shared !== undefined &&
      (shared.done === null ||
        (this.#tracked.has(key) && Date.now() - shared.done < STATUS_SHARED_MS));
    if (shared !== undefined && stands) return shared.read;
    const entry: { done: number | null; read: Promise<GitStatus> } = {
      done: null,
      read: (async () => {
        const { git, paths } = await this.#context(folder);
        return readStatus(git, folder, paths);
      })(),
    };
    this.#statusReads.set(key, entry);
    entry.read.then(
      () => {
        entry.done = Date.now();
      },
      () => {
        // A read that failed is never handed to the next one who asks.
        if (this.#statusReads.get(key) === entry) this.#statusReads.delete(key);
      },
    );
    return entry.read;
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

  async picture(
    folder: string,
    ref: string | null,
    path: string,
  ): Promise<{ dataUrl: string } | null> {
    const { git, paths } = await this.#context(folder);
    if (ref?.startsWith('refs/complot/')) await this.#snapshotRefs(paths.root);
    return pictureAt(git, paths.root, ref, path);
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
    known?: { readonly branch: string | null; readonly info: RepoInfo },
  ): Promise<string | null> {
    const git = await this.git();
    const record = this.#store.find(paths.root);
    const info = known?.info ?? (await this.inspect(folder));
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

  /** Follows a folder: its status refreshes on file changes. */
  track(folder: string): () => void {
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
            release: watcher.watch(paths),
            last: null,
            publishedAt: 0,
          };
          this.#tracked.set(key, tracked);
        }
        tracked.refs++;
        const entry = tracked;
        release = () => {
          entry.refs--;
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

  /**
   * Replaces the set of folders a peer (a window) looks at, and the folder of the project it
   * shows (`fetch`), whose remote is fetched at the setting's period. None of either while the
   * window is hidden: nothing is read or fetched then.
   */
  watchFor(peerId: string, folders: readonly string[], fetch: string | null = null): void {
    if (fetch === null) this.#fetchFolders.delete(peerId);
    else this.#fetchFolders.set(peerId, fetch);
    this.#lookForFetch();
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
      if (!current.has(key)) current.set(key, this.track(folder));
    }
    if (current.size === 0) this.#peerWatches.delete(peerId);
    else this.#peerWatches.set(peerId, current);
  }

  #ensureWatcher(git: GitRunner): TreeWatcher {
    this.#watcher ??= new TreeWatcher(
      git,
      (root, gitMoved) => void this.#refresh(root, gitMoved),
      (root, error) => this.#log.warn('watch failed', { root, error }),
    );
    return this.#watcher;
  }

  /**
   * Reads a followed folder's status and publishes it when it changed. The one read serves
   * everyone: whoever asks for the status within a moment of it gets this one (`status`), the
   * next step included. `gitMoved` false: only files changed, and what stands besides them stays.
   */
  async #refresh(root: string, gitMoved = true): Promise<void> {
    const tracked = this.#tracked.get(root.toLowerCase());
    if (tracked === undefined) return;
    if (gitMoved) this.#invalidate(root);
    else this.#statusReads.clear();
    try {
      const status = await this.status(root);
      // Reads overlap: one that began before the last published one, and ends after it, would
      // put the tree back as it was, and nothing would come to correct it.
      if (status.updatedAt < tracked.publishedAt) return;
      tracked.publishedAt = status.updatedAt;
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

  /** Looks now and then whether a project on screen is due a fetch; at rest when none is shown. */
  #lookForFetch(): void {
    if (this.#fetchFolders.size === 0) {
      clearTimeout(this.#fetchTimer);
      this.#fetchTimer = undefined;
      return;
    }
    if (this.#fetchTimer !== undefined) return;
    const every = this.#options.fetchLookMs ?? FETCH_LOOK_MS;
    const wait = Math.max(Math.min(every, 5000), this.#fetchLookedAt + every - Date.now());
    const timer = setTimeout(async () => {
      this.#fetchLookedAt = Date.now();
      await this.#fetchDue();
      if (this.#fetchTimer !== timer) return;
      this.#fetchTimer = undefined;
      this.#lookForFetch();
    }, wait);
    this.#fetchTimer = timer;
    timer.unref?.();
  }

  /**
   * Fetches the remote of each project on screen whose last fetch, the person's own included, is
   * older than the setting's period. Only what is known of the remote moves: no branch, no file,
   * and nothing the remote no longer has is forgotten. It never asks for a password and never
   * says it failed: offline, the next look is a period later.
   */
  async #fetchDue(): Promise<void> {
    const minutes = this.#options.settings.fetchMinutes();
    if (minutes <= 0) return;
    for (const folder of new Set(this.#fetchFolders.values())) {
      try {
        const { git, paths } = await this.#context(folder);
        const repo = paths.commonDir.toLowerCase();
        const last = Math.max(this.#fetchTried.get(repo) ?? 0, fetchedAt(paths));
        if (Date.now() - last < minutes * 60_000) continue;
        const info = await this.inspect(folder);
        const remote = info.remotes.find((item) => item.name === info.primaryRemote);
        // An action of the person's is on its way here: it goes first, this one next time.
        const mainRoot = info.mainRoot ?? paths.root;
        if (this.isBusy(paths.root) || this.isBusy(mainRoot)) continue;
        this.#fetchTried.set(repo, Date.now());
        if (remote === undefined) continue;
        const env = await quietFetchEnv(git, paths.root, remote.fetchUrl, this.#options.env);
        await fetchRemote(git, paths.root, remote.name, { background: { env } });
        this.#options.emit('fetched', { root: paths.root, at: Date.now() });
        await this.#refresh(paths.root);
      } catch (error) {
        this.#log.debug('background fetch failed', {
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

  /**
   * Puts files back to how snapshots hold them, as one action nothing of the app interrupts.
   * Refused while a thread works in the folder (`git.folder_busy`). What it overwrites is kept
   * first, as a snapshot of `threadId` (`kept`), so it can be put back the same way; what it can
   * remove and overwrite is said at `restoreSteps`. `unstage`: what was staged of those files
   * leaves the index, or the next commit would bring back what was just undone.
   */
  async restoreSnapshots(
    folder: string,
    steps: readonly RestoreStep[],
    threadId: string,
    options: {
      readonly unstage?: boolean;
      /** Told what changes and where the state before it is kept, before the first file does. */
      readonly keeping?: (kept: Snapshot, planned: RestoreResult) => void;
    } = {},
  ): Promise<RestoreResult & { readonly kept: Snapshot | null }> {
    const { git, paths } = await this.#context(folder);
    await this.#snapshotRefs(paths.root);
    return this.#exclusive(paths.root, 'restore', null, async () => {
      this.#refuseIfHeld(paths.root);
      const result = await restoreSteps(
        git,
        paths,
        steps,
        threadId,
        this.#tempDir,
        async (files) => {
          await this.#trash(paths.root, files);
        },
        options.keeping,
      );
      if (options.unstage === true && result.kept !== null) {
        const changed = new Set([...result.restored, ...result.removed]);
        const staged = (
          await git.nulFields(
            paths.root,
            ['diff', '--cached', '--name-only', '--no-renames', '--diff-filter=u', '-z'],
            { noOptionalLocks: true },
          )
        ).filter((path) => changed.has(path));
        if (staged.length > 0) {
          const born = await git.ok(paths.root, ['rev-parse', '--verify', '--quiet', 'HEAD']);
          await unstagePaths(git, paths.root, staged, !born);
        }
      }
      return result;
    });
  }

  /** What `restoreSnapshots` would put back now for the same steps, without doing it. */
  async previewRestore(folder: string, steps: readonly RestoreStep[]): Promise<RestoreResult> {
    const { git, paths } = await this.#context(folder);
    await this.#snapshotRefs(paths.root);
    return planRestore(git, paths, steps, this.#tempDir);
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

  /**
   * What a folder shows: the branch checked out there (null when detached) and
   * its commit, as they are on disk now. Null before the first commit. One
   * call of git, nothing cached: the person moves it outside the app.
   */
  async folderHead(folder: string): Promise<FolderHead | null> {
    const git = await this.git();
    const found = await git.run({
      cwd: folder,
      args: ['rev-parse', 'HEAD', '--symbolic-full-name', 'HEAD'],
      okCodes: [0, 128],
      noOptionalLocks: true,
    });
    if (found.code !== 0) return null;
    const [head = '', ref = ''] = found.stdout.toString('utf8').split(/\r?\n/);
    if (!/^[0-9a-f]{40,64}$/.test(head)) return null;
    return {
      head,
      branch: ref.startsWith('refs/heads/') ? ref.slice('refs/heads/'.length) : null,
    };
  }

  /**
   * The ref a new worktree starts from. What the caller named (a branch of
   * the remote is fetched first); else the base the project's settings name
   * (the remote's copy when it has one, fetched first); else what the project
   * folder shows: the branch checked out there at its local commit, or that
   * commit when the folder is detached, with no fetch on the way. Offline,
   * what is local is used. Throws when the base does not exist.
   */
  async #resolveBase(
    git: GitRunner,
    mainRoot: string,
    info: RepoInfo,
    baseRef: string | null,
    fetch: boolean,
    signal: AbortSignal,
    onFetch?: () => void,
    shown: FolderHead | null = null,
  ): Promise<{ base: string; head: string; fetched: boolean }> {
    const project = this.#options.projects()?.forFolder(mainRoot) ?? null;
    const remote = info.primaryRemote;
    let base = baseRef;
    let fetched = false;
    if (base === null && (project?.baseBranch ?? null) === null) {
      // Nothing was chosen: the copy starts from what the folder shows (`shown` when the
      // caller read it a moment ago: git is not asked twice).
      const here = shown ?? (await this.folderHead(info.root ?? mainRoot));
      if (here === null) {
        throw new RpcError('git.no_commit', 'The folder has no commit to start from');
      }
      return { base: here.branch ?? here.head, head: here.head, fetched: false };
    }
    if (base === null) {
      const branch = project?.baseBranch ?? info.defaultBranch;
      if (remote !== null && branch !== null) {
        if (fetch) {
          try {
            onFetch?.();
            await fetchRemote(git, mainRoot, remote, {
              signal,
              refspec: `+refs/heads/${branch}:refs/remotes/${remote}/${branch}`,
            });
            fetched = true;
          } catch (error) {
            if (signal.aborted) throw error;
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
    } else if (remote !== null) {
      if (!base.startsWith(`${remote}/`)) {
        // A branch picked by its name that only the remote has: the remote's, fetched below.
        const has = await existingRefs(git, mainRoot, [
          `refs/heads/${base}`,
          `refs/remotes/${remote}/${base}`,
        ]);
        if (!has.has(`refs/heads/${base}`) && has.has(`refs/remotes/${remote}/${base}`)) {
          base = `${remote}/${base}`;
        }
      }
      if (fetch && base.startsWith(`${remote}/`)) {
        const branch = base.slice(remote.length + 1);
        try {
          onFetch?.();
          await fetchRemote(git, mainRoot, remote, {
            signal,
            refspec: `+refs/heads/${branch}:refs/remotes/${base}`,
          });
          fetched = true;
        } catch (error) {
          // Offline: the local copy of the remote branch is used.
          if (signal.aborted) throw error;
        }
      }
    }
    const found = await git.run({
      cwd: mainRoot,
      args: ['rev-parse', '--verify', '--quiet', '--end-of-options', `${base}^{commit}`],
      okCodes: [0, 1, 128],
    });
    const head = found.stdout.toString('utf8').trim();
    if (found.code !== 0 || head === '') {
      throw new RpcError('git.branch_not_found', 'The base branch does not exist', { ref: base });
    }
    return { base, head, fetched };
  }

  /** A free branch name for a new worktree, from free text and the branch prefix. */
  async #newBranchName(
    git: GitRunner,
    mainRoot: string,
    text: string,
    remote: string | null,
  ): Promise<string> {
    const slug = slugify(text) || 'work';
    const prefix = this.#options.settings.branchPrefix().trim();
    const wanted = await checkBranchName(git, mainRoot, `${prefix}${slug}`);
    return freeBranchName(git, mainRoot, wanted, remote);
  }

  async #mainRootOf(folder: string): Promise<{ info: RepoInfo; mainRoot: string }> {
    const info = await this.inspect(folder);
    if (!info.isRepository || info.root === null) {
      throw new RpcError('git.not_repository', 'This folder is not inside a git repository', {
        folder,
      });
    }
    return { info, mainRoot: info.mainRoot ?? info.root };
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
    const { info, mainRoot } = await this.#mainRootOf(params.folder);
    const operationId = params.operationId ?? randomUUID();
    const project =
      this.#options.projects()?.forFolder(mainRoot) ??
      this.#options.projects()?.forFolder(params.folder) ??
      null;
    const remote = info.primaryRemote;

    return this.#exclusive(mainRoot, 'worktree', operationId, async (signal) => {
      const { base, head, fetched } = await this.#resolveBase(
        git,
        mainRoot,
        info,
        params.baseRef,
        params.fetch,
        signal,
      );
      const branch = await this.#newBranchName(git, mainRoot, params.slug, remote);
      const path = worktreePath(this.#options.dataDir, mainRoot, branch);
      const adding = performance.now();
      await git.run({
        cwd: mainRoot,
        // Quiet: a failure then says why, not what git was about to do.
        // At the commit, not the name: a tag of the same name never takes its place.
        args: ['worktree', 'add', '--quiet', '--no-track', '-b', branch, '--', path, head],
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
      const copied = await this.#copyIgnored(
        git,
        info.root ?? mainRoot,
        path,
        project?.copyFiles ?? [],
      );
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

  /**
   * The commit a new worktree of this repository would start from now: the
   * base as `createSpare` reads it (`baseRef`, else the project's base, else
   * the branch and commit the project folder shows); only a base on the remote
   * is fetched first (offline, what is local is used). Several worktrees cut at
   * the returned `head` start from one commit.
   */
  async resolveBase(
    folder: string,
    baseRef: string | null,
  ): Promise<{ readonly base: string; readonly head: string }> {
    const git = await this.git();
    const { info, mainRoot } = await this.#mainRootOf(folder);
    const { base, head } = await this.#exclusive(mainRoot, 'base', null, (signal) =>
      this.#resolveBase(git, mainRoot, info, baseRef, true, signal),
    );
    return { base, head };
  }

  // ---------------------------------------------------- spare worktrees

  /**
   * A worktree made ahead of a thread: its base read (the folder's own branch
   * and commit unless another was chosen; only a base on the remote is fetched),
   * then a detached worktree at it, checked out, and the files git ignores that
   * the project needs copied in (its patterns, else its environment files). The
   * setup script is not run (it is the person's command, run for a thread).
   * Nothing here holds the quit prompt, and the repository is held only while
   * git writes to it: the checkout, the long part, holds only the new folder.
   * Recorded before it is made, so a crash leaves something `leftoverSpares`
   * finds; on a failure the caller discards it (`onPath` gave it the folder).
   */
  async createSpare(params: {
    readonly folder: string;
    readonly baseRef: string | null;
    readonly signal: AbortSignal;
    readonly onPath?: (path: string) => void;
    readonly onStep?: (step: 'fetch' | 'worktree' | 'files') => void;
    /** What the folder shows, when the caller read it a moment ago. */
    readonly head?: FolderHead | null;
  }): Promise<SpareWorktree> {
    const git = await this.git();
    const { info, mainRoot } = await this.#mainRootOf(params.folder);
    const project = this.#options.projects()?.forFolder(mainRoot) ?? null;
    const remote = info.primaryRemote;
    const started = performance.now();
    // Asked of the folder and the repository alone, so they are read while the worktree
    // is made and its files are written, not after: the names of the ignored files to
    // bring, and whether the branch prefix makes valid names that nothing blocks.
    const fromRoot = info.root ?? mainRoot;
    const patterns = project?.copyFiles ?? [];
    const listed = patterns.some((pattern) => pattern.trim() !== '')
      ? null
      : listEnvironmentFiles(git, fromRoot);
    listed?.catch(() => undefined);
    const prefixed = (async () => {
      const wanted = this.#options.settings.branchPrefix().trim();
      try {
        await this.#newBranchName(git, mainRoot, SPARE_LEAF, remote);
        return wanted;
      } catch {
        return null;
      }
    })();
    const made = await this.#exclusive(
      mainRoot,
      'spare worktree',
      null,
      async (signal) => {
        const { base, head, fetched } = await this.#resolveBase(
          git,
          mainRoot,
          info,
          params.baseRef,
          true,
          signal,
          () => params.onStep?.('fetch'),
          params.head ?? null,
        );
        const fetchMs = Math.round(performance.now() - started);
        params.onStep?.('worktree');
        // Named after the project: what a terminal or a tool shows of the folder is its name.
        const path = worktreePath(this.#options.dataDir, mainRoot, basename(mainRoot));
        this.#store.add({
          path,
          repoRoot: mainRoot,
          branch: SPARE_BRANCH,
          baseRef: base,
          threadId: null,
          createdAt: Date.now(),
        });
        params.onPath?.(path);
        const adding = performance.now();
        await git.run({
          cwd: mainRoot,
          args: ['worktree', 'add', '--quiet', '--detach', '--no-checkout', '--', path, head],
          signal,
          timeoutMs: 2 * 60_000,
        });
        const addMs = Math.round(performance.now() - adding);
        return { base, head, fetched, path, fetchMs, addMs };
      },
      { quiet: true, signal: params.signal },
    );
    const checking = performance.now();
    let checkoutMs = 0;
    // While the files are written, what the claim would otherwise ask git with a thread
    // waiting: the base's full ref name (one look then tells whether it moved), and what
    // the folder is, as a thread's session will ask the moment it opens there. None of
    // them reads a file of the worktree.
    const [, baseFull, prefix, facts, paths] = await Promise.all([
      this.#exclusive(
        made.path,
        'spare checkout',
        null,
        (signal) =>
          git.run({
            cwd: made.path,
            // Files written by several processes at once: on Windows the checkout is the
            // long part. Half the cores: it runs while the person types, who keeps the
            // other half.
            args: ['-c', `checkout.workers=${CHECKOUT_WORKERS}`, 'checkout', '--force', '--quiet'],
            signal,
            timeoutMs: 15 * 60_000,
          }),
        { quiet: true, signal: params.signal },
      ).then(() => {
        checkoutMs = Math.round(performance.now() - checking);
      }),
      git
        .run({
          cwd: mainRoot,
          args: ['rev-parse', '--symbolic-full-name', made.base],
          okCodes: [0, 128],
        })
        .then((result) => {
          const name = result.stdout.toString('utf8').trim();
          return /^refs\/(heads|remotes)\//.test(name) ? name : null;
        }),
      prefixed,
      this.inspect(made.path, true),
      this.#paths(made.path, true),
    ]);
    // Copied once the checkout is over: a file it wrote is never written over.
    const copying = performance.now();
    const copied = await this.#copyIgnored(git, fromRoot, made.path, patterns, listed);
    if (copied.length > 0) params.onStep?.('files');
    const copyMs = Math.round(performance.now() - copying);
    if (params.signal.aborted) throw new RpcError('git.cancelled', 'Stopped');
    this.#log.info('spare worktree ready', {
      fetchMs: made.fetchMs,
      addMs: made.addMs,
      checkoutMs,
      copyMs,
      readyMs: Math.round(performance.now() - started),
      copied: copied.length,
      fetched: made.fetched,
    });
    return {
      path: made.path,
      mainRoot,
      baseRef: made.base,
      baseFull,
      head: made.head,
      remote,
      prefix,
      info: facts,
      paths,
      fetched: made.fetched,
      copied,
    };
  }

  /**
   * The files a new copy takes from the folder that git ignores: the ones the
   * project's patterns name, else (the default) its environment files.
   */
  #copyIgnored(
    git: GitRunner,
    fromRoot: string,
    toRoot: string,
    patterns: readonly string[],
    listed: Promise<string[]> | null = null,
  ): Promise<string[]> {
    return patterns.some((pattern) => pattern.trim() !== '')
      ? copyConfiguredFiles(git, fromRoot, toRoot, patterns)
      : copyEnvironmentFiles(git, fromRoot, toRoot, listed ?? undefined);
  }

  /**
   * What a project folder shows now, read in one call of git: its commit and
   * branch (what a new copy starts from) and the paths that differ from the
   * commit (the work a new copy brings along). Null outside a repository.
   * Only reads the folder.
   */
  async folderChanges(
    folder: string,
    signal?: AbortSignal,
  ): Promise<(FolderChanges & { readonly root: string }) | null> {
    const git = await this.git();
    // A status names its paths from the repository's top wherever in it git is asked, so
    // the one call does not wait to learn where the top is (known already, most times).
    const top = this.#paths(folder).catch(() => null);
    const read = readFolder(git, folder, signal);
    read.catch(() => undefined);
    const paths = await top;
    if (paths === null) {
      // Not a repository: the read ends by itself, and nothing of it is left running.
      await read.catch(() => undefined);
      return null;
    }
    return { root: paths.root, ...(await read) };
  }

  /**
   * Brings the folder's uncommitted work into a worktree cut at `head` (see
   * `bringPaths`). Nothing when the folder was at another commit: its files
   * would overwrite that commit's. Only reads the folder. `changes`: what
   * `folderChanges` read a moment ago, so git is not asked twice. `onStart`
   * is called once when there is work to bring, before the first file moves.
   */
  async bringChanges(
    folder: string,
    worktree: string,
    head: string,
    signal?: AbortSignal,
    onStart?: () => void,
    changes?: (FolderChanges & { readonly root: string }) | null,
  ): Promise<BroughtChanges> {
    const none: BroughtChanges = { copied: 0, removed: 0, left: 0 };
    const started = performance.now();
    const read = changes ?? (await this.folderChanges(folder, signal));
    if (read === null || read.head !== head || read.paths.length === 0) return none;
    onStart?.();
    const { files, ...brought } = await bringPaths(read.root, worktree, read.paths, signal).finally(
      () =>
        // The worktree's files moved: its status is read anew by the next one who asks.
        this.#statusReads.clear(),
    );
    this.#store.setBrought(worktree, { root: read.root, files });
    this.#log.info('uncommitted work brought', {
      ...brought,
      ms: Math.round(performance.now() - started),
    });
    return brought;
  }

  /**
   * Whether every uncommitted change in a thread's copy is work that came with it from the project
   * folder, as it came, and the folder still has it (`brought.ts`). False when nobody knows.
   */
  async hasOnlyBrought(status: GitStatus): Promise<boolean> {
    if (status.files.length === 0) return false;
    const brought = this.#store.brought(status.root);
    if (brought === null) return false;
    return onlyBrought(await this.git(), status, brought).catch(() => false);
  }

  /** The spare's record, when no thread has it yet and its folder is there. */
  #takeable(spare: SpareWorktree): WorktreeRecord {
    const record = this.#store.find(spare.path);
    if (
      record === null ||
      record.threadId !== null ||
      record.branch !== SPARE_BRANCH ||
      !existsSync(spare.path)
    ) {
      throw new RpcError('git.failed', 'The prepared worktree is gone', { path: spare.path });
    }
    return record;
  }

  /**
   * Gives a spare a branch of its own: made while one look checks the name and
   * the base, then mended in the rare cases (the name was taken, the remote has
   * it, or the base moved since the spare was made). Runs under the main
   * repository's lock.
   */
  async #branchSpare(
    git: GitRunner,
    spare: SpareWorktree,
    text: string,
    signal: AbortSignal,
  ): Promise<{ branch: string; head: string; moved: boolean }> {
    const run = (cwd: string, args: string[]) =>
      git.run({ cwd, args, signal, timeoutMs: 10 * 60_000 });
    const prefix = this.#options.settings.branchPrefix().trim();
    const name = `${prefix}${branchSlug(text)}`;
    const fullCheck = (): Promise<string> =>
      this.#newBranchName(git, spare.mainRoot, branchSlug(text), spare.remote);
    if (prefix !== spare.prefix) {
      // The prefix changed since the spare was made: the name is checked in full.
      const branch = await fullCheck();
      const head = await this.#headOf(git, spare.mainRoot, spare.baseRef);
      if (head === '') throw baseMissing(spare.baseRef);
      const moved = head !== spare.head;
      await run(spare.path, [
        'switch',
        '--quiet',
        '--no-track',
        '-c',
        branch,
        ...(moved ? ['--end-of-options', head] : []),
      ]);
      return { branch, head, moved };
    }
    const [made, looked] = await Promise.allSettled([
      run(spare.path, ['switch', '--quiet', '--no-track', '-c', name]),
      git.text(spare.mainRoot, [
        'for-each-ref',
        '--format=%(refname)%00%(objectname)',
        ...nameRefPatterns(name, spare.remote),
        ...(spare.baseFull === null ? [] : [spare.baseFull]),
      ]),
    ]);
    if (signal.aborted) throw new RpcError('git.cancelled', 'Stopped');
    if (looked.status === 'rejected') throw looked.reason;
    const refs = looked.value
      .split(/\r?\n/)
      .filter((line) => line !== '')
      .map((line) => line.split('\0') as [string, string]);
    const head =
      spare.baseFull === null
        ? await this.#headOf(git, spare.mainRoot, spare.baseRef)
        : (refs.find(([ref]) => ref === spare.baseFull)?.[1] ?? '');
    if (head === '') throw baseMissing(spare.baseRef);
    const moved = head !== spare.head;
    // The local branch just made is the one ref the look may have seen of ours.
    const others = refs
      .map(([ref]) => ref)
      .filter((ref) => made.status === 'rejected' || ref !== `refs/heads/${name}`);
    const free = freeNameAmong(name, others, spare.remote);
    if (made.status === 'rejected') {
      // Taken here, or blocked by a branch under it: a free name, checked in full when needed.
      const branch = free === name ? await fullCheck() : free;
      await run(spare.path, [
        'switch',
        '--quiet',
        '--no-track',
        '-c',
        branch,
        ...(moved ? ['--end-of-options', head] : []),
      ]);
      return { branch, head, moved };
    }
    let branch = name;
    if (free !== name) {
      // The remote has a branch of that name: ours takes the next free one.
      await run(spare.path, ['branch', '--move', name, free]);
      branch = free;
    }
    // The base moved since the spare was made: the branch moves with it, files too.
    if (moved) await run(spare.path, ['reset', '--quiet', '--keep', head]);
    return { branch, head, moved };
  }

  /** What the folder is was read when the spare was made: a session opening there reads it now. */
  #seed(spare: SpareWorktree): void {
    const now = Date.now();
    const key = spare.path.toLowerCase();
    this.#pathsCache.set(key, { at: now, paths: spare.paths });
    this.#inspectCache.set(key, { at: now, info: Promise.resolve(spare.info) });
  }

  #claimed(
    spare: SpareWorktree,
    record: WorktreeRecord,
    operationId: string,
    threadId: string,
    branch: string,
    head: string,
    setup: CreateWorktreeResult['setup'],
  ): CreateWorktreeResult {
    return {
      operationId,
      worktree: {
        path: spare.path,
        branch,
        head,
        main: false,
        locked: false,
        prunable: false,
        managed: true,
        threadId,
        baseRef: record.baseRef,
        createdAt: record.createdAt,
      },
      branch,
      baseRef: spare.baseRef,
      fetched: spare.fetched,
      copied: [...spare.copied],
      setup,
    };
  }

  /**
   * A thread takes a spare: its branch is made (named from the first message)
   * and the project's setup script starts there. The worktree is the thread's
   * once this returns.
   */
  async claimSpare(params: {
    readonly spare: SpareWorktree;
    readonly operationId: string | null;
    readonly text: string;
    readonly threadId: string;
  }): Promise<CreateWorktreeResult> {
    const git = await this.git();
    const { spare } = params;
    const record = this.#takeable(spare);
    const project = this.#options.projects()?.forFolder(spare.mainRoot) ?? null;
    const operationId = params.operationId ?? randomUUID();
    return this.#exclusive(spare.mainRoot, 'worktree', operationId, async (signal) => {
      const claiming = performance.now();
      const { branch, head, moved } = await this.#branchSpare(git, spare, params.text, signal);
      this.#store.add({ ...record, branch, threadId: params.threadId });
      this.#seed(spare);
      const setup = project?.setupScript?.trim()
        ? this.#runSetup(project.setupScript, spare.path, spare.mainRoot)
        : 'none';
      this.#log.info('spare worktree taken', {
        ms: Math.round(performance.now() - claiming),
        moved,
        setup,
      });
      return this.#claimed(spare, record, operationId, params.threadId, branch, head, setup);
    });
  }

  /**
   * A thread takes a spare at once, without git: the worktree is the thread's
   * under the name its first message gives, so its tool can start there now;
   * `branchSpare` then makes that branch. Null when the name cannot be known
   * without git (the branch prefix changed since the spare was made).
   */
  takeSpare(params: {
    readonly spare: SpareWorktree;
    readonly operationId: string | null;
    readonly text: string;
    readonly threadId: string;
  }): CreateWorktreeResult | null {
    const { spare } = params;
    const record = this.#takeable(spare);
    const prefix = this.#options.settings.branchPrefix().trim();
    if (prefix !== spare.prefix) return null;
    const branch = `${prefix}${branchSlug(params.text)}`;
    this.#store.add({ ...record, branch, threadId: params.threadId });
    this.#seed(spare);
    this.#log.info('spare worktree taken', { ms: 0, early: true, setup: 'none' });
    const operationId = params.operationId ?? randomUUID();
    return this.#claimed(spare, record, operationId, params.threadId, branch, spare.head, 'none');
  }

  /**
   * Makes the branch of a spare `takeSpare` gave a thread (one round of git,
   * done before a tool started there could commit). Returns the branch's name,
   * which differs from the one given when that one was taken meanwhile.
   */
  async branchSpare(params: {
    readonly spare: SpareWorktree;
    readonly operationId: string | null;
    readonly text: string;
    readonly threadId: string;
  }): Promise<string> {
    const { spare } = params;
    const key = spare.path.toLowerCase();
    const made = Promise.withResolvers<void>();
    // Noted before anything is waited for: the window may ask what comes next there right away.
    this.#branching.set(key, made.promise);
    try {
      return await this.#makeSpareBranch(params);
    } finally {
      if (this.#branching.get(key) === made.promise) this.#branching.delete(key);
      made.resolve();
    }
  }

  async #makeSpareBranch(params: {
    readonly spare: SpareWorktree;
    readonly operationId: string | null;
    readonly text: string;
    readonly threadId: string;
  }): Promise<string> {
    const git = await this.git();
    const { spare } = params;
    const operationId = params.operationId ?? randomUUID();
    return this.#exclusive(spare.mainRoot, 'worktree', operationId, async (signal) => {
      const started = performance.now();
      const record = this.#store.find(spare.path);
      if (record === null || record.threadId !== params.threadId || !existsSync(spare.path)) {
        throw new RpcError('git.failed', 'The worktree is gone', { path: spare.path });
      }
      const { branch, moved } = await this.#branchSpare(git, spare, params.text, signal);
      const now = this.#store.find(spare.path) ?? record;
      this.#store.add({ ...now, branch });
      this.#log.info('spare worktree branched', {
        ms: Math.round(performance.now() - started),
        moved,
        renamed: branch !== record.branch,
      });
      return branch;
    });
  }

  /**
   * Fetches a spare's base again (it waited a while), quietly. Its files stay
   * as they are: a base that moved is brought along when a thread takes it.
   */
  async refreshSpare(spare: SpareWorktree, signal: AbortSignal): Promise<void> {
    const remote = spare.remote;
    const full = spare.baseFull;
    if (remote === null || full === null || !full.startsWith(`refs/remotes/${remote}/`)) return;
    const git = await this.git();
    const branch = full.slice(`refs/remotes/${remote}/`.length);
    await this.#exclusive(
      spare.mainRoot,
      'refresh spare worktree',
      null,
      (inner) =>
        fetchRemote(git, spare.mainRoot, remote, {
          signal: inner,
          refspec: `+refs/heads/${branch}:${full}`,
        }),
      { quiet: true, signal },
    );
  }

  async #headOf(git: GitRunner, root: string, ref: string): Promise<string> {
    const found = await git.run({
      cwd: root,
      args: ['rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`],
      okCodes: [0, 1, 128],
    });
    return found.code === 0 ? found.stdout.toString('utf8').trim() : '';
  }

  /**
   * Renames the branch of a thread's worktree to a name that arrived later
   * (the one a model wrote). Kept as it is once it has an upstream or is on
   * the remote (its name is known elsewhere then), or once it is no longer
   * checked out there. Quiet: the app's own tidying. Resolves with the name.
   */
  async renameWorktreeBranch(path: string, from: string, text: string): Promise<string> {
    const git = await this.git();
    const record = this.#store.find(path);
    if (record === null || record.branch !== from || !existsSync(path)) return from;
    const remote = (await this.inspect(record.repoRoot)).primaryRemote;
    // The worktree's own lock as well, the one a commit, push or ship there takes: the
    // person's action never meets a rename halfway, and one still on its way steps aside.
    const root = (await this.#paths(path)).root;
    const inWorktree = <T>(work: (signal: AbortSignal) => Promise<T>): Promise<T> =>
      this.#exclusive(root, 'rename', null, work, { quiet: true });
    return this.#exclusive(
      record.repoRoot,
      'rename',
      null,
      () =>
        inWorktree(async (signal) => {
          if ((await currentBranch(git, path)) !== from) return from;
          if ((await configValue(git, path, `branch.${from}.remote`)) !== null) return from;
          if (
            remote !== null &&
            (await existingRefs(git, record.repoRoot, [`refs/remotes/${remote}/${from}`])).size > 0
          ) {
            return from;
          }
          const slug = slugify(text) || SPARE_LEAF;
          const prefix = this.#options.settings.branchPrefix().trim();
          const wanted = await checkBranchName(git, record.repoRoot, `${prefix}${slug}`);
          // Already this name, or the same name with a number a taken one made it add.
          const numbered =
            from.startsWith(`${wanted}-`) && /^\d+$/.test(from.slice(wanted.length + 1));
          if (from === wanted || numbered) return from;
          const to = await freeBranchName(git, record.repoRoot, wanted, remote);
          if (signal.aborted) return from;
          await git.run({ cwd: path, args: ['branch', '--move', from, to] });
          const now = this.#store.find(path);
          if (now !== null) this.#store.add({ ...now, branch: to });
          return to;
        }),
      { quiet: true },
    );
  }

  /**
   * Removes a spare worktree no thread took. Kept (and logged) when it holds
   * anything a person could lose: commits no branch or remote has, or a file
   * changed or added that the app did not copy there. The folder is moved
   * aside first and deleted after, so the repository is held only a moment.
   */
  async discardSpare(path: string, copied: readonly string[] = []): Promise<boolean> {
    const git = await this.git();
    const record = this.#store.find(path);
    if (record !== null && (record.threadId !== null || record.branch !== SPARE_BRANCH)) {
      return false;
    }
    const exists = existsSync(path);
    const mainRoot = record?.repoRoot ?? (exists ? await mainRootOf(git, path) : null);
    if (mainRoot === null) {
      this.#store.remove(path);
      return true;
    }
    // A checkout that never finished was never anyone's to work in.
    if (exists && checkedOut(path)) {
      const risk = await worktreeRisk(git, path, null, new Set(copied)).catch(() => null);
      if (risk === null || risk.uncommitted > 0 || risk.unpushed > 0) {
        this.#log.warn('a spare worktree was kept: it holds changes', { path, risk });
        return false;
      }
    }
    return this.#exclusive(
      mainRoot,
      'remove spare worktree',
      null,
      async () => {
        const aside = exists ? this.#setAside(path) : null;
        if (exists && aside === null) {
          await git.run({
            cwd: mainRoot,
            args: ['worktree', 'remove', '--force', '--', path],
            okCodes: [0, 128],
            timeoutMs: 120_000,
          });
          if (existsSync(path)) await rm(path, { recursive: true, force: true, maxRetries: 3 });
        } else {
          // The folder is gone (or moved aside): this only makes git forget it.
          await git.run({
            cwd: mainRoot,
            args: ['worktree', 'remove', '--force', '--', path],
            okCodes: [0, 128],
          });
        }
        this.#store.remove(path);
        if (aside !== null) this.#dropAside(aside);
        return true;
      },
      { quiet: true },
    );
  }

  /** Moves a folder out of the worktrees' way, at once; null when it cannot be moved now. */
  #setAside(path: string): string | null {
    const aside = join(this.#leavingDir, `${basename(path)}-${randomUUID().slice(0, 8)}`);
    try {
      mkdirSync(this.#leavingDir, { recursive: true });
      renameSync(path, aside);
      return aside;
    } catch {
      return null;
    }
  }

  get #leavingDir(): string {
    return join(this.#options.dataDir, 'worktrees', '.leaving');
  }

  #dropAside(aside: string): void {
    void rm(aside, { recursive: true, force: true, maxRetries: 3 }).catch((error: unknown) => {
      this.#log.info('a set-aside worktree folder stays until the next start', {
        error: error instanceof Error ? error.message : String(error),
      });
    });
  }

  /**
   * On the way out: spare worktrees that are ready are moved aside at once,
   * with no git run; the next start makes git forget them and deletes them.
   */
  setAsideSpares(paths: readonly string[]): void {
    for (const path of paths) {
      const record = this.#store.find(path);
      if (record === null || record.threadId !== null || record.branch !== SPARE_BRANCH) continue;
      if (existsSync(path)) this.#setAside(path);
    }
  }

  /**
   * The spare worktrees an earlier run left (it crashed, or it quit with one
   * ready), after deleting what was set aside then. `except`: the folders this
   * run is making (lowercase).
   */
  leftoverSpares(except: ReadonlySet<string>): string[] {
    if (existsSync(this.#leavingDir)) {
      for (const entry of readdirSync(this.#leavingDir)) {
        this.#dropAside(join(this.#leavingDir, entry));
      }
    }
    return this.#store
      .all()
      .filter(
        (record) =>
          record.threadId === null &&
          record.branch === SPARE_BRANCH &&
          !except.has(record.path.toLowerCase()),
      )
      .map((record) => record.path);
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

  /**
   * Applies the cleanup policy to a thread's worktree (merged pull request or archived thread).
   * `broughtGoes`: uncommitted work it was given when it was made, which the project folder still
   * has as it is, keeps it no longer (a terminal's copy that was closed).
   */
  async cleanupWorktree(
    path: string,
    mergedHead: string | null,
    broughtGoes = false,
  ): Promise<CleanupResult> {
    const git = await this.git();
    const record = this.#store.find(path);
    if (record === null) return { removed: false, reason: 'notManaged', branchDeleted: false };
    if (this.#holdersOf(path).length > 0)
      return { removed: false, reason: 'unsafe', branchDeleted: false };
    return this.#exclusive(record.repoRoot, 'cleanup worktree', null, async () => {
      const onlyBrought =
        broughtGoes &&
        existsSync(path) &&
        (await this.hasOnlyBrought(await this.status(path, true)));
      return cleanupWorktree(
        git,
        this.#store,
        path,
        this.#options.settings.worktreeCleanup(),
        mergedHead,
        {
          setAside: (folder) => this.#setAside(folder),
          putBack: (aside, folder) => {
            try {
              renameSync(aside, folder);
              return true;
            } catch {
              return false;
            }
          },
          drop: (aside) => this.#dropAside(aside),
        },
        onlyBrought,
      );
    });
  }

  /**
   * Makes the worktree of a thread again after it was removed (its pull request merged, its
   * thread archived, or the folder deleted by hand), so the thread always has a folder of its own.
   *
   * Where: the path it had (a tool finds its conversation by the folder), when nothing is there;
   * otherwise a new one of the app's. A folder with anything in it is never written to: only an
   * empty one is replaced. A worktree another thread sharing the path made again meanwhile is
   * taken as it is.
   *
   * On what: the branch it was last on, here or as the remote holds it; a new branch at that
   * commit when it was on none, or when its branch is checked out somewhere else; with no branch
   * left, a new one from `newBase`, the project's base, or the remote's default branch, fetched
   * first.
   *
   * Deletes an empty folder at `path` and git's notes on the worktree that was there; and, when
   * it is stopped or fails half way, what this very call had begun to make (`undoAdd`).
   */
  async remakeWorktree(params: {
    readonly folder: string;
    readonly operationId: string | null;
    readonly path: string;
    readonly branch: string | null;
    readonly baseRef: string | null;
    readonly newBase: string | null;
    readonly text: string;
    readonly threadId: string;
    readonly onStep?: (step: 'fetch' | 'worktree') => void;
  }): Promise<RemadeWorktree> {
    const git = await this.git();
    const { info, mainRoot } = await this.#mainRootOf(params.folder);
    const project = this.#options.projects()?.forFolder(mainRoot) ?? null;
    const remote = info.primaryRemote;
    return this.#exclusive(mainRoot, 'worktree', params.operationId, async (signal) => {
      const listed = await listWorktrees(git, mainRoot, this.#store);
      const there = listed.find((item) => samePath(item.path, params.path));
      if (there !== undefined && isWorktree(params.path)) {
        return {
          path: there.path,
          branch: there.branch,
          baseRef: there.baseRef ?? params.baseRef,
          own: true,
          made: false,
          setup: 'none',
        };
      }
      // What git still notes of the one that was there says where it stood last.
      let last = there?.branch ?? params.branch;
      if (there !== undefined && there.branch === null && there.head !== null) {
        const tip = last === null ? '' : await this.#headOf(git, mainRoot, `refs/heads/${last}`);
        if (tip !== there.head) {
          // On a commit of no branch, which nothing else may hold: a branch keeps it, made before
          // git forgets where it was.
          last = await this.#newBranchName(git, mainRoot, params.text, remote);
          await git.run({ cwd: mainRoot, args: ['branch', '--no-track', '--', last, there.head] });
        }
      }
      const path = await this.#emptyPlace(git, mainRoot, params.path, there !== undefined);
      const add = async (args: readonly string[]): Promise<void> => {
        try {
          await git.run({
            cwd: mainRoot,
            args: [
              '-c',
              `checkout.workers=${CHECKOUT_WORKERS}`,
              'worktree',
              'add',
              '--quiet',
              ...args,
            ],
            signal,
            timeoutMs: 10 * 60_000,
          });
        } catch (error) {
          await this.#undoAdd(git, mainRoot, path);
          throw error;
        }
      };
      const refs =
        last === null
          ? new Set<string>()
          : await existingRefs(git, mainRoot, [
              `refs/heads/${last}`,
              ...(remote === null ? [] : [`refs/remotes/${remote}/${last}`]),
            ]);
      let branch: string;
      let baseRef = params.baseRef;
      let own = true;
      if (last !== null && refs.has(`refs/heads/${last}`)) {
        // The worktree that was at the path is forgotten by now, unless its place was not free.
        const elsewhere = listed.some((item) => item.branch === last && !samePath(item.path, path));
        params.onStep?.('worktree');
        branch = elsewhere ? await freeBranchName(git, mainRoot, last, remote) : last;
        if (elsewhere) {
          await add(['--no-track', '-b', branch, '--', path, `refs/heads/${last}`]);
        } else await add(['--', path, branch]);
      } else if (last !== null && remote !== null && refs.size > 0) {
        params.onStep?.('worktree');
        branch = last;
        await add(['--track', '-b', branch, '--', path, `${remote}/${branch}`]);
      } else {
        // The base the thread first started from, as the remote holds it: what was merged is
        // there first. It may be gone too (a branch merged since): then the project's own, the
        // remote's default branch, and at the end what the folder shows.
        const first = params.newBase;
        const bases = [
          ...(first === null || remote === null || first.startsWith(`${remote}/`)
            ? []
            : [`${remote}/${first}`]),
          ...(first === null ? [] : [first]),
          ...(project?.baseBranch == null && remote !== null && info.defaultBranch !== null
            ? [`${remote}/${info.defaultBranch}`]
            : []),
          null,
        ];
        let start: { base: string; head: string } | null = null;
        for (const [at, wanted] of bases.entries()) {
          try {
            start = await this.#resolveBase(git, mainRoot, info, wanted, true, signal, () =>
              params.onStep?.('fetch'),
            );
            break;
          } catch (error) {
            if (signal.aborted || at === bases.length - 1) throw error;
          }
        }
        if (start === null) throw baseMissing('HEAD');
        params.onStep?.('worktree');
        branch = await this.#newBranchName(git, mainRoot, params.text, remote);
        await add(['--no-track', '-b', branch, '--', path, start.head]);
        baseRef = start.base;
        own = false;
      }
      this.#store.add({
        path,
        repoRoot: mainRoot,
        branch,
        baseRef,
        threadId: params.threadId,
        createdAt: Date.now(),
      });
      this.#pathsCache.delete(path.toLowerCase());
      this.#inspectCache.delete(path.toLowerCase());
      await this.#copyIgnored(git, info.root ?? mainRoot, path, project?.copyFiles ?? []);
      const setup = project?.setupScript?.trim()
        ? this.#runSetup(project.setupScript, path, mainRoot)
        : 'none';
      this.#log.info('worktree made again', { own, samePath: samePath(path, params.path), setup });
      return { path, branch, baseRef, own, made: true, setup };
    });
  }

  /**
   * Takes back a worktree git was still making when it was stopped or failed. The place was empty
   * a moment before (`#emptyPlace`), nobody was told of it, and git writes its pointer there
   * first: a folder without one is not git's, and is left alone. No branch is deleted.
   */
  async #undoAdd(git: GitRunner, mainRoot: string, path: string): Promise<void> {
    if (!isWorktree(path)) return;
    try {
      await git.run({
        cwd: mainRoot,
        args: ['worktree', 'remove', '--force', '--', path],
        okCodes: [0, 128],
        timeoutMs: 120_000,
      });
      if (existsSync(path)) await rm(path, { recursive: true, force: true, maxRetries: 3 });
    } catch (error) {
      this.#log.warn('a worktree left half made', {
        path,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  /**
   * The path a removed worktree had, free to be used again, or a new one of the app's when it is
   * not. Deletes only an empty folder there (`rmdir`, which refuses any other) and git's notes on
   * the worktree that was.
   */
  async #emptyPlace(
    git: GitRunner,
    mainRoot: string,
    wanted: string,
    registered: boolean,
  ): Promise<string> {
    const fresh = (): string => worktreePath(this.#options.dataDir, mainRoot, basename(mainRoot));
    // Only a folder of the app's own is ever made again in place.
    const own = join(this.#options.dataDir, 'worktrees');
    if (!isInside(own, wanted) || samePath(own, wanted)) return fresh();
    if (existsSync(wanted)) {
      try {
        rmdirSync(wanted);
      } catch {
        return fresh();
      }
    }
    if (registered && !(await forgetWorktree(git, mainRoot, wanted))) return fresh();
    return wanted;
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

  /**
   * Gives up the merge, rebase, cherry-pick or revert in progress with git's own `--abort`, and
   * nothing else: this code removes no file, no branch and no ref by itself. What git does with
   * it: the branch goes back to the commit it was on when the operation began, and tracked files
   * go back to that commit's (in a rebase, every one with changes; in the others, those staged or
   * in conflict: an unstaged change elsewhere stays, or git refuses). So what goes is what no
   * commit held: the resolutions so far, any other such change, and from the folder a new file
   * that was staged but never committed. Files git does not track are never touched, nor is any
   * other branch or worktree.
   *
   * The folder as it stood is written first as a snapshot of the thread (the kind taken before
   * each of its turns); if that fails, nothing is aborted.
   */
  async abortOperation(
    folder: string,
    operation: AbortableOperation,
    threadId: string,
  ): Promise<{ snapshot: string }> {
    const { git, paths } = await this.#context(folder);
    return this.#exclusive(paths.root, 'abort', null, async () => {
      this.#refuseIfHeld(paths.root);
      const actual = readOperation(paths.gitDir);
      if (actual !== operation) {
        throw new RpcError('git.branch_changed', 'That operation is no longer in progress', {
          expected: operation,
          actual,
        });
      }
      const before = await this.snapshot(paths.root, threadId);
      await this.#snapshotRefs(paths.root);
      const command = operation === 'cherryPick' ? 'cherry-pick' : operation;
      await git.run({ cwd: paths.root, args: [command, '--abort'] });
      return { snapshot: before.id };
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
    this.#fetchTried.set(paths.commonDir.toLowerCase(), Date.now());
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
    const git = await this.git();
    const key = folder.toLowerCase();
    // A thread just made works there and git is still at its branch: read now it would be on
    // none, and all of it read again a moment later.
    const branching = this.#branching.get(key);
    if (branching !== undefined) await withinMs(branching, BRANCH_WAIT_MS);
    const now = Date.now();
    // A followed folder where only files changed since: its status says the rest, and that read
    // is the one the watcher just made. Asking again while a tool edits costs git nothing more.
    const known = this.#standing.get(key);
    if (known !== undefined && this.#tracked.has(key) && now - known.at < FACTS_TTL_MS) {
      const status = await this.status(folder);
      if (this.#standing.get(key) === known && this.#stands(known, status)) {
        const facts = await this.#facts(known, status, this.#pullRequestOf(known.info, status));
        const busy = this.isBusy(known.paths.root);
        return decide({ folder, isRepository: true, busy, facts, now });
      }
    }
    const moves = this.#moves;
    let paths: RepoPaths;
    try {
      paths = await this.#paths(folder, true);
    } catch (error) {
      if (error instanceof RpcError && error.code === 'git.not_repository') {
        return decide({ folder, isRepository: false, busy: false, facts: emptyFacts(), now });
      }
      throw error;
    }
    // The repository and its status are read side by side, and in a worktree of the app's, whose
    // base is known without asking, what its branch has beyond it as well.
    const cutFrom = this.#store.find(paths.root)?.baseRef ?? null;
    const [info, status, counted] = await Promise.all([
      this.inspect(folder, true),
      this.status(folder),
      cutFrom === null ? null : this.#beyond(git, paths.root, cutFrom),
    ]);
    // The hosting lookup runs while git counts commits.
    const lookup = this.#pullRequestOf(info, status);
    const standing = await this.#readStanding(git, folder, paths, info, status, counted);
    if (this.#moves === moves) this.#standing.set(key, standing);
    const facts = await this.#facts(standing, status, lookup);
    return decide({ folder, isRepository: true, busy: this.isBusy(paths.root), facts, now });
  }

  /** Whether facts read before still hold for this status: the same commit, branch and upstream. */
  #stands(known: StandingFacts, status: GitStatus): boolean {
    return (
      known.head === status.head &&
      known.branch === status.branch &&
      known.upstream === status.upstream &&
      known.ahead === status.ahead &&
      known.behind === status.behind &&
      known.projectBase === this.#projectBase(known.info, known.paths)
    );
  }

  #projectBase(info: RepoInfo, paths: RepoPaths): string | null {
    const project = this.#options.projects()?.forFolder(info.mainRoot ?? paths.root);
    return project?.baseBranch ?? null;
  }

  /** The branch's pull request as the hosting domain knows it; `known` false when it cannot say. */
  async #pullRequestOf(
    info: RepoInfo,
    status: GitStatus,
  ): Promise<{ readonly pullRequest: PullRequestSummary | null; readonly known: boolean }> {
    const hosting = this.#options.hosting();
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
  }

  /** What HEAD has beyond `baseRef`, and what no remote has. Null when that base cannot be read. */
  async #beyond(git: GitRunner, root: string, baseRef: string): Promise<BeyondBase | null> {
    const count = async (...range: string[]): Promise<number | null> => {
      const args = ['rev-list', '--count', ...range];
      const output = await git.run({ cwd: root, args, okCodes: [0, 128, 129] });
      return output.code === 0 ? Number(output.stdout.toString('utf8').trim()) || 0 : null;
    };
    const [aheadOfBase, unpublished] = await Promise.all([
      count(`${baseRef}..HEAD`),
      count('HEAD', '--not', '--remotes'),
    ]);
    return aheadOfBase === null || unpublished === null
      ? null
      : { baseRef, aheadOfBase, unpublished };
  }

  /** `counted`: what was read beside the status; without it the base is looked for here. */
  async #readStanding(
    git: GitRunner,
    folder: string,
    paths: RepoPaths,
    info: RepoInfo,
    status: GitStatus,
    counted: BeyondBase | null,
  ): Promise<StandingFacts> {
    const at = Date.now();
    const { head, branch } = status;
    // A branch is not compared with itself.
    const known = head === null || counted?.baseRef === branch ? null : counted;
    const baseRef =
      head === null
        ? null
        : (known?.baseRef ?? (await this.#baseRef(folder, paths, { branch, info })));
    const [aheadOfBase, unpublished] =
      known !== null
        ? [known.aheadOfBase, info.primaryRemote === null ? 0 : known.unpublished]
        : await Promise.all([
            baseRef === null || head === null
              ? Promise.resolve(null)
              : git
                  .text(paths.root, ['rev-list', '--count', `${baseRef}..HEAD`])
                  .then((text) => Number(text.trim()) || 0),
            head === null || info.primaryRemote === null
              ? Promise.resolve(0)
              : git
                  .text(paths.root, ['rev-list', '--count', 'HEAD', '--not', '--remotes'])
                  .then((text) => Number(text.trim()) || 0),
          ]);
    return {
      at,
      info,
      paths,
      head: status.head,
      branch: status.branch,
      upstream: status.upstream,
      ahead: status.ahead,
      behind: status.behind,
      projectBase: this.#projectBase(info, paths),
      baseRef,
      aheadOfBase,
      unpublished,
    };
  }

  async #facts(
    standing: StandingFacts,
    status: GitStatus,
    lookup: Promise<{ readonly pullRequest: PullRequestSummary | null; readonly known: boolean }>,
  ): Promise<ShipFacts> {
    const { info, paths, baseRef, aheadOfBase, unpublished } = standing;
    const [{ pullRequest, known }, brought] = await Promise.all([
      lookup,
      // With a commit of its own the thread has work, whatever else lies there.
      aheadOfBase === 0 ? this.hasOnlyBrought(status) : false,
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
      remote: info.primaryRemote,
      changes: status.totals,
      ...(brought ? { brought } : {}),
      conflicts: status.conflicts,
      operation: status.operation,
      baseRef,
      aheadOfBase,
      unpublished,
      repo: info.repo,
      connected: this.#options.hosting()?.isConnected() ?? false,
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
    const recorded = await this.#baseRef(folder, paths);
    const remote = info.primaryRemote;
    // A worktree cut at a commit (one of several tools on one request) has no branch to target:
    // the project's base branch, else the remote's default.
    const base =
      recorded !== null && /^[0-9a-f]{40,64}$/i.test(recorded)
        ? (this.#options.projects()?.forFolder(info.mainRoot ?? paths.root)?.baseBranch ?? null)
        : recorded;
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
    clearTimeout(this.#fetchTimer);
    this.#fetchTimer = undefined;
    this.#fetchFolders.clear();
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
