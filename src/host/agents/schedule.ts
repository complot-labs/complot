import type { RoutineSchedule, Weekday } from '../../shared/agents';

/**
 * Schedule math for routines, pure: no clock, no timers. Every function takes
 * the instant to count from. Local times are read in the routine's time zone
 * through `Intl`, so daylight-saving rules are the operating system's own.
 *
 * A local time a daylight-saving change skips runs as much later as the change
 * (02:30 on a spring-forward night runs at 03:30); a local time that happens
 * twice runs the first time.
 */

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** How far ahead a search looks: long enough for "29 February on a Monday". */
const MAX_DAYS = 366 * 30;

export type ScheduleErrorCode =
  | 'shape'
  | 'time'
  | 'date'
  | 'zone'
  | 'interval'
  | 'days'
  | 'day'
  | 'cron'
  | 'never';

/** A schedule that cannot be used. `detail` names the part, in the schedule's own terms. */
export class ScheduleError extends Error {
  override readonly name = 'ScheduleError';
  readonly code: ScheduleErrorCode;
  readonly detail: string;

  constructor(code: ScheduleErrorCode, detail: string) {
    super(`${code}: ${detail}`);
    this.code = code;
    this.detail = detail;
  }
}

// -------------------------------------------------------------- time zones

interface LocalDate {
  readonly year: number;
  /** 1–12 */
  readonly month: number;
  readonly day: number;
}

interface WallTime extends LocalDate {
  readonly hour: number;
  readonly minute: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let found = formatters.get(timeZone);
  if (found === undefined) {
    found = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    // Bounded by the zones in use; a handful in practice.
    if (formatters.size > 64) formatters.clear();
    formatters.set(timeZone, found);
  }
  return found;
}

export function isTimeZone(timeZone: string): boolean {
  if (timeZone === '' || timeZone.length > 64) return false;
  try {
    formatter(timeZone);
    return true;
  } catch {
    return false;
  }
}

/** This computer's time zone. */
export function systemTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** The local wall time of an instant in a zone, to the second. */
export function wallOf(
  instant: number,
  timeZone: string,
): WallTime & { readonly second: number; readonly weekday: Weekday } {
  const parts = formatter(timeZone).formatToParts(new Date(instant));
  const get = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((part) => part.type === type)?.value ?? '0');
  const year = get('year');
  const month = get('month');
  const day = get('day');
  return {
    year,
    month,
    day,
    hour: get('hour'),
    minute: get('minute'),
    second: get('second'),
    weekday: weekdayOf({ year, month, day }),
  };
}

/** Local time minus universal time at an instant, in milliseconds. */
function offsetAt(instant: number, timeZone: string): number {
  const wall = wallOf(instant, timeZone);
  const local = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second);
  return local - Math.floor(instant / SECOND) * SECOND;
}

function utcOf(wall: WallTime): number {
  return Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute);
}

function sameWall(a: WallTime, b: WallTime): boolean {
  return (
    a.year === b.year &&
    a.month === b.month &&
    a.day === b.day &&
    a.hour === b.hour &&
    a.minute === b.minute
  );
}

/**
 * The instant a local wall time happens in a zone. Skipped by a change: as
 * much later as the change. Twice: the first time (`later` picks the second).
 */
export function instantOf(
  wall: WallTime,
  timeZone: string,
  prefer: 'earlier' | 'later' = 'earlier',
): number {
  const local = utcOf(wall);
  const before = offsetAt(local - DAY, timeZone);
  const after = offsetAt(local + DAY, timeZone);
  const valid = [...new Set([local - before, local - after])]
    .filter((instant) => sameWall(wallOf(instant, timeZone), wall))
    .sort((a, b) => a - b);
  if (valid.length > 0) return (prefer === 'earlier' ? valid[0] : valid.at(-1)) as number;
  // In a gap: counted with the offset before the change, it lands that much later.
  return local - before;
}

// ------------------------------------------------------------------ dates

function weekdayOf(date: LocalDate): Weekday {
  return new Date(Date.UTC(date.year, date.month - 1, date.day)).getUTCDay() as Weekday;
}

function addDays(date: LocalDate, days: number): LocalDate {
  const moved = new Date(Date.UTC(date.year, date.month - 1, date.day + days));
  return { year: moved.getUTCFullYear(), month: moved.getUTCMonth() + 1, day: moved.getUTCDate() };
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * Converts minutes of one local day to instants. Most days have one offset
 * from start to end, and that is plain arithmetic; a day with a change goes
 * through {@link instantOf} for each time.
 */
function dayClock(date: LocalDate, timeZone: string): (minuteOfDay: number) => number {
  const start = instantOf({ ...date, hour: 0, minute: 0 }, timeZone);
  const end = instantOf({ ...date, hour: 23, minute: 59 }, timeZone);
  const startOffset = offsetAt(start, timeZone);
  const fixed = startOffset === offsetAt(end, timeZone) ? startOffset : null;
  return (minuteOfDay) => {
    const wall = { ...date, hour: Math.floor(minuteOfDay / 60), minute: minuteOfDay % 60 };
    return fixed === null ? instantOf(wall, timeZone) : utcOf(wall) - fixed;
  };
}

/**
 * The first instant after `after` on a day `matches` accepts, at one of
 * `minutes` (minutes of the day, ascending).
 */
function firstAfter(
  after: number,
  timeZone: string,
  matches: (date: LocalDate, weekday: Weekday) => boolean,
  minutes: (date: LocalDate) => readonly number[],
): number | null {
  const start = wallOf(after, timeZone);
  // A day before, for a change that moves part of yesterday's times past `after`.
  let date = addDays(start, -1);
  for (let index = 0; index <= MAX_DAYS; index++, date = addDays(date, 1)) {
    if (!matches(date, weekdayOf(date))) continue;
    const at = dayClock(date, timeZone);
    let best: number | null = null;
    for (const minute of minutes(date)) {
      const instant = at(minute);
      if (instant > after && (best === null || instant < best)) best = instant;
    }
    if (best !== null) return best;
  }
  return null;
}

// ----------------------------------------------------------------- parsing

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):([0-5]\d)$/;

/** Minutes since midnight of `HH:mm`. */
export function minutesOf(time: string): number {
  const match = TIME.exec(time);
  if (match === null) throw new ScheduleError('time', time);
  return Number(match[1]) * 60 + Number(match[2]);
}

function wallOfDateTime(text: string): WallTime {
  const match = DATE_TIME.exec(text);
  if (match === null) throw new ScheduleError('date', text);
  const [year, month, day, hour, minute] = match.slice(1).map(Number) as [
    number,
    number,
    number,
    number,
    number,
  ];
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
    throw new ScheduleError('date', text);
  }
  return { year, month, day, hour, minute };
}

function weekdays(value: unknown, allowNull: boolean): Weekday[] | null {
  if (value === null && allowNull) return null;
  if (!Array.isArray(value) || value.length === 0 || value.length > 7) {
    throw new ScheduleError('days', String(value));
  }
  const days = [...new Set(value)];
  if (
    !days.every((day) => typeof day === 'number' && Number.isInteger(day) && day >= 0 && day <= 6)
  ) {
    throw new ScheduleError('days', days.join(','));
  }
  return (days as Weekday[]).sort((a, b) => a - b);
}

/** Checks a schedule that crossed a boundary (RPC, a tool call) and returns a clean copy. */
export function parseSchedule(raw: unknown): RoutineSchedule {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new ScheduleError('shape', 'not an object');
  }
  const s = raw as Record<string, unknown>;
  const time = (value: unknown): string => {
    if (typeof value !== 'string') throw new ScheduleError('time', String(value));
    minutesOf(value);
    return value;
  };
  switch (s.kind) {
    case 'once': {
      if (typeof s.at !== 'string') throw new ScheduleError('date', String(s.at));
      wallOfDateTime(s.at);
      return { kind: 'once', at: s.at };
    }
    case 'interval': {
      const every = s.every;
      const unit = s.unit;
      if (unit !== 'minutes' && unit !== 'hours') throw new ScheduleError('interval', String(unit));
      const max = unit === 'minutes' ? 7 * 24 * 60 : 7 * 24;
      // No floor beyond the clock's own minute: how often is the person's choice.
      const min = 1;
      if (typeof every !== 'number' || !Number.isInteger(every) || every < min || every > max) {
        throw new ScheduleError('interval', `${String(every)} ${unit}`);
      }
      const from = s.from ?? null;
      const to = s.to ?? null;
      if ((from === null) !== (to === null)) throw new ScheduleError('time', 'from/to');
      if (from !== null && time(from) === time(to))
        throw new ScheduleError('time', `${from}-${to}`);
      return {
        kind: 'interval',
        every,
        unit,
        from: from as string | null,
        to: to as string | null,
        days: weekdays(s.days ?? null, true),
      };
    }
    case 'daily':
      return { kind: 'daily', time: time(s.time) };
    case 'weekly':
      return { kind: 'weekly', days: weekdays(s.days, false) ?? [], time: time(s.time) };
    case 'monthly': {
      const day = s.day;
      if (typeof day !== 'number' || !Number.isInteger(day) || day < 1 || day > 31) {
        throw new ScheduleError('day', String(day));
      }
      return { kind: 'monthly', day, time: time(s.time) };
    }
    case 'cron': {
      if (typeof s.expression !== 'string' || s.expression.length > 200) {
        throw new ScheduleError('cron', String(s.expression));
      }
      parseCron(s.expression);
      return { kind: 'cron', expression: s.expression.trim() };
    }
    default:
      throw new ScheduleError('shape', String(s.kind));
  }
}

// -------------------------------------------------------------------- cron

export interface CronSpec {
  readonly minutes: readonly number[];
  readonly hours: readonly number[];
  readonly days: ReadonlySet<number>;
  readonly months: ReadonlySet<number>;
  readonly weekdays: ReadonlySet<number>;
  /** Day and weekday fields that start with `*` do not restrict (the other one decides). */
  readonly anyDay: boolean;
  readonly anyWeekday: boolean;
}

const MACROS: Readonly<Record<string, string>> = {
  '@yearly': '0 0 1 1 *',
  '@annually': '0 0 1 1 *',
  '@monthly': '0 0 1 * *',
  '@weekly': '0 0 * * 0',
  '@daily': '0 0 * * *',
  '@midnight': '0 0 * * *',
  '@hourly': '0 * * * *',
};
const MONTH_NAMES = [
  'JAN',
  'FEB',
  'MAR',
  'APR',
  'MAY',
  'JUN',
  'JUL',
  'AUG',
  'SEP',
  'OCT',
  'NOV',
  'DEC',
];
const DAY_NAMES = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];

interface FieldSpec {
  readonly name: string;
  readonly min: number;
  readonly max: number;
  readonly names?: readonly string[];
  /** The first value of the names list. */
  readonly namesFrom?: number;
}

const FIELDS: readonly FieldSpec[] = [
  { name: 'minute', min: 0, max: 59 },
  { name: 'hour', min: 0, max: 23 },
  { name: 'day', min: 1, max: 31 },
  { name: 'month', min: 1, max: 12, names: MONTH_NAMES, namesFrom: 1 },
  // 7 is Sunday too.
  { name: 'weekday', min: 0, max: 7, names: DAY_NAMES, namesFrom: 0 },
];

function cronValue(text: string, field: FieldSpec): number {
  const upper = text.toUpperCase();
  const named = field.names?.indexOf(upper) ?? -1;
  if (named >= 0) return named + (field.namesFrom ?? 0);
  if (!/^\d{1,2}$/.test(text)) throw new ScheduleError('cron', `${field.name}: ${text}`);
  const value = Number(text);
  if (value < field.min || value > field.max) {
    throw new ScheduleError('cron', `${field.name}: ${text}`);
  }
  return value;
}

function cronField(text: string, field: FieldSpec): Set<number> {
  const values = new Set<number>();
  for (const item of text.split(',')) {
    const [range, stepText, extra] = item.split('/');
    if (range === undefined || range === '' || extra !== undefined) {
      throw new ScheduleError('cron', `${field.name}: ${item}`);
    }
    let step = 1;
    if (stepText !== undefined) {
      if (!/^\d{1,2}$/.test(stepText) || Number(stepText) < 1) {
        throw new ScheduleError('cron', `${field.name}: ${item}`);
      }
      step = Number(stepText);
    }
    let low: number;
    let high: number;
    if (range === '*') {
      low = field.min;
      high = field.max;
    } else if (range.includes('-')) {
      const [a, b, more] = range.split('-');
      if (a === undefined || b === undefined || more !== undefined) {
        throw new ScheduleError('cron', `${field.name}: ${item}`);
      }
      low = cronValue(a, field);
      high = cronValue(b, field);
      if (high < low) throw new ScheduleError('cron', `${field.name}: ${item}`);
    } else {
      low = cronValue(range, field);
      high = stepText === undefined ? low : field.max;
    }
    for (let value = low; value <= high; value += step) values.add(value);
  }
  return values;
}

export function parseCron(expression: string): CronSpec {
  const trimmed = expression.trim();
  const expanded = MACROS[trimmed.toLowerCase()] ?? trimmed;
  const parts = expanded.split(/\s+/);
  if (parts.length !== 5) throw new ScheduleError('cron', expression);
  const [minutes, hours, days, months, weekdays] = parts.map((part, index) =>
    cronField(part, FIELDS[index] as FieldSpec),
  ) as [Set<number>, Set<number>, Set<number>, Set<number>, Set<number>];
  return {
    minutes: [...minutes].sort((a, b) => a - b),
    hours: [...hours].sort((a, b) => a - b),
    days,
    months,
    weekdays: new Set([...weekdays].map((day) => (day === 7 ? 0 : day))),
    anyDay: (parts[2] as string).startsWith('*'),
    anyWeekday: (parts[4] as string).startsWith('*'),
  };
}

function cronDayMatches(spec: CronSpec, date: LocalDate, weekday: Weekday): boolean {
  if (!spec.months.has(date.month)) return false;
  const dayHit = spec.days.has(date.day);
  const weekdayHit = spec.weekdays.has(weekday);
  if (spec.anyDay && spec.anyWeekday) return true;
  if (spec.anyDay) return weekdayHit;
  if (spec.anyWeekday) return dayHit;
  return dayHit || weekdayHit;
}

// ------------------------------------------------------------------- next

/**
 * The first run strictly after `after`, or `null` when there is none (a
 * one-time routine whose time passed, a cron that never matches). `anchor` is
 * when an interval without allowed hours started counting.
 */
export function nextRun(
  schedule: RoutineSchedule,
  timeZone: string,
  after: number,
  anchor: number,
): number | null {
  switch (schedule.kind) {
    case 'once': {
      const at = instantOf(wallOfDateTime(schedule.at), timeZone);
      return at > after ? at : null;
    }
    case 'daily': {
      const minute = minutesOf(schedule.time);
      return firstAfter(
        after,
        timeZone,
        () => true,
        () => [minute],
      );
    }
    case 'weekly': {
      const minute = minutesOf(schedule.time);
      const days = new Set<number>(schedule.days);
      return firstAfter(
        after,
        timeZone,
        (_date, weekday) => days.has(weekday),
        () => [minute],
      );
    }
    case 'monthly': {
      const minute = minutesOf(schedule.time);
      return firstAfter(
        after,
        timeZone,
        (date) => date.day === Math.min(schedule.day, daysInMonth(date.year, date.month)),
        () => [minute],
      );
    }
    case 'cron': {
      const spec = parseCron(schedule.expression);
      const minutes: number[] = [];
      for (const hour of spec.hours)
        for (const minute of spec.minutes) minutes.push(hour * 60 + minute);
      return firstAfter(
        after,
        timeZone,
        (date, weekday) => cronDayMatches(spec, date, weekday),
        () => minutes,
      );
    }
    case 'interval':
      return nextInterval(schedule, timeZone, after, anchor);
  }
}

function nextInterval(
  schedule: Extract<RoutineSchedule, { kind: 'interval' }>,
  timeZone: string,
  after: number,
  anchor: number,
): number {
  const step = schedule.every * (schedule.unit === 'minutes' ? MINUTE : HOUR);
  if (schedule.from === null && schedule.days === null) {
    // Counted from the anchor in elapsed time: daylight saving does not matter.
    const k = after < anchor ? 1 : Math.floor((after - anchor) / step) + 1;
    return anchor + k * step;
  }
  const from = minutesOf(schedule.from ?? '00:00');
  const to = minutesOf(schedule.to ?? '23:59');
  const days = schedule.days === null ? null : new Set<number>(schedule.days);
  let date = addDays(wallOf(after, timeZone), -1);
  for (let index = 0; index <= MAX_DAYS; index++, date = addDays(date, 1)) {
    if (days !== null && !days.has(weekdayOf(date))) continue;
    const start = instantOf({ ...date, hour: Math.floor(from / 60), minute: from % 60 }, timeZone);
    const endDate = to <= from ? addDays(date, 1) : date;
    const end = instantOf(
      { ...endDate, hour: Math.floor(to / 60), minute: to % 60 },
      timeZone,
      'later',
    );
    const candidate =
      after < start ? start : start + (Math.floor((after - start) / step) + 1) * step;
    if (candidate <= end) return candidate;
  }
  // Unreachable: every allowed weekday comes back within a week.
  throw new ScheduleError('never', 'interval');
}

/** The next `count` runs after `after`, for a preview. */
export function upcoming(
  schedule: RoutineSchedule,
  timeZone: string,
  after: number,
  anchor: number,
  count: number,
): number[] {
  const times: number[] = [];
  let cursor = after;
  for (let index = 0; index < count; index++) {
    const next = nextRun(schedule, timeZone, cursor, anchor);
    if (next === null) break;
    times.push(next);
    cursor = next;
  }
  return times;
}

const DAY_WORDS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** One line for an agent to read (its tools answer in English; the agent speaks the person's language). */
export function describeSchedule(schedule: RoutineSchedule, timeZone: string): string {
  const zone = `(${timeZone})`;
  switch (schedule.kind) {
    case 'once':
      return `once at ${schedule.at.replace('T', ' ')} ${zone}`;
    case 'daily':
      return `every day at ${schedule.time} ${zone}`;
    case 'weekly':
      return `every ${schedule.days.map((d) => DAY_WORDS[d]).join(', ')} at ${schedule.time} ${zone}`;
    case 'monthly':
      return `every month on day ${schedule.day} at ${schedule.time} ${zone}`;
    case 'cron':
      return `cron "${schedule.expression}" ${zone}`;
    case 'interval': {
      const days =
        schedule.days === null ? '' : ` on ${schedule.days.map((d) => DAY_WORDS[d]).join(', ')}`;
      const hours = schedule.from === null ? '' : ` from ${schedule.from} to ${schedule.to}`;
      return `every ${schedule.every} ${schedule.unit}${hours}${days} ${zone}`;
    }
  }
}

// ------------------------------------------------------------------- lives

/**
 * The instant an `until` life ends: the end of the minute it names
 * (`YYYY-MM-DDTHH:mm`, local in the zone), so a run due at that minute still runs.
 */
export function endInstant(at: string, timeZone: string): number {
  return instantOf(wallOfDateTime(at), timeZone, 'later') + MINUTE - 1;
}

// ------------------------------------------------------------- occurrences

/** Counting stops here: a schedule this dense in one range is "many". */
const MAX_COUNT = 5000;

/**
 * The runs of a schedule in `[from, to)`: the first `cap` times and how many
 * there are, the same instants `nextRun` gives one at a time. An interval is
 * counted by arithmetic, one window a day, and a calendar schedule one local
 * day at a time, so a routine every five minutes, or a cron line with dozens
 * of times a day, costs about what a daily one does.
 */
export function occurrences(
  schedule: RoutineSchedule,
  timeZone: string,
  from: number,
  to: number,
  anchor: number,
  cap: number,
): { times: number[]; count: number } {
  if (schedule.kind === 'interval') {
    return intervalOccurrences(schedule, timeZone, from, to, anchor, cap);
  }
  if (schedule.kind !== 'once') return calendarOccurrences(schedule, timeZone, from, to, cap);
  const times: number[] = [];
  let count = 0;
  let cursor = from - 1;
  while (count < MAX_COUNT) {
    const next = nextRun(schedule, timeZone, cursor, anchor);
    if (next === null || next >= to) break;
    if (times.length < cap) times.push(next);
    count++;
    cursor = next;
  }
  return { times, count };
}

/** Whether local date `a` comes after `b`. */
function laterDay(a: LocalDate, b: LocalDate): boolean {
  if (a.year !== b.year) return a.year > b.year;
  if (a.month !== b.month) return a.month > b.month;
  return a.day > b.day;
}

/** The instants a calendar schedule runs at on one local day, ascending, without repeats. */
function dayRuns(
  schedule: Exclude<RoutineSchedule, { kind: 'once' | 'interval' }>,
  timeZone: string,
  date: LocalDate,
): number[] {
  const weekday = weekdayOf(date);
  let minutes: readonly number[];
  switch (schedule.kind) {
    case 'daily':
      minutes = [minutesOf(schedule.time)];
      break;
    case 'weekly':
      if (!(schedule.days as readonly number[]).includes(weekday)) return [];
      minutes = [minutesOf(schedule.time)];
      break;
    case 'monthly':
      if (date.day !== Math.min(schedule.day, daysInMonth(date.year, date.month))) return [];
      minutes = [minutesOf(schedule.time)];
      break;
    case 'cron': {
      const spec = parseCron(schedule.expression);
      if (!cronDayMatches(spec, date, weekday)) return [];
      const list: number[] = [];
      for (const hour of spec.hours)
        for (const minute of spec.minutes) list.push(hour * 60 + minute);
      minutes = list;
      break;
    }
  }
  const at = dayClock(date, timeZone);
  return [...new Set(minutes.map(at))].sort((a, b) => a - b);
}

function calendarOccurrences(
  schedule: Exclude<RoutineSchedule, { kind: 'once' | 'interval' }>,
  timeZone: string,
  from: number,
  to: number,
  cap: number,
): { times: number[]; count: number } {
  const found = new Set<number>();
  const last = wallOf(to, timeZone);
  // A day before, as `nextRun` does: a change can move part of yesterday's times into range.
  let date = addDays(wallOf(from, timeZone), -1);
  for (let index = 0; index < 400 && !laterDay(date, last); index++, date = addDays(date, 1)) {
    for (const instant of dayRuns(schedule, timeZone, date)) {
      if (instant >= from && instant < to) found.add(instant);
    }
  }
  const sorted = [...found].sort((a, b) => a - b);
  return { times: sorted.slice(0, cap), count: sorted.length };
}

function intervalOccurrences(
  schedule: Extract<RoutineSchedule, { kind: 'interval' }>,
  timeZone: string,
  from: number,
  to: number,
  anchor: number,
  cap: number,
): { times: number[]; count: number } {
  const step = schedule.every * (schedule.unit === 'minutes' ? MINUTE : HOUR);
  const times: number[] = [];
  let count = 0;
  const take = (start: number, end: number): void => {
    // The steps of [start, end] (inclusive) that fall in [from, to).
    const low = Math.max(start, from);
    const high = Math.min(end, to - 1);
    if (high < low) return;
    const first = start + Math.ceil((low - start) / step) * step;
    if (first > high) return;
    const n = Math.floor((high - first) / step) + 1;
    for (let k = 0; k < n && times.length < cap; k++) times.push(first + k * step);
    count += n;
  };
  if (schedule.from === null && schedule.days === null) {
    // Counted from the anchor; the first run is one step after it.
    take(anchor + step, Number.MAX_SAFE_INTEGER);
    return { times, count };
  }
  const fromMinute = minutesOf(schedule.from ?? '00:00');
  const toMinute = minutesOf(schedule.to ?? '23:59');
  const days = schedule.days === null ? null : new Set<number>(schedule.days);
  const last = wallOf(to, timeZone);
  let date = addDays(wallOf(from, timeZone), -1);
  for (let index = 0; index < 400 && !laterDay(date, last); index++, date = addDays(date, 1)) {
    if (days !== null && !days.has(weekdayOf(date))) continue;
    const start = instantOf(
      { ...date, hour: Math.floor(fromMinute / 60), minute: fromMinute % 60 },
      timeZone,
    );
    const endDate = toMinute <= fromMinute ? addDays(date, 1) : date;
    const end = instantOf(
      { ...endDate, hour: Math.floor(toMinute / 60), minute: toMinute % 60 },
      timeZone,
      'later',
    );
    take(start, end);
  }
  return { times, count };
}

/** Local midnight of the day an instant falls on, in a zone, and of the days after it. */
export function dayStarts(from: number, days: number, timeZone: string): number[] {
  const first = wallOf(from, timeZone);
  const out: number[] = [];
  for (let index = 0; index <= days; index++) {
    const date = addDays(first, index);
    out.push(instantOf({ ...date, hour: 0, minute: 0 }, timeZone));
  }
  return out;
}
