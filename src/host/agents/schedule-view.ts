/**
 * The schedule across all agents, for a range of days, in one answer: what
 * each routine does on each day, whole days (times capped, with the count), every routine
 * that is kept, their last runs and what is running now. Computed here, never
 * in the interface: the times are the engine's own.
 */
import type {
  Routine,
  RoutineRun,
  ScheduleDay,
  ScheduleSlot,
  ScheduleView,
} from '../../shared/agents';
import type { RoutineRecord } from './routines';
import { dayStarts, endInstant, occurrences, systemTimeZone } from './schedule';

/** Times listed per routine per day; beyond it a day says how many. */
export const TIMES_PER_DAY = 96;
/** Runs listed per routine (the "before" marks). */
export const RUNS_SHOWN = 12;
/** The longest range one call reads. */
export const MOST_DAYS = 42;

export interface ScheduleInput {
  readonly now: number;
  readonly from: number;
  readonly days: number;
  readonly routines: readonly RoutineRecord[];
  readonly paused: (agentId: string) => boolean;
  readonly publish: (record: RoutineRecord) => Routine;
  readonly runs: (limit: number) => Map<string, RoutineRun[]>;
  readonly running: readonly RoutineRun[];
  /** This computer's zone (tests pass one). */
  readonly timeZone?: string;
}

/** Whether a routine has times ahead: active, not ended, its agent not paused. */
function due(record: RoutineRecord, paused: (agentId: string) => boolean): boolean {
  return record.active && record.ended === null && !paused(record.agentId);
}

export function scheduleView(input: ScheduleInput): ScheduleView {
  const timeZone = input.timeZone ?? systemTimeZone();
  const days = Math.max(1, Math.min(MOST_DAYS, Math.floor(input.days)));
  const starts = dayStarts(input.from, days, timeZone);
  const live = input.routines.filter((record) => due(record, input.paused));
  const out: ScheduleDay[] = [];
  for (let index = 0; index < days; index++) {
    const start = starts[index] as number;
    const end = starts[index + 1] as number;
    const slots: ScheduleSlot[] = [];
    for (const record of live) {
      // A day is drawn whole, today too (what already passed is dimmed there), from the moment
      // the routine was made. An `until` life stops at its end.
      const from = Math.max(start, record.createdAt);
      const stop =
        record.life?.kind === 'until' && record.schedule.kind !== 'once'
          ? Math.min(end, endInstant(record.life.at, record.timeZone) + 1)
          : end;
      if (stop <= from) continue;
      let found: { times: number[]; count: number };
      try {
        found = occurrences(
          record.schedule,
          record.timeZone,
          from,
          stop,
          record.anchor,
          TIMES_PER_DAY,
        );
      } catch {
        continue;
      }
      if (found.count > 0) slots.push({ routineId: record.id, ...found });
    }
    slots.sort((a, b) => (a.times[0] ?? 0) - (b.times[0] ?? 0));
    out.push({ start, slots });
  }
  const runs = input.runs(RUNS_SHOWN);
  return {
    now: input.now,
    timeZone,
    days: out,
    routines: input.routines.map((record) => input.publish(record)),
    runs: Object.fromEntries(runs),
    running: input.running,
  };
}
