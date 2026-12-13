/**
 * One run at a time per routine or watch.
 *
 * A fire is held back (skipped, with the reason kept beside it) while the
 * earlier run of the same routine or watch is still running, or is still
 * waiting for the person: an ask it raised in its conversation that nobody
 * has answered yet. Starting another turn on top of an open ask only makes
 * the agent ask again; the person answers once, and the work goes on from
 * there. A run the person starts by hand is never held.
 *
 * The scheduler asks this for routines (`Scheduler` via `SchedulerHost.held`);
 * a watch's runner asks the same function with its own last run.
 */
import type { RunHold } from '../../shared/agents';

/** A run as this rule reads it: when it was due, when it started, where it ran. */
export interface HeldRun {
  readonly scheduledFor: number;
  readonly startedAt: number | null;
  readonly threadId: string | null;
}

export interface HoldInput {
  /** The run of this routine or watch that is in progress, if one is. */
  readonly running: HeldRun | null;
  /** The last run that started and ended. */
  readonly last: HeldRun | null;
  /** Whether an ask raised in that conversation since that time still waits for the person. */
  readonly waiting: (threadId: string, since: number) => boolean;
}

/** What holds the next fire back, or `null` when it may start. */
export function heldBy(input: HoldInput): RunHold | null {
  if (input.running !== null) return { reason: 'running', since: input.running.scheduledFor };
  const last = input.last;
  if (last === null || last.threadId === null || last.startedAt === null) return null;
  return input.waiting(last.threadId, last.startedAt)
    ? { reason: 'waiting', since: last.scheduledFor }
    : null;
}
