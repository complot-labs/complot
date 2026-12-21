/**
 * The schedule's parts, worked out from the host's one answer: what runs now,
 * what comes next (one row per routine, at its next time, grouped by day),
 * what is paused, what ran and what ended. Pure: the screen draws what this
 * returns.
 */
import type { Routine, RoutineRun, RoutineSchedule, ScheduleView } from '../../../../shared/agents';
import type { Life } from '../../../../shared/routine-life';

const DAY = 24 * 60 * 60_000;

/** Local midnight of the day an instant falls on, on this computer. */
export function dayStartOf(at: number): number {
  const date = new Date(at);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** Local midnight `days` after a local midnight (daylight saving included). */
export function addDays(start: number, days: number): number {
  const date = new Date(start);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days).getTime();
}

export type NextGroup = 'today' | 'tomorrow' | 'thisWeek' | 'later';

export interface NextRow {
  readonly routine: Routine;
  readonly at: number;
  /** How many times it runs that day (a routine every five minutes: many). */
  readonly count: number;
}

export interface ScheduleParts {
  readonly next: Readonly<Record<NextGroup, readonly NextRow[]>>;
  /** Kept but not running: paused by the person, the agent or failures, or its agent paused. */
  readonly paused: readonly Routine[];
  /** Routines that ran, newest run first. */
  readonly before: readonly Routine[];
  /** Ended routines, kept for a while: most recent first. */
  readonly ended: readonly Routine[];
  /** The soonest time of all, for the countdown. */
  readonly soonest: NextRow | null;
}

/** Ended (by its date, its agent or the person). A one-time routine that ran is not: it is done, and reads under Before with its run. */
const isEnded = (routine: Routine): boolean => routine.ended != null && routine.ended.by !== 'ran';
/** A one-time routine whose time has passed, whether it ran or was missed: under Before only. */
const ranOnce = (routine: Routine): boolean =>
  routine.ended?.by === 'ran' || (!routine.active && routine.pausedReason === 'finished');

/**
 * The groups of the schedule at `now`. A routine that runs now stands in Now only: Run now moves
 * its row there, and it comes back under Before when it ends.
 */
export function partsOf(view: ScheduleView, now: number): ScheduleParts {
  const running = new Set(view.running.map((run) => run.routineId));
  const today = dayStartOf(now);
  const tomorrow = addDays(today, 1);
  const afterTomorrow = addDays(today, 2);
  const weekEnd = addDays(today, 7);
  // Each routine's first time from now, with that day's count.
  const first = new Map<string, NextRow>();
  const byId = new Map(view.routines.map((routine) => [routine.id, routine]));
  for (const day of view.days) {
    for (const slot of day.slots) {
      if (first.has(slot.routineId)) continue;
      const routine = byId.get(slot.routineId);
      const at = slot.times.find((time) => time >= now);
      if (routine === undefined || at === undefined) continue;
      const left = slot.times.filter((time) => time >= now).length;
      first.set(slot.routineId, { routine, at, count: slot.count - (slot.times.length - left) });
    }
  }
  const next: Record<NextGroup, NextRow[]> = { today: [], tomorrow: [], thisWeek: [], later: [] };
  const paused: Routine[] = [];
  const ended: Routine[] = [];
  for (const routine of view.routines) {
    if (isEnded(routine)) {
      ended.push(routine);
      continue;
    }
    if (running.has(routine.id) || ranOnce(routine)) continue;
    const row = first.get(routine.id);
    if (row !== undefined) {
      const group: NextGroup =
        row.at < tomorrow
          ? 'today'
          : row.at < afterTomorrow
            ? 'tomorrow'
            : row.at < weekEnd
              ? 'thisWeek'
              : 'later';
      next[group].push(row);
    } else if (routine.active && routine.nextRunAt !== null) {
      next.later.push({ routine, at: routine.nextRunAt, count: 1 });
    } else if (!routine.active || routine.nextRunAt === null) {
      paused.push(routine);
    }
  }
  for (const list of Object.values(next)) list.sort((a, b) => a.at - b.at);
  const ranAt = (routine: Routine): number =>
    view.runs[routine.id]?.[0]?.scheduledFor ?? routine.lastRunAt ?? 0;
  const before = view.routines
    .filter(
      (routine) =>
        !isEnded(routine) && !running.has(routine.id) && (view.runs[routine.id]?.length ?? 0) > 0,
    )
    .sort((a, b) => ranAt(b) - ranAt(a));
  ended.sort((a, b) => (b.ended?.at ?? 0) - (a.ended?.at ?? 0));
  const soonest =
    [...next.today, ...next.tomorrow, ...next.thisWeek, ...next.later].sort(
      (a, b) => a.at - b.at,
    )[0] ?? null;
  return { next, paused, before, ended, soonest };
}

/** What a mark in "Before" says about one run. */
export type Mark = 'ran' | 'news' | 'failed' | 'skipped';

export function markOf(run: RoutineRun): Mark | null {
  switch (run.outcome) {
    case 'completed':
      return run.news === true ? 'news' : 'ran';
    case 'failed':
    case 'interrupted':
    case 'cancelled':
      return 'failed';
    case 'skipped':
    case 'missed':
      return 'skipped';
    default:
      return null;
  }
}

/**
 * Whether a mark on the day ruler can be dragged to another time of day: only
 * a routine that runs at one time of day can; a cycle or a custom schedule
 * says why not.
 */
export function dragOf(
  schedule: RoutineSchedule,
  timeZone: string,
  localZone: string,
): 'interval' | 'cron' | 'zone' | null {
  if (schedule.kind === 'interval') return 'interval';
  if (schedule.kind === 'cron') return 'cron';
  // Its time is another zone's: moved here it would land somewhere else than it looks.
  if (timeZone !== localZone) return 'zone';
  return null;
}

/** The same schedule at another time of day (`HH:mm`). */
export function atTime(schedule: RoutineSchedule, time: string): RoutineSchedule {
  switch (schedule.kind) {
    case 'daily':
    case 'weekly':
    case 'monthly':
      return { ...schedule, time };
    case 'once':
      return { ...schedule, at: `${schedule.at.slice(0, 10)}T${time}` };
    default:
      return schedule;
  }
}

const pad = (value: number): string => String(value).padStart(2, '0');

/** `HH:mm` of a minute of the day. */
export function hhmm(minute: number): string {
  const m = ((Math.round(minute) % 1440) + 1440) % 1440;
  return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
}

/** The minute of the day an instant falls on, on this computer. */
export function minuteOfDay(at: number): number {
  const date = new Date(at);
  return date.getHours() * 60 + date.getMinutes();
}

/** What is left, in whole minutes rounded up; `null` under a minute. Never a clock: "In 12:56" read as a time. */
export interface Left {
  readonly hours: number;
  readonly minutes: number;
}

export function leftOf(ms: number): Left | null {
  if (ms < 60_000) return null;
  const total = Math.ceil(ms / 60_000);
  return { hours: Math.floor(total / 60), minutes: total % 60 };
}

/** The days of the week strip: today and the six after it, by local midnight. */
export function weekOf(now: number): number[] {
  const today = dayStartOf(now);
  return Array.from({ length: 7 }, (_, index) => addDays(today, index));
}

/** One agent's next run within a day, for its roster line; `null` when nothing is due soon. */
export function nextOfAgent(
  view: ScheduleView | null,
  agentId: string,
  now: number,
): number | null {
  if (view === null) return null;
  let best: number | null = null;
  for (const routine of view.routines) {
    if (routine.agentId !== agentId || routine.ended != null || !routine.active) continue;
    const at = routine.nextRunAt;
    if (at === null || at < now || at - now > DAY) continue;
    if (best === null || at < best) best = at;
  }
  return best;
}

/** A new end for a routine started again after its date passed. */
export interface NewEnd {
  readonly lasts: 'until' | 'always' | 'when';
  /** `YYYY-MM-DD`, for `until`. */
  readonly date: string;
  readonly condition: string;
}

/** The life a new end describes; `null` while something it needs is missing. */
export function newLife(end: NewEnd): Life | null {
  if (end.lasts === 'always') return { kind: 'always' };
  if (end.lasts === 'until') return end.date === '' ? null : { kind: 'until', at: end.date };
  const condition = end.condition.trim();
  return condition === '' ? null : { kind: 'when', condition };
}

/** One time a routine runs on the ruler's day: past or to come, and what a past one did. */
export interface RulerItem {
  readonly routine: Routine;
  readonly at: number;
  readonly minute: number;
  readonly past: boolean;
  /** The run recorded at that time, when there is one. */
  readonly run: RoutineRun | null;
  readonly mark: Mark | null;
}

/**
 * A routine's times on the ruler's day, each with its run when it already passed: the day is
 * drawn whole, what ran stays where it ran.
 */
export function rulerItems(
  routine: Routine,
  times: readonly number[],
  runs: readonly RoutineRun[],
  now: number,
): RulerItem[] {
  return times.map((at) => {
    const past = at < now;
    const run = past
      ? (runs.find((entry) => Math.abs(entry.scheduledFor - at) < 60_000) ?? null)
      : null;
    return {
      routine,
      at,
      minute: minuteOfDay(at),
      past,
      run,
      mark: run === null ? null : markOf(run),
    };
  });
}

/** Marks on the ruler: one time, or several closer than a mark is wide, drawn as one. */
export interface RulerMark {
  readonly key: string;
  /** Where it sits: a cluster where its first and last meet. */
  readonly minute: number;
  readonly items: readonly RulerItem[];
}

/** Marks closer than `gap` minutes become one mark that says how many it holds. */
export function clusterMarks(items: readonly RulerItem[], gap: number): RulerMark[] {
  const sorted = [...items].sort((a, b) => a.minute - b.minute);
  const marks: RulerItem[][] = [];
  for (const item of sorted) {
    const group = marks[marks.length - 1];
    const last = group?.[group.length - 1];
    if (group !== undefined && last !== undefined && item.minute - last.minute < gap)
      group.push(item);
    else marks.push([item]);
  }
  return marks.map((group) => {
    const first = group[0] as RulerItem;
    const last = group[group.length - 1] as RulerItem;
    return {
      key: `${first.routine.id}-${first.minute}`,
      minute: (first.minute + last.minute) / 2,
      items: group,
    };
  });
}

/** The hours the ruler labels: every three, or every six when it is too narrow for eight. */
export function hoursLabeled(width: number): number[] {
  return width >= 560 ? [0, 3, 6, 9, 12, 15, 18, 21] : [0, 6, 12, 18];
}

/** A run's mark in a Before row, square, in px (`.sc-mark`). */
export const MARK_SIZE = 24;

/**
 * How many run marks fit beside a Before row's sentence: the sentence keeps its one line and
 * the marks give way, the oldest first. `width` is the room left; `gap` the space between two.
 */
export function marksThatFit(width: number, mark = MARK_SIZE, gap = 2): number {
  if (width < mark) return 0;
  return Math.floor((width + gap) / (mark + gap));
}
