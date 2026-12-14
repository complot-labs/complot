/**
 * The schedule's parts, worked out from the host's one answer: what runs now,
 * what comes next (one row per routine, at its next time, grouped by day),
 * what is paused, what ran and what ended. Pure: the screen draws what this
 * returns.
 */
import type { Routine, RoutineRun, RoutineSchedule, ScheduleView } from '../../../../shared/agents';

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

const isEnded = (routine: Routine): boolean => routine.ended != null;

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
    if (running.has(routine.id)) continue;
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

/** Why a run was skipped or failed, when the run says: its recorded reason, else nothing. */
export function whyOf(run: RoutineRun): string | null {
  const held = (run as { heldBy?: { reason?: unknown } | null }).heldBy;
  if (held !== null && typeof held === 'object' && typeof held.reason === 'string') {
    return held.reason;
  }
  return run.error;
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

/** "2:14:05", "4:05": what is left, ticking once a second. */
export function leftWords(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${minutes}:${pad(seconds)}`;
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
