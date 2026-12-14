import { describe, expect, it } from 'vitest';
import type { RoutineSchedule } from '../../../shared/agents';
import { dayOfYear } from '../../../shared/format';
import {
  clockOf,
  clockRange,
  dateOf,
  dayLabel,
  scheduleWords,
  sizeWords,
  weekdayName,
  whenWords,
} from './format';
import { agentsStrings } from './strings';
import { plainLine } from './text';

const en = agentsStrings.en;
const es = agentsStrings.es;
const at = (day: number, hours: number, minutes = 0): number =>
  new Date(2026, 0, day, hours, minutes).getTime();
// Intl puts a narrow no-break space before AM and PM.
const plain = (text: string): string => text.replace(/[  ]/g, ' ');

describe('times in words', () => {
  it('says what both ends of a range share once, at the end', () => {
    expect(plain(clockRange(at(5, 4, 1), at(5, 4, 2), 'en'))).toBe('4:01–4:02 am');
    // Across noon each end keeps its own.
    expect(plain(clockRange(at(5, 11, 59), at(5, 12, 1), 'en'))).toBe('11:59 am–12:01 pm');
    expect(plain(clockRange(at(5, 16, 1), at(5, 16, 3), 'es'))).toBe('16:01–16:03');
  });

  it('writes a time of day as the language does', () => {
    expect(plain(clockOf('09:30', 'en'))).toBe('9:30 am');
    expect(plain(clockOf('21:05', 'es'))).toBe('21:05');
    expect(clockOf('soon', 'en')).toBe('soon');
  });

  it('labels the day of a separator', () => {
    const now = at(14, 15);
    expect(dayLabel(at(14, 8), now, 'en', en)).toBe('Today');
    expect(dayLabel(at(13, 23), now, 'en', en)).toBe('Yesterday');
    expect(dayLabel(at(11, 9), now, 'en', en)).toBe('Sunday');
    expect(dayLabel(at(2, 9), now, 'en', en)).toBe('Jan 2');
    expect(dayLabel(new Date(2025, 10, 3).getTime(), now, 'en', en)).toBe('Nov 3, 2025');
    expect(dayLabel(at(13, 23), now, 'es', es)).toBe('Ayer');
  });

  it('says when something is, near now', () => {
    const now = at(14, 15);
    expect(whenWords(now + 20_000, now, 'en', en)).toBe('now');
    expect(whenWords(now + 12 * 60_000, now, 'en', en)).toBe('in 12 min');
    expect(whenWords(now - 5 * 60_000, now, 'en', en)).toBe('5 min ago');
    expect(plain(whenWords(at(14, 18), now, 'en', en))).toBe('today at 6:00 pm');
    expect(plain(whenWords(at(15, 9), now, 'en', en))).toBe('tomorrow at 9:00 am');
    expect(plain(whenWords(at(17, 9), now, 'en', en))).toBe('Saturday at 9:00 am');
    expect(plain(whenWords(at(28, 9), now, 'en', en))).toBe('January 28 at 9:00 am');
  });

  it('names weekdays from Sunday', () => {
    expect(weekdayName(0, 'en')).toBe('Sun');
    expect(weekdayName(1, 'en')).toBe('Mon');
    expect(weekdayName(6, 'es').toLowerCase().startsWith('s')).toBe(true);
  });
});

describe('a date in a sentence', () => {
  const NBSP = ' ';
  it('writes the month whole, and the month and its day never part at a line’s end', () => {
    const day = new Date(2026, 11, 24, 9).getTime();
    expect(dayOfYear(day, 'en')).toBe(`December${NBSP}24`);
    // In Spanish too: "dic" or "mar" would read as other words.
    expect(dayOfYear(day, 'es')).toBe(`24${NBSP}de${NBSP}diciembre`);
    // A label keeps plain spaces.
    expect(dateOf(day, 'es')).toBe('24 de diciembre');
    const now = new Date(2026, 11, 1, 15).getTime();
    expect(whenWords(day, now, 'es', es)).toBe(`el 24${NBSP}de${NBSP}diciembre a las 9:00`);
    expect(plain(whenWords(day, now, 'en', en))).toBe('December 24 at 9:00 am');
    expect(whenWords(day, now, 'en', en)).toContain(`December${NBSP}24`);
  });
});

describe('a schedule as a sentence', () => {
  const words = (schedule: RoutineSchedule): string => plain(scheduleWords(schedule, 'en', en));

  it('reads daily and weekly schedules', () => {
    expect(words({ kind: 'daily', time: '09:00' } as RoutineSchedule)).toBe('Every day at 9:00 am');
    expect(words({ kind: 'weekly', days: [1, 2, 3, 4, 5], time: '09:00' } as RoutineSchedule)).toBe(
      'Weekdays at 9:00 am',
    );
    expect(words({ kind: 'weekly', days: [6, 0], time: '10:00' } as RoutineSchedule)).toBe(
      'Weekends at 10:00 am',
    );
    expect(
      words({ kind: 'weekly', days: [0, 1, 2, 3, 4, 5, 6], time: '07:15' } as RoutineSchedule),
    ).toBe('Every day at 7:15 am');
    // Monday comes first, whatever order the days were given in.
    expect(words({ kind: 'weekly', days: [3, 1], time: '09:00' } as RoutineSchedule)).toBe(
      'Every Monday and Wednesday at 9:00 am',
    );
    expect(words({ kind: 'weekly', days: [5, 1, 3], time: '09:00' } as RoutineSchedule)).toBe(
      'Every Monday, Wednesday, and Friday at 9:00 am',
    );
  });

  it('reads intervals with their window and days', () => {
    const base = { kind: 'interval', from: null, to: null, days: null };
    expect(words({ ...base, every: 1, unit: 'hours' } as RoutineSchedule)).toBe('Every hour');
    expect(words({ ...base, every: 10, unit: 'minutes' } as RoutineSchedule)).toBe(
      'Every 10 minutes',
    );
    expect(
      words({
        ...base,
        every: 2,
        unit: 'hours',
        from: '09:00',
        to: '18:00',
        days: [1, 2],
      } as RoutineSchedule),
    ).toBe('Every 2 hours from 9:00 am to 6:00 pm on Monday and Tuesday');
    expect(
      scheduleWords(
        {
          kind: 'interval',
          every: 30,
          unit: 'minutes',
          from: '09:00',
          to: '17:00',
          days: [1, 2, 3, 4, 5],
        },
        'en',
        agentsStrings.en,
      ),
    ).toBe('Every 30 minutes from 9:00 am to 5:00 pm on weekdays');
    expect(
      scheduleWords(
        {
          kind: 'interval',
          every: 30,
          unit: 'minutes',
          from: '09:00',
          to: '17:00',
          days: [1, 2, 3, 4, 5],
        },
        'es',
        agentsStrings.es,
      ),
    ).toBe('Cada 30 minutos de 9:00 a 17:00 de lunes a viernes');
  });

  it('reads the rest', () => {
    expect(words({ kind: 'monthly', day: 1, time: '08:00' } as RoutineSchedule)).toBe(
      'Day 1 of every month at 8:00 am',
    );
    expect(words({ kind: 'cron', expression: '0 9 * * 1' } as RoutineSchedule)).toBe(
      'Custom: 0 9 * * 1',
    );
    expect(words({ kind: 'once', at: 'not a date' } as RoutineSchedule)).toBe('Once, not a date');
    const once = words({
      kind: 'once',
      at: new Date(2026, 0, 14, 9).toISOString(),
    } as RoutineSchedule);
    expect(once).toBe('Once, January 14 at 9:00 am');
    // Where the time is said beside it, a one-time schedule is only "Once".
    expect(
      plain(
        scheduleWords({ kind: 'once', at: '2026-01-14T09:00' } as RoutineSchedule, 'en', en, true),
      ),
    ).toBe('Once');
  });

  it('speaks Spanish too', () => {
    const daily = plain(
      scheduleWords({ kind: 'daily', time: '09:00' } as RoutineSchedule, 'es', es),
    );
    expect(daily).toBe('Cada día a las 9:00');
    const es_ = (schedule: RoutineSchedule): string => plain(scheduleWords(schedule, 'es', es));
    // Whole day names, an article before the list.
    expect(es_({ kind: 'weekly', days: [5, 1, 3], time: '09:00' } as RoutineSchedule)).toBe(
      'Los lunes, miércoles y viernes a las 9:00',
    );
    expect(es_({ kind: 'weekly', days: [1, 2, 3, 4, 5], time: '09:00' } as RoutineSchedule)).toBe(
      'De lunes a viernes a las 9:00',
    );
    expect(
      es_({
        kind: 'interval',
        every: 2,
        unit: 'hours',
        from: '09:00',
        to: '18:00',
        days: [1, 2],
      } as RoutineSchedule),
    ).toBe('Cada 2 horas de 9:00 a 18:00 los lunes y martes');
    // A day in a sentence takes its article and is written whole ("el mar" reads as the sea).
    const once = es_({
      kind: 'once',
      at: new Date(2026, 11, 14, 9, 45).toISOString(),
    } as RoutineSchedule);
    expect(once).toBe('Una vez, el 14 de diciembre a las 9:45');
  });

  it('writes a moment in a sentence with its article in Spanish', () => {
    const now = new Date(2026, 11, 14, 12).getTime();
    expect(plain(whenWords(new Date(2026, 11, 17, 13, 6).getTime(), now, 'es', es))).toBe(
      'el jueves a las 13:06',
    );
    expect(plain(whenWords(new Date(2026, 11, 28, 9, 45).getTime(), now, 'es', es))).toBe(
      'el 28 de diciembre a las 9:45',
    );
    expect(plain(whenWords(new Date(2026, 11, 28, 9, 45).getTime(), now, 'en', en))).toBe(
      'December 28 at 9:45 am',
    );
  });

  it('says one o’clock in the singular in Spanish', () => {
    const at = (time: string): string =>
      plain(scheduleWords({ kind: 'daily', time } as RoutineSchedule, 'es', es));
    expect(at('01:30')).toBe('Cada día a la 1:30');
    expect(at('13:30')).toBe('Cada día a las 13:30');
    expect(at('10:00')).toBe('Cada día a las 10:00');
    expect(es.stateLimitedUntil('1:00')).toBe('Límite hasta la 1:00');
    expect(es.stateLimitedUntil('5:00')).toBe('Límite hasta las 5:00');
  });
});

describe('sizes', () => {
  it('writes a size short', () => {
    expect(plain(sizeWords(512, 'en'))).toBe('512 bytes');
    expect(plain(sizeWords(2048, 'en'))).toBe('2 kB');
    expect(plain(sizeWords(5.5 * 1024 * 1024, 'en'))).toBe('5.5 MB');
  });
});

describe('message text', () => {
  it('shows a preview as plain words on one line', () => {
    expect(plainLine('Here is **bold** and `code`.')).toBe('Here is bold and code.');
    expect(plainLine('# Title\n\n- one\n- two')).toBe('Title one two');
    expect(plainLine('See [the page](https://example.com) now')).toBe('See the page now');
    expect(plainLine('Before\n```ts\nconst a = 1;\n```\nafter')).toBe('Before after');
    expect(plainLine('1. first\n2) second')).toBe('first second');
    expect(plainLine('')).toBe('');
  });
});
