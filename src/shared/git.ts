/**
 * Git: everything between a working folder and a pushed branch. The host runs
 * the system `git` executable; the renderer reads state and asks for actions
 * through this contract and never touches a repository itself.
 *
 * Conventions:
 *  - `folder` is an absolute path to any folder inside a working tree (a
 *    project root, a subfolder, or a worktree). The host resolves its root.
 *  - File paths in results are relative to the working tree root, with `/`.
 *  - Optional values are `null`. Times are epoch milliseconds.
 *  - Errors are `RpcError`s with a `git.*` code (see {@link GitErrorCode}) and
 *    structured `data`; the interface writes the words, the host gives facts.
 *  - Long actions accept an `operationId` chosen by the caller, so progress
 *    events can be matched and the action cancelled with `git.cancel`.
 */

import type { PullRequestSummary, RepoRef } from './hosting';
import { choice, integer, text } from './setting';

// -------------------------------------------------------------------- errors

export type GitErrorCode =
  /** No `git` executable was found. `data: { searched: string[] }`. */
  | 'git.not_found'
  /** The folder is not inside a git working tree. */
  | 'git.not_repository'
  /** The folder does not exist or is not a directory. */
  | 'git.invalid_folder'
  /** A path or ref in the params is not acceptable (absolute, escapes the tree, option-like). */
  | 'git.invalid_argument'
  /** Git failed for a reason without a more specific code. `data: { stderr }`. */
  | 'git.failed'
  | 'git.cancelled'
  | 'git.timeout'
  /** Another git process holds the repository's lock (`index.lock`). */
  | 'git.locked'
  /** Another action of this app is running in the same repository. */
  | 'git.busy'
  /** The remote refused the credentials or none were available. `data: { remote, host }`. */
  | 'git.auth_failed'
  /** The remote could not be reached. */
  | 'git.network'
  /** The push was rejected (the remote has commits this branch lacks). */
  | 'git.push_rejected'
  /** Local and upstream have both moved; nothing was merged. `data: { ahead, behind }`. */
  | 'git.diverged'
  /** A branch switch would overwrite local changes. `data: { files: string[] }`. */
  | 'git.dirty'
  /** A running thread holds the folder. `data: { holders: string[] }`. */
  | 'git.folder_busy'
  /** `user.name` / `user.email` are not set. `data: { name, email }` (what is missing is null). */
  | 'git.identity_missing'
  /** A hook refused the commit. `data: { output }` (bounded). */
  | 'git.hook_failed'
  | 'git.nothing_to_commit'
  | 'git.branch_exists'
  | 'git.branch_not_found'
  /** The folder has no commit yet: there is nothing a copy of it could start from. */
  | 'git.no_commit'
  /** The branch is checked out here or in another worktree. */
  | 'git.branch_checked_out'
  /** The branch has commits that are not merged anywhere. Pass `force` to delete it anyway. */
  | 'git.branch_unmerged'
  /** The plan no longer matches the repository; nothing was changed. `data: { expected, actual }`. */
  | 'git.branch_changed'
  /** Removing would lose work. `data: { uncommitted, unpushed }`. */
  | 'git.worktree_unsafe'
  /** The diff hunk no longer matches the file. */
  | 'git.stale_hunk'
  /** Unresolved conflicts or a merge / rebase in progress. */
  | 'git.conflicts'
  | 'git.no_remote'
  /** The branch tracks no remote branch (pull needs one). */
  | 'git.no_upstream'
  /** The plan's action is never run automatically (`sync`, `nothing`). */
  | 'git.not_automatic'
  /** A commit already on the upstream cannot be amended without `force`. */
  | 'git.amend_pushed'
  | 'git.unknown_snapshot';

// --------------------------------------------------------------- repository

export interface GitRemote {
  readonly name: string;
  readonly fetchUrl: string;
  readonly pushUrl: string;
  /** The hosted repository the remote points at, when the app knows that host. */
  readonly repo: RepoRef | null;
}

/** What a folder is, from git's point of view. Cheap; cached per folder. */
export interface RepoInfo {
  readonly folder: string;
  readonly isRepository: boolean;
  /** Working tree root (`null` when not a repository). */
  readonly root: string | null;
  /** True when `folder` is below `root` (a project inside a bigger repository). */
  readonly isSubfolder: boolean;
  /** True when this working tree is a linked worktree, not the main checkout. */
  readonly isWorktree: boolean;
  /** Root of the main checkout (equals `root` for the main checkout). */
  readonly mainRoot: string | null;
  readonly defaultBranch: string | null;
  readonly remotes: readonly GitRemote[];
  /** The remote the app pushes to and opens pull requests against. */
  readonly primaryRemote: string | null;
  /** The hosted repository of the primary remote. */
  readonly repo: RepoRef | null;
}

export interface GitInstallation {
  readonly found: boolean;
  readonly path: string | null;
  readonly version: string | null;
  /** Folders and names that were tried when `found` is false. */
  readonly searched: readonly string[];
}

// ------------------------------------------------------------------- status

export type ChangeKind =
  | 'added'
  | 'modified'
  | 'deleted'
  | 'renamed'
  | 'copied'
  | 'typeChanged'
  | 'untracked'
  | 'conflicted';

export interface LineCounts {
  /** `null` when unknown: binary, too large to count, or not readable. */
  readonly added: number | null;
  readonly removed: number | null;
}

export interface FileChange {
  readonly path: string;
  /** Source path of a rename or copy. */
  readonly oldPath: string | null;
  /** The change staged in the index, `null` when nothing is staged. */
  readonly staged: ChangeKind | null;
  /** The change in the working tree not yet staged, `null` when none. */
  readonly unstaged: ChangeKind | null;
  readonly stagedLines: LineCounts | null;
  readonly unstagedLines: LineCounts | null;
  readonly binary: boolean;
}

export type GitOperation = 'merge' | 'rebase' | 'cherryPick' | 'revert' | 'bisect';
/** The ones git gives up with `--abort` (a bisect holds no work to give up). */
export type AbortableOperation = Exclude<GitOperation, 'bisect'>;

export interface ChangeTotals {
  readonly files: number;
  readonly added: number;
  readonly removed: number;
}

/** What a folder shows: the branch checked out there (null when detached) and its commit. */
export interface FolderHead {
  readonly branch: string | null;
  readonly head: string;
}

export interface GitStatus {
  readonly folder: string;
  readonly root: string;
  /** `null` when detached. */
  readonly branch: string | null;
  /** Commit id of HEAD; `null` before the first commit. */
  readonly head: string | null;
  readonly detached: boolean;
  /** No commit yet on the current branch. */
  readonly unborn: boolean;
  /** `remote/branch`, `null` when the branch tracks nothing. */
  readonly upstream: string | null;
  /** True when the upstream is configured but no longer exists on the remote. */
  readonly upstreamGone: boolean;
  readonly ahead: number;
  readonly behind: number;
  /** Changed files, at most 5,000 (`truncated` tells when more exist). */
  readonly files: readonly FileChange[];
  readonly truncated: boolean;
  /** Every listed change against HEAD: staged, unstaged and untracked together. */
  readonly totals: ChangeTotals;
  readonly conflicts: number;
  readonly operation: GitOperation | null;
  readonly stashes: number;
  /** When the read began: of two statuses of a folder, the later one is the truer. */
  readonly updatedAt: number;
}

// --------------------------------------------------------------------- diff

export type DiffScope =
  /** Working tree (including untracked files) against HEAD. */
  | { readonly kind: 'uncommitted' }
  /** Index against HEAD. */
  | { readonly kind: 'staged' }
  /** Working tree (including untracked files) against the index. */
  | { readonly kind: 'unstaged' }
  /** HEAD against its merge base with `base` (`null`: the branch's base, else the default branch). */
  | { readonly kind: 'branch'; readonly base: string | null }
  /** One commit against its first parent. */
  | { readonly kind: 'commit'; readonly ref: string }
  /** Between two refs. */
  | { readonly kind: 'range'; readonly from: string; readonly to: string }
  /** Between two snapshots; `to: null` is the working tree now. */
  | { readonly kind: 'snapshots'; readonly from: string; readonly to: string | null };

export type FileStatus = 'added' | 'modified' | 'deleted' | 'renamed' | 'copied' | 'typeChanged';

export interface DiffFile {
  readonly path: string;
  readonly oldPath: string | null;
  readonly status: FileStatus;
  readonly added: number | null;
  readonly removed: number | null;
  readonly binary: boolean;
}

export interface DiffSummary {
  readonly root: string;
  readonly scope: DiffScope;
  /** Left side as a commit or tree id (`null`: empty). */
  readonly from: string | null;
  /** Right side as a commit or tree id; `null`: the working tree or the index. */
  readonly to: string | null;
  readonly files: readonly DiffFile[];
  readonly totals: ChangeTotals;
}

export interface DiffLine {
  readonly kind: 'context' | 'add' | 'del';
  readonly oldLine: number | null;
  readonly newLine: number | null;
  readonly text: string;
  /** The line has no newline at the end of the file. */
  readonly noNewline: boolean;
}

export interface DiffHunk {
  /** The `@@ … @@` line as git wrote it; identifies the hunk for discard / stage. */
  readonly header: string;
  readonly oldStart: number;
  readonly oldLines: number;
  readonly newStart: number;
  readonly newLines: number;
  /** The enclosing function or section git found, when any. */
  readonly section: string | null;
  readonly lines: readonly DiffLine[];
}

export interface FileDiff {
  readonly path: string;
  readonly oldPath: string | null;
  readonly status: FileStatus;
  readonly binary: boolean;
  /** True when the patch is above the cap and was not loaded; ask again with `force`. */
  readonly tooLarge: boolean;
  /** Size of the patch in bytes (known even when `tooLarge`). */
  readonly bytes: number;
  readonly added: number;
  readonly removed: number;
  readonly hunks: readonly DiffHunk[];
}

export interface FileContent {
  readonly path: string;
  /** `null`: the working tree. */
  readonly ref: string | null;
  readonly exists: boolean;
  readonly binary: boolean;
  readonly tooLarge: boolean;
  readonly bytes: number;
  /** UTF-8 text; `null` when missing, binary or too large. */
  readonly text: string | null;
}

// ---------------------------------------------------------------- snapshots

/** A checkpoint of a working folder, stored as a tree under `refs/complot/`. */
export interface Snapshot {
  /** The ref that keeps it: `refs/complot/snapshots/<threadId>/<stamp>`. */
  readonly id: string;
  readonly tree: string;
  readonly threadId: string;
  readonly root: string;
  readonly at: number;
  readonly ms: number;
  /** True when some untracked files were left out (too large or too many). */
  readonly partial: boolean;
  /** Up to 50 of the files left out. */
  readonly skipped: readonly string[];
}

export interface RestoreResult {
  /** Files written back from the snapshot. */
  readonly restored: readonly string[];
  /** Files that did not exist in the snapshot and were removed (to the recycle bin when possible). */
  readonly removed: readonly string[];
}

// ----------------------------------------------------------------- branches

export interface BranchInfo {
  /** `feature/x` for local, `origin/feature/x` for remote branches. */
  readonly name: string;
  readonly kind: 'local' | 'remote';
  readonly remote: string | null;
  readonly upstream: string | null;
  readonly head: string;
  readonly current: boolean;
  /** The worktree where this branch is checked out, when it is. */
  readonly worktree: string | null;
  readonly committedAt: number;
  readonly subject: string;
}

export interface BranchList {
  readonly current: string | null;
  readonly defaultBranch: string | null;
  /** Most recent commit first. */
  readonly branches: readonly BranchInfo[];
}

// ---------------------------------------------------------------- worktrees

export interface WorktreeInfo {
  readonly path: string;
  readonly branch: string | null;
  readonly head: string | null;
  readonly main: boolean;
  readonly locked: boolean;
  readonly prunable: boolean;
  /** Created by the app under its data folder. */
  readonly managed: boolean;
  readonly threadId: string | null;
  readonly baseRef: string | null;
  readonly createdAt: number | null;
}

export interface CreateWorktreeResult {
  readonly operationId: string;
  readonly worktree: WorktreeInfo;
  readonly branch: string;
  /** What the branch was created from, e.g. `origin/main`. */
  readonly baseRef: string;
  /** True when the base was fetched first. */
  readonly fetched: boolean;
  /** Files brought over from the project folder (configured patterns). */
  readonly copied: readonly string[];
  /** `running` while the project's setup script runs in the background (see `setupFinished`). */
  readonly setup: 'none' | 'running' | 'done' | 'failed';
}

export interface RemoveWorktreeResult {
  readonly removed: boolean;
  readonly branchDeleted: boolean;
  /** Why the branch was kept, when it was. */
  readonly branchKept: 'unmerged' | 'notAsked' | 'checkedOut' | null;
}

export interface CleanupResult {
  readonly removed: boolean;
  /**
   * Why nothing was removed: the policy is off, work would be lost, it is not a managed worktree,
   * it was gone already, or something works in the folder (a terminal, a tool that is leaving).
   */
  readonly reason: 'policyOff' | 'unsafe' | 'notManaged' | 'missing' | 'inUse' | null;
  readonly branchDeleted: boolean;
  /** The branch the folder was on when it went, whatever it was made on. */
  readonly branch?: string;
}

export interface WorktreeUsage {
  readonly totalBytes: number;
  readonly worktrees: readonly { readonly path: string; readonly bytes: number }[];
}

// --------------------------------------------------------------- committing

export interface GitIdentity {
  readonly name: string | null;
  readonly email: string | null;
}

export interface CommitResult {
  readonly operationId: string;
  readonly sha: string;
  readonly subject: string;
  readonly branch: string | null;
  /** The tail of what hooks printed (bounded). */
  readonly output: string;
}

export interface CommitMessage {
  readonly subject: string;
  readonly body: string;
}

/** Identifies a hunk of a file diff for stage / unstage / discard. */
export interface HunkRef {
  readonly path: string;
  /** The hunk's `header` as returned by `git.fileDiff`. */
  readonly header: string;
}

// ------------------------------------------------------------------ syncing

export interface PushResult {
  readonly operationId: string;
  readonly remote: string;
  readonly branch: string;
  readonly upstreamSet: boolean;
  /** True when the push succeeded only with the GitHub connection's credential. */
  readonly usedHostingCredential: boolean;
  readonly output: string;
}

export interface PullResult {
  readonly operationId: string;
  readonly updated: boolean;
  readonly from: string | null;
  readonly to: string | null;
}

// ---------------------------------------------------------------- ship plan

export type ShipAction =
  | 'commit'
  | 'commitPush'
  | 'commitPushOpen'
  | 'push'
  | 'pushOpen'
  | 'open'
  | 'pull'
  | 'sync'
  | 'view'
  | 'merge'
  | 'nothing';

/** Why the plan is what it is. Machine codes; the interface words them. */
export type ShipReason =
  | 'notRepository'
  | 'busy'
  | 'conflicts'
  | 'operationInProgress'
  | 'detached'
  | 'unborn'
  | 'brought'
  | 'changesOnDefault'
  | 'changesBehindUpstream'
  | 'changesNoRemote'
  | 'changesNotHosted'
  | 'changesPullRequestOpen'
  | 'changes'
  | 'noRemote'
  | 'unpublished'
  | 'diverged'
  | 'behind'
  | 'ahead'
  | 'aheadPullRequestOpen'
  | 'readyToOpen'
  | 'readyToMerge'
  | 'checksPending'
  | 'checksFailed'
  | 'changesRequested'
  | 'notMergeable'
  | 'draft'
  | 'merged'
  | 'closed'
  | 'upToDate';

export interface ShipFacts {
  readonly root: string | null;
  readonly branch: string | null;
  readonly head: string | null;
  readonly defaultBranch: string | null;
  readonly onDefault: boolean;
  readonly upstream: string | null;
  /** The upstream is configured but gone from the remote (deleted after a merge). */
  readonly upstreamGone: boolean;
  readonly ahead: number;
  readonly behind: number;
  readonly remote: string | null;
  readonly changes: ChangeTotals;
  /**
   * A thread's copy where nothing was done yet: every change is work that came with it from the
   * project folder, which still has it, and its branch has no commit of its own. Absent: no.
   */
  readonly brought?: boolean;
  readonly conflicts: number;
  readonly operation: GitOperation | null;
  /** The ref the branch is compared with for "has work to propose", e.g. `origin/main`. */
  readonly baseRef: string | null;
  /** Commits on HEAD that the base lacks; `null` when there is no base. */
  readonly aheadOfBase: number | null;
  /** Commits on HEAD that no remote branch has. */
  readonly unpublished: number;
  /** The hosted repository, when the remote points at a known host. */
  readonly repo: RepoRef | null;
  readonly connected: boolean;
  /** The pull request for this branch (open first, else the latest), when known. */
  readonly pullRequest: PullRequestSummary | null;
  /** False when the hosting state could not be read (not connected, offline, rate limited). */
  readonly pullRequestKnown: boolean;
}

export interface ShipPlan {
  readonly folder: string;
  readonly action: ShipAction;
  readonly reason: ShipReason;
  /** Create a branch first (shipping from the default branch). */
  readonly newBranch: boolean;
  /** The action needs a GitHub connection the app does not have yet. */
  readonly needsConnection: boolean;
  readonly facts: ShipFacts;
  readonly madeAt: number;
}

export type ShipPhase =
  | 'naming'
  | 'branching'
  | 'committing'
  | 'pushing'
  | 'opening'
  | 'pulling'
  | 'merging';

export interface ShipOptions {
  /** Chosen by the caller to follow progress and to cancel. */
  readonly operationId: string | null;
  /** The thread the work belongs to: an opened pull request is linked to it and watched. */
  readonly threadId: string | null;
  /** Override the plan's `newBranch` (the person chose "Commit to <default>" or "New branch"). */
  readonly newBranch: boolean | null;
  readonly branchName: string | null;
  readonly commitMessage: CommitMessage | null;
  readonly pullRequest: {
    readonly title: string;
    readonly body: string;
  } | null;
  /** Open the pull request as a draft; `null` follows the setting. */
  readonly draft: boolean | null;
  /** Files to commit; `null` commits every change. */
  readonly paths: readonly string[] | null;
}

export interface ShipStep {
  readonly phase: ShipPhase;
  readonly state: 'done' | 'skipped' | 'failed';
  /** A branch name, a commit subject, a pull request URL… */
  readonly detail: string | null;
}

export interface ShipResult {
  readonly operationId: string;
  readonly action: ShipAction;
  readonly ok: boolean;
  readonly steps: readonly ShipStep[];
  readonly branch: string | null;
  readonly commit: { readonly sha: string; readonly subject: string } | null;
  readonly pushed: boolean;
  readonly pullRequest: PullRequestSummary | null;
  /** The failure, when `ok` is false. Steps before it stay done. */
  readonly error: {
    readonly code: string;
    readonly message: string;
    readonly data: unknown;
  } | null;
  /** What to offer now. */
  readonly next: ShipPlan;
}

export interface DraftTexts {
  readonly branchName: string | null;
  readonly commitMessage: CommitMessage | null;
  readonly pullRequest: { readonly title: string; readonly body: string } | null;
  /** `model` when written by a model, `plain` when the model-free fallback wrote it. */
  readonly source: 'model' | 'plain';
}

// ------------------------------------------------------------------- events

export interface OperationOutput {
  readonly operationId: string;
  readonly folder: string;
  readonly stream: 'stdout' | 'stderr';
  readonly text: string;
}

export interface ShipProgress {
  readonly operationId: string;
  readonly folder: string;
  readonly phase: ShipPhase;
  readonly state: 'started' | 'done' | 'failed' | 'skipped';
  readonly detail: string | null;
}

// ------------------------------------------------------------------ settings

export const WORKTREE_CLEANUP = ['whenSafe', 'never'] as const;

export const gitSettings = {
  /** Prefix for branches the app creates (`you/` → `you/fix-login`). Empty: just the name. */
  branchPrefix: text('', 64),
  /** Background fetch for folders with an open thread; 0 turns it off. */
  fetchMinutes: integer(3, { min: 0, max: 120 }),
  /** Remove a thread's worktree when its pull request merges or the thread is archived, if nothing would be lost. */
  worktreeCleanup: choice(WORKTREE_CLEANUP, 'whenSafe'),
};

// ------------------------------------------------------------------ contract

type Folder = { readonly folder: string };

export interface GitDomain {
  methods: {
    installation: { params: undefined; result: GitInstallation };
    inspect: { params: Folder; result: RepoInfo };
    status: { params: Folder; result: GitStatus };
    /** What the folder shows now: its branch and commit. Null before the first commit. */
    head: { params: Folder; result: FolderHead | null };
    /**
     * Sets the folders this peer is looking at (replaces the previous set).
     * Watched folders refresh on file changes and publish `statusChanged`.
     * `fetch`: the folder of the project on screen, whose remote is fetched
     * at the setting's period while it is named here. A peer that is not on
     * screen names none of either.
     */
    watch: {
      params: { readonly folders: readonly string[]; readonly fetch?: string | null };
      result: void;
    };

    diff: { params: Folder & { readonly scope: DiffScope }; result: DiffSummary };
    fileDiff: {
      params: Folder & {
        readonly scope: DiffScope;
        readonly path: string;
        /** Load even above the size cap. */
        readonly force: boolean;
        /** Lines of context; default 3. */
        readonly context: number | null;
        readonly ignoreWhitespace: boolean;
      };
      result: FileDiff;
    };
    fileContent: {
      params: Folder & {
        readonly ref: string | null;
        readonly path: string;
        readonly force: boolean;
      };
      result: FileContent;
    };
    /**
     * A picture as it stands at a ref (`null`: the working tree), to be drawn. `null` when it is
     * not one the window draws, is not there, or is too large.
     */
    picture: {
      params: Folder & { readonly ref: string | null; readonly path: string };
      result: { readonly dataUrl: string } | null;
    };
    /** Commits, newest first. With `onlyBranch`, only those the branch's base lacks. */
    log: {
      params: Folder & {
        readonly ref: string | null;
        readonly onlyBranch: boolean;
        readonly limit: number;
      };
      result: readonly {
        readonly sha: string;
        readonly subject: string;
        readonly author: string;
        readonly at: number;
      }[];
    };

    snapshot: { params: Folder & { readonly threadId: string }; result: Snapshot };
    pruneSnapshots: {
      params: Folder & { readonly threadIds: readonly string[] };
      result: { readonly removed: number };
    };

    branches: { params: Folder; result: BranchList };
    createBranch: {
      params: Folder & {
        readonly name: string;
        readonly from: string | null;
        readonly checkout: boolean;
      };
      result: BranchInfo;
    };
    switchBranch: { params: Folder & { readonly name: string }; result: GitStatus };
    renameBranch: { params: Folder & { readonly from: string; readonly to: string }; result: void };
    deleteBranch: {
      params: Folder & { readonly name: string; readonly force: boolean; readonly remote: boolean };
      result: void;
    };

    worktrees: { params: Folder; result: readonly WorktreeInfo[] };
    createWorktree: {
      params: Folder & {
        readonly operationId: string | null;
        /** The name part of the branch; the `git.branchPrefix` setting is put in front. */
        readonly slug: string;
        /** `null`: the remote's default branch (fetched first), else the local default. */
        readonly baseRef: string | null;
        readonly threadId: string | null;
        readonly fetch: boolean;
      };
      result: CreateWorktreeResult;
    };
    removeWorktree: {
      params: {
        readonly path: string;
        readonly force: boolean;
        readonly deleteBranch: 'ifMerged' | 'always' | 'never';
      };
      result: RemoveWorktreeResult;
    };
    pruneWorktrees: { params: Folder; result: { readonly pruned: number } };
    worktreeUsage: { params: Folder; result: WorktreeUsage };

    identity: { params: Folder; result: GitIdentity };
    setIdentity: {
      params: Folder & {
        readonly name: string;
        readonly email: string;
        /** `global` writes the person's global git config. */
        readonly scope: 'repository' | 'global';
      };
      result: GitIdentity;
    };
    stage: {
      params: Folder & { readonly paths: readonly string[] | null; readonly hunk: HunkRef | null };
      result: void;
    };
    unstage: {
      params: Folder & { readonly paths: readonly string[] | null; readonly hunk: HunkRef | null };
      result: void;
    };
    commit: {
      params: Folder & {
        readonly operationId: string | null;
        readonly message: CommitMessage;
        /** `null`: every change. */
        readonly paths: readonly string[] | null;
        readonly amend: boolean;
        /** Amend even when the commit is already on a remote. */
        readonly force: boolean;
      };
      result: CommitResult;
    };
    /** Discards working-tree changes; the old files go to the recycle bin when possible. */
    discard: {
      params: Folder & { readonly paths: readonly string[]; readonly hunk: HunkRef | null };
      result: { readonly discarded: readonly string[]; readonly backup: string | null };
    };
    /**
     * Gives up the operation in progress, by git's own `--abort`: the branch goes back to where
     * it was when that began, and what was resolved so far goes with it. Refused while a thread
     * works in the folder, or when `operation` is not (any more) the one in progress. The folder
     * as it stood is kept first, as a snapshot of the thread.
     */
    abortOperation: {
      params: Folder & { readonly operation: AbortableOperation; readonly threadId: string };
      result: { readonly snapshot: string };
    };

    fetch: { params: Folder; result: { readonly fetchedAt: number } };
    push: { params: Folder & { readonly operationId: string | null }; result: PushResult };
    pull: { params: Folder & { readonly operationId: string | null }; result: PullResult };

    nextStep: { params: Folder; result: ShipPlan };
    ship: {
      params: Folder & { readonly plan: ShipPlan; readonly options: ShipOptions };
      result: ShipResult;
    };
    /** Texts the ship action would use, for a dialog that shows them first. */
    draftTexts: {
      params: Folder & {
        readonly purpose: 'branchName' | 'commitMessage' | 'pullRequest';
        readonly paths: readonly string[] | null;
      };
      result: DraftTexts;
    };
    cancel: { params: { readonly operationId: string }; result: { readonly cancelled: boolean } };
  };
  events: {
    statusChanged: GitStatus;
    output: OperationOutput;
    shipProgress: ShipProgress;
    shipFinished: ShipResult;
    setupOutput: { readonly path: string; readonly text: string };
    setupFinished: { readonly path: string; readonly exitCode: number | null };
    fetched: { readonly root: string; readonly at: number };
  };
}
