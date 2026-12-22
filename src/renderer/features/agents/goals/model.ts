/** A plan as data, for what draws it. Nothing here touches the window. */
import type { Goal, GoalTask } from '../../../../shared/goals';
import type { Item } from '../../../../shared/sessions';
import { ownCall } from '../tool-words';

/** Tasks that are over well: what the chief checked, and what turned out not to be needed. */
export function progressOf(goal: Goal): { readonly done: number; readonly total: number } {
  const done = goal.tasks.filter((task) => task.state === 'done' || task.skipped).length;
  return { done, total: goal.tasks.length };
}

/** The one state a glance reads, told apart by its glyph. */
export type TaskMark =
  | 'waiting'
  | 'held'
  | 'working'
  | 'needsYou'
  | 'toCheck'
  | 'done'
  | 'failed'
  | 'stopped';

export function markOf(task: GoalTask): TaskMark {
  switch (task.state) {
    case 'waiting':
      return task.hold === null || task.hold.kind === 'after' || task.hold.kind === 'turn'
        ? 'waiting'
        : 'held';
    case 'working':
      return task.hold?.kind === 'person'
        ? 'needsYou'
        : task.hold === null || task.hold.kind === 'checks'
          ? 'working'
          : 'held';
    case 'answered':
      return 'toCheck';
    default:
      return task.state;
  }
}

/** Things in a plan that wait for the person: a project to allow, and what a task asks. */
export function waitsOf(goal: Goal): number {
  return (
    goal.asks.length +
    (goal.held === null ? 0 : 1) +
    goal.tasks.filter((task) => task.hold?.kind === 'person').length
  );
}

/** Plans in the order they are read: as they were made. */
export const byAge = (a: Goal, b: Goal): number => a.createdAt - b.createdAt;

const LOOKS: ReadonlySet<string> = new Set([
  'team_status',
  'delegations',
  'list_agents',
  'read_agent',
]);

/** Nothing a person would miss: a thought, a look at the team, the quiet end of the turn. */
function onlyLooked(item: Item): boolean {
  switch (item.kind) {
    case 'reasoning':
      return true;
    case 'text':
      return item.text.trim() === '';
    case 'tool':
      return item.tool.status === 'done' && LOOKS.has(ownCall(item.tool.name)?.tool ?? '');
    case 'turnEnd':
      return item.summary.status === 'completed';
    default:
      return false;
  }
}

/**
 * A conversation without the turns in which the chief only read results its plan goes on with:
 * the plan says what came of them. What such a turn asks the person, or anything it left with a
 * drawing of its own, stays.
 */
export function withoutReadings(items: readonly Item[]): readonly Item[] {
  const readings = new Set<string>();
  const looks = new Set<string>();
  for (const item of items) {
    if (item.turnId === null) continue;
    if (item.kind === 'user') {
      const origin = item.origin ?? null;
      if (origin?.kind === 'goal' && origin.step === 'check') readings.add(item.turnId);
      // A task's news woke it: its card says it, so a turn that only looked leaves no row.
      else if (origin?.kind === 'agent' && origin.about?.kind === 'delegation') {
        if (origin.about.direction !== 'task') looks.add(item.turnId);
      } else looks.delete(item.turnId);
    } else if (!onlyLooked(item)) looks.delete(item.turnId);
  }
  for (const turnId of looks) readings.add(turnId);
  if (readings.size === 0) return items;
  return items.filter((item) => {
    if (item.turnId === null || !readings.has(item.turnId)) return true;
    if (item.kind === 'request') return true;
    return item.kind === 'notice' && (item.notice.subject ?? null) !== null;
  });
}
