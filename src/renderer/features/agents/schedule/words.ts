/**
 * How the schedule says a routine's life, its time zone and its runs, in the
 * app's language. Times are the app's everywhere ("9:00 am", "9:00").
 */
import type { Routine, RoutineRun } from '../../../../shared/agents';
import type { Language } from '../../../../shared/i18n';
import { type Life, untilParts } from '../../../../shared/routine-life';
import { clock, clockOf, whenWords } from '../format';
import type { AgentsStrings } from '../strings';
import { type Mark, markOf } from './model';
import type { ScheduleStrings } from './strings';

/** This computer's time zone. */
export function localZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** "Dec 13", "13 dic": a local date `YYYY-MM-DD`, read the same in any zone. */
export function dateWords(date: string, language: Language): string {
  const [year, month, day] = date.split('-').map(Number);
  if (year === undefined || month === undefined || day === undefined) return date;
  return new Intl.DateTimeFormat(language, {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(Date.UTC(year, month - 1, day, 12));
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

/** "New York time", when a routine keeps another zone than this computer's. */
export function zoneWords(routine: Routine, w: ScheduleStrings): string | null {
  return routine.timeZone === localZone() ? null : w.otherZone(zoneName(routine.timeZone));
}

/** What a mark in "Before" says on hover: what happened, when, and why when it was skipped or failed. */
export function markWords(
  run: RoutineRun,
  now: number,
  language: Language,
  s: AgentsStrings,
  w: ScheduleStrings,
): { readonly mark: Mark; readonly line: string } | null {
  const mark = markOf(run);
  if (mark === null) return null;
  // A fire held back (one run at a time) reads as the room reads it: which fire, and why.
  const hold = run.heldBy ?? null;
  if (mark === 'skipped' && hold !== null) {
    const held = hold.reason === 'waiting' ? s.heldWaiting : s.heldRunning;
    return { mark, line: held(clock(run.scheduledFor, language)) };
  }
  const when = whenWords(run.startedAt ?? run.scheduledFor, now, language, s);
  const line =
    mark === 'ran'
      ? w.markRan(when)
      : mark === 'news'
        ? w.markNews(when)
        : mark === 'failed'
          ? w.markFailed(when)
          : w.markSkipped(when);
  // Why, for a failed or skipped run: what the run recorded.
  const why = mark === 'failed' || mark === 'skipped' ? run.error : null;
  return { mark, line: why === null || why === '' ? line : w.markWhy(line, why) };
}
