/** Times and schedules in plain words. */
import type { RoutineSchedule, Weekday } from '../../../shared/agents';
import { dayOfYear } from '../../../shared/format';
import { clockTime, type Language } from '../../../shared/i18n';
import type { AgentsStrings } from './strings';

type Words = { readonly [K in keyof AgentsStrings]: AgentsStrings[K] };

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

function dayStart(at: number): number {
  const date = new Date(at);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

export function clock(at: number, language: Language): string {
  return clockTime(at, language);
}

/**
 * From one time to another, as the language writes it: what both times end with (" am")
 * is said once, at the end ("4:01–4:03 am").
 */
export function clockRange(from: number, to: number, language: Language): string {
  const start = clock(from, language);
  const end = clock(to, language);
  const head = /^(.*\d)(\D*)$/.exec(start);
  const tail = /\d(\D*)$/.exec(end);
  const suffix = head?.[2] ?? '';
  if (head?.[1] !== undefined && suffix.trim() !== '' && tail?.[1] === suffix) {
    return `${head[1]}–${end}`;
  }
  return `${start}–${end}`;
}

/** `HH:mm` as the language writes a time of day. */
export function clockOf(time: string, language: Language): string {
  const [hours, minutes] = time.split(':').map(Number);
  if (hours === undefined || minutes === undefined || Number.isNaN(hours + minutes)) return time;
  return clock(new Date(2000, 0, 1, hours, minutes).getTime(), language);
}

/** The day of a separator: Today, Yesterday, a weekday within the week, else the date. */
export function dayLabel(at: number, now: number, language: Language, s: Words): string {
  const days = Math.round((dayStart(now) - dayStart(at)) / DAY);
  if (days === 0) return s.today;
  if (days === 1) return s.yesterday;
  const sameYear = new Date(at).getFullYear() === new Date(now).getFullYear();
  if (days > 1 && days < 7) {
    return new Intl.DateTimeFormat(language, { weekday: 'long' }).format(at);
  }
  return new Intl.DateTimeFormat(language, {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  }).format(at);
}

/** A moment near now, in words: "in 12 min", "tomorrow at 9:00", "Mon at 9:00", "Dec 12 at 9:00". */
export function whenWords(at: number, now: number, language: Language, s: Words): string {
  const delta = at - now;
  if (delta >= 0 && delta < MINUTE) return s.whenNow;
  if (delta >= MINUTE && delta < 60 * MINUTE) return s.whenInMinutes(Math.round(delta / MINUTE));
  if (delta < 0 && delta > -60 * MINUTE) return s.whenAgoMinutes(Math.round(-delta / MINUTE));
  const days = Math.round((dayStart(at) - dayStart(now)) / DAY);
  const time = clock(at, language);
  if (days === 0) return s.whenToday(time);
  if (days === 1) return s.whenTomorrow(time);
  if (days === -1) return s.whenYesterday(time);
  const near = Math.abs(days) < 7;
  // A sentence: the month and its day never part at a line's end.
  const day = near
    ? new Intl.DateTimeFormat(language, { weekday: 'long' }).format(at)
    : dayOfYear(at, language);
  return s.whenDay(day, time);
}

/**
 * A day of the year, written whole, the one way a date is written: "December 14",
 * "14 de diciembre" (a short month reads as another word: "mar"). Inside a sentence the
 * words of a date never part at a line's end: there it is `dayOfYear`.
 */
export function dateOf(at: number, language: Language, timeZone?: string): string {
  return new Intl.DateTimeFormat(language, {
    month: 'long',
    day: 'numeric',
    ...(timeZone === undefined ? {} : { timeZone }),
  }).format(at);
}

/** The short name of a weekday (0 is Sunday). */
export function weekdayName(
  day: Weekday,
  language: Language,
  width: 'long' | 'short' | 'narrow' = 'short',
): string {
  // 2023-01-01 was a Sunday.
  return new Intl.DateTimeFormat(language, { weekday: width }).format(new Date(2023, 0, 1 + day));
}

/** Days in a sentence, whole and Monday first: "Monday, Wednesday, and Friday". */
function dayList(days: readonly Weekday[], language: Language): string {
  const sorted = [...days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
  return new Intl.ListFormat(language, { style: 'long', type: 'conjunction' }).format(
    sorted.map((day) => weekdayName(day, language, 'long')),
  );
}

const sameDays = (days: readonly Weekday[], set: readonly Weekday[]): boolean =>
  days.length === set.length && set.every((day) => days.includes(day));

/**
 * A schedule as a sentence, the one way it is written: "Weekdays at 9:00 am". Where its
 * moment is said beside it (a row's time), a one-time schedule is only "Once" (`timed`).
 */
export function scheduleWords(
  schedule: RoutineSchedule,
  language: Language,
  s: Words,
  timed = false,
): string {
  switch (schedule.kind) {
    case 'once': {
      if (timed) return s.schedOnceBare;
      const at = new Date(schedule.at).getTime();
      if (Number.isNaN(at)) return s.schedOnce(schedule.at);
      return s.schedOnce(s.whenDay(dateOf(at, language), clock(at, language)));
    }
    case 'interval': {
      const parts = [
        schedule.unit === 'hours'
          ? s.schedEveryHours(schedule.every)
          : s.schedEveryMinutes(schedule.every),
      ];
      if (schedule.from !== null && schedule.to !== null) {
        parts.push(
          s.schedBetween(clockOf(schedule.from, language), clockOf(schedule.to, language)),
        );
      }
      if (schedule.days !== null && schedule.days.length > 0 && schedule.days.length < 7) {
        // One way to write a schedule everywhere: "on weekdays", never the five days named.
        parts.push(
          sameDays(schedule.days, [1, 2, 3, 4, 5])
            ? s.schedOnWeekdays
            : sameDays(schedule.days, [0, 6])
              ? s.schedOnWeekends
              : s.schedOn(dayList(schedule.days, language)),
        );
      }
      return parts.join(' ');
    }
    case 'daily':
      return s.schedDaily(clockOf(schedule.time, language));
    case 'weekly': {
      const time = clockOf(schedule.time, language);
      if (schedule.days.length === 7) return s.schedDaily(time);
      if (sameDays(schedule.days, [1, 2, 3, 4, 5])) return s.schedWeekdays(time);
      if (sameDays(schedule.days, [0, 6])) return s.schedWeekends(time);
      return s.schedWeekly(dayList(schedule.days, language), time);
    }
    case 'monthly':
      return s.schedMonthly(schedule.day, clockOf(schedule.time, language));
    case 'cron':
      return s.schedCron(schedule.expression);
  }
}

/** A size in bytes, short. */
export function sizeWords(bytes: number, language: Language): string {
  const units = ['byte', 'kilobyte', 'megabyte', 'gigabyte'] as const;
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return new Intl.NumberFormat(language, {
    style: 'unit',
    unit: units[unit] as string,
    unitDisplay: unit === 0 ? 'long' : 'short',
    maximumFractionDigits: value < 10 && unit > 0 ? 1 : 0,
  }).format(value);
}
