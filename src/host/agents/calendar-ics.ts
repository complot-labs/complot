/**
 * Reads a calendar in iCalendar format (RFC 5545) as services publish it, and
 * says which events fall in a stretch of time: repeated events are laid out,
 * their cancelled and moved occurrences respected, and every time is worked
 * out in the time zone the event was written in.
 *
 * A "wall" is a time as a clock on the wall shows it, kept as the milliseconds
 * that UTC would have at that reading; an instant is a real moment.
 */

type Wall = number;

export interface CalendarEvent {
  /** Stable for the event and its occurrence. */
  readonly id: string;
  readonly title: string;
  /** The moment it starts and ends (ms); for a whole-day event, midnight in the reader's zone. */
  readonly start: number;
  readonly end: number;
  readonly allDay: boolean;
  /** The day it starts, for a whole-day event (`YYYY-MM-DD`). */
  readonly day: string | null;
  readonly place: string;
  readonly notes: string;
  readonly link: string;
  /** The person's time is taken by it. */
  readonly busy: boolean;
}

const DAY = 86_400_000;

// ------------------------------------------------------------------ lines

interface Line {
  readonly name: string;
  readonly params: Readonly<Record<string, string>>;
  readonly value: string;
}

interface Block {
  readonly kind: string;
  readonly lines: Line[];
  readonly blocks: Block[];
}

/** One content line: `NAME;PARAM=value:VALUE`, a quoted parameter kept whole. */
function lineOf(text: string): Line | null {
  let quoted = false;
  let colon = -1;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') quoted = !quoted;
    else if (ch === ':' && !quoted) {
      colon = i;
      break;
    }
  }
  if (colon < 0) return null;
  const [name = '', ...rest] = text.slice(0, colon).split(';');
  const params: Record<string, string> = {};
  for (const part of rest) {
    const at = part.indexOf('=');
    if (at > 0) params[part.slice(0, at).toUpperCase()] = part.slice(at + 1).replace(/^"|"$/g, '');
  }
  return { name: name.toUpperCase(), params, value: text.slice(colon + 1) };
}

/** The whole file as blocks; null when it is not a calendar. */
function parse(text: string): Block | null {
  const lines = text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
  const root: Block = { kind: '', lines: [], blocks: [] };
  const stack = [root];
  for (const raw of lines) {
    const line = lineOf(raw);
    if (line === null) continue;
    const top = stack.at(-1) as Block;
    if (line.name === 'BEGIN') {
      const block: Block = { kind: line.value.trim().toUpperCase(), lines: [], blocks: [] };
      top.blocks.push(block);
      stack.push(block);
    } else if (line.name === 'END') {
      if (stack.length > 1) stack.pop();
    } else top.lines.push(line);
  }
  return root.blocks.find((block) => block.kind === 'VCALENDAR') ?? null;
}

/** Whether what a server answered is a calendar at all. */
export function isCalendar(text: string): boolean {
  return /^\uFEFF?\s*BEGIN:VCALENDAR/i.test(text);
}

const find = (block: Block, name: string): Line | undefined =>
  block.lines.find((line) => line.name === name);

const unquoted = (value: string): string =>
  value.replace(/\\([nN,;\\])/g, (_all, ch: string) => (ch === 'n' || ch === 'N' ? '\n' : ch));

const words = (block: Block, name: string, limit: number): string => {
  const value = unquoted(find(block, name)?.value ?? '').trim();
  return value.length > limit ? `${value.slice(0, limit - 1).trimEnd()}…` : value;
};

// ------------------------------------------------------------------- rules

interface Rule {
  readonly freq: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';
  readonly interval: number;
  readonly count: number | null;
  readonly until: { readonly wall: Wall; readonly utc: boolean; readonly date: boolean } | null;
  /** Weekdays (0 is Sunday), with the n-th of its month or year when given (0: every one). */
  readonly days: readonly { readonly day: number; readonly nth: number }[];
  readonly monthDays: readonly number[];
  readonly months: readonly number[];
  readonly positions: readonly number[];
  readonly weekStart: number;
}

const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

/** `20261221T150000Z`, `20261221T150000` or `20261221` as a wall time. */
function wallOf(value: string): { wall: Wall; utc: boolean; date: boolean } | null {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(value.trim());
  if (m === null) return null;
  const n = (i: number): number => Number(m[i] ?? 0);
  return {
    wall: Date.UTC(n(1), n(2) - 1, n(3), n(4), n(5), n(6)),
    utc: m[7] === 'Z',
    date: m[4] === undefined,
  };
}

function ruleOf(value: string): Rule | null {
  const parts = new Map(
    value.split(';').map((part): [string, string] => {
      const at = part.indexOf('=');
      return [part.slice(0, at).toUpperCase(), part.slice(at + 1)];
    }),
  );
  const freq = parts.get('FREQ')?.toUpperCase();
  if (freq !== 'DAILY' && freq !== 'WEEKLY' && freq !== 'MONTHLY' && freq !== 'YEARLY') return null;
  // Rules no calendar service writes for people: their first occurrence stands alone.
  if (['BYWEEKNO', 'BYYEARDAY', 'BYHOUR', 'BYMINUTE'].some((name) => parts.has(name))) return null;
  const numbers = (name: string): number[] =>
    (parts.get(name) ?? '')
      .split(',')
      .map(Number)
      .filter((n) => Number.isInteger(n) && n !== 0);
  const days = (parts.get('BYDAY') ?? '').split(',').flatMap((part) => {
    const m = /^([+-]?\d{1,2})?(SU|MO|TU|WE|TH|FR|SA)$/.exec(part.trim().toUpperCase());
    return m === null ? [] : [{ day: WEEKDAYS.indexOf(m[2] ?? ''), nth: Number(m[1] ?? 0) }];
  });
  const count = Number(parts.get('COUNT') ?? '');
  return {
    freq,
    interval: Math.max(1, Math.trunc(Number(parts.get('INTERVAL') ?? 1)) || 1),
    count: Number.isInteger(count) && count > 0 ? count : null,
    until: parts.has('UNTIL') ? wallOf(parts.get('UNTIL') ?? '') : null,
    days,
    monthDays: numbers('BYMONTHDAY'),
    months: numbers('BYMONTH'),
    positions: numbers('BYSETPOS'),
    weekStart: Math.max(0, WEEKDAYS.indexOf((parts.get('WKST') ?? 'MO').toUpperCase())),
  };
}

const monthLength = (year: number, month: number): number =>
  new Date(Date.UTC(year, month + 1, 0)).getUTCDate();

/** The days of one stretch (a month, a whole year) a rule names, as walls at midnight. */
function daysIn(rule: Rule, year: number, months: readonly number[], fallback: number): Wall[] {
  const out: Wall[] = [];
  // An n-th weekday counts within the month, or within the year for a yearly rule with no month.
  const wholeYear = rule.freq === 'YEARLY' && rule.months.length === 0 && rule.days.length > 0;
  const spans = wholeYear
    ? [
        {
          from: Date.UTC(year, 0, 1),
          length: (Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / DAY,
        },
      ]
    : months.map((month) => ({
        from: Date.UTC(year, month, 1),
        length: monthLength(year, month),
      }));
  for (const span of spans) {
    const named = new Set(rule.monthDays.map((n) => (n > 0 ? n : span.length + n + 1)));
    for (let index = 0; index < span.length; index++) {
      const at = span.from + index * DAY;
      const weekday = new Date(at).getUTCDay();
      if (named.size > 0 && !named.has(new Date(at).getUTCDate())) continue;
      if (rule.days.length > 0) {
        const fits = rule.days.some(({ day, nth }) => {
          if (day !== weekday) return false;
          if (nth === 0) return true;
          return nth > 0
            ? Math.floor(index / 7) + 1 === nth
            : Math.floor((span.length - 1 - index) / 7) + 1 === -nth;
        });
        if (!fits) continue;
      }
      if (named.size === 0 && rule.days.length === 0) {
        if (new Date(at).getUTCDate() !== fallback) continue;
      }
      out.push(at);
    }
  }
  return out;
}

/** The walls of one repetition: a day, a week, a month or a year of the rule. */
function step(rule: Rule, start: Wall, n: number): Wall[] {
  const time = ((start % DAY) + DAY) % DAY;
  const day = start - time;
  const date = new Date(day);
  const allows = (at: Wall): boolean =>
    rule.months.length === 0 || rule.months.includes(new Date(at).getUTCMonth() + 1);
  let days: Wall[];
  if (rule.freq === 'DAILY') {
    const at = day + n * rule.interval * DAY;
    const when = new Date(at);
    const last = monthLength(when.getUTCFullYear(), when.getUTCMonth());
    const onMonthDay =
      rule.monthDays.length === 0 ||
      rule.monthDays.some((m) => (m > 0 ? m : last + m + 1) === when.getUTCDate());
    const onWeekday = rule.days.length === 0 || rule.days.some((d) => d.day === when.getUTCDay());
    days = onMonthDay && onWeekday ? [at] : [];
  } else if (rule.freq === 'WEEKLY') {
    const back = (date.getUTCDay() - rule.weekStart + 7) % 7;
    const week = day - back * DAY + n * rule.interval * 7 * DAY;
    const named = rule.days.length === 0 ? [date.getUTCDay()] : rule.days.map((d) => d.day);
    days = [0, 1, 2, 3, 4, 5, 6]
      .map((offset) => week + offset * DAY)
      .filter((at) => named.includes(new Date(at).getUTCDay()));
  } else if (rule.freq === 'MONTHLY') {
    const month = date.getUTCMonth() + n * rule.interval;
    const year = date.getUTCFullYear() + Math.floor(month / 12);
    days = daysIn(rule, year, [((month % 12) + 12) % 12], date.getUTCDate());
  } else {
    const months = rule.months.length > 0 ? rule.months.map((m) => m - 1) : [date.getUTCMonth()];
    days = daysIn(
      rule,
      date.getUTCFullYear() + n * rule.interval,
      [...months].sort((a, b) => a - b),
      date.getUTCDate(),
    );
  }
  let kept = days.filter(allows);
  if (rule.positions.length > 0) {
    const all = kept;
    kept = rule.positions
      .map((p) => all[p > 0 ? p - 1 : all.length + p])
      .filter((at): at is Wall => at !== undefined)
      .sort((a, b) => a - b);
  }
  return kept.map((at) => at + time);
}

/** The longest and the shortest one repetition of a rule can be. */
const LONGEST: Readonly<Record<Rule['freq'], number>> = {
  DAILY: DAY,
  WEEKLY: 7 * DAY,
  MONTHLY: 31 * DAY,
  YEARLY: 366 * DAY,
};
const SHORTEST: Readonly<Record<Rule['freq'], number>> = {
  DAILY: DAY,
  WEEKLY: 7 * DAY,
  MONTHLY: 30 * DAY,
  YEARLY: 365 * DAY,
};
const MOST_STEPS = 20_000;

/**
 * The walls a rule gives from `start` on, in order, until `stop` says one is
 * past what is wanted. `from`: nothing before it is needed.
 */
function* occurrences(
  rule: Rule,
  start: Wall,
  from: Wall,
  stop: (wall: Wall) => boolean,
): Generator<Wall> {
  let left = rule.count ?? Number.POSITIVE_INFINITY;
  // Without a count nothing past has to be counted: begin near what is wanted.
  const skipped =
    rule.count === null && from > start
      ? Math.max(0, Math.floor((from - start) / (LONGEST[rule.freq] * rule.interval)) - 1)
      : 0;
  for (let n = skipped, steps = 0; steps < MOST_STEPS; n++, steps++) {
    for (const wall of step(rule, start, n)) {
      if (wall < start) continue;
      if (stop(wall)) return;
      if (left-- <= 0) return;
      yield wall;
    }
    // A stretch with no day in it (February 30) still has to end some time.
    if (stop(start + (n + 1) * rule.interval * SHORTEST[rule.freq] - 62 * DAY)) return;
  }
}

// ------------------------------------------------------------------- zones

/** What a wall time in a zone is as a moment. */
type Zone = (wall: Wall) => number;

const UTC: Zone = (wall) => wall;

const formats = new Map<string, Intl.DateTimeFormat | null>();

function formatOf(name: string): Intl.DateTimeFormat | null {
  let format = formats.get(name);
  if (format === undefined) {
    try {
      format = new Intl.DateTimeFormat('en-US', {
        timeZone: name,
        hourCycle: 'h23',
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        hour: 'numeric',
        minute: 'numeric',
        second: 'numeric',
      });
    } catch {
      format = null;
    }
    formats.set(name, format);
  }
  return format;
}

/** What a clock in a named zone shows at a moment. */
function wallAt(format: Intl.DateTimeFormat, at: number): Wall {
  const parts: Record<string, number> = {};
  for (const part of format.formatToParts(at)) parts[part.type] = Number(part.value);
  return Date.UTC(
    parts.year ?? 0,
    (parts.month ?? 1) - 1,
    parts.day ?? 1,
    parts.hour ?? 0,
    parts.minute ?? 0,
    parts.second ?? 0,
  );
}

/** A zone by its name in the system's own list (`America/Asuncion`); null when it has none. */
export function namedZone(name: string): Zone | null {
  const format = formatOf(name);
  if (format === null) return null;
  return (wall) => {
    const first = wall - (wallAt(format, wall) - wall);
    // Around a change of the clock the first guess can be off by the change itself.
    return wall - (wallAt(format, first) - first);
  };
}

const offsetOf = (value: string | undefined): number => {
  const m = /^([+-])(\d{2})(\d{2})(\d{2})?$/.exec(value?.trim() ?? '');
  if (m === null) return 0;
  const ms = (Number(m[2]) * 3600 + Number(m[3]) * 60 + Number(m[4] ?? 0)) * 1000;
  return m[1] === '-' ? -ms : ms;
};

/** A zone the calendar describes itself: when each of its clocks begins, and its offset. */
function describedZone(block: Block): Zone {
  const clocks = block.blocks
    .filter((one) => one.kind === 'STANDARD' || one.kind === 'DAYLIGHT')
    .map((one) => ({
      start: wallOf(find(one, 'DTSTART')?.value ?? '')?.wall ?? 0,
      offset: offsetOf(find(one, 'TZOFFSETTO')?.value),
      rule: ruleOf(find(one, 'RRULE')?.value ?? ''),
    }));
  const latest = (clock: (typeof clocks)[number], wall: Wall): Wall | null => {
    if (clock.start > wall) return null;
    if (clock.rule === null) return clock.start;
    let last = clock.start;
    for (const at of occurrences(clock.rule, clock.start, wall, (next) => next > wall)) last = at;
    return last;
  };
  return (wall) => {
    let best: { at: Wall; offset: number } | null = null;
    for (const clock of clocks) {
      const at = latest(clock, wall);
      if (at !== null && (best === null || at > best.at)) best = { at, offset: clock.offset };
    }
    return wall - (best?.offset ?? clocks[0]?.offset ?? 0);
  };
}

// ------------------------------------------------------------------ events

const DURATION = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/;

function durationOf(value: string): number | null {
  const m = DURATION.exec(value.trim());
  if (m === null) return null;
  const n = (i: number): number => Number(m[i] ?? 0);
  return ((n(2) * 7 + n(3)) * 24 * 3600 + n(4) * 3600 + n(5) * 60 + n(6)) * 1000;
}

const dayOf = (wall: Wall): string => new Date(wall).toISOString().slice(0, 10);

interface Moment {
  readonly wall: Wall;
  readonly date: boolean;
  readonly zone: Zone;
}

/** The events of a calendar that touch `[from, to)`, in order. `zone` is the reader's own. */
export function eventsBetween(
  text: string,
  from: number,
  to: number,
  zone: string,
  limit = 500,
): readonly CalendarEvent[] {
  const calendar = parse(text);
  if (calendar === null) return [];
  const own = namedZone(zone) ?? UTC;
  const described = new Map<string, Zone>();
  for (const block of calendar.blocks) {
    if (block.kind !== 'VTIMEZONE') continue;
    const name = find(block, 'TZID')?.value ?? '';
    if (name !== '') described.set(name, namedZone(name) ?? describedZone(block));
  }
  const momentOf = (line: Line | undefined, value = line?.value ?? ''): Moment | null => {
    const at = wallOf(value);
    if (line === undefined || at === null) return null;
    if (at.utc) return { wall: at.wall, date: false, zone: UTC };
    const name = line.params.TZID;
    const written = name === undefined ? own : (described.get(name) ?? namedZone(name) ?? own);
    // A whole day is that day wherever the reader is.
    return { wall: at.wall, date: at.date, zone: at.date ? own : written };
  };

  const series = new Map<string, { masters: Block[]; moved: Block[] }>();
  for (const block of calendar.blocks) {
    if (block.kind !== 'VEVENT') continue;
    const uid = find(block, 'UID')?.value ?? `${series.size}`;
    const one = series.get(uid) ?? { masters: [], moved: [] };
    (find(block, 'RECURRENCE-ID') === undefined ? one.masters : one.moved).push(block);
    series.set(uid, one);
  }

  const out: CalendarEvent[] = [];
  const add = (block: Block, uid: string, wall: Wall, at: Moment, length: number): void => {
    const start = at.zone(wall);
    const end = at.date ? at.zone(wall + length) : start + length;
    if (end <= from && !(end === start && start >= from)) return;
    if (start >= to) return;
    const status = find(block, 'STATUS')?.value.toUpperCase();
    if (status === 'CANCELLED') return;
    const link =
      find(block, 'X-GOOGLE-CONFERENCE')?.value ??
      find(block, 'X-MICROSOFT-SKYPETEAMSMEETINGURL')?.value ??
      find(block, 'URL')?.value ??
      '';
    out.push({
      id: `${uid}/${at.date ? dayOf(wall) : new Date(start).toISOString()}`,
      title: words(block, 'SUMMARY', 200),
      start,
      end,
      allDay: at.date,
      day: at.date ? dayOf(wall) : null,
      place: words(block, 'LOCATION', 200),
      notes: words(block, 'DESCRIPTION', 600),
      link: link.trim().slice(0, 400),
      busy:
        find(block, 'TRANSP')?.value.toUpperCase() !== 'TRANSPARENT' &&
        find(block, 'X-MICROSOFT-CDO-BUSYSTATUS')?.value.toUpperCase() !== 'FREE',
    });
  };
  const lengthOf = (block: Block, start: Moment): number => {
    const end = momentOf(find(block, 'DTEND'));
    if (end !== null) {
      return Math.max(
        0,
        start.date ? end.wall - start.wall : end.zone(end.wall) - start.zone(start.wall),
      );
    }
    const given = durationOf(find(block, 'DURATION')?.value ?? '');
    return given ?? (start.date ? DAY : 0);
  };

  for (const [uid, { masters, moved }] of series) {
    if (out.length >= limit * 4) break;
    const replaced = new Set<number>();
    for (const block of moved) {
      const was = momentOf(find(block, 'RECURRENCE-ID'));
      if (was !== null) replaced.add(was.zone(was.wall));
      const start = momentOf(find(block, 'DTSTART'));
      if (start !== null) add(block, uid, start.wall, start, lengthOf(block, start));
    }
    for (const block of masters) {
      const start = momentOf(find(block, 'DTSTART'));
      if (start === null) continue;
      const length = lengthOf(block, start);
      const gone = new Set(replaced);
      for (const line of block.lines) {
        if (line.name !== 'EXDATE') continue;
        for (const value of line.value.split(',')) {
          const at = momentOf(line, value);
          if (at !== null) gone.add(at.zone(at.wall));
        }
      }
      const rule = ruleOf(find(block, 'RRULE')?.value ?? '');
      if (rule === null) {
        if (!gone.has(start.zone(start.wall))) add(block, uid, start.wall, start, length);
        continue;
      }
      const until = rule.until;
      const past = (wall: Wall): boolean => {
        if (until !== null) {
          const ended = until.utc
            ? start.zone(wall) > until.wall
            : wall > until.wall + (until.date && !start.date ? DAY - 1 : 0);
          if (ended) return true;
        }
        return start.zone(wall) >= to;
      };
      // A day of slack on each side: the window is in moments, the rule in walls.
      for (const wall of occurrences(rule, start.wall, from - length - 2 * DAY, past)) {
        if (gone.has(start.zone(wall))) continue;
        add(block, uid, wall, start, length);
        if (out.length >= limit * 4) break;
      }
    }
  }
  return out.sort((a, b) => a.start - b.start || a.end - b.end).slice(0, limit);
}

// --------------------------------------------------------------- free time

export interface FreeStretch {
  readonly start: number;
  readonly end: number;
}

/** What a clock in the reader's zone shows at a moment (`2026-12-21T15:00`). */
export function localTime(at: number, zone: string): string {
  const format = formatOf(zone);
  return new Date(format === null ? at : wallAt(format, at)).toISOString().slice(0, 16);
}

/**
 * The stretches of at least `minutes` with nothing in them, day by day between
 * two hours of the day. A whole-day event takes the day only when it says the
 * person is busy.
 */
export function freeBetween(
  events: readonly CalendarEvent[],
  days: readonly string[],
  hours: { readonly from: number; readonly to: number },
  minutes: number,
  zone: string,
  now: number,
): readonly FreeStretch[] {
  const own = namedZone(zone) ?? UTC;
  const taken = events.filter((event) => event.busy).sort((a, b) => a.start - b.start);
  const out: FreeStretch[] = [];
  for (const day of days) {
    const midnight = Date.parse(`${day}T00:00:00Z`);
    if (!Number.isFinite(midnight)) continue;
    let at = Math.max(now, own(midnight + hours.from * 3_600_000));
    const close = own(midnight + hours.to * 3_600_000);
    const free = (until: number): void => {
      if (until - at >= minutes * 60_000) out.push({ start: at, end: until });
    };
    for (const event of taken) {
      if (event.end <= at) continue;
      if (event.start >= close) break;
      if (event.start > at) free(event.start);
      at = Math.max(at, event.end);
    }
    if (at < close) free(close);
  }
  return out;
}
