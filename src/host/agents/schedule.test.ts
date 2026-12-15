import { describe, expect, it } from 'vitest';
import type { RoutineSchedule } from '../../shared/agents';
import {
  instantOf,
  isTimeZone,
  nextRun,
  parseCron,
  parseSchedule,
  ScheduleError,
  upcoming,
  wallOf,
} from './schedule';

const utc = (iso: string): number => Date.parse(`${iso}Z`);
const iso = (instant: number | null): string | null =>
  instant === null ? null : new Date(instant).toISOString().slice(0, 16);
const NY = 'America/New_York';
const MADRID = 'Europe/Madrid';
const LORD_HOWE = 'Australia/Lord_Howe';

function runs(schedule: RoutineSchedule, zone: string, from: string, count: number, anchor = 0) {
  return upcoming(schedule, zone, utc(from), anchor, count).map(iso);
}

describe('time zones', () => {
  it('reads wall time and knows real zones', () => {
    expect(wallOf(utc('2026-07-01T10:00'), MADRID)).toMatchObject({ hour: 12, weekday: 3 });
    expect(isTimeZone(MADRID)).toBe(true);
    expect(isTimeZone('Mars/Olympus')).toBe(false);
  });

  it('places a skipped local time as much later as the change, and a doubled one the first time', () => {
    // New York, 8 March 2026: 02:00 jumps to 03:00.
    expect(iso(instantOf({ year: 2026, month: 3, day: 8, hour: 2, minute: 30 }, NY))).toBe(
      '2026-03-08T07:30',
    );
    // New York, 1 November 2026: 01:00–02:00 happens twice.
    const doubled = { year: 2026, month: 11, day: 1, hour: 1, minute: 30 };
    expect(iso(instantOf(doubled, NY))).toBe('2026-11-01T05:30');
    expect(iso(instantOf(doubled, NY, 'later'))).toBe('2026-11-01T06:30');
  });
});

describe('daily, weekly, monthly', () => {
  it('runs daily at a local time, strictly after the instant given', () => {
    const daily: RoutineSchedule = { kind: 'daily', time: '09:00' };
    expect(iso(nextRun(daily, MADRID, utc('2026-01-15T07:00'), 0))).toBe('2026-01-15T08:00');
    expect(iso(nextRun(daily, MADRID, utc('2026-01-15T08:00'), 0))).toBe('2026-01-16T08:00');
    // Summer time: 09:00 in Madrid is 07:00 universal.
    expect(iso(nextRun(daily, MADRID, utc('2026-07-01T00:00'), 0))).toBe('2026-07-01T07:00');
  });

  it('keeps the local time across daylight-saving changes', () => {
    const daily: RoutineSchedule = { kind: 'daily', time: '09:00' };
    expect(runs(daily, MADRID, '2026-03-28T00:00', 3)).toEqual([
      '2026-03-28T08:00',
      '2026-03-29T07:00',
      '2026-03-30T07:00',
    ]);
    expect(runs(daily, MADRID, '2026-10-24T00:00', 3)).toEqual([
      '2026-10-24T07:00',
      '2026-10-25T08:00',
      '2026-10-26T08:00',
    ]);
  });

  it('runs a skipped time late on the change day and a doubled time once', () => {
    expect(runs({ kind: 'daily', time: '02:30' }, NY, '2026-03-07T00:00', 3)).toEqual([
      '2026-03-07T07:30',
      '2026-03-08T07:30', // 03:30 local, as much later as the change
      '2026-03-09T06:30',
    ]);
    expect(runs({ kind: 'daily', time: '01:30' }, NY, '2026-10-31T00:00', 3)).toEqual([
      '2026-10-31T05:30',
      '2026-11-01T05:30', // the first 01:30 only
      '2026-11-02T06:30',
    ]);
  });

  it('handles a half-hour change', () => {
    // Lord Howe Island, 4 October 2026: 02:00 jumps to 02:30.
    expect(
      iso(nextRun({ kind: 'daily', time: '02:15' }, LORD_HOWE, utc('2026-10-03T12:00'), 0)),
    ).toBe('2026-10-03T15:45');
  });

  it('runs weekly on the chosen days', () => {
    const weekly: RoutineSchedule = { kind: 'weekly', days: [1, 3, 5], time: '18:30' };
    // Thursday 1 January 2026, UTC.
    expect(runs(weekly, 'UTC', '2026-01-01T00:00', 4)).toEqual([
      '2026-01-02T18:30',
      '2026-01-05T18:30',
      '2026-01-07T18:30',
      '2026-01-09T18:30',
    ]);
  });

  it('runs monthly, on the last day of a shorter month', () => {
    expect(runs({ kind: 'monthly', day: 31, time: '07:00' }, 'UTC', '2026-01-01T00:00', 4)).toEqual(
      ['2026-01-31T07:00', '2026-02-28T07:00', '2026-03-31T07:00', '2026-04-30T07:00'],
    );
    expect(
      iso(nextRun({ kind: 'monthly', day: 30, time: '07:00' }, 'UTC', utc('2028-02-01T00:00'), 0)),
    ).toBe('2028-02-29T07:00');
  });

  it('runs once, and never after its time', () => {
    const once: RoutineSchedule = { kind: 'once', at: '2026-05-04T10:15' };
    expect(iso(nextRun(once, MADRID, utc('2026-05-01T00:00'), 0))).toBe('2026-05-04T08:15');
    expect(nextRun(once, MADRID, utc('2026-05-04T08:15'), 0)).toBeNull();
  });
});

describe('intervals', () => {
  const anchor = utc('2026-03-07T10:07');

  it('counts from the anchor in elapsed time without allowed hours', () => {
    const every: RoutineSchedule = {
      kind: 'interval',
      every: 30,
      unit: 'minutes',
      from: null,
      to: null,
      days: null,
    };
    expect(iso(nextRun(every, NY, anchor, anchor))).toBe('2026-03-07T10:37');
    expect(iso(nextRun(every, NY, utc('2026-03-07T10:37'), anchor))).toBe('2026-03-07T11:07');
    // Over the change night it keeps exact spacing.
    const night = upcoming(every, NY, utc('2026-03-08T06:00'), anchor, 3);
    expect((night[1] ?? 0) - (night[0] ?? 0)).toBe(30 * 60_000);
  });

  it('runs within allowed hours, inclusive, on allowed days', () => {
    const work: RoutineSchedule = {
      kind: 'interval',
      every: 2,
      unit: 'hours',
      from: '09:00',
      to: '17:00',
      days: [1, 2, 3, 4, 5],
    };
    // Friday 2 January 2026 in UTC; the next allowed day is Monday the 5th.
    expect(runs(work, 'UTC', '2026-01-02T08:00', 7)).toEqual([
      '2026-01-02T09:00',
      '2026-01-02T11:00',
      '2026-01-02T13:00',
      '2026-01-02T15:00',
      '2026-01-02T17:00',
      '2026-01-05T09:00',
      '2026-01-05T11:00',
    ]);
  });

  it('runs past midnight when the hours wrap', () => {
    const night: RoutineSchedule = {
      kind: 'interval',
      every: 1,
      unit: 'hours',
      from: '22:00',
      to: '01:00',
      days: null,
    };
    expect(runs(night, 'UTC', '2026-01-01T12:00', 5)).toEqual([
      '2026-01-01T22:00',
      '2026-01-01T23:00',
      '2026-01-02T00:00',
      '2026-01-02T01:00',
      '2026-01-02T22:00',
    ]);
  });

  it('steps in elapsed time inside allowed hours on a change night', () => {
    const early: RoutineSchedule = {
      kind: 'interval',
      every: 30,
      unit: 'minutes',
      from: '01:00',
      to: '04:00',
      days: null,
    };
    // 01:00, 01:30 EST, then 03:00 … 04:00 EDT.
    expect(runs(early, NY, '2026-03-08T05:00', 6)).toEqual([
      '2026-03-08T06:00',
      '2026-03-08T06:30',
      '2026-03-08T07:00',
      '2026-03-08T07:30',
      '2026-03-08T08:00',
      '2026-03-09T05:00',
    ]);
  });
});

describe('cron', () => {
  it('parses fields, ranges, steps, lists, names and macros', () => {
    const spec = parseCron('*/15 9-17 * JAN,jul MON-FRI');
    expect(spec.minutes).toEqual([0, 15, 30, 45]);
    expect(spec.hours).toEqual([9, 10, 11, 12, 13, 14, 15, 16, 17]);
    expect([...spec.months]).toEqual([1, 7]);
    expect([...spec.weekdays]).toEqual([1, 2, 3, 4, 5]);
    expect(parseCron('@daily')).toMatchObject({ minutes: [0], hours: [0] });
    expect([...parseCron('0 0 * * 7').weekdays]).toEqual([0]);
    for (const bad of ['61 * * * *', '* * *', '0 0 * * FOO', '5-1 * * * *', '*/0 * * * *']) {
      expect(() => parseCron(bad)).toThrow(ScheduleError);
    }
  });

  it('runs on matching minutes in the zone', () => {
    const cron: RoutineSchedule = { kind: 'cron', expression: '*/20 9-10 * * MON-FRI' };
    expect(runs(cron, MADRID, '2026-01-02T08:30', 4)).toEqual([
      '2026-01-02T08:40',
      '2026-01-02T09:00',
      '2026-01-02T09:20',
      '2026-01-02T09:40',
    ]);
  });

  it('matches day or weekday when both are restricted', () => {
    // Noon on the 13th of a month or on a Friday.
    const cron: RoutineSchedule = { kind: 'cron', expression: '0 12 13 * FRI' };
    expect(runs(cron, 'UTC', '2026-02-01T00:00', 4)).toEqual([
      '2026-02-06T12:00',
      '2026-02-13T12:00',
      '2026-02-20T12:00',
      '2026-02-27T12:00',
    ]);
    // 13 April 2026 is a Monday: it runs for the day, between the Fridays.
    expect(runs(cron, 'UTC', '2026-04-01T00:00', 4)).toEqual([
      '2026-04-03T12:00',
      '2026-04-10T12:00',
      '2026-04-13T12:00',
      '2026-04-17T12:00',
    ]);
  });

  it('finds a leap day years ahead', () => {
    expect(runs({ kind: 'cron', expression: '0 0 29 2 *' }, 'UTC', '2026-03-01T00:00', 2)).toEqual([
      '2028-02-29T00:00',
      '2032-02-29T00:00',
    ]);
  });

  it('runs doubled local times once on a fall-back night', () => {
    expect(runs({ kind: 'cron', expression: '*/30 * * * *' }, NY, '2026-11-01T04:50', 3)).toEqual([
      '2026-11-01T05:00',
      '2026-11-01T05:30',
      '2026-11-01T07:00',
    ]);
  });
});

describe('checking schedules', () => {
  it('accepts every kind and returns a clean copy', () => {
    expect(parseSchedule({ kind: 'weekly', days: [5, 1, 1], time: '08:00', extra: 1 })).toEqual({
      kind: 'weekly',
      days: [1, 5],
      time: '08:00',
    });
    expect(
      parseSchedule({
        kind: 'interval',
        every: 15,
        unit: 'minutes',
        from: null,
        to: null,
        days: null,
      }),
    ).toMatchObject({ kind: 'interval', every: 15 });
    // How often is the person's choice: every minute is a schedule.
    expect(
      parseSchedule({
        kind: 'interval',
        every: 1,
        unit: 'minutes',
        from: null,
        to: null,
        days: null,
      }),
    ).toMatchObject({ kind: 'interval', every: 1 });
  });

  it('refuses what cannot run, saying which part', () => {
    const cases: [unknown, string][] = [
      [{ kind: 'daily', time: '24:00' }, 'time'],
      [{ kind: 'once', at: '2026-02-30T10:00' }, 'date'],
      [
        { kind: 'interval', every: 0, unit: 'minutes', from: null, to: null, days: null },
        'interval',
      ],
      [{ kind: 'interval', every: 1, unit: 'hours', from: '09:00', to: null, days: null }, 'time'],
      [
        { kind: 'interval', every: 1, unit: 'hours', from: '09:00', to: '09:00', days: null },
        'time',
      ],
      [{ kind: 'weekly', days: [], time: '08:00' }, 'days'],
      [{ kind: 'weekly', days: [7], time: '08:00' }, 'days'],
      [{ kind: 'monthly', day: 0, time: '08:00' }, 'day'],
      [{ kind: 'cron', expression: '* * * *' }, 'cron'],
      [{ kind: 'yearly' }, 'shape'],
      ['daily', 'shape'],
    ];
    for (const [raw, code] of cases) {
      try {
        parseSchedule(raw);
        throw new Error(`accepted ${JSON.stringify(raw)}`);
      } catch (error) {
        expect(error).toBeInstanceOf(ScheduleError);
        expect((error as ScheduleError).code).toBe(code);
      }
    }
  });
});
