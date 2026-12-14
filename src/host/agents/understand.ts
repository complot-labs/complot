/**
 * Reads what a person writes in the schedule's one field, in English or
 * Spanish: what to do, when, and how long ("Every weekday at 9 summarise my
 * inbox", "Mañana a las 5 de la tarde recordarme llamar al banco", "every 2
 * hours until the bets are settled, check the bets"). The when-words are taken
 * out; what is left is what to do, as written. Nothing is saved from here: the
 * field shows the reading first, or what is missing, what it could not place,
 * or what is not a real time.
 *
 * Hours said without am/pm or a part of the day are read as people say them:
 * 1 to 6 are afternoon ("at 5" is 5 pm), 7 to 12 as written; written with a
 * leading zero ("05:30") or past 12, they are a 24-hour clock.
 */
import type { RoutineSchedule, ScheduleReading, Weekday } from '../../shared/agents';
import type { Language } from '../../shared/i18n';
import type { Life } from '../../shared/routine-life';
import { nextRun, parseSchedule, upcoming, wallOf } from './schedule';

interface Span {
  readonly start: number;
  readonly end: number;
}

interface Time {
  readonly hour: number;
  readonly minute: number;
}

interface LocalDay {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

/** What one language's words found, before it becomes a schedule. */
interface Found {
  readonly spans: Span[];
  time: Time | null;
  /** A part of the day ("in the morning"): the hour when none is given. */
  part: Time | null;
  /** Words that name a time or a date that does not exist, or one already gone. */
  invalid: string | null;
  interval: { every: number; unit: 'minutes' | 'hours' } | null;
  window: { from: Time; to: Time } | null;
  days: Weekday[] | null;
  monthly: number | null;
  date: LocalDay | null;
  /** "in 20 minutes": that long from now. */
  inMs: number | null;
  life: Life | null;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DEFAULT_TIME: Time = { hour: 9, minute: 0 };
const NAME_LIMIT = 40;

const pad = (value: number): string => String(value).padStart(2, '0');
const hhmm = (time: Time): string => `${pad(time.hour)}:${pad(time.minute)}`;
const plain = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '');

// ------------------------------------------------------------ the words

const EN_DAYS: readonly string[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const ES_DAYS: readonly string[] = [
  'domingo',
  'lunes',
  'martes',
  'miercoles',
  'jueves',
  'viernes',
  'sabado',
];
const EN_MONTHS: readonly string[] = [
  'jan',
  'feb',
  'mar',
  'apr',
  'may',
  'jun',
  'jul',
  'aug',
  'sep',
  'oct',
  'nov',
  'dec',
];
const ES_MONTHS: readonly string[] = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
];

const EN_NUMBERS: Readonly<Record<string, number>> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  fifteen: 15,
  twenty: 20,
  thirty: 30,
};
const ES_NUMBERS: Readonly<Record<string, number>> = {
  un: 1,
  una: 1,
  uno: 1,
  dos: 2,
  tres: 3,
  cuatro: 4,
  cinco: 5,
  seis: 6,
  siete: 7,
  ocho: 8,
  nueve: 9,
  diez: 10,
  once: 11,
  doce: 12,
  quince: 15,
  veinte: 20,
  treinta: 30,
};

const EN_HOUR_WORD = 'one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve';
const ES_HOUR_WORD = 'una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce';
const EN_COUNT =
  '\\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty|thirty';
const ES_COUNT =
  '\\d+|un|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|doce|quince|veinte|treinta';

/** The edges of a word, accented letters included. */
const NL = '(?<![\\p{L}\\d])';
const NR = '(?![\\p{L}\\d])';

const EN_DAY = '(?:sun|mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?)(?:day)?';
const ES_DAY = '(?:lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bados?|domingos?)';
const EN_MONTH =
  '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?';
const ES_MONTH =
  '(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)';

/** A time. Groups: hour (digits or a word), minute, am/pm. */
const EN_TIME = `(\\d{1,2}|${EN_HOUR_WORD})(?:[:.](\\d{2}))?\\s*(a\\.?m\\.?|p\\.?m\\.?)?`;
/** A time. Groups: hour, minute, am/pm, part of the day. */
const ES_TIME = `(\\d{1,2}|${ES_HOUR_WORD})(?:[:.](\\d{2}))?(?:\\s*(?:hs|h|horas)${NR})?\\s*(a\\.?\\s?m\\.?|p\\.?\\s?m\\.?)?(?:\\s+de\\s+la\\s+(mañana|manana|tarde|noche|madrugada))?`;

/**
 * Words that would have changed the schedule had they been read: left in what
 * to do, they mean a when was not understood.
 */
const LEFT_EN = new RegExp(
  `${NL}(?:(?:every|each)\\s+(?:other\\s+|second\\s+|few\\s+|(?:${EN_COUNT})\\s+)?(?:minute|min|hour|day|week|month|year|fortnight|morning|evening|night|weekday|weekend|${EN_DAY})s?|fortnightly|biweekly|yesterday|\\d{1,2}(?::\\d{2})?\\s*(?:am|pm)|o'clock|at\\s+\\d{1,2}(?::\\d{2})?)${NR}`,
  'u',
);
const LEFT_ES = new RegExp(
  `${NL}(?:cada\\s+(?:otro\\s+|otra\\s+|(?:${ES_COUNT})\\s+)?(?:minuto|hora|d[ií]a|semana|mes|año|quincena|mañana|tarde|noche|${ES_DAY})s?|todos\\s+los\\s+(?:d[ií]as|meses|años|${ES_DAY})|todas\\s+las\\s+(?:semanas|mañanas|tardes|noches)|ayer|anteayer|a\\s+las?\\s+\\d{1,2}|quincenal(?:mente)?)${NR}`,
  'u',
);

function numberOf(word: string, language: Language): number | null {
  if (/^\d+$/.test(word)) return Number(word);
  return (language === 'es' ? ES_NUMBERS : EN_NUMBERS)[word] ?? null;
}

function dayIndex(word: string, language: Language): Weekday | null {
  const w = plain(word.trim());
  const at =
    language === 'es'
      ? ES_DAYS.findIndex((d) => d === w || `${d}s` === w)
      : EN_DAYS.indexOf(w.slice(0, 3));
  return at < 0 ? null : (at as Weekday);
}

function monthIndex(word: string, language: Language): number | null {
  const w = plain(word).replace(/\.$/, '').replace('setiembre', 'septiembre');
  const at = language === 'es' ? ES_MONTHS.indexOf(w) : EN_MONTHS.indexOf(w.slice(0, 3));
  return at < 0 ? null : at + 1;
}

/**
 * An hour and minute as said. `part`: a part of the day said with it ("de la
 * tarde"). `evening`: the text speaks of the evening ("tonight at 9").
 */
function timeOf(
  hourText: string,
  minuteText: string | undefined,
  half: string | undefined,
  part: string | undefined,
  evening: boolean,
  language: Language,
): Time | string {
  const written = `${hourText}${minuteText === undefined ? '' : `:${minuteText}`}`;
  const said = numberOf(hourText, language);
  if (said === null) return written;
  let hour = said;
  const minute = minuteText === undefined ? 0 : Number(minuteText);
  const h = half?.replace(/[.\s]/g, '');
  if (minute > 59 || hour > 24 || (h !== undefined && (hour > 12 || hour === 0))) return written;
  if (hour === 24) hour = 0;
  if (h === 'pm') return { hour: hour < 12 ? hour + 12 : hour, minute };
  if (h === 'am') return { hour: hour === 12 ? 0 : hour, minute };
  const p = part === 'manana' ? 'mañana' : part;
  if (p === 'tarde') return { hour: hour < 12 ? hour + 12 : hour, minute };
  if (p === 'noche') {
    return { hour: hour === 12 ? 0 : hour < 6 ? hour : hour < 12 ? hour + 12 : hour, minute };
  }
  if (p === 'mañana' || p === 'madrugada') return { hour: hour === 12 ? 0 : hour, minute };
  if (hourText.startsWith('0') || hour === 0 || hour > 12) return { hour, minute };
  if (evening && hour < 12) return { hour: hour + 12, minute };
  if (hour >= 1 && hour <= 6) return { hour: hour + 12, minute };
  return { hour, minute };
}

/** Finds a pattern where nothing was found yet, records its span, returns its groups. */
function take(found: Found, lower: string, pattern: RegExp): RegExpExecArray | null {
  const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`;
  const global = new RegExp(pattern.source, flags);
  for (let match = global.exec(lower); match !== null; match = global.exec(lower)) {
    const start = match.index;
    const end = start + match[0].length;
    if (match[0].length === 0) {
      global.lastIndex++;
      continue;
    }
    if (found.spans.some((span) => start < span.end && end > span.start)) continue;
    found.spans.push({ start, end });
    return match;
  }
  return null;
}

function blank(): Found {
  return {
    spans: [],
    time: null,
    part: null,
    invalid: null,
    interval: null,
    window: null,
    days: null,
    monthly: null,
    date: null,
    inMs: null,
    life: null,
  };
}

function localToday(now: number, timeZone: string): LocalDay {
  const wall = wallOf(now, timeZone);
  return { year: wall.year, month: wall.month, day: wall.day };
}

function shift(day: LocalDay, days: number): LocalDay {
  const moved = new Date(Date.UTC(day.year, day.month - 1, day.day + days));
  return { year: moved.getUTCFullYear(), month: moved.getUTCMonth() + 1, day: moved.getUTCDate() };
}

function weekdayOfDay(day: LocalDay): Weekday {
  return new Date(Date.UTC(day.year, day.month - 1, day.day)).getUTCDay() as Weekday;
}

const isoDay = (day: LocalDay): string => `${day.year}-${pad(day.month)}-${pad(day.day)}`;

/** The next date with that month and day, this year or the next; `null` when it is not a date. */
function nextDate(
  today: LocalDay,
  month: number,
  day: number,
  year: number | null,
): LocalDay | null {
  const make = (y: number): LocalDay | null => {
    const probe = new Date(Date.UTC(y, month - 1, day));
    return probe.getUTCMonth() === month - 1 && probe.getUTCDate() === day
      ? { year: y, month, day }
      : null;
  };
  if (year !== null) return make(year);
  const thisYear = make(today.year);
  if (thisYear !== null) {
    return isoDay(thisYear) >= isoDay(today) ? thisYear : make(today.year + 1);
  }
  // 29 February: the next year that has one.
  for (let y = today.year + 1; y <= today.year + 8; y++) {
    const leap = make(y);
    if (leap !== null) return leap;
  }
  return null;
}

function nextWeekday(today: LocalDay, weekday: Weekday, allowToday: boolean): LocalDay {
  let ahead = (weekday - weekdayOfDay(today) + 7) % 7;
  if (ahead === 0 && !allowToday) ahead = 7;
  return shift(today, ahead);
}

function partTime(part: string): Time {
  switch (part) {
    case 'afternoon':
    case 'tarde':
      return { hour: 15, minute: 0 };
    case 'evening':
      return { hour: 19, minute: 0 };
    case 'night':
    case 'noche':
      return { hour: 21, minute: 0 };
    default:
      return { hour: 8, minute: 0 };
  }
}

/** A Spanish part of the day as `partTime` takes it ("mañanas" → "mañana"). */
const esPart = (word: string): string => {
  const w = plain(word).replace(/s$/, '');
  return w === 'manana' ? 'mañana' : w;
};

// ------------------------------------------------------------ English

const EN_DATE = `(?:(${EN_MONTH})\\s+(\\d{1,2})(?:st|nd|rd|th)?|(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${EN_MONTH}))(?:,?\\s+(\\d{4}))?`;

function readEnglish(lower: string, today: LocalDay): Found {
  const f = blank();
  const evening = /\b(tonight|evening|afternoon|night)\b/.test(lower);
  const at = (m: RegExpExecArray, index: number): Time | null => {
    const value = timeOf(m[index] as string, m[index + 1], m[index + 2], undefined, evening, 'en');
    if (typeof value !== 'string') return value;
    f.invalid = value;
    return null;
  };
  /** A date from EN_DATE's five groups, starting at `index`. */
  const dateOf = (m: RegExpExecArray, index: number): LocalDay | null => {
    const monthFirst = m[index] !== undefined;
    const month = monthIndex((monthFirst ? m[index] : m[index + 3]) as string, 'en');
    const day = Number(monthFirst ? m[index + 1] : m[index + 2]);
    const yearText = m[index + 4];
    const date =
      month === null
        ? null
        : nextDate(today, month, day, yearText === undefined ? null : Number(yearText));
    if (date === null) f.invalid = dateWords(m[0]);
    return date;
  };

  // How long: a date first ("until Dec 13"), else what must be true.
  const untilDate = take(
    f,
    lower,
    new RegExp(
      `${NL}(?:until|till|through)\\s+(?:${EN_DATE}|(tomorrow|today|tonight)|(?:next\\s+)?(${EN_DAY})|(\\d{4})-(\\d{2})-(\\d{2}))${NR}`,
      'u',
    ),
  );
  if (untilDate !== null) {
    let date: LocalDay | null = null;
    if (untilDate[1] !== undefined || untilDate[3] !== undefined) date = dateOf(untilDate, 1);
    else if (untilDate[6] !== undefined) date = shift(today, untilDate[6] === 'tomorrow' ? 1 : 0);
    else if (untilDate[7] !== undefined) {
      const day = dayIndex(untilDate[7], 'en');
      if (day !== null) date = nextWeekday(today, day, true);
    } else {
      date = nextDate(today, Number(untilDate[9]), Number(untilDate[10]), Number(untilDate[8]));
      if (date === null) f.invalid = untilDate[0].trim();
    }
    if (date !== null) f.life = { kind: 'until', at: `${isoDay(date)}T23:59` };
  } else {
    const until = take(f, lower, /(?<![\p{L}\d])(?:until|till)\s+([^,.;]+)/u);
    if (until !== null) f.life = { kind: 'when', condition: (until[1] as string).trim() };
    else {
      const span = take(
        f,
        lower,
        new RegExp(`${NL}for\\s+(${EN_COUNT})\\s+(days?|weeks?)${NR}`, 'u'),
      );
      if (span !== null) {
        const n = numberOf(span[1] as string, 'en') ?? 1;
        const days = (span[2] as string).startsWith('week') ? n * 7 : n;
        f.life = { kind: 'until', at: `${isoDay(shift(today, days))}T23:59` };
      }
    }
  }

  // A window: "from 2 pm to 11 pm", "between 9 and 5".
  const window = take(
    f,
    lower,
    new RegExp(
      `${NL}(?:from|between)\\s+${EN_TIME}\\s*(?:to|and|until|till|-|–)\\s*${EN_TIME}${NR}`,
      'u',
    ),
  );
  if (window !== null) {
    const from = at(window, 1);
    const to = at(window, 4);
    if (from !== null && to !== null) f.window = { from, to };
  }

  // Every N minutes or hours.
  const every = take(
    f,
    lower,
    new RegExp(
      `${NL}every\\s+(${EN_COUNT}|half\\s+an?|half)?\\s*(minutes?|mins?|hours?|hrs?)${NR}`,
      'u',
    ),
  );
  if (every !== null) {
    const amount = every[1] ?? 'one';
    const unit = (every[2] as string).startsWith('h') ? 'hours' : 'minutes';
    if (amount.startsWith('half')) {
      f.interval = { every: unit === 'hours' ? 30 : 1, unit: 'minutes' };
    } else f.interval = { every: numberOf(amount, 'en') ?? 1, unit };
  } else if (take(f, lower, /(?<![\p{L}\d])hourly(?![\p{L}\d])/u) !== null) {
    f.interval = { every: 1, unit: 'hours' };
  }

  // Days that come back.
  const weekdays =
    /(?<![\p{L}\d])(?:(?:every|each)\s+(?:week\s?day|working\s+day|business\s+day)s?|(?:on\s+)?weekdays|monday\s+(?:to|through|-)\s+friday|mon\s*-\s*fri)(?![\p{L}\d])/u;
  const weekends = /(?<![\p{L}\d])(?:(?:every|each)\s+weekend|(?:on\s+)?weekends)(?![\p{L}\d])/u;
  if (take(f, lower, weekdays) !== null) f.days = [1, 2, 3, 4, 5];
  else if (take(f, lower, weekends) !== null) f.days = [0, 6];
  else {
    const daily = take(
      f,
      lower,
      /(?<![\p{L}\d])(?:(?:every|each)\s+(?:single\s+)?day|daily|every\s+(morning|afternoon|evening|night))(?![\p{L}\d])/u,
    );
    if (daily !== null) {
      f.days = [0, 1, 2, 3, 4, 5, 6];
      if (daily[1] !== undefined) f.part = partTime(daily[1]);
    } else {
      const list = take(
        f,
        lower,
        new RegExp(
          `${NL}(?:(?:every|each)\\s+(${EN_DAY}s?(?:\\s*(?:,|and|&)\\s*${EN_DAY}s?)*)|(?:on\\s+)?(${EN_DAY}s(?:\\s*(?:,|and|&)\\s*${EN_DAY}s?)*))${NR}`,
          'u',
        ),
      );
      if (list !== null) {
        const words = ((list[1] ?? list[2]) as string).split(/\s*(?:,|and|&)\s*/);
        const days = words.map((w) => dayIndex(w, 'en')).filter((d): d is Weekday => d !== null);
        if (days.length > 0) f.days = [...new Set(days)].sort((a, b) => a - b);
      }
    }
  }

  // Monthly.
  const monthly =
    take(
      f,
      lower,
      /(?<![\p{L}\d])(?:on\s+)?the\s+(\d{1,2})(?:st|nd|rd|th)?\s+of\s+(?:every|each)\s+month(?![\p{L}\d])/u,
    ) ??
    take(
      f,
      lower,
      /(?<![\p{L}\d])(?:every|each)\s+month\s+on\s+the\s+(\d{1,2})(?:st|nd|rd|th)?(?![\p{L}\d])/u,
    ) ??
    take(f, lower, /(?<![\p{L}\d])monthly\s+on\s+the\s+(\d{1,2})(?:st|nd|rd|th)?(?![\p{L}\d])/u);
  if (monthly !== null) f.monthly = Number(monthly[1]);

  // One day.
  if (f.days === null && f.monthly === null && f.interval === null) {
    const inN = take(
      f,
      lower,
      new RegExp(
        `${NL}in\\s+(${EN_COUNT}|half\\s+an?)\\s+(minutes?|mins?|hours?|days?|weeks?)${NR}`,
        'u',
      ),
    );
    if (inN !== null) {
      const amount = inN[1] as string;
      const unit = inN[2] as string;
      const n = amount.startsWith('half') ? 0.5 : (numberOf(amount, 'en') ?? 1);
      if (unit.startsWith('d')) f.date = shift(today, Math.round(n));
      else if (unit.startsWith('w')) f.date = shift(today, Math.round(n * 7));
      else f.inMs = n * (unit.startsWith('h') ? HOUR : MINUTE);
    }
    const past = take(f, lower, /(?<![\p{L}\d])(yesterday|last\s+(?:night|week))(?![\p{L}\d])/u);
    if (past !== null) f.invalid = past[1] as string;
    const word = take(
      f,
      lower,
      /(?<![\p{L}\d])((?:the\s+)?day\s+after\s+tomorrow|tomorrow|today|tonight|this\s+(?:morning|afternoon|evening))(?![\p{L}\d])/u,
    );
    if (word !== null && f.date === null) {
      const w = word[1] as string;
      f.date = shift(today, w.includes('after') ? 2 : w === 'tomorrow' ? 1 : 0);
      if (w === 'tonight') f.part = partTime('night');
      const part = /this\s+(morning|afternoon|evening)/.exec(w);
      if (part !== null) f.part = partTime(part[1] as string);
    }
    const named = take(
      f,
      lower,
      new RegExp(`${NL}(?:on\\s+)?(next\\s+|this\\s+)?(${EN_DAY})${NR}`, 'u'),
    );
    if (named !== null && f.date === null) {
      const day = dayIndex(named[2] as string, 'en');
      if (day !== null) {
        f.date = nextWeekday(today, day, named[1] === undefined || named[1].startsWith('this'));
      }
    }
    const monthDay = take(f, lower, new RegExp(`${NL}(?:on\\s+)?${EN_DATE}${NR}`, 'u'));
    if (monthDay !== null && f.date === null) {
      const date = dateOf(monthDay, 1);
      if (date !== null) f.date = date;
    }
    const iso = take(f, lower, /(?<![\p{L}\d])(?:on\s+)?(\d{4})-(\d{2})-(\d{2})(?![\p{L}\d])/u);
    if (iso !== null && f.date === null) {
      const date = nextDate(today, Number(iso[2]), Number(iso[3]), Number(iso[1]));
      if (date === null) f.invalid = dateWords(iso[0]);
      else f.date = date;
    }
  }

  // The hour.
  const named = take(f, lower, /(?<![\p{L}\d])(?:at\s+)?(noon|midday|midnight)(?![\p{L}\d])/u);
  if (named !== null) {
    f.time = named[1] === 'midnight' ? { hour: 0, minute: 0 } : { hour: 12, minute: 0 };
  }
  if (f.time === null) {
    const atTime =
      take(f, lower, new RegExp(`${NL}at\\s+${EN_TIME}(?:\\s*o'clock)?${NR}`, 'u')) ??
      take(
        f,
        lower,
        /(?<![\p{L}\d:])(\d{1,2})(?:[:.](\d{2}))?\s*(a\.?m\.?|p\.?m\.?)(?![\p{L}\d])/u,
      ) ??
      take(f, lower, /(?<![\p{L}\d:])(\d{1,2}):(\d{2})(?![\p{L}\d:])/u);
    if (atTime !== null) {
      const value = at(atTime, 1);
      if (value !== null) f.time = value;
    }
  }
  if (f.part === null) {
    const part = take(
      f,
      lower,
      /(?<![\p{L}\d])(?:in\s+the\s+)?(morning|afternoon|evening)(?![\p{L}\d])/u,
    );
    if (part !== null) f.part = partTime(part[1] as string);
  }
  return f;
}

// ------------------------------------------------------------ Spanish

const ES_DATE = `(\\d{1,2})\\s+de\\s+(${ES_MONTH})(?:\\s+(?:de\\s+|del\\s+)?(\\d{4}))?`;

function readSpanish(lower: string, today: LocalDay): Found {
  const f = blank();
  const evening =
    /(?<![\p{L}])(?:esta\s+noche|por\s+la\s+noche|por\s+la\s+tarde|esta\s+tarde)(?![\p{L}])/u.test(
      lower,
    );
  const at = (m: RegExpExecArray, index: number): Time | null => {
    const value = timeOf(
      m[index] as string,
      m[index + 1],
      m[index + 2],
      m[index + 3],
      evening,
      'es',
    );
    if (typeof value !== 'string') return value;
    f.invalid = value;
    return null;
  };
  /** A date from ES_DATE's three groups, starting at `index`. */
  const dateOf = (m: RegExpExecArray, index: number): LocalDay | null => {
    const month = monthIndex(m[index + 1] as string, 'es');
    const yearText = m[index + 2];
    const date =
      month === null
        ? null
        : nextDate(
            today,
            month,
            Number(m[index]),
            yearText === undefined ? null : Number(yearText),
          );
    if (date === null) f.invalid = dateWords(m[0]);
    return date;
  };

  // A window first: "de 14 a 23", "entre las 9 y las 17", "desde las 2 hasta las 11 de la noche".
  const window = take(
    f,
    lower,
    new RegExp(
      `${NL}(?:de|desde|entre)\\s+(?:las?\\s+)?${ES_TIME}\\s+(?:a|hasta|y)\\s+(?:las?\\s+)?${ES_TIME}${NR}`,
      'u',
    ),
  );
  if (window !== null) {
    const from = at(window, 1);
    const to = at(window, 5);
    if (from !== null && to !== null) f.window = { from, to };
  }

  // How long: a date first ("hasta el 13 de diciembre"), else what must be true ("hasta que …").
  const untilDate = take(
    f,
    lower,
    new RegExp(
      `${NL}hasta\\s+(?:el\\s+)?(?:${ES_DATE}|(pasado\\s+mañana|mañana|manana|hoy)|(?:pr[oó]ximo\\s+)?(${ES_DAY}))${NR}`,
      'u',
    ),
  );
  if (untilDate !== null) {
    let date: LocalDay | null = null;
    if (untilDate[1] !== undefined) date = dateOf(untilDate, 1);
    else if (untilDate[4] !== undefined) {
      const w = plain(untilDate[4]);
      date = shift(today, w.startsWith('pasado') ? 2 : w === 'hoy' ? 0 : 1);
    } else {
      const day = dayIndex(untilDate[5] as string, 'es');
      if (day !== null) date = nextWeekday(today, day, true);
    }
    if (date !== null) f.life = { kind: 'until', at: `${isoDay(date)}T23:59` };
  } else {
    const until = take(f, lower, /(?<![\p{L}\d])hasta\s+(?:que\s+)?([^,.;]+)/u);
    if (until !== null) f.life = { kind: 'when', condition: (until[1] as string).trim() };
    else {
      const span = take(
        f,
        lower,
        new RegExp(`${NL}(?:durante|por)\\s+(${ES_COUNT})\\s+(d[ií]as?|semanas?)${NR}`, 'u'),
      );
      if (span !== null) {
        const n = numberOf(span[1] as string, 'es') ?? 1;
        const days = (span[2] as string).startsWith('sem') ? n * 7 : n;
        f.life = { kind: 'until', at: `${isoDay(shift(today, days))}T23:59` };
      }
    }
  }

  // Every N minutes or hours.
  const every = take(
    f,
    lower,
    new RegExp(`${NL}cada\\s+(${ES_COUNT}|media)?\\s*(minutos?|horas?)${NR}`, 'u'),
  );
  if (every !== null) {
    const amount = every[1] ?? 'una';
    const unit = (every[2] as string).startsWith('h') ? 'hours' : 'minutes';
    if (amount === 'media') f.interval = { every: unit === 'hours' ? 30 : 1, unit: 'minutes' };
    else f.interval = { every: numberOf(amount, 'es') ?? 1, unit };
  }

  // Days that come back.
  const weekdays =
    /(?<![\p{L}\d])(?:de\s+lunes\s+a\s+viernes|(?:todos\s+)?los\s+d[ií]as\s+(?:h[aá]biles|laborables|de\s+semana)|cada\s+d[ií]a\s+(?:h[aá]bil|laborable)|entre\s+semana)(?![\p{L}\d])/u;
  const weekends = /(?<![\p{L}\d])(?:los|cada|todos\s+los)\s+fines?\s+de\s+semana(?![\p{L}\d])/u;
  if (take(f, lower, weekdays) !== null) f.days = [1, 2, 3, 4, 5];
  else if (take(f, lower, weekends) !== null) f.days = [0, 6];
  else {
    const daily = take(
      f,
      lower,
      /(?<![\p{L}\d])(?:todos\s+los\s+d[ií]as|cada\s+d[ií]a|a\s+diario|diariamente|todas\s+las\s+(mañanas|mananas|tardes|noches))(?![\p{L}\d])/u,
    );
    if (daily !== null) {
      f.days = [0, 1, 2, 3, 4, 5, 6];
      if (daily[1] !== undefined) f.part = partTime(esPart(daily[1]));
    } else {
      const list = take(
        f,
        lower,
        new RegExp(
          `${NL}(?:cada|todos\\s+los|los)\\s+(${ES_DAY}(?:\\s*(?:,|y)\\s*(?:los\\s+)?${ES_DAY})*)${NR}`,
          'u',
        ),
      );
      if (list !== null) {
        const words = (list[1] as string).split(/\s*(?:,|y)\s*(?:los\s+)?/);
        const days = words.map((w) => dayIndex(w, 'es')).filter((d): d is Weekday => d !== null);
        if (days.length > 0) f.days = [...new Set(days)].sort((a, b) => a - b);
      }
    }
  }

  // Monthly.
  const monthly =
    take(
      f,
      lower,
      /(?<![\p{L}\d])(?:el\s+)?(?:d[ií]a\s+)?(\d{1,2})\s+de\s+cada\s+mes(?![\p{L}\d])/u,
    ) ??
    take(
      f,
      lower,
      /(?<![\p{L}\d])(?:cada\s+mes|todos\s+los\s+meses|mensualmente)\s*,?\s*el\s+(?:d[ií]a\s+)?(\d{1,2})(?![\p{L}\d])/u,
    );
  if (monthly !== null) f.monthly = Number(monthly[1]);

  // One day.
  if (f.days === null && f.monthly === null && f.interval === null) {
    const inN = take(
      f,
      lower,
      new RegExp(
        `${NL}(?:en|dentro\\s+de)\\s+(${ES_COUNT}|media)\\s+(minutos?|horas?|d[ií]as?|semanas?)${NR}`,
        'u',
      ),
    );
    if (inN !== null) {
      const amount = inN[1] as string;
      const unit = inN[2] as string;
      const n = amount === 'media' ? 0.5 : (numberOf(amount, 'es') ?? 1);
      if (unit.startsWith('d')) f.date = shift(today, Math.round(n));
      else if (unit.startsWith('s')) f.date = shift(today, Math.round(n * 7));
      else f.inMs = n * (unit.startsWith('h') ? HOUR : MINUTE);
    }
    const past = take(f, lower, /(?<![\p{L}\d])(anteayer|ayer|anoche)(?![\p{L}\d])/u);
    if (past !== null) f.invalid = past[1] as string;
    // "mañana" is tomorrow, except in "de la mañana" and "por la mañana".
    const word = take(
      f,
      lower,
      /(?<![\p{L}\d])(?<!la\s)(pasado\s+ma[ñn]ana|ma[ñn]ana|hoy|esta\s+noche|esta\s+tarde)(?![\p{L}\d])/u,
    );
    if (word !== null && f.date === null) {
      const w = plain(word[1] as string);
      f.date = shift(today, w.startsWith('pasado') ? 2 : w === 'manana' ? 1 : 0);
      if (w === 'esta noche') f.part = partTime('noche');
      if (w === 'esta tarde') f.part = partTime('tarde');
    }
    const named = take(
      f,
      lower,
      new RegExp(`${NL}(?:el\\s+|este\\s+)?(pr[oó]ximo\\s+)?(${ES_DAY})${NR}`, 'u'),
    );
    if (named !== null && f.date === null) {
      const day = dayIndex(named[2] as string, 'es');
      if (day !== null) f.date = nextWeekday(today, day, named[1] === undefined);
    }
    const monthDay = take(f, lower, new RegExp(`${NL}(?:el\\s+)?${ES_DATE}${NR}`, 'u'));
    if (monthDay !== null && f.date === null) {
      const date = dateOf(monthDay, 1);
      if (date !== null) f.date = date;
    }
  }

  // The hour.
  const named = take(
    f,
    lower,
    /(?<![\p{L}\d])(?:al\s+|a\s+)?(mediod[ií]a|medianoche)(?![\p{L}\d])/u,
  );
  if (named !== null) {
    f.time =
      plain(named[1] as string) === 'medianoche' ? { hour: 0, minute: 0 } : { hour: 12, minute: 0 };
  }
  if (f.time === null) {
    const atTime =
      take(f, lower, new RegExp(`${NL}a\\s+las?\\s+${ES_TIME}${NR}`, 'u')) ??
      take(f, lower, /(?<![\p{L}\d:])(\d{1,2}):(\d{2})(?![\p{L}\d:])/u);
    if (atTime !== null) {
      const value = at(atTime, 1);
      if (value !== null) f.time = value;
    }
  }
  if (f.part === null) {
    const part = take(
      f,
      lower,
      /(?<![\p{L}\d])por\s+la\s+(mañana|manana|tarde|noche)(?![\p{L}\d])/u,
    );
    if (part !== null) f.part = partTime(esPart(part[1] as string));
  }
  return f;
}

// ------------------------------------------------------------ assembling

const LEAD_EN = /^(?:and|then|to|please|,|;|:|-|–)(?:\s+|$)/i;
const LEAD_ES = /^(?:y|luego|que|por\s+favor|,|;|:|-|–)(?:\s+|$)/i;
const TAIL = /(?:[,;:\-–\s]+|\s+(?:and|then|y|luego))$/i;

/** What is left once the when-words are out: what to do, as written. */
function remainder(text: string, spans: readonly Span[], language: Language): string {
  let out = '';
  let cursor = 0;
  for (const span of [...spans].sort((a, b) => a.start - b.start)) {
    out += `${text.slice(cursor, span.start)} `;
    cursor = span.end;
  }
  out += text.slice(cursor);
  let words = out
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/([,;:])(?:\s*[,;:])+/g, '$1')
    .trim();
  const lead = language === 'es' ? LEAD_ES : LEAD_EN;
  for (let pass = 0; pass < 6; pass++) {
    const next = words
      .replace(lead, '')
      .replace(/^[,.;:\-–\s]+/, '')
      .replace(TAIL, '')
      .trim();
    if (next === words) break;
    words = next;
  }
  return words;
}

const capital = (text: string): string =>
  text === '' ? '' : text.charAt(0).toUpperCase() + text.slice(1);

/** A short name from what to do: "Remind me to call the bank" → "Call the bank". */
function nameOf(instruction: string): string {
  let name = instruction
    .replace(
      /^(?:remind\s+me\s+(?:to|that|about)\s+|tell\s+me\s+(?:to|about)\s+|recordarme\s+(?:que\s+)?|recu[eé]rdame\s+(?:que\s+)?|avisarme\s+(?:que\s+|si\s+|de\s+)?|av[ií]same\s+(?:que\s+|si\s+|de\s+)?)/i,
      '',
    )
    .replace(/[.!?]+$/, '')
    .trim();
  if (name.length > NAME_LIMIT) {
    const cut = name.slice(0, NAME_LIMIT + 1);
    const space = cut.lastIndexOf(' ');
    name = (space > 12 ? cut.slice(0, space) : cut.slice(0, NAME_LIMIT)).replace(/[,;:\s]+$/, '');
  }
  if (name === '') return instruction.slice(0, NAME_LIMIT);
  return name.charAt(0).toUpperCase() + name.slice(1);
}

function hasWhen(f: Found): boolean {
  return (
    f.interval !== null ||
    f.days !== null ||
    f.monthly !== null ||
    f.date !== null ||
    f.inMs !== null ||
    f.time !== null ||
    f.part !== null
  );
}

/** The schedule a reading describes, or the words that are not a real time. */
function scheduleOfFound(
  f: Found,
  now: number,
  timeZone: string,
  today: LocalDay,
): RoutineSchedule | { invalid: string } {
  const time = f.time ?? f.part;
  if (f.interval !== null) {
    const { every, unit } = f.interval;
    if (every < 1 || (unit === 'minutes' && every > 1440) || (unit === 'hours' && every > 24)) {
      return { invalid: `${every} ${unit}` };
    }
    return {
      kind: 'interval',
      every,
      unit,
      from: f.window === null ? null : hhmm(f.window.from),
      to: f.window === null ? null : hhmm(f.window.to),
      days: f.days === null || f.days.length === 7 ? null : f.days,
    };
  }
  if (f.monthly !== null) {
    if (f.monthly < 1 || f.monthly > 31) return { invalid: String(f.monthly) };
    return { kind: 'monthly', day: f.monthly, time: hhmm(time ?? DEFAULT_TIME) };
  }
  if (f.days !== null) {
    const at = hhmm(time ?? DEFAULT_TIME);
    return f.days.length === 7
      ? { kind: 'daily', time: at }
      : { kind: 'weekly', days: f.days, time: at };
  }
  if (f.inMs !== null) {
    const at = wallOf(now + f.inMs, timeZone);
    return {
      kind: 'once',
      at: `${at.year}-${pad(at.month)}-${pad(at.day)}T${pad(at.hour)}:${pad(at.minute)}`,
    };
  }
  if (f.date !== null)
    return { kind: 'once', at: `${isoDay(f.date)}T${hhmm(time ?? DEFAULT_TIME)}` };
  if (time !== null) {
    // A time alone: today while it is still ahead, else tomorrow.
    const probe = `${isoDay(today)}T${hhmm(time)}`;
    const ahead = nextRun({ kind: 'once', at: probe }, timeZone, now, now) !== null;
    return { kind: 'once', at: ahead ? probe : `${isoDay(shift(today, 1))}T${hhmm(time)}` };
  }
  return { invalid: '' };
}

/** The words of a date as written, without the word before it ("on", "el"). */
const dateWords = (text: string): string => text.trim().replace(/^(?:on|the|el)\s+/, '');

const refuse = (
  missing: 'when' | 'what' | null,
  unread: string | null,
  invalid: string | null,
): ScheduleReading => ({ ok: false, missing, unread, invalid });

/** Reads the field's text. `language` is tried first; the other one too, when it reads more. */
export function readSchedule(
  text: string,
  language: Language | null,
  now: number,
  timeZone: string,
): ScheduleReading {
  const written = text.replace(/\s+/g, ' ').trim();
  if (written === '') return refuse('when', null, null);
  const lower = written.toLowerCase();
  const today = localToday(now, timeZone);
  const order: Language[] = language === 'es' ? ['es', 'en'] : ['en', 'es'];
  const readings = order.map((lang) => ({
    lang,
    found: lang === 'es' ? readSpanish(lower, today) : readEnglish(lower, today),
  }));
  const best =
    readings.find((r) => hasWhen(r.found) && r.found.invalid === null) ??
    readings.find((r) => r.found.invalid !== null) ??
    (readings[0] as (typeof readings)[number]);
  const { found: f, lang } = best;
  if (f.invalid !== null) return refuse(null, null, f.invalid);
  const rest = remainder(written, f.spans, lang);
  const left = (lang === 'es' ? LEFT_ES : LEFT_EN).exec(rest.toLowerCase());
  if (!hasWhen(f) && left === null) return refuse('when', null, null);
  if (left !== null) return refuse(null, rest.slice(left.index, left.index + left[0].length), null);
  const instruction = capital(rest);
  if (instruction === '') return refuse('what', null, null);
  const shaped = scheduleOfFound(f, now, timeZone, today);
  if ('invalid' in shaped) {
    return refuse(shaped.invalid === '' ? 'when' : null, null, shaped.invalid || null);
  }
  let schedule: RoutineSchedule;
  try {
    schedule = parseSchedule(shaped);
  } catch {
    return refuse(null, null, written);
  }
  const next = upcoming(schedule, timeZone, now, now, 3);
  if (next.length === 0) {
    return refuse(null, null, schedule.kind === 'once' ? schedule.at.replace('T', ' ') : written);
  }
  const life: Life =
    schedule.kind === 'once' ? { kind: 'until', at: schedule.at } : (f.life ?? { kind: 'always' });
  if (life.kind === 'until' && schedule.kind !== 'once' && life.at < `${isoDay(today)}T00:00`) {
    return refuse(null, null, life.at.slice(0, 10));
  }
  return { ok: true, name: nameOf(instruction), instruction, schedule, life, timeZone, next };
}
