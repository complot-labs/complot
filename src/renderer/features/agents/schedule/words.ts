/**
 * How the schedule says a routine's life, its time zone and its runs, in the
 * app's language. Times are the app's everywhere ("9:00 am", "9:00").
 */
import type {
  Routine,
  RoutineRun,
  RoutineSchedule,
  RunHold,
  ToolWait,
} from '../../../../shared/agents';
import type { Language } from '../../../../shared/i18n';
import { type Life, untilParts } from '../../../../shared/routine-life';
import { clock, clockOf, dateOf, scheduleWords, whenWords } from '../format';
import type { AgentsStrings } from '../strings';
import { type Mark, markOf } from './model';

/**
 * When something happened, said in the past: a run that started within the minute the screen
 * last counted reads "just now", never "now" (the screen's clock moves once a minute).
 */
export function pastWords(at: number, now: number, language: Language, s: AgentsStrings): string {
  return whenWords(Math.min(at, now - 1), now, language, s);
}

import type { ScheduleStrings } from './strings';

const DAY = 24 * 60 * 60_000;

/** A reason said as a sentence starts with a capital ("The package arrived"). */
export const fromCapital = (text: string): string =>
  text.length === 0 ? text : text.charAt(0).toLocaleUpperCase() + text.slice(1);

/** A schedule that names its hour ("every day at 9"): beside it, a next run needs only its day. */
export const hasHour = (schedule: RoutineSchedule): boolean =>
  schedule.kind === 'daily' || schedule.kind === 'weekly' || schedule.kind === 'monthly';

/** The day of a next run, its hour said already: "tomorrow", "Thursday", "el 28 de diciembre". */
export function nextDayWords(
  at: number,
  now: number,
  language: Language,
  w: ScheduleStrings,
): string {
  const midnight = (time: number): number => new Date(time).setHours(0, 0, 0, 0);
  const days = Math.round((midnight(at) - midnight(now)) / DAY);
  if (days <= 0) return w.dayToday;
  if (days === 1) return w.dayTomorrow;
  if (days < 7) return w.dayOn(new Intl.DateTimeFormat(language, { weekday: 'long' }).format(at));
  return w.dayOn(dateOf(at, language));
}

/** This computer's time zone. */
export function localZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** "December 13", "13 de diciembre": a local date `YYYY-MM-DD`, read the same in any zone. */
export function dateWords(date: string, language: Language): string {
  const [year, month, day] = date.split('-').map(Number);
  if (year === undefined || month === undefined || day === undefined) return date;
  return dateOf(Date.UTC(year, month - 1, day, 12), language, 'UTC');
}

/**
 * A routine's life in its second ink: "until Dec 13", "until the bets are
 * settled"; nothing for one that runs with no end (or whose agent has not said yet).
 */
export function lifeWords(
  life: Life | null | undefined,
  language: Language,
  w: ScheduleStrings,
): string | null {
  if (life == null || life.kind === 'always') return null;
  if (life.kind === 'when') return w.untilWhen(life.condition);
  const { date, time } = untilParts(life.at);
  const day = dateWords(date, language);
  return w.untilDate(time === null ? day : `${day}, ${clockOf(time, language)}`);
}

/** "New York" for `America/New_York`: the place a zone is named after. */
export function zoneName(zone: string): string {
  return (zone.split('/').pop() ?? zone).replaceAll('_', ' ');
}

/** The place a zone is named after, in the app's language: "New York", "Nueva York". */
export function placeOf(zone: string, language: Language): string {
  if (language !== 'en') {
    try {
      const named = new Intl.DateTimeFormat(language, {
        timeZone: zone,
        timeZoneName: 'shortGeneric',
      })
        .formatToParts(0)
        .find((part) => part.type === 'timeZoneName')?.value;
      // Spanish says "hora de Nueva York": the place is what follows.
      const place = named === undefined ? null : /^hora de (.+)$/u.exec(named)?.[1];
      if (place != null) return place;
    } catch {
      // An unknown zone keeps its own name.
    }
  }
  return zoneName(zone);
}

/** "in New York", when a routine keeps another zone than this computer's. */
export function zoneWords(routine: Routine, language: Language, w: ScheduleStrings): string | null {
  return routine.timeZone === localZone() ? null : w.otherZone(placeOf(routine.timeZone, language));
}

/**
 * A routine's one grey line: how often, in its own clock and place ("Every day at 9:30 am in
 * New York"), then how long ("until December 20"), then why it waits when it does ("paused
 * since yesterday at 6:00 pm", "waits until 3:00 am"). Each moment once: where the row's time
 * column says when it runs (`timed`), a one-time item is only "Once"; its end is that same
 * moment, never said.
 */
export function routineLine(
  routine: Routine,
  agentPaused: boolean,
  now: number,
  language: Language,
  s: AgentsStrings,
  w: ScheduleStrings,
  timed: boolean,
): string {
  const zone = zoneWords(routine, language, w);
  const schedule = scheduleWords(routine.schedule, language, s, timed);
  const parts = [zone === null ? schedule : `${schedule} ${zone}`];
  if (routine.schedule.kind !== 'once' || routine.life?.kind === 'when') {
    const life = lifeWords(routine.life, language, w);
    if (life !== null) parts.push(life);
  }
  const missedOnce = routine.pausedReason === 'finished' && routine.lastOutcome === 'missed';
  if (!routine.active && routine.ended == null) {
    // A one-time routine that was missed is not finished: its row says that it was missed.
    if (missedOnce) return parts.join(' · ');
    parts.push(
      routine.pausedReason === 'failures'
        ? s.routinePausedFailures
        : routine.pausedReason === 'agent'
          ? s.routinePausedAgent
          : routine.pausedReason === 'finished'
            ? s.routineFinished
            : w.pausedSince(whenWords(routine.updatedAt, now, language, s)),
    );
  } else if (agentPaused) parts.push(s.routineAgentPaused);
  else if (routine.waits != null && !routine.running) {
    parts.push(waitWords(routine.waits, now, language, s, w));
  }
  return parts.join(' · ');
}

/** What a run waits for: "waits until 3:00 am", "waits until tomorrow at 3:00 am". */
export function waitWords(
  wait: ToolWait,
  now: number,
  language: Language,
  s: AgentsStrings,
  w: ScheduleStrings,
): string {
  if (wait.for === 'signIn') return w.waitsSignIn;
  if (wait.until === null) return w.waitsLimit;
  const midnight = (time: number): number => new Date(time).setHours(0, 0, 0, 0);
  const days = Math.round((midnight(wait.until) - midnight(now)) / DAY);
  const time = clock(wait.until, language);
  if (days <= 0) return w.waitsUntilTime(time);
  if (days === 1) return w.waitsUntilDay(s.whenTomorrow(time));
  return w.waitsUntilDay(whenWords(wait.until, now, language, s));
}

/**
 * A fire held back (one run at a time), naming the run that held it: "Skipped the 9:00 am run:
 * the 8:00 am run of Headlines was still going".
 */
export function heldWords(
  at: number,
  hold: RunHold,
  name: string,
  language: Language,
  w: ScheduleStrings,
): string {
  const said = hold.reason === 'waiting' ? w.heldWaiting : w.heldRunning;
  return said(clock(at, language), clock(hold.since, language), name);
}

/** What a mark in "Before" says on hover: what happened, when, and why when it was skipped or failed. */
export function markWords(
  run: RoutineRun,
  name: string,
  now: number,
  language: Language,
  s: AgentsStrings,
  w: ScheduleStrings,
): { readonly mark: Mark; readonly line: string } | null {
  const mark = markOf(run);
  if (mark === null) return null;
  // A fire held back (one run at a time): which fire, and which run held it.
  const hold = run.heldBy ?? null;
  if (mark === 'skipped' && hold !== null) {
    return { mark, line: heldWords(run.scheduledFor, hold, name, language, w) };
  }
  const when = pastWords(run.startedAt ?? run.scheduledFor, now, language, s);
  const line =
    mark === 'ran'
      ? w.markRan(when)
      : mark === 'news'
        ? w.markNews(when)
        : mark === 'failed'
          ? w.markFailed(when)
          : run.outcome === 'missed'
            ? w.markMissed(when)
            : w.markSkipped(when);
  // Why, for a failed or skipped run: what the run recorded.
  const why = mark === 'failed' || mark === 'skipped' ? run.error : null;
  return { mark, line: why === null || why === '' ? line : w.markWhy(line, why) };
}
