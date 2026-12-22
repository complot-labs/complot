/**
 * Whether a thread's work still has to go home, and whether that is the person's turn. Pure, and
 * read by both sides: Code's list of what needs the person and the agents' own must never count
 * the same threads in two ways.
 */
import type { ThreadWorkspace } from './code';
import { blockedReason, type PullRequestSummary } from './hosting';
import { type Thread, waitsForPerson } from './sessions';
import type { ThreadWork } from './work';

export const openPull = (work: ThreadWork | null | undefined): PullRequestSummary | null =>
  work?.pull?.state === 'open' ? work.pull : null;

/**
 * Whether the thread has work of its own that is nowhere else. What only came with its copy is
 * still in the project folder: it is not the thread's to take home.
 */
export function hasWork(
  workspace: ThreadWorkspace | null | undefined,
  work: ThreadWork | null | undefined,
): boolean {
  const loose = workspace?.changes ?? null;
  return (
    (loose !== null && loose.brought !== true) ||
    (workspace?.kind === 'worktree' && (work?.ahead ?? 0) > 0) ||
    (work?.folder ?? null) !== null
  );
}

/** When the thread's work reached its base, while nothing was added to it since; else null. */
export function mergedAt(
  workspace: ThreadWorkspace | null | undefined,
  work: ThreadWork | null | undefined,
): number | null {
  if (work == null || (workspace?.changes ?? null) !== null) return null;
  const { merged, pull } = work;
  // A squashed merge leaves the branch's own commits outside the base: the pull request's word
  // counts while the branch still stands where it was merged.
  if (pull?.state === 'merged' && (work.head === null || work.head === pull.headSha)) {
    return pull.mergedAt ?? pull.updatedAt;
  }
  if (merged !== null && (work.ahead ?? 0) === 0) return merged.at;
  return null;
}

/**
 * An agent started this thread and is done with it, and what it made is not home: nobody but the
 * person takes it there, and they may never have seen it. A thread of the person's own that is
 * done is not counted so (they were in it); nor is a pull request that waits for its checks or
 * for a review.
 */
export function isTheirsToTakeHome(
  thread: Pick<Thread, 'state' | 'lapsed' | 'archivedAt' | 'queued'>,
  workspace: ThreadWorkspace | null | undefined,
  work: ThreadWork | null | undefined,
): boolean {
  if (work?.handed !== true || thread.archivedAt !== null) return false;
  if (thread.state !== 'idle' || waitsForPerson(thread) || thread.queued.length > 0) return false;
  if (mergedAt(workspace, work) !== null) return false;
  const pull = openPull(work);
  if (pull === null) return hasWork(workspace, work);
  const why = blockedReason(pull);
  return why === null || why === 'draft' || (workspace?.changes ?? null) !== null;
}
