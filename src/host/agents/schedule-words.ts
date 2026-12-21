/**
 * A schedule as an agent writes it for its routine tools: one short line ("daily 09:00",
 * "every 2 hours 09:00-18:00 mon-fri") in place of an object of ten fields, which every session
 * paid for three times over. Strict: times are on a 24-hour clock (or say am or pm), and a word
 * that means nothing here is an error with the forms to choose from, never a guess. The object
 * the tools took before is still read, as is the same object written as text.
 */
import type { RoutineSchedule, Weekday } from '../../shared/agents';
import { ToolError } from '../tools/types';

/** The forms, as the tool's argument says them. */
export const SCHEDULE_FORMS =
  '"once 2026-12-24T09:00", "every 15 minutes", "every 2 hours 09:00-18:00 mon-fri", "daily 09:00", "weekly mon,thu 18:00", "monthly 1 08:00" or "cron 0 9 * * 1-5"';

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
const DAY = '(?:sun|mon|tue|wed|thu|fri|sat)[a-z]*';
const DAY_RANGE = new RegExp(`\\b(${DAY})\\s*(?:-|–|to|through)\\s*(${DAY})\\b`, 'g');
const DAY_ALONE = new RegExp(`\\b${DAY}\\b`, 'g');
const CLOCK = '(\\d{1,2})(?::(\\d{2}))?\\s*(am|pm)?';
const WINDOW = new RegExp(
  `(?:\\b(?:from|between)\\s+)?\\b${CLOCK}\\s*(?:-|–|to|and|until)\\s*${CLOCK}\\b`,
);
const TIME = /\b(\d{1,2}):(\d{2})\s*(am|pm)?\b|\b(\d{1,2})\s*(am|pm)\b/;
/** Words that only join the others. */
const JOINERS = /\b(?:at|on|the|of|and|each|every|day|days|month|week|local|time|between|from)\b/g;

/** Hours in the units an interval may be said in. */
const HOURS: Readonly<Record<string, number>> = { h: 1, d: 24, w: 168 };

function wrong(text: string): ToolError {
  return new ToolError(
    `schedule "${text.slice(0, 80)}" is not understood. Write ${SCHEDULE_FORMS}`,
  );
}

/** `9`, `09:30`, `6 pm` as `HH:mm`; `null` when it is no time of the day. */
function clock(hour: string | undefined, minute: string | undefined, half: string | undefined) {
  let h = Number(hour);
  const m = Number(minute ?? '0');
  if (half !== undefined) {
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (half === 'pm' ? 12 : 0);
  }
  if (h > 23 || m > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** The schedule in a line of words, not yet checked (`parseSchedule` does that). */
export function scheduleFromWords(raw: string): unknown {
  const text = raw.trim();
  if (text.startsWith('{')) {
    try {
      return scheduleFrom(JSON.parse(text));
    } catch (error) {
      if (error instanceof ToolError) throw error;
      throw wrong(raw);
    }
  }
  const cron = /^(?:cron:?\s+)?(@\w+|[\d*][\d*/,-]*(?:\s+[\w*/,-]+){4})$/i.exec(text);
  if (cron !== null) return { kind: 'cron', expression: cron[1] };
  const named = /^cron:?\s+(.+)$/i.exec(text);
  if (named !== null) return { kind: 'cron', expression: named[1] };
  const once =
    /^(?:once|on|at)?:?\s*(\d{4}-\d{2}-\d{2})(?:T|\s+(?:at\s+)?)(\d{1,2}):(\d{2})(?::00)?$/i;
  const dated = once.exec(text);
  if (dated !== null) {
    return { kind: 'once', at: `${dated[1]}T${(dated[2] ?? '').padStart(2, '0')}:${dated[3]}` };
  }

  let rest = text.toLowerCase();
  const take = (shape: RegExp): RegExpExecArray | null => {
    const found = shape.exec(rest);
    if (found !== null)
      rest = `${rest.slice(0, found.index)} ${rest.slice(found.index + found[0].length)}`;
    return found;
  };
  const count = take(
    /\bevery\s+(?:(\d+|an?|one|other)\s+)?(minutes?|mins?|hours?|hrs?|days?|weeks?)\b/,
  );
  const hourly = count === null ? take(/\bhourly\b/) : null;
  const unit = hourly !== null ? 'h' : (count?.[2]?.[0] ?? '');
  // "Every day" and "every week" are a daily and a weekly time, not an interval.
  const single = count !== null && count[1] === undefined && (unit === 'd' || unit === 'w');
  const interval = hourly !== null || (count !== null && !single);
  const monthly = take(/\b(?:monthly|every\s+month|each\s+month)\b/) !== null;
  const window = interval ? take(WINDOW) : null;
  const at = window === null ? take(TIME) : null;
  const days = daysIn(take, () => rest);
  take(/\b(?:daily|weekly)\b/);
  const dayOfMonth = monthly ? take(/\b(\d{1,2})(?:st|nd|rd|th)?\b/) : null;
  if (rest.replace(JOINERS, ' ').replace(/[\s,.]+/g, '') !== '') throw wrong(raw);

  if (interval) {
    if (at !== null) throw wrong(raw);
    const said = count?.[1];
    const n = said === undefined ? 1 : said === 'other' ? 2 : /^\d/.test(said) ? Number(said) : 1;
    const from = window === null ? null : clock(window[1], window[2], window[3]);
    const to = window === null ? null : clock(window[4], window[5], window[6]);
    if (window !== null && (from === null || to === null)) throw wrong(raw);
    return {
      kind: 'interval',
      every: unit === 'm' ? n : n * (HOURS[unit] ?? 1),
      unit: unit === 'm' ? 'minutes' : 'hours',
      from,
      to,
      days: days.length === 0 ? null : days,
    };
  }
  const time =
    at === null
      ? null
      : at[1] !== undefined
        ? clock(at[1], at[2], at[3])
        : clock(at[4], '00', at[5]);
  if (time === null) throw wrong(raw);
  if (monthly) {
    if (dayOfMonth === null || days.length > 0) throw wrong(raw);
    return { kind: 'monthly', day: Number(dayOfMonth[1]), time };
  }
  if (days.length > 0) return { kind: 'weekly', days, time };
  if (/\bweekly\b|\bevery\s+week\b/i.test(text)) throw wrong(raw);
  if (!/\bdaily\b|\bevery\s*day\b/i.test(text)) throw wrong(raw);
  return { kind: 'daily', time };
}

function daysIn(take: (shape: RegExp) => RegExpExecArray | null, rest: () => string): Weekday[] {
  const days = new Set<number>();
  const index = (word: string | undefined): number =>
    DAYS.indexOf((word ?? '').slice(0, 3) as (typeof DAYS)[number]);
  if (take(/\b(?:every\s+)?week\s?days?\b/) !== null)
    for (const day of [1, 2, 3, 4, 5]) days.add(day);
  if (take(/\bweekends?\b/) !== null) for (const day of [0, 6]) days.add(day);
  for (const found of [...rest().matchAll(DAY_RANGE)]) {
    const to = index(found[2]);
    for (let day = index(found[1]); ; day = (day + 1) % 7) {
      days.add(day);
      if (day === to) break;
    }
  }
  while (take(new RegExp(DAY_RANGE.source)) !== null);
  for (const found of rest().matchAll(DAY_ALONE)) days.add(index(found[0]));
  while (take(new RegExp(DAY_ALONE.source)) !== null);
  return [...days].sort((a, b) => a - b) as Weekday[];
}

/** The schedule a routine tool was given: its line of words, or the object it took before. */
export function scheduleFrom(raw: unknown): RoutineSchedule | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw === 'string') return scheduleFromWords(raw) as RoutineSchedule;
  const s = raw as Record<string, unknown>;
  // Fill what a model may leave out, so the schedule parser sees a full shape.
  if (s.kind === 'interval') {
    return { from: null, to: null, days: null, ...s } as unknown as RoutineSchedule;
  }
  return s as unknown as RoutineSchedule;
}
