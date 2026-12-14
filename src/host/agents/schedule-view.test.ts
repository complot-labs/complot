import { describe, expect, it } from 'vitest';
import type { Routine, RoutineRun, RoutineSchedule } from '../../shared/agents';
import { publicRoutine } from './lives';
import { noLife, type RoutineRecord } from './routines';
import { dayStarts, nextRun, occurrences } from './schedule';
import { scheduleView } from './schedule-view';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function record(
  id: string,
  schedule: RoutineSchedule,
  extra: Partial<RoutineRecord> = {},
): RoutineRecord {
  return {
    id,
    agentId: 'a1',
    name: id,
    instruction: 'Do it.',
    schedule,
    timeZone: 'Europe/Madrid',
    target: 'main',
    threadId: null,
    active: true,
    briefing: false,
    pausedReason: null,
    createdBy: 'person',
    anchor: 0,
    nextRunAt: null,
    lastRunAt: null,
    lastOutcome: null,
    failures: 0,
    createdAt: 0,
    updatedAt: 0,
    ...noLife(0),
    ...extra,
  };
}

function view(
  now: number,
  routines: RoutineRecord[],
  extra: { paused?: string[]; runs?: Map<string, RoutineRun[]>; days?: number } = {},
) {
  return scheduleView({
    now,
    from: now,
    days: extra.days ?? 7,
    routines,
    paused: (agentId) => extra.paused?.includes(agentId) === true,
    publish: (r): Routine => publicRoutine(r, false, extra.paused?.includes(r.agentId) === true),
    runs: () => extra.runs ?? new Map(),
    running: [],
    timeZone: 'Europe/Madrid',
  });
}

/** Every run in [from, to) by asking the scheduler's own math one at a time. */
function walk(schedule: RoutineSchedule, zone: string, from: number, to: number, anchor: number) {
  const out: number[] = [];
  let cursor = from - 1;
  for (;;) {
    const next = nextRun(schedule, zone, cursor, anchor);
    if (next === null || next >= to) return out;
    out.push(next);
    cursor = next;
  }
}

const iso = (t: number) => new Date(t).toISOString();

describe('the schedule for a range of days', () => {
  it('counts the same runs the scheduler makes, windows, overnight windows and daylight saving included', () => {
    const zone = 'Europe/Madrid';
    const anchor = Date.parse('2026-03-20T10:07:00Z');
    const schedules: RoutineSchedule[] = [
      { kind: 'interval', every: 1, unit: 'hours', from: null, to: null, days: null },
      { kind: 'interval', every: 5, unit: 'minutes', from: '14:00', to: '23:00', days: [1, 4] },
      { kind: 'interval', every: 20, unit: 'minutes', from: '22:00', to: '02:00', days: null },
      { kind: 'interval', every: 30, unit: 'minutes', from: '01:00', to: '04:00', days: null },
      { kind: 'interval', every: 2, unit: 'hours', from: null, to: null, days: [0, 6] },
      { kind: 'daily', time: '02:30' },
      { kind: 'weekly', days: [1, 3, 5], time: '09:00' },
      { kind: 'monthly', day: 31, time: '08:00' },
      { kind: 'cron', expression: '15 */3 * * 1-5' },
    ];
    // Both changes of 2026 in Madrid: 29 March (23 hours) and 25 October (25 hours).
    for (const start of ['2026-03-25T00:00:00Z', '2026-10-21T00:00:00Z']) {
      const from = Date.parse(start);
      const to = from + 9 * DAY;
      for (const schedule of schedules) {
        const expected = walk(schedule, zone, from, to, anchor);
        const found = occurrences(schedule, zone, from, to, anchor, 10_000);
        expect({ kind: schedule.kind, times: found.times.map(iso) }).toEqual({
          kind: schedule.kind,
          times: expected.map(iso),
        });
        expect(found.count).toBe(expected.length);
      }
    }
  });

  it('splits by local day: 23 hourly runs on the spring day, 25 on the autumn one', () => {
    const zone = 'Europe/Madrid';
    const hourly = record('hourly', {
      kind: 'interval',
      every: 1,
      unit: 'hours',
      from: null,
      to: null,
      days: null,
    });
    const spring = Date.parse('2026-03-28T23:00:00Z'); // Madrid midnight, 29 March.
    const autumn = Date.parse('2026-10-24T22:00:00Z'); // Madrid midnight, 25 October.
    expect(dayStarts(spring, 2, zone).map(iso)).toEqual([
      '2026-03-28T23:00:00.000Z',
      '2026-03-29T22:00:00.000Z',
      '2026-03-30T22:00:00.000Z',
    ]);
    const counts = (now: number) =>
      view(now, [{ ...hourly, anchor: now - HOUR }], { days: 1 }).days[0]?.slots[0]?.count;
    expect(counts(spring)).toBe(23);
    expect(counts(autumn)).toBe(25);
  });

  it('caps a dense day and says how many; a window day lists only its window', () => {
    const now = Date.parse('2026-12-14T07:00:00Z'); // Monday 08:00 in Madrid.
    const match = record('match', {
      kind: 'interval',
      every: 5,
      unit: 'minutes',
      from: '14:00',
      to: '23:00',
      days: [1, 4],
    });
    const result = view(now, [match]);
    const monday = result.days[0]?.slots[0];
    expect(monday?.count).toBe(109); // 14:00 to 23:00 inclusive, every five minutes.
    expect(monday?.times).toHaveLength(96);
    expect(iso(monday?.times[0] as number)).toBe('2026-12-14T13:00:00.000Z');
    // Tuesday and Wednesday: nothing. Thursday: the window again.
    expect(result.days[1]?.slots).toEqual([]);
    expect(result.days[2]?.slots).toEqual([]);
    expect(result.days[3]?.slots[0]?.count).toBe(109);
  });

  it('draws today whole: what already passed stays, from the day it was made', () => {
    const now = Date.parse('2026-12-14T15:00:00Z'); // 16:00 in Madrid.
    const daily = record('daily', { kind: 'daily', time: '09:00' });
    const evening = record('evening', { kind: 'daily', time: '20:00' });
    // Made at noon today: its 9:00 never was.
    const fresh = record(
      'fresh',
      { kind: 'daily', time: '10:00' },
      { createdAt: Date.parse('2026-12-14T11:00:00Z') },
    );
    const today = view(now, [daily, evening, fresh]).days[0];
    expect(today?.slots.map((s) => s.routineId)).toEqual(['daily', 'evening']);
    expect(today?.slots[0]?.times).toEqual([Date.parse('2026-12-14T08:00:00Z')]);
    // Tomorrow is all ahead, as before.
    expect(view(now, [daily]).days[1]?.slots[0]?.times).toEqual([
      Date.parse('2026-12-15T08:00:00Z'),
    ]);
  });

  it('draws a window from its true start to its true end, past times included', () => {
    const now = Date.parse('2026-12-14T11:10:00Z'); // 12:10 in Madrid.
    const window = record('window', {
      kind: 'interval',
      every: 30,
      unit: 'minutes',
      from: '09:00',
      to: '17:00',
      days: null,
    });
    const slot = view(now, [window]).days[0]?.slots[0];
    expect(slot?.count).toBe(17);
    expect(slot?.times[0]).toBe(Date.parse('2026-12-14T08:00:00Z'));
    expect(slot?.times.at(-1)).toBe(Date.parse('2026-12-14T16:00:00Z'));
  });

  it('shows a one-time routine on its day only, and an ended or dated one no further than its end', () => {
    const now = Date.parse('2026-12-14T07:00:00Z');
    const once = record('once', { kind: 'once', at: '2026-12-16T17:00' });
    const dated = record(
      'dated',
      { kind: 'daily', time: '10:00' },
      { life: { kind: 'until', at: '2026-12-15T23:59' } },
    );
    const ended = record(
      'ended',
      { kind: 'daily', time: '10:00' },
      { active: false, ended: { at: now - DAY, by: 'agent', reason: 'Done' } },
    );
    const result = view(now, [once, dated, ended]);
    const ids = result.days.map((d) => d.slots.map((s) => s.routineId).join(','));
    expect(ids).toEqual(['dated', 'dated', 'once', '', '', '', '']);
    // Every kept routine comes back, ended ones too, for the Before part.
    expect(result.routines.map((r) => [r.id, r.ended?.by ?? null])).toEqual([
      ['once', null],
      ['dated', null],
      ['ended', 'agent'],
    ]);
  });

  it('leaves out paused routines and the routines of a paused agent from what is due', () => {
    const now = Date.parse('2026-12-14T07:00:00Z');
    const paused = record(
      'paused',
      { kind: 'daily', time: '10:00' },
      { active: false, pausedReason: 'person' },
    );
    const sleeper = record('sleeper', { kind: 'daily', time: '10:00' }, { agentId: 'a2' });
    const awake = record('awake', { kind: 'daily', time: '10:00' });
    const result = view(now, [paused, sleeper, awake], { paused: ['a2'] });
    expect(result.days[0]?.slots.map((s) => s.routineId)).toEqual(['awake']);
    expect(result.routines.find((r) => r.id === 'sleeper')?.nextRunAt).toBeNull();
    expect(result.routines.find((r) => r.id === 'paused')?.active).toBe(false);
  });

  it('passes each routine’s last runs through as they were recorded, skipped ones with their reason', () => {
    const now = Date.parse('2026-12-14T07:00:00Z');
    const daily = record('daily', { kind: 'daily', time: '10:00' });
    const run = (id: string, outcome: RoutineRun['outcome'], error: string | null): RoutineRun => ({
      id,
      routineId: 'daily',
      agentId: 'a1',
      threadId: 't1',
      turnId: outcome === 'completed' ? 'turn1' : null,
      scheduledFor: now - DAY,
      startedAt: null,
      endedAt: null,
      outcome,
      catchUp: false,
      missedCount: 0,
      error,
      nothingNew: false,
    });
    const runs = new Map([
      [
        'daily',
        [
          run('r3', 'skipped', 'It was still running from before'),
          run('r2', 'failed', 'The tool stopped'),
          run('r1', 'completed', null),
        ],
      ],
    ]);
    const result = view(now, [daily], { runs });
    expect(result.runs.daily?.map((r) => [r.outcome, r.error])).toEqual([
      ['skipped', 'It was still running from before'],
      ['failed', 'The tool stopped'],
      ['completed', null],
    ]);
  });

  it('answers 50 routines over a week at once', () => {
    const now = Date.parse('2026-12-14T07:00:00Z');
    const many: RoutineRecord[] = [];
    for (let index = 0; index < 50; index++) {
      const kind = index % 5;
      const schedule: RoutineSchedule =
        kind === 0
          ? { kind: 'interval', every: 5, unit: 'minutes', from: '08:00', to: '22:00', days: null }
          : kind === 1
            ? { kind: 'daily', time: `${String(6 + (index % 12)).padStart(2, '0')}:15` }
            : kind === 2
              ? { kind: 'weekly', days: [1, 3, 5], time: '09:00' }
              : kind === 3
                ? { kind: 'interval', every: 1, unit: 'hours', from: null, to: null, days: null }
                : { kind: 'cron', expression: '*/10 9-17 * * 1-5' };
      many.push(record(`r${index}`, schedule, { agentId: `a${index % 3}` }));
    }
    const started = performance.now();
    const result = view(now, many);
    const took = performance.now() - started;
    expect(result.days).toHaveLength(7);
    expect(result.routines).toHaveLength(50);
    // Generous for a loaded machine; the measured figure is in the lane's report.
    expect(took).toBeLessThan(1000);
  });
});
