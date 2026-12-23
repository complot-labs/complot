/**
 * Code: what ties a thread of the Code section to the folder it works in.
 *
 * The session engine owns the conversation; this domain owns where it runs
 * (the project folder, a worktree of its own, or a scratch folder), the git
 * snapshots around each turn, the drafts, and what happens to a worktree when
 * its thread is archived or deleted.
 *
 * Optional values are `null`; times are epoch milliseconds.
 */

import type { DiscardPreview, RunGroup, RunResult, StartGroupParams } from './code-groups';
import type { Dependencies } from './dependencies';
import type { ChangeTotals, DiffFile, RestoreResult } from './git';
import type { Attachment, DrawnIds, MessageOrigin, ProviderId, Thread } from './sessions';
import { choice, flag, type SettingSpec, text } from './setting';
import { controlsByTool } from './tool-values';

export type CodeErrorCode =
  | 'code.not_found'
  /** The thread's workspace is not in a state that allows the action. `data: { state }`. */
  | 'code.not_ready'
  /** The project has no git repository, so it cannot have worktrees. */
  | 'code.not_repository'
  /** The turn has no snapshots (the folder is not a repository, or the turn is older than them). */
  | 'code.no_snapshot'
  /** The picture is too large or not a picture. `data: { limit }`. */
  | 'code.bad_image'
  /** The project folder is gone. `data: { path }`. */
  | 'code.folder_missing';

/** Where a thread runs: the project folder itself, a worktree of its own, or a folder of its own with no project. */
export type WorkspaceKind = 'root' | 'worktree' | 'scratch';

/**
 * What is happening while a thread's copy of the project is being made, in the
 * order it happens: a base on the remote is fetched, the worktree is made and
 * checked out, the files git ignores are copied in (environment files), the
 * folder's uncommitted work is brought along, the project's setup script runs.
 * A step that has nothing to do is never reported.
 */
export type WorkspaceStep = 'fetch' | 'worktree' | 'files' | 'changes' | 'setup';

export interface WorkspaceFailure {
  /**
   * A `git.*` code as the git domain reports it, or one of this domain's:
   * `code.interrupted` (the app stopped while preparing), `code.cancelled`
   * (the person stopped it), `code.folder_missing` (the folder is gone),
   * `code.not_sent` (the folder is there; its tool did not take the message), `code.failed`.
   */
  readonly code: string;
  /**
   * Facts for the log; the interface has its own words for the codes it knows. Of a message not
   * sent it is the reason, in the person's language, and is shown.
   */
  readonly message: string;
}

export interface PendingMessage {
  readonly text: string;
  readonly attachments: readonly Attachment[];
  /** The ids the window drew it under as it was sent: it takes them when it goes to the tool. */
  readonly drawn?: DrawnIds;
  /** An agent wrote it, not the person. Absent: the person. */
  readonly origin?: MessageOrigin;
  /**
   * Messages written while the copy was being made: they wait behind the
   * first one, in order, as queued messages do. Absent: none.
   */
  readonly next?: readonly WaitingMessage[];
}

/** A message that waits for a thread's copy and its first message. */
export interface WaitingMessage {
  readonly id: string;
  readonly text: string;
  readonly attachments: readonly Attachment[];
}

export interface ThreadWorkspace {
  readonly threadId: string;
  readonly projectId: string | null;
  readonly kind: WorkspaceKind;
  /**
   * The folder the thread works in. Null while its worktree does not exist: it is being made, or
   * it was removed (its pull request merged, the thread was archived) and is made again when the
   * thread's next message goes. A thread at rest that way is `ready`.
   */
  readonly folder: string | null;
  /** Whether the folder is inside a git repository. Git controls do not exist when it is not. */
  readonly repository: boolean;
  /**
   * The worktree's branch: there in git from the moment the thread is `ready`, before that the
   * name it is about to have. Null in the project folder: its branch is whatever is checked out
   * there.
   */
  readonly branch: string | null;
  /** What the worktree's branch started from, e.g. `origin/main`. */
  readonly baseRef: string | null;
  readonly state: 'ready' | 'preparing' | 'failed';
  /** What is being done now. On a `ready` thread: its folder is made again, inside its turn. */
  readonly step: WorkspaceStep | null;
  readonly failure: WorkspaceFailure | null;
  /** The first message, kept until the workspace is ready to receive it. */
  readonly pending: PendingMessage | null;
  readonly pinned: boolean;
  /**
   * Uncommitted changes in a thread's own worktree. Null when unknown, or when the folder is shared.
   * `brought`: all of them came with the copy from the project folder, which still has them; none
   * is the thread's.
   */
  readonly changes: (ChangeTotals & { readonly brought?: boolean }) | null;
  /**
   * When the thread was last worked in: it was created, or a turn started or
   * ended. Lists order by this; renaming or reading a thread does not move it.
   */
  readonly activeAt: number;
  /**
   * There while the worktree is new: made for the thread's first message, its branch has no commit
   * of its own. `clean`: no work in progress was brought to it either; `carrying`: some may have
   * been. Absent once git made its branch, and for any other: a worktree made again for a thread
   * that worked before stands on that thread's commits.
   */
  readonly made?: 'clean' | 'carrying';
}

/**
 * Whether the thread's copy is still being made, so that its message waits. A thread whose tool
 * has the message is past that, also while git is at the branch: it is `ready` once that is there.
 */
export function isBeingMade(
  workspace: Pick<ThreadWorkspace, 'state' | 'folder' | 'pending' | 'step'>,
): boolean {
  const { state, folder, pending, step } = workspace;
  return state === 'preparing' && (folder === null || pending !== null || step !== null);
}

/** The two git snapshots around one turn. */
export interface TurnRecord {
  readonly threadId: string;
  readonly turnId: string;
  /** Snapshot id taken before the turn started. */
  readonly before: string;
  /** Snapshot id taken when it ended; null while it runs. */
  readonly after: string | null;
  readonly startedAt: number;
  /**
   * What the turn changed in the folder, measured between its two snapshots:
   * whatever wrote the files, a tool's edit or a command it ran. Null while
   * the turn runs.
   */
  readonly changes: ChangeTotals | null;
  /** The undo that took the turn's changes back, while it holds: `putBack` takes it. */
  readonly undone: string | null;
}

/** What an undo did, and what brings back the state it overwrote. */
export interface UndoResult extends RestoreResult {
  /** For `putBack`; null when no file had to change. */
  readonly undoId: string | null;
}

export interface TurnChanges {
  readonly turnId: string;
  readonly files: readonly DiffFile[];
  readonly totals: ChangeTotals;
}

/** What deleting a thread would lose besides the conversation. */
export interface RemovalPreview {
  readonly threadId: string;
  /** The thread's own worktree, when no other thread uses it. */
  readonly worktree: {
    readonly path: string;
    readonly branch: string | null;
    /** Files with changes that were never committed; null when git cannot read the folder. */
    readonly uncommitted: number | null;
  } | null;
}

/**
 * A folder a deleted thread left behind: it was to go with the thread and could not be
 * deleted (something still held it). The person is told once, with the folder.
 */
export interface RemovalFailure {
  readonly folder: string;
}

/** Something real to start from in a project. The interface writes the words. */
export type Suggestion =
  /** The latest thread that works on a branch of its own. */
  | { readonly kind: 'continue'; readonly threadId: string; readonly branch: string }
  /** The project folder has uncommitted changes. */
  | { readonly kind: 'review'; readonly files: number }
  /** A thread's pull request has failing checks. */
  | {
      readonly kind: 'checks';
      readonly threadId: string;
      readonly number: number;
      readonly title: string;
    };

export interface StartThreadParams {
  /** Null: a scratch thread, in a folder of its own under the data folder. */
  readonly projectId: string | null;
  /**
   * `default`: what the project's settings say, decided once its folder has
   * been read (a project added a moment ago may still be read).
   */
  readonly workspace: 'root' | 'worktree' | 'default';
  /**
   * The branch a new worktree starts from; null: what the project folder
   * shows (the branch checked out there, at its local commit).
   */
  readonly baseRef: string | null;
  readonly providerId: ProviderId;
  readonly controls: Readonly<Record<string, string>>;
  readonly firstMessage: string;
  readonly attachments: readonly Attachment[];
  /** The window drew the message as it was sent, under these ids (`sessions.send` says more). */
  readonly drawn?: DrawnIds;
  /**
   * Which of the tool's accounts the thread uses (Settings → Accounts), when it has more than
   * one: `own` or an added account's id. Absent: the account set for new threads.
   */
  readonly accountHome?: string;
  /**
   * One of the tool's own earlier sessions (from `sessions.earlierSessions`) the thread continues
   * with the tool's own resume. It starts in the folder that session ran in, never a worktree.
   */
  readonly resume?: { readonly sessionId: string; readonly title: string | null };
}

export interface StartedThread {
  readonly thread: Thread;
  readonly workspace: ThreadWorkspace;
}

export interface CodeDomain {
  methods: {
    /** The workspace of every Code thread. */
    workspaces: { params: undefined; result: readonly ThreadWorkspace[] };
    /**
     * Creates the thread at once and, when a worktree was asked for, prepares
     * it in the background and then sends the first message. Follow
     * `workspaceChanged` for the progress.
     */
    startThread: { params: StartThreadParams; result: StartedThread };
    /**
     * The window shows a project's new thread set to start in a new worktree:
     * one is made ahead (never a thread, never work in progress), so the first
     * message does not wait for it. One per project; asking again for the same
     * base does nothing.
     */
    prepareSpare: {
      params: { readonly projectId: string; readonly baseRef: string | null };
      result: void;
    };
    /** The project's next thread will not use it (the choice changed): the spare goes. */
    releaseSpare: { params: { readonly projectId: string }; result: void };
    /**
     * After a failure: try the worktree again (a thread that had one comes back to its own
     * branch), or run in the project folder instead.
     */
    resolveWorkspace: {
      params: { readonly threadId: string; readonly workspace: 'root' | 'worktree' };
      result: ThreadWorkspace;
    };
    /** Stops a preparation. With `startNow` during the setup script: sends the first message without waiting for it. */
    stopPreparation: {
      params: { readonly threadId: string; readonly startNow: boolean };
      result: void;
    };
    /**
     * A message written while the thread's copy is being made: it waits behind the
     * first one and goes when its turn comes. A thread that is ready gets it as any message.
     */
    sendLater: {
      params: {
        readonly threadId: string;
        readonly text: string;
        readonly attachments: readonly Attachment[];
      };
      result: ThreadWorkspace;
    };
    /** Rewrites a message that waits for the copy; `text: null` takes it out. */
    editLater: {
      params: {
        readonly threadId: string;
        readonly id: string;
        readonly text: string | null;
        /** What it attaches from now on. Left out: what it had. */
        readonly attachments?: readonly Attachment[];
      };
      result: ThreadWorkspace;
    };
    /**
     * What a start in this folder would find of the project's packages: whether
     * they are missing, and the install of its own package manager. Null when
     * the folder is no package.
     */
    dependencies: { params: { readonly folder: string }; result: Dependencies | null };
    pin: {
      params: { readonly threadId: string; readonly pinned: boolean };
      result: ThreadWorkspace;
    };
    /** A new thread that continues from this one, in the same folder. */
    forkThread: { params: { readonly threadId: string }; result: StartedThread };
    /**
     * Archives or restores threads; answers once every one of them is. Archiving applies the
     * worktree cleanup policy after that, behind: a worktree goes only when nothing would be lost.
     */
    archive: {
      params: { readonly threadIds: readonly string[]; readonly archived: boolean };
      result: void;
    };
    removalPreview: {
      params: { readonly threadIds: readonly string[] };
      result: readonly RemovalPreview[];
    };
    /**
     * Deletes threads for good, with their own worktrees (the person was told what is lost).
     * Answers once the threads are out of every list and what they leave on disk is written
     * down; the folders are deleted behind, and by the next start when the app stops first.
     * A folder that could not be deleted is told with `removalFailed`.
     */
    remove: { params: { readonly threadIds: readonly string[] }; result: void };
    /**
     * Forgets a project and deletes every thread of it, as `remove` does, in one step. The
     * project's own folder is never touched.
     */
    removeProject: { params: { readonly projectId: string }; result: void };
    /**
     * The folders that could not be deleted and were not told yet. Asking is telling: each
     * comes back once.
     */
    removalFailures: { params: undefined; result: readonly RemovalFailure[] };

    /** Oldest first. Empty when the thread's folder is not a repository. */
    turns: { params: { readonly threadId: string }; result: readonly TurnRecord[] };
    /** The files one turn changed; null when the turn has no snapshots. */
    turnChanges: {
      params: { readonly threadId: string; readonly turnId: string };
      result: TurnChanges | null;
    };
    /**
     * Puts the files a turn changed back as they were before it. With `since`,
     * the files of that turn and of every later one, each as the first of them found it.
     * Refused while a thread works in the folder. The state it overwrites is kept (`putBack`),
     * and the thread's tool is told with its next message.
     */
    undoTurn: {
      params: { readonly threadId: string; readonly turnId: string; readonly since?: boolean };
      result: UndoResult;
    };
    /** Brings back the state an undo overwrote, of the files it changed. It is undone the same way. */
    putBack: {
      params: { readonly threadId: string; readonly undoId: string };
      result: UndoResult;
    };
    /** What `undoTurn` would put back now (a file discarded since is not counted); changes nothing. */
    undoPreview: {
      params: { readonly threadId: string; readonly turnId: string; readonly since?: boolean };
      result: RestoreResult;
    };

    /** Every stored draft, by thread id (`new` is the thread that has not started). */
    drafts: { params: undefined; result: Readonly<Record<string, unknown>> };
    setDraft: { params: { readonly key: string; readonly draft: unknown }; result: void };
    /** Keeps a pasted picture under the data folder. `data` is base64. */
    storeImage: {
      params: { readonly name: string; readonly data: string };
      result: { readonly path: string; readonly name: string };
    };

    suggestions: { params: { readonly projectId: string }; result: readonly Suggestion[] };
    /** Re-reads the change counts of every worktree thread (the window came back). */
    /** Reads the change counts again of these threads (the rows on screen), at most every few seconds. */
    refreshChanges: { params: { readonly threadIds: readonly string[] }; result: void };
    /**
     * Re-reads one thread's change count now: its folder changed outside a turn
     * (a commit, a discard, an undo made from a panel). A running thread is
     * counted when its turn ends.
     */
    recountChanges: { params: { readonly threadId: string }; result: void };

    /**
     * One request on several tools at once: one thread per choice, each in a
     * worktree of its own cut from the same commit, all started together. A
     * choice that cannot start is kept in the group with its reason; the
     * others start. Needs a project with a git repository.
     */
    startGroup: { params: StartGroupParams; result: RunGroup };
    /** Every group that is not over. */
    groups: { params: undefined; result: readonly RunGroup[] };
    /** What each started run of a group changed since the group's commit, and how long it worked. */
    groupResults: { params: { readonly groupId: string }; result: readonly RunResult[] };
    /** What keeping these runs would delete: the other runs' worktrees and branches. */
    discardPreview: {
      params: { readonly groupId: string; readonly keep: readonly string[] };
      result: readonly DiscardPreview[];
    };
    /**
     * Keeps these runs as ordinary threads; every other run is stopped, archived,
     * and its worktree and branch deleted. The group is then over. Nothing is
     * merged anywhere: commit, pull request and merge stay each thread's own.
     */
    keepRuns: {
      params: { readonly groupId: string; readonly keep: readonly string[] };
      result: void;
    };
  };
  events: {
    workspaceChanged: ThreadWorkspace;
    workspaceRemoved: { readonly threadId: string };
    /** A deleted thread's folder could not be deleted: ask `removalFailures` and say it. */
    removalFailed: RemovalFailure;
    /** A thread's turn snapshots changed: read `turns` again. */
    turnsChanged: { readonly threadId: string };
    /** A group started, changed (a run answered, was kept) or is over (`settledAt`). */
    groupChanged: RunGroup;
  };
}

// ----------------------------------------------------------------- settings

const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** A short list of ids (collapsed projects). */
const idList: SettingSpec<readonly string[]> = {
  default: [],
  parse: (value) => {
    if (!Array.isArray(value) || value.length > 500) return undefined;
    if (!value.every((item) => typeof item === 'string' && ID.test(item))) return undefined;
    return [...new Set(value as string[])];
  },
};

export const CODE_VIEWS = ['chat', 'terminals'] as const;
export type CodeViewId = (typeof CODE_VIEWS)[number];

export const codeSettings = {
  /** The project a new thread starts in; empty: the first one. */
  lastProject: text('', 64),
  /** The tool a new thread starts with; empty: the first one that is ready. */
  lastProvider: text('', 64),
  /** The thread that was on screen; empty: the new-thread screen. */
  lastThread: text('', 64),
  /** What the person last chose in each tool's controls: a new thread starts with them. */
  lastControls: controlsByTool,
  /** Projects whose threads are folded away in the sidebar. */
  collapsedProjects: idList,
  showArchived: flag(false),
  /** The Environment's cards at the right of a conversation; its switch is in the thread's header. */
  environment: flag(true),
  /** Which of the two views of Code is on screen: the threads, or the tools in their terminals. */
  view: choice(CODE_VIEWS, 'chat'),
  /** Whose terminals were on screen: a project, or `DESK_ALL`; empty: the first project. */
  deskPlace: text('', 64),
  /** Projects whose terminals are folded away in the sidebar of the Terminals view. */
  collapsedDesks: idList,
};
