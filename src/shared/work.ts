/**
 * Work: what one person needs to keep many Code threads going at once.
 *
 * The Code domain owns a thread's folder and the ship and hosting domains its pull request;
 * this one reads them together (what a thread waits for, whether its work went home), merges a
 * thread's worktree into its base on this computer, starts a list of tasks a few at a time, and
 * finds words in conversations.
 *
 * Optional values are `null`; times are epoch milliseconds.
 */

import type { ChangeTotals } from './git';
import type { PullRequestSummary } from './hosting';
import type { PersonRequest, ProviderId } from './sessions';
import { integer } from './setting';

// ----------------------------------------------------------- a thread's work

/** The project's own checks after a thread's last turn, in short (`checks` keeps the whole). */
export interface WorkChecks {
  readonly turnId: string;
  readonly state: 'running' | 'done' | 'stopped';
  /** The names of the checks that failed or ran out of time. */
  readonly failed: readonly string[];
  /** When the failure went to the thread's agent; null: it did not. */
  readonly sentAt: number | null;
}

/** A thread's branch merged into its base on this computer, without a pull request. */
export interface LocalMerge {
  readonly id: string;
  readonly threadId: string;
  /** The branch it went into, e.g. `main`. */
  readonly base: string;
  readonly at: number;
  /** Files the merge changed in the base. */
  readonly files: number;
}

/** What is known of a thread's work besides the thread itself and its workspace. */
export interface ThreadWork {
  readonly threadId: string;
  /** The branch of this computer its worktree's work goes home to; null when there is none. */
  readonly base: string | null;
  /** The commit its branch stands at; null while nobody has read it, or once it is gone. */
  readonly head: string | null;
  /** Commits its branch has and the base lacks; null while nobody has read it. */
  readonly ahead: number | null;
  /** Commits its own branch on the remote lacks; null when nobody knows (it follows none). */
  readonly unpushed: number | null;
  /** A merge, a rebase or the like was left half done in its worktree. */
  readonly unfinished: boolean;
  /** Its pull request, as last seen. */
  readonly pull: PullRequestSummary | null;
  readonly checks: WorkChecks | null;
  /** Its latest merge on this computer that was not taken back. */
  readonly merged: LocalMerge | null;
  /**
   * A thread that works in the project's own folder: what that folder holds uncommitted, told of
   * the last thread that changed files there and of no other.
   */
  readonly folder: ChangeTotals | null;
  /**
   * An agent started it, and neither that agent nor its plan goes on with it: what is left to do
   * is the person's (`shared/work-home.ts`). Absent: no.
   */
  readonly handed?: boolean;
}

// ------------------------------------------------------------------ merging

/** Why a merge (or taking one back) does not happen. Nothing was changed. */
export type MergeBlock =
  /** The thread is working or waits for an answer. */
  | { readonly kind: 'running' }
  /** The thread has no worktree of its own, or no branch of this computer to go home to. */
  | { readonly kind: 'noBase' }
  /** The base holds everything already. */
  | { readonly kind: 'nothing' }
  /** A merge, a rebase or conflicts were left in that folder. */
  | { readonly kind: 'unfinished'; readonly where: 'thread' | 'folder' }
  /** A thread works in the folder that shows the base. */
  | { readonly kind: 'folderBusy' }
  /** Files with uncommitted changes in the base's folder that the merge would write. */
  | { readonly kind: 'changes'; readonly files: readonly string[] }
  /** The base's folder has staged changes, and git merges nothing over an index in use. */
  | { readonly kind: 'staged'; readonly files: readonly string[] }
  /** Files git does not follow stand in that folder where the merge would write its own. */
  | { readonly kind: 'inTheWay'; readonly files: readonly string[] }
  /** The two sides changed the same lines. */
  | { readonly kind: 'conflicts'; readonly files: readonly string[] }
  /** The installed git cannot say beforehand whether two branches conflict. */
  | { readonly kind: 'oldGit' }
  /** Taking back: the base has commits after the merge. */
  | { readonly kind: 'moved' }
  /** Taking back: the merge is on the remote already. */
  | { readonly kind: 'pushed' };

// ---------------------------------------------------------- the latest base

/** The branch a project's next thread starts from, against its copy on the remote. */
export interface BaseState {
  readonly projectId: string;
  readonly branch: string;
  /** `origin/main`. */
  readonly upstream: string;
  /** Commits the remote has and this computer lacks, as of the last fetch. */
  readonly behind: number;
  readonly ahead: number;
}

// ----------------------------------------------------------- several at once

/** The most tasks one list may start. */
export const MAX_TASKS = 20;
/** The most threads of lists that may work at the same time. */
export const MAX_TOGETHER = 6;

export interface TaskInput {
  /** The whole message the thread starts with. */
  readonly text: string;
  /** Its name in the list, one line. */
  readonly title: string;
  /** The issue it is about: the thread's pull request closes it when it is merged. */
  readonly issue?: number;
}

export interface StartListParams {
  readonly projectId: string;
  /** Null: the branch the project's folder shows. */
  readonly baseRef: string | null;
  readonly providerId: ProviderId;
  readonly controls: Readonly<Record<string, string>>;
  readonly tasks: readonly TaskInput[];
}

/** A task of a list that has no thread yet. */
export interface WaitingTask {
  readonly id: string;
  readonly projectId: string;
  readonly providerId: ProviderId;
  readonly title: string;
  readonly createdAt: number;
}

/** Why no waiting task starts now though there is room. */
export type TaskHold =
  | { readonly kind: 'limit'; readonly providerId: ProviderId; readonly resetsAt: number | null }
  | { readonly kind: 'notReady'; readonly providerId: ProviderId }
  /** Two in a row failed at once: nothing more starts until the person says so. */
  | { readonly kind: 'failures' };

export interface TaskList {
  /** In the order they start. */
  readonly waiting: readonly WaitingTask[];
  readonly hold: TaskHold | null;
}

/** An open issue of the project's own repository. */
export interface Issue {
  readonly number: number;
  readonly title: string;
  readonly body: string;
  readonly url: string;
  readonly author: string | null;
  readonly labels: readonly string[];
  readonly updatedAt: number;
}

// ------------------------------------------------------------------- finding

/** Words found in a conversation. */
export interface FoundWords {
  readonly threadId: string;
  readonly itemId: string;
  /** Where in the conversation it stands (`Item.seq`). */
  readonly seq: number;
  readonly at: number;
  readonly by: 'person' | 'agent';
  /** The line around the first match: what comes before it, the match, what follows. */
  readonly before: string;
  readonly match: string;
  readonly after: string;
}

/** A message or an answer of one conversation that holds the words. */
export interface FoundItem {
  readonly itemId: string;
  readonly seq: number;
  /** How many times. */
  readonly count: number;
}

// ------------------------------------------------------------------ contract

export type WorkErrorCode =
  /** `data: { block: MergeBlock, base: string | null }`. */
  | 'work.blocked'
  | 'work.not_found'
  /** The thread's uncommitted work could not be committed. `data`: the ship error. */
  | 'work.commit_failed';

export interface WorkDomain {
  methods: {
    /** What is known of every thread that is not archived, and of the ones merged today. At once. */
    overview: { params: undefined; result: readonly ThreadWork[] };
    /**
     * Reads again what git knows of these threads' worktrees (one call of git per repository) and
     * of the project folders they work in. The answers arrive as `changed`.
     */
    read: { params: { readonly threadIds: readonly string[] }; result: void };
    /** What a waiting thread asks; null when it asks nothing now. */
    ask: { params: { readonly threadId: string }; result: PersonRequest | null };

    /**
     * Commits what the thread's worktree has uncommitted (on its own branch), then merges that
     * branch into its base on this computer. Never writes over a file that has uncommitted
     * changes or that git does not follow, never leaves a conflict behind: then nothing is merged
     * and `work.blocked` says why. Nothing is pushed. `paths`: only these are committed; the rest
     * stays uncommitted in the worktree.
     */
    merge: {
      params: { readonly threadId: string; readonly paths?: readonly string[] | null };
      result: LocalMerge;
    };
    /** Puts the base back to the commit before the merge, while nothing came after it. */
    undoMerge: { params: { readonly id: string }; result: void };

    /** Null: the base has no copy on a remote, or a new thread fetches it by itself. */
    base: {
      params: { readonly projectId: string; readonly baseRef: string | null };
      result: BaseState | null;
    };
    /** Fetches, then moves the base forward to its copy on the remote; never merges. */
    updateBase: {
      params: { readonly projectId: string; readonly baseRef: string | null };
      result: BaseState | null;
    };

    /** One thread per task, each in a worktree of its own; the ones past the ceiling wait here. */
    startList: { params: StartListParams; result: TaskList };
    tasks: { params: undefined; result: TaskList };
    /** Takes waiting tasks off the list. */
    dropTasks: { params: { readonly ids: readonly string[] }; result: TaskList };
    /** Goes on after `hold: failures`. */
    resumeTasks: { params: undefined; result: TaskList };
    /** The open issues of the project's repository on its code host, newest first. */
    issues: { params: { readonly projectId: string }; result: readonly Issue[] };

    /** Words in every Code conversation, the latest worked in first. */
    find: { params: { readonly query: string }; result: readonly FoundWords[] };
    /** Every message and answer of one conversation that holds the words, in order. */
    findIn: {
      params: { readonly threadId: string; readonly query: string };
      result: readonly FoundItem[];
    };
  };
  events: {
    changed: ThreadWork;
    tasksChanged: TaskList;
  };
}

// ------------------------------------------------------------------ settings

export const workSettings = {
  /** How many threads started from a list work at the same time. */
  together: integer(3, { min: 1, max: MAX_TOGETHER }),
};
