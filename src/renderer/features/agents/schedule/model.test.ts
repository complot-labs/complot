import { describe, expect, it } from 'vitest';
import type { Routine, RoutineRun, ScheduleView } from '../../../../shared/agents';
import { agentsStrings } from '../strings';
import {
  addDays,
  atTime,
  clusterMarks,
  dayStartOf,
  dragOf,
  hhmm,
  hoursLabeled,
  leftOf,
  markOf,
  marksThatFit,
  nextOfAgent,
  partsOf,
  rulerItems,
} from './model';
import { scheduleStrings } from './strings';
import { markWords } from './words';

const HOUR = 60 * 60_000;
const NOW = new Date(2026, 11, 14, 10, 0).getTime();
const TODAY = dayStartOf(NOW);

function routine(id: string, part: Partial<Routine> = {}): Routine {
  return {
    id,
    agentId: 'a1',
    name: id,
    instruction: 'Do it.',
    schedule: { kind: 'daily', time: '09:00' },
    timeZone: 'Europe/Madrid',
    target: 'main',
    threadId: null,
    active: true,
    pausedReason: null,
    createdBy: 'person',
    nextRunAt: null,
    lastRunAt: null,
    lastOutcome: null,
    failures: 0,
    running: false,
    briefing: false,
    createdAt: 0,
    updatedAt: 0,
    reason: 'Because.',
    life: { kind: 'always' },
    ended: null,
    ...part,
  };
}

function run(id: string, routineId: string, part: Partial<RoutineRun> = {}): RoutineRun {
  return {
    id,
    routineId,
    agentId: 'a1',
    threadId: 't1',
    turnId: null,
    scheduledFor: NOW - HOUR,
    startedAt: NOW - HOUR,
    endedAt: NOW - HOUR + 60_000,
    outcome: 'completed',
    catchUp: false,
    missedCount: 0,
    error: null,
    nothingNew: false,
    ...part,
  };
}

function view(part: Partial<ScheduleView>): ScheduleView {
  return {
    now: NOW,
    timeZone: 'Europe/Madrid',
    days: [],
    routines: [],
    runs: {},
    running: [],
    ...part,
  };
}

describe('the schedule’s parts', () => {
  it('groups each routine once, at its next time: today, tomorrow, this week, later', () => {
    const at = (days: number, hour: number) => addDays(TODAY, days) + hour * HOUR;
    const parts = partsOf(
      view({
        routines: [
          routine('soon'),
          routine('tomorrow'),
          routine('friday'),
          routine('far', { nextRunAt: at(10, 9) }),
        ],
        days: [
          {
            start: TODAY,
            slots: [{ routineId: 'soon', times: [at(0, 9), at(0, 15), at(0, 18)], count: 3 }],
          },
          {
            start: addDays(TODAY, 1),
            slots: [{ routineId: 'tomorrow', times: [at(1, 8)], count: 1 }],
          },
          {
            start: addDays(TODAY, 4),
            slots: [{ routineId: 'friday', times: [at(4, 8)], count: 1 }],
          },
        ],
      }),
      NOW,
    );
    expect(parts.next.today.map((row) => [row.routine.id, row.at, row.count])).toEqual([
      ['soon', at(0, 15), 2],
    ]);
    expect(parts.next.tomorrow.map((row) => row.routine.id)).toEqual(['tomorrow']);
    expect(parts.next.thisWeek.map((row) => row.routine.id)).toEqual(['friday']);
    // Past the week that was read, it still says when it runs.
    expect(parts.next.later.map((row) => row.routine.id)).toEqual(['far']);
    expect(parts.paused).toEqual([]);
    expect(parts.soonest?.routine.id).toBe('soon');
  });

  it('puts what runs now in Now only, what ran in Before, what ended apart', () => {
    const parts = partsOf(
      view({
        routines: [
          routine('running'),
          routine('ran', { lastRunAt: NOW - HOUR }),
          routine('done', {
            active: false,
            ended: { at: NOW - HOUR, by: 'date', reason: 'It was set to run until Dec 13' },
          }),
          routine('paused', { active: false, pausedReason: 'person' }),
          // A one-time routine that ran: done, under Before with its run, not Ended or Paused.
          routine('once', {
            active: false,
            pausedReason: 'finished',
            ended: { at: NOW - 2 * HOUR, by: 'ran', reason: '' },
          }),
        ],
        runs: {
          ran: [run('r1', 'ran')],
          running: [run('r0', 'running')],
          once: [run('r3', 'once')],
        },
        running: [run('r2', 'running', { outcome: 'running' })],
      }),
      NOW,
    );
    expect(parts.before.map((entry) => entry.id).sort()).toEqual(['once', 'ran']);
    expect(parts.ended.map((entry) => entry.id)).toEqual(['done']);
    expect(parts.paused.map((entry) => entry.id).sort()).toEqual(['paused', 'ran']);
    expect(parts.next.today).toEqual([]);
    expect(parts.paused.some((entry) => entry.id === 'running')).toBe(false);
  });
});

describe('a run’s mark', () => {
  it('says ran, had news, failed or skipped, with the reason it records; a held fire in the room’s words', () => {
    expect(markOf(run('a', 'x'))).toBe('ran');
    expect(markOf(run('a', 'x', { news: true }))).toBe('news');
    expect(markOf(run('a', 'x', { outcome: 'failed', error: 'No network' }))).toBe('failed');
    expect(markOf(run('a', 'x', { outcome: 'interrupted' }))).toBe('failed');
    expect(markOf(run('a', 'x', { outcome: 'skipped' }))).toBe('skipped');
    expect(markOf(run('a', 'x', { outcome: 'missed' }))).toBe('skipped');
    expect(markOf(run('a', 'x', { outcome: 'running' }))).toBeNull();
    const say = (part: Partial<RoutineRun>) =>
      markWords(run('a', 'x', part), 'Headlines', NOW, 'en', agentsStrings.en, scheduleStrings.en)
        ?.line;
    expect(say({ outcome: 'failed', error: 'No network' })).toMatch(/^Failed .*: No network$/);
    // A run that started inside the minute the screen last counted reads in the past.
    expect(say({ scheduledFor: NOW + 20_000, startedAt: NOW + 20_000 })).toBe('Ran just now');
    // A skip names the run that was still going.
    expect(say({ outcome: 'skipped', heldBy: { reason: 'running', since: NOW - 2 * HOUR } })).toBe(
      'Skipped at 9:00 am because the 8:00 am run of Headlines was still going',
    );
    expect(say({ outcome: 'skipped', heldBy: { reason: 'waiting', since: NOW - 2 * HOUR } })).toBe(
      'Skipped at 9:00 am because the 8:00 am run of Headlines was waiting for you',
    );
    const es = markWords(
      run('a', 'x', { outcome: 'skipped', heldBy: { reason: 'running', since: NOW - 2 * HOUR } }),
      'Titulares',
      NOW,
      'es',
      agentsStrings.es,
      scheduleStrings.es,
    )?.line;
    expect(es).toBe(
      'Se omitió la ejecución de las 9:00 porque la de las 8:00 de «Titulares» seguía en curso',
    );
    expect(say({ outcome: 'skipped' })).toMatch(/^Skipped /);
    expect(say({ news: true })).toMatch(/^Ran .* and had news$/);
  });
});

describe('moving a mark', () => {
  it('drags a time of day; a cycle, a custom schedule and another zone say why not', () => {
    expect(dragOf({ kind: 'daily', time: '09:00' }, 'Europe/Madrid', 'Europe/Madrid')).toBeNull();
    expect(
      dragOf(
        { kind: 'interval', every: 2, unit: 'hours', from: null, to: null, days: null },
        'UTC',
        'UTC',
      ),
    ).toBe('interval');
    expect(dragOf({ kind: 'cron', expression: '0 9 * * 1-5' }, 'UTC', 'UTC')).toBe('cron');
    expect(dragOf({ kind: 'daily', time: '09:00' }, 'America/New_York', 'Europe/Madrid')).toBe(
      'zone',
    );
  });

  it('keeps the days and moves the time', () => {
    expect(atTime({ kind: 'weekly', days: [1, 3], time: '09:00' }, '14:15')).toEqual({
      kind: 'weekly',
      days: [1, 3],
      time: '14:15',
    });
    expect(atTime({ kind: 'once', at: '2026-12-20T09:00' }, '07:45')).toEqual({
      kind: 'once',
      at: '2026-12-20T07:45',
    });
    expect(hhmm(14 * 60 + 15)).toBe('14:15');
    expect(hhmm(-15)).toBe('23:45');
  });
});

describe('the countdown and the roster’s next', () => {
  it('ticks in seconds, hours when there are any', () => {
    expect(leftOf(65_000)).toEqual({ hours: 0, minutes: 2 });
    expect(leftOf(2 * HOUR + 4 * 60_000 + 5_000)).toEqual({ hours: 2, minutes: 5 });
    expect(leftOf(HOUR)).toEqual({ hours: 1, minutes: 0 });
    expect(leftOf(59_999)).toBeNull();
    expect(leftOf(-1)).toBeNull();
  });

  it('gives an agent’s next run within a day, nothing for one paused or far', () => {
    const v = view({
      routines: [
        routine('a', { nextRunAt: NOW + 3 * HOUR }),
        routine('b', { nextRunAt: NOW + HOUR }),
        routine('c', { nextRunAt: NOW + 30 * HOUR }),
        routine('d', { agentId: 'a2', nextRunAt: NOW + 30 * HOUR }),
        routine('e', { nextRunAt: NOW + 10, active: false }),
      ],
    });
    expect(nextOfAgent(v, 'a1', NOW)).toBe(NOW + HOUR);
    expect(nextOfAgent(v, 'a2', NOW)).toBeNull();
    expect(nextOfAgent(null, 'a1', NOW)).toBeNull();
  });
});

describe('the day ruler’s marks', () => {
  it('keeps what already ran today, with its result, and what comes as it comes', () => {
    const daily = routine('daily');
    const nine = TODAY + 9 * HOUR;
    const eleven = TODAY + 11 * HOUR;
    const items = rulerItems(
      daily,
      [nine, eleven],
      [run('r1', 'daily', { scheduledFor: nine, news: true })],
      NOW,
    );
    expect(items).toEqual([
      {
        routine: daily,
        at: nine,
        minute: 540,
        past: true,
        run: expect.objectContaining({ id: 'r1' }),
        mark: 'news',
      },
      { routine: daily, at: eleven, minute: 660, past: false, run: null, mark: null },
    ]);
  });

  it('makes one mark of marks closer than a mark is wide, and says how many', () => {
    const a = routine('a');
    const b = routine('b');
    const item = (r: Routine, minute: number) => ({
      routine: r,
      at: TODAY + minute * 60_000,
      minute,
      past: false,
      run: null,
      mark: null,
    });
    const marks = clusterMarks([item(a, 540), item(b, 545), item(a, 600)], 10);
    expect(marks.map((mark) => mark.items.length)).toEqual([2, 1]);
    // A cluster sits where its first and last meet.
    expect(marks[0]?.minute).toBe(542.5);
    expect(clusterMarks([item(a, 540), item(b, 545)], 4).map((m) => m.items.length)).toEqual([
      1, 1,
    ]);
  });

  it('labels fewer hours when the ruler is narrow, so they never touch', () => {
    expect(hoursLabeled(800)).toEqual([0, 3, 6, 9, 12, 15, 18, 21]);
    expect(hoursLabeled(420)).toEqual([0, 6, 12, 18]);
  });
});

describe('the marks of a Before row', () => {
  it('are as many as the room left beside the sentence holds, none when there is none', () => {
    expect(marksThatFit(0, 24, 2)).toBe(0);
    expect(marksThatFit(23, 24, 2)).toBe(0);
    expect(marksThatFit(24, 24, 2)).toBe(1);
    expect(marksThatFit(49, 24, 2)).toBe(1);
    expect(marksThatFit(50, 24, 2)).toBe(2);
    expect(marksThatFit(8 * 26 - 2, 24, 2)).toBe(8);
    expect(marksThatFit(-4, 24, 2)).toBe(0);
  });
});
