/**
 * The rules of a plan, with nothing around them: which tasks may start, which cannot any more,
 * and when the chief is worth waking. No clock, no storage, no model.
 */
import type { GoalRecord, TaskRecord } from './store';

type Tasks = readonly TaskRecord[];

/** Its result may be built on: read by the chief, not to be read before the end, or not needed. */
export function counts(task: TaskRecord): boolean {
  if (task.state === 'done') return true;
  if (task.state === 'answered') return task.readAtEnd;
  return task.state === 'stopped' && task.skipped;
}

/** Over for good unless someone changes it, with nothing to build on. */
export function dead(task: TaskRecord): boolean {
  return task.state === 'failed' || (task.state === 'stopped' && !task.skipped);
}

const byNumber = (tasks: Tasks): ReadonlyMap<number, TaskRecord> =>
  new Map(tasks.map((task) => [task.number, task]));

/** The tasks a task still waits for, by number. */
export function blockersOf(tasks: Tasks, task: TaskRecord): number[] {
  const known = byNumber(tasks);
  return task.after.filter((number) => {
    const before = known.get(number);
    return before !== undefined && !counts(before);
  });
}

/** Waiting tasks that can never start as the plan stands: one before them, however far, is dead. */
export function stuckOf(tasks: Tasks): ReadonlySet<number> {
  const known = byNumber(tasks);
  const stuck = new Set<number>();
  for (let grew = true; grew; ) {
    grew = false;
    for (const task of tasks) {
      if (task.state !== 'waiting' || stuck.has(task.number)) continue;
      const held = task.after.some((number) => {
        const before = known.get(number);
        return before !== undefined && (dead(before) || stuck.has(number));
      });
      if (!held) continue;
      stuck.add(task.number);
      grew = true;
    }
  }
  return stuck;
}

/** The first circle of tasks that wait for each other, or `null`. */
export function circleOf(
  tasks: readonly { readonly number: number; readonly after: readonly number[] }[],
): readonly number[] | null {
  const after = new Map(tasks.map((task) => [task.number, task.after]));
  const settled = new Set<number>();
  const walk = (number: number, path: readonly number[]): readonly number[] | null => {
    if (settled.has(number)) return null;
    const at = path.indexOf(number);
    if (at >= 0) return path.slice(at);
    for (const next of after.get(number) ?? []) {
      const found = walk(next, [...path, number]);
      if (found !== null) return found;
    }
    settled.add(number);
    return null;
  };
  for (const task of tasks) {
    const found = walk(task.number, []);
    if (found !== null) return found;
  }
  return null;
}

/** Results nobody has read. */
export const unreadOf = (tasks: Tasks): Tasks => tasks.filter((task) => task.state === 'answered');

/** Tasks that ended badly and the chief was not told of. */
export const untoldOf = (tasks: Tasks): Tasks =>
  tasks.filter((task) => task.state === 'failed' && !task.told);

/**
 * Whether the chief is worth waking now, and for what. Every wake is a turn of its plan, so it is
 * woken only when its reading lets something start, when a failure holds other tasks back, or when
 * nothing else moves: then it reads all that is left and has the last word (`end`).
 */
export function wakeFor(goal: Pick<GoalRecord, 'tasks'>): 'check' | 'end' | null {
  const { tasks } = goal;
  const stuck = stuckOf(tasks);
  const moves = tasks.some(
    (task) => task.state === 'working' || (task.state === 'waiting' && !stuck.has(task.number)),
  );
  const unread = new Set(unreadOf(tasks).map((task) => task.number));
  const untold = untoldOf(tasks);
  // A waiting task whose only blockers are results to read moves with that reading, not before it.
  const known = byNumber(tasks);
  const waitsOnlyToBeRead = (task: TaskRecord): boolean =>
    task.state === 'waiting' &&
    task.after.some((number) => unread.has(number) && !counts(known.get(number) as TaskRecord)) &&
    task.after.every((number) => {
      const before = known.get(number);
      return before === undefined || counts(before) || unread.has(number);
    });
  if (tasks.some(waitsOnlyToBeRead)) return 'check';
  if (
    untold.some((failed) =>
      tasks.some((task) => stuck.has(task.number) && reaches(tasks, task, failed.number)),
    )
  ) {
    return moves ? 'check' : 'end';
  }
  return moves ? null : 'end';
}

/** Whether a task waits, directly or through others, for another. */
function reaches(tasks: Tasks, from: TaskRecord, to: number): boolean {
  const known = byNumber(tasks);
  const seen = new Set<number>();
  const queue = [...from.after];
  for (let number = queue.pop(); number !== undefined; number = queue.pop()) {
    if (number === to) return true;
    if (seen.has(number)) continue;
    seen.add(number);
    queue.push(...(known.get(number)?.after ?? []));
  }
  return false;
}
