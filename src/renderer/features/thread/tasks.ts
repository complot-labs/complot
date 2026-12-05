/**
 * The plan a running turn is working through, as numbers: how many of its
 * steps are done. It is read from the thread's items alone, so any screen
 * that shows a timeline can show the count without asking anyone.
 */
import type { Item, PlanStep } from '../../../shared/sessions';

export interface TaskProgress {
  readonly steps: readonly PlanStep[];
  readonly done: number;
  readonly total: number;
}

/** How many steps of a plan are done. */
export function countDone(steps: readonly PlanStep[]): number {
  let done = 0;
  for (const step of steps) if (step.status === 'done') done += 1;
  return done;
}

/**
 * The plan under way: the last plan of the turn that is running, while it
 * still has a step to do. `null` when no turn runs, when the running turn has
 * no plan, and once every step is done.
 */
export function taskProgress(items: readonly Item[], running: boolean): TaskProgress | null {
  if (!running) return null;
  // The live turn: the last turn, as long as it has not ended.
  let liveTurn: string | null = null;
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index];
    if (item === undefined || item.turnId === null) continue;
    liveTurn = item.kind === 'turnEnd' ? null : item.turnId;
    break;
  }
  if (liveTurn === null) return null;
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index];
    if (item === undefined || item.turnId === null) continue;
    // The live turn is the last one: an item of another turn is where it began.
    if (item.turnId !== liveTurn) break;
    if (item.kind !== 'plan') continue;
    const total = item.steps.length;
    const done = countDone(item.steps);
    return total === 0 || done >= total ? null : { steps: item.steps, done, total };
  }
  return null;
}

/** Two readings that would draw the same thing. */
export function sameProgress(a: TaskProgress | null, b: TaskProgress | null): boolean {
  if (a === null || b === null) return a === b;
  if (a.done !== b.done || a.total !== b.total) return false;
  return a.steps.every((step, index) => {
    const other = b.steps[index];
    return other !== undefined && other.text === step.text && other.status === step.status;
  });
}
