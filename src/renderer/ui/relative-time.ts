export type TimeUnit = 'now' | 'minutes' | 'hours' | 'days' | 'weeks' | 'months' | 'years';

export interface RelativeParts {
  readonly unit: TimeUnit;
  readonly n: number;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** The age of a moment in its largest sensible unit: "now", 2m, 3h, 4d, 2w, 5mo, 1y. Future moments read as "now". */
export function relativeParts(then: number, now: number): RelativeParts {
  const age = now - then;
  if (age < MINUTE) return { unit: 'now', n: 0 };
  if (age < HOUR) return { unit: 'minutes', n: Math.floor(age / MINUTE) };
  if (age < DAY) return { unit: 'hours', n: Math.floor(age / HOUR) };
  if (age < 7 * DAY) return { unit: 'days', n: Math.floor(age / DAY) };
  if (age < 30 * DAY) return { unit: 'weeks', n: Math.floor(age / (7 * DAY)) };
  if (age < 365 * DAY) return { unit: 'months', n: Math.floor(age / (30 * DAY)) };
  return { unit: 'years', n: Math.floor(age / (365 * DAY)) };
}
