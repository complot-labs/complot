/**
 * The math under the kit's date field: a month laid out in weeks from Monday, the moves the
 * keys make, and a date written whole ("December 20", "20 de diciembre"), the one way a date
 * is written in the app. Dates are local days, `YYYY-MM-DD`, read the same in any zone.
 */
import type { Language } from '../../shared/i18n';

const pad = (value: number): string => String(value).padStart(2, '0');

/** `YYYY-MM-DD` of a UTC noon instant. */
const isoOf = (at: Date): string =>
  `${at.getUTCFullYear()}-${pad(at.getUTCMonth() + 1)}-${pad(at.getUTCDate())}`;

/** Noon UTC of a local day, so no zone moves it across midnight. */
export function noonOf(date: string): Date {
  const [year = 1970, month = 1, day = 1] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day, 12));
}

const plusDays = (date: string, days: number): string => {
  const at = noonOf(date);
  at.setUTCDate(at.getUTCDate() + days);
  return isoOf(at);
};

/** The same day a number of months on, kept inside the month ("January 31" + 1 is "February 28"). */
export function plusMonths(date: string, months: number): string {
  const at = noonOf(date);
  const day = at.getUTCDate();
  at.setUTCDate(1);
  at.setUTCMonth(at.getUTCMonth() + months);
  const last = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 0, 12)).getUTCDate();
  at.setUTCDate(Math.min(day, last));
  return isoOf(at);
}

/** Monday is 0. */
const weekdayOf = (date: string): number => (noonOf(date).getUTCDay() + 6) % 7;

/** The weeks that hold the month of `date`, Monday first, each of seven days. */
export function monthDays(date: string): string[][] {
  const first = `${date.slice(0, 7)}-01`;
  const start = plusDays(first, -weekdayOf(first));
  const last = plusMonths(first, 1);
  const weeks: string[][] = [];
  let cursor = start;
  while (cursor < last) {
    const week: string[] = [];
    for (let day = 0; day < 7; day++) {
      week.push(cursor);
      cursor = plusDays(cursor, 1);
    }
    weeks.push(week);
  }
  return weeks;
}

/** Where a key moves the focused day; `null` for a key that does not move it. */
export function moved(date: string, key: string): string | null {
  switch (key) {
    case 'ArrowRight':
      return plusDays(date, 1);
    case 'ArrowLeft':
      return plusDays(date, -1);
    case 'ArrowDown':
      return plusDays(date, 7);
    case 'ArrowUp':
      return plusDays(date, -7);
    case 'PageDown':
      return plusMonths(date, 1);
    case 'PageUp':
      return plusMonths(date, -1);
    case 'Home':
      return plusDays(date, -weekdayOf(date));
    case 'End':
      return plusDays(date, 6 - weekdayOf(date));
    default:
      return null;
  }
}

/** "December 20"; "January 3, 2027" when it is not this year. */
export function dateWords(date: string, language: Language, thisYear: number): string {
  const at = noonOf(date);
  return new Intl.DateTimeFormat(language, {
    month: 'long',
    day: 'numeric',
    ...(at.getUTCFullYear() === thisYear ? {} : { year: 'numeric' }),
    timeZone: 'UTC',
  }).format(at);
}

/** "December 2026", "diciembre de 2026": a month's heading. */
export function monthWords(date: string, language: Language): string {
  return new Intl.DateTimeFormat(language, {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(noonOf(date));
}

/** A day's own number, and its whole name for a reader of the grid. */
export const dayNumber = (date: string): number => noonOf(date).getUTCDate();

export function dayName(date: string, language: Language): string {
  return new Intl.DateTimeFormat(language, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(noonOf(date));
}

/** The narrow names of the week's days, Monday first: "M", "T" … */
export function weekHeads(language: Language): string[] {
  // 2024-01-01 was a Monday.
  return Array.from({ length: 7 }, (_, day) =>
    new Intl.DateTimeFormat(language, { weekday: 'narrow', timeZone: 'UTC' }).format(
      Date.UTC(2024, 0, 1 + day, 12),
    ),
  );
}
