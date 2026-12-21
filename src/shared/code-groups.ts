/**
 * One request sent to several coding tools at once (the Code section).
 *
 * Each run is an ordinary Code thread in a worktree of its own; every
 * worktree of a group is cut from the same commit. The group only ties the
 * runs together, so they can be listed as one and compared, until the person
 * keeps one (or more) and the others are archived with their worktrees.
 *
 * Optional values are `null`; times are epoch milliseconds.
 */

import type { ChangeTotals, DiffFile } from './git';
import type { Attachment, ProviderId } from './sessions';

/** The most runs one request may start: the tool chosen first and up to three more. */
export const MAX_RUNS = 4;

/** One tool and its controls, as the person chose them for one run. */
export interface RunChoice {
  readonly providerId: ProviderId;
  /**
   * The values of that tool's own controls, by the tool's own ids: its model,
   * its effort, its permission mode. Never taken over from another tool.
   */
  readonly controls: Readonly<Record<string, string>>;
}

/**
 * Why a run did not start: its tool is not ready (not installed, signed out),
 * it is at its plan's limit, or starting it failed (`message` says how).
 */
export interface RunFailure {
  readonly code: 'notReady' | 'limit' | 'failed';
  readonly message: string;
}

export interface GroupRun {
  /** Stable within the group: the thread's id once it started, its own id when it did not. */
  readonly id: string;
  /** Null: the run did not start (`failure` says why). */
  readonly threadId: string | null;
  readonly providerId: ProviderId;
  /** The model's name as the tool reported it when the run started; null when it has none. */
  readonly model: string | null;
  readonly failure: RunFailure | null;
  /** The person kept it: it goes on as an ordinary thread. */
  readonly kept: boolean;
}

export interface RunGroup {
  readonly id: string;
  readonly projectId: string;
  /** The first line of the request. A run's written title replaces it on screen. */
  readonly title: string;
  /** The commit every run's worktree was cut from. */
  readonly baseCommit: string;
  /** The ref that commit was read from (`origin/main`). */
  readonly baseRef: string;
  readonly createdAt: number;
  /** When the person kept one; the group is then over and no longer listed. */
  readonly settledAt: number | null;
  readonly runs: readonly GroupRun[];
}

export interface StartGroupParams {
  readonly projectId: string;
  /** The branch the runs start from; null: the project's base, else the remote's default. */
  readonly baseRef: string | null;
  readonly runs: readonly RunChoice[];
  readonly firstMessage: string;
  readonly attachments: readonly Attachment[];
}

/** What a run did, measured against the group's commit. */
export interface RunResult {
  readonly runId: string;
  readonly threadId: string;
  /** Everything the run changed since the group's commit: committed, staged, not staged, new. */
  readonly totals: ChangeTotals;
  readonly files: readonly DiffFile[];
  /** Time its turns took, finished ones only. */
  readonly workedMs: number;
  /** When the turn under way started; null while none runs. */
  readonly runningSince: number | null;
  /** The start of its last answer; null before it answered. */
  readonly answer: string | null;
  /** The folder could not be read (gone, or not a repository any more). */
  readonly unreadable: boolean;
}

/** One file of the compare list: who touched it, with their counts. */
export interface CompareFile {
  readonly path: string;
  /** By run id: what that run did to the file. Runs that did not touch it are absent. */
  readonly byRun: Readonly<Record<string, DiffFile>>;
}

/** What keeping some runs would delete, said before it is done. */
export interface DiscardPreview {
  readonly runId: string;
  readonly threadId: string;
  /** The worktree that goes; null when it is gone already. */
  readonly path: string | null;
  readonly branch: string | null;
  /** Files changed since the group's commit (committed or not); null when they cannot be read. */
  readonly files: number | null;
}

/**
 * The files of every run as one list, each with the runs that touched it,
 * in path order. Pure: the compare screen and its tests read it.
 */
export function unionOfFiles(results: readonly RunResult[]): CompareFile[] {
  const byPath = new Map<string, Record<string, DiffFile>>();
  for (const result of results) {
    for (const file of result.files) {
      const entry = byPath.get(file.path) ?? {};
      entry[result.runId] = file;
      byPath.set(file.path, entry);
    }
  }
  return [...byPath.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([path, byRun]) => ({ path, byRun }));
}

/** The runs of a group that are archived when `keep` are kept: every started run that is not. */
export function runsToDiscard(group: RunGroup, keep: ReadonlySet<string>): GroupRun[] {
  return group.runs.filter((run) => run.threadId !== null && !run.kept && !keep.has(run.id));
}
