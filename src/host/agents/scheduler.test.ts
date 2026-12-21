import { describe, expect, it } from 'vitest';
import type { RoutineRun, RoutineSchedule, ToolWait } from '../../shared/agents';
import { publicRoutine } from './lives';
import { noLife, type RoutineRecord } from './routines';
import { type MissedRuns, type RunResult, Scheduler } from './scheduler';
import { FakeClock, flush } from './testing';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const utc = (iso: string): number => Date.parse(`${iso}Z`);
const iso = (instant: number | null): string | null =>
  instant === null ? null : new Date(instant).toISOString().slice(0, 16);

interface Pending {
  readonly run: RoutineRun;
  readonly resolve: (result: RunResult) => void;
}

/** The scheduler's host as a test drives it: routines in memory, runs that end when told. */
function makeHost(options: { catchUp?: boolean } = {}) {
  const records = new Map<string, RoutineRecord>();
  const runs = new Map<string, RoutineRun>();
  const pending: Pending[] = [];
  const paused: string[] = [];
  const missed: MissedRuns[][] = [];
  const tool = { wait: null as ToolWait | null };
  let auto = true;
  const host = {
    routines: () => [...records.values()].filter((r) => r.active),
    get: (id: string) => records.get(id) ?? null,
    save: (record: RoutineRecord) => {
      records.set(record.id, record);
    },
    addRun: (run: RoutineRun) => {
      runs.set(run.id, run);
    },
    saveRun: (run: RoutineRun) => {
      runs.set(run.id, run);
    },
    run: (_routine: RoutineRecord, run: RoutineRun) =>
      new Promise<RunResult>((resolve) => {
        if (auto) {
          resolve({
            outcome: 'completed',
            threadId: 't1',
            turnId: `turn-${runs.size}`,
            error: null,
          });
        } else {
          pending.push({ run, resolve });
        }
      }),
    catchUp: () => options.catchUp === true,
    onAutoPaused: (routine: RoutineRecord) => {
      paused.push(routine.id);
    },
    onRoutine: () => undefined,
    onRun: () => undefined,
    onStatus: () => undefined,
    waits: () => tool.wait,
    onMissed: (list: readonly MissedRuns[]) => {
      missed.push([...list]);
    },
  };
  return {
    host,
    records,
    pending,
    paused,
    missed,
    tool,
    runs: () => [...runs.values()].sort((a, b) => a.scheduledFor - b.scheduledFor),
    manual: () => {
      auto = false;
    },
  };
}

function routine(schedule: RoutineSchedule, overrides: Partial<RoutineRecord> = {}): RoutineRecord {
  return {
    id: 'r1',
    agentId: 'a1',
    name: 'Check',
    instruction: 'Check the inbox.',
    schedule,
    timeZone: 'UTC',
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
    ...overrides,
  };
}

const every10: RoutineSchedule = {
  kind: 'interval',
  every: 10,
  unit: 'minutes',
  from: null,
  to: null,
  days: null,
};

function setup(start: string, options: { catchUp?: boolean } = {}) {
  const clock = new FakeClock(utc(start));
  const test = makeHost(options);
  const scheduler = new Scheduler(test.host, clock);
  return { clock, scheduler, ...test };
}

describe('scheduler', () => {
  it('fires a short interval on time, twice, and records both runs', async () => {
    const { clock, scheduler, runs, records } = setup('2026-01-05T09:00');
    scheduler.schedule(routine(every10, { anchor: clock.now() }));
    scheduler.start();
    expect(clock.armed()).toBe(60_000); // never longer than a minute
    await clock.advance(20 * MINUTE);
    expect(runs().map((r) => [iso(r.scheduledFor), r.outcome])).toEqual([
      ['2026-01-05T09:10', 'completed'],
      ['2026-01-05T09:20', 'completed'],
    ]);
    expect(runs().map((r) => r.turnId)).toEqual(['turn-1', 'turn-2']);
    expect(records.get('r1')).toMatchObject({ lastOutcome: 'completed', failures: 0 });
    expect(iso(records.get('r1')?.nextRunAt ?? null)).toBe('2026-01-05T09:30');
  });

  it('never runs a routine twice at once: a time that comes while it runs is skipped', async () => {
    const { clock, scheduler, runs, pending, manual } = setup('2026-01-05T09:00');
    manual();
    scheduler.schedule(routine(every10, { anchor: clock.now() }));
    scheduler.start();
    await clock.advance(10 * MINUTE);
    expect(scheduler.isRunning('r1')).toBe(true);
    expect(scheduler.runNow(routine(every10))).toBeNull();
    await clock.advance(10 * MINUTE);
    expect(runs().map((r) => r.outcome)).toEqual(['running', 'skipped']);
    pending[0]?.resolve({ outcome: 'completed', threadId: 't1', turnId: 'x', error: null });
    await flush();
    await clock.advance(10 * MINUTE);
    expect(runs().map((r) => r.outcome)).toEqual(['completed', 'skipped', 'running']);
  });

  it('pauses a routine after three failures in a row, and says so once', async () => {
    const { clock, scheduler, records, paused, pending, manual } = setup('2026-01-05T09:00');
    manual();
    scheduler.schedule(routine(every10, { anchor: clock.now() }));
    scheduler.start();
    for (let index = 0; index < 3; index++) {
      await clock.advance(10 * MINUTE);
      pending.at(-1)?.resolve({ outcome: 'failed', threadId: 't1', turnId: null, error: 'no' });
      await flush();
    }
    expect(records.get('r1')).toMatchObject({
      active: false,
      pausedReason: 'failures',
      nextRunAt: null,
      failures: 3,
    });
    expect(paused).toEqual(['r1']);
    expect(clock.armed()).toBeNull();
  });

  it('counts failures in a row only: a success starts over', async () => {
    const { clock, scheduler, records, pending, manual } = setup('2026-01-05T09:00');
    manual();
    scheduler.schedule(routine(every10, { anchor: clock.now() }));
    scheduler.start();
    for (const outcome of ['failed', 'failed', 'completed', 'failed'] as const) {
      await clock.advance(10 * MINUTE);
      pending.at(-1)?.resolve({ outcome, threadId: 't1', turnId: null, error: null });
      await flush();
    }
    expect(records.get('r1')).toMatchObject({ active: true, failures: 1 });
  });

  it('skips times missed while the app was closed, and records them once', async () => {
    const { clock, scheduler, runs, records } = setup('2026-01-05T12:00');
    // Last scheduled for 09:00 by a previous run of the app.
    scheduler.schedule(routine({ kind: 'daily', time: '09:00' }));
    records.set('r1', {
      ...(records.get('r1') as RoutineRecord),
      nextRunAt: utc('2026-01-03T09:00'),
    });
    scheduler.start();
    expect(runs().map((r) => [r.outcome, r.missedCount])).toEqual([['missed', 3]]);
    expect(iso(records.get('r1')?.nextRunAt ?? null)).toBe('2026-01-06T09:00');
    await clock.advance(HOUR);
    expect(runs()).toHaveLength(1);
  });

  it('runs once, late, for missed times when the setting says so', async () => {
    const { scheduler, runs, records } = setup('2026-01-05T12:00', { catchUp: true });
    scheduler.schedule(routine({ kind: 'daily', time: '09:00' }));
    records.set('r1', {
      ...(records.get('r1') as RoutineRecord),
      nextRunAt: utc('2026-01-03T09:00'),
    });
    scheduler.start();
    await flush();
    expect(runs().map((r) => [r.outcome, r.catchUp, r.missedCount])).toEqual([
      ['completed', true, 3],
    ]);
    expect(iso(records.get('r1')?.nextRunAt ?? null)).toBe('2026-01-06T09:00');
  });

  it('notices a sleep within a minute of waking: times slept through are missed', async () => {
    const { clock, scheduler, runs, records } = setup('2026-01-05T09:00');
    scheduler.schedule(routine(every10, { anchor: clock.now() }));
    scheduler.start();
    await clock.advance(10 * MINUTE);
    expect(runs()).toHaveLength(1);
    // Asleep for three hours: elapsed time and timers stand still.
    clock.sleep(3 * HOUR);
    await clock.advance(MINUTE);
    expect(runs().map((r) => [r.outcome, r.missedCount])).toEqual([
      ['completed', 0],
      ['missed', 18],
    ]);
    expect(iso(records.get('r1')?.nextRunAt ?? null)).toBe('2026-01-05T12:20');
    await clock.advance(10 * MINUTE);
    expect(runs().at(-1)).toMatchObject({ outcome: 'completed' });
  });

  it('recomputes every next run when the clock is set back', async () => {
    const { clock, scheduler, records, runs } = setup('2026-01-05T09:00');
    scheduler.schedule(routine({ kind: 'daily', time: '10:00' }));
    scheduler.start();
    expect(iso(records.get('r1')?.nextRunAt ?? null)).toBe('2026-01-05T10:00');
    clock.setClock(-2 * 24 * HOUR);
    await clock.advance(MINUTE);
    expect(iso(records.get('r1')?.nextRunAt ?? null)).toBe('2026-01-03T10:00');
    await clock.advance(HOUR);
    expect(runs().map((r) => iso(r.scheduledFor))).toEqual(['2026-01-03T10:00']);
  });

  it('keeps local time in its zone through a daylight-saving change', async () => {
    const { clock, scheduler, runs } = setup('2026-03-07T00:00');
    scheduler.schedule(routine({ kind: 'daily', time: '09:00' }, { timeZone: 'America/New_York' }));
    scheduler.start();
    await clock.advance(3 * 24 * HOUR);
    expect(runs().map((r) => iso(r.scheduledFor))).toEqual([
      '2026-03-07T14:00',
      '2026-03-08T13:00',
      '2026-03-09T13:00',
    ]);
  });

  it('runs a one-time routine once and marks it finished', async () => {
    const { clock, scheduler, runs, records } = setup('2026-01-05T09:00');
    scheduler.schedule(routine({ kind: 'once', at: '2026-01-05T09:30' }));
    scheduler.start();
    await clock.advance(2 * HOUR);
    expect(runs()).toHaveLength(1);
    expect(records.get('r1')).toMatchObject({
      active: false,
      pausedReason: 'finished',
      nextRunAt: null,
    });
    expect(clock.armed()).toBeNull();
  });

  it('waits at a limit for its reset, then runs once, whatever number of times passed', async () => {
    const { clock, scheduler, runs, records, tool, paused } = setup('2026-01-05T09:00');
    scheduler.schedule(routine(every10, { anchor: clock.now() }));
    scheduler.start();
    const until = utc('2026-01-05T09:47');
    tool.wait = { for: 'limit', until };
    await clock.advance(40 * MINUTE);
    // Nothing was tried and nothing written: one state on the routine.
    expect(runs()).toHaveLength(0);
    expect(records.get('r1')).toMatchObject({
      active: true,
      failures: 0,
      waits: { for: 'limit', until, since: utc('2026-01-05T09:10'), times: 4 },
    });
    // The limit's own time wakes it, not the next tick of the clock.
    await clock.advance(6 * MINUTE);
    tool.wait = null;
    await clock.advance(MINUTE);
    expect(runs().map((r) => [iso(r.startedAt), r.outcome, r.missedCount])).toEqual([
      ['2026-01-05T09:47', 'completed', 4],
    ]);
    expect(records.get('r1')?.waits).toBeNull();
    await clock.advance(3 * MINUTE);
    expect(runs()).toHaveLength(2);
    expect(paused).toEqual([]);
  });

  it('signed out, it waits for the sign-in and goes on at once', async () => {
    const { clock, scheduler, runs, records, tool } = setup('2026-01-05T08:59');
    scheduler.schedule(routine({ kind: 'once', at: '2026-01-05T09:00' }));
    scheduler.start();
    tool.wait = { for: 'signIn', until: null };
    await clock.advance(5 * HOUR);
    // A one-time routine too: it did not run yet, so it is not finished.
    expect(records.get('r1')).toMatchObject({ active: true, waits: { for: 'signIn' } });
    tool.wait = null;
    scheduler.toolsChanged();
    await flush();
    expect(runs().map((r) => r.outcome)).toEqual(['completed']);
    expect(records.get('r1')).toMatchObject({ active: false, pausedReason: 'finished' });
  });

  it('a limit met during the run is waiting, never a failure', async () => {
    const { clock, scheduler, runs, records, paused, pending, manual, tool } =
      setup('2026-01-05T08:59');
    manual();
    scheduler.schedule(routine({ kind: 'daily', time: '09:00' }, { failures: 2 }));
    scheduler.start();
    await clock.advance(MINUTE);
    const wait: ToolWait = { for: 'limit', until: utc('2026-01-05T12:00') };
    tool.wait = wait;
    const refused = { outcome: 'failed' as const, threadId: 't1', turnId: 'x', error: 'limit' };
    pending[0]?.resolve({ ...refused, waits: wait });
    await flush();
    expect(paused).toEqual([]);
    expect(records.get('r1')).toMatchObject({
      active: true,
      failures: 2,
      lastOutcome: 'postponed',
      waits: { since: utc('2026-01-05T09:00'), until: wait.until },
    });
    await clock.advance(2 * HOUR);
    tool.wait = null;
    await clock.advance(HOUR);
    pending[1]?.resolve({ ...refused, outcome: 'completed', error: null });
    await flush();
    expect(runs().map((r) => r.outcome)).toEqual(['postponed', 'completed']);
    expect(records.get('r1')).toMatchObject({ failures: 0, waits: null });
  });

  it('a wait outlives the app, and a new schedule drops it', async () => {
    const { clock, scheduler, runs, records, tool } = setup('2026-01-05T08:59');
    scheduler.schedule(routine({ kind: 'daily', time: '09:00' }));
    scheduler.start();
    tool.wait = { for: 'limit', until: utc('2026-01-05T12:00') };
    await clock.advance(MINUTE);
    scheduler.stop();
    clock.sleep(26 * HOUR);
    tool.wait = null;
    scheduler.start();
    await flush();
    // Closed through its reset and the next day's time: still one run.
    expect(runs().map((r) => [r.outcome, r.missedCount])).toEqual([['completed', 2]]);

    tool.wait = { for: 'signIn', until: null };
    await clock.advance(24 * HOUR);
    const waiting = records.get('r1') as RoutineRecord;
    expect(waiting.waits).not.toBeNull();
    const moved = { ...waiting, schedule: { kind: 'daily', time: '18:00' } } as RoutineRecord;
    expect(scheduler.schedule(moved, { reanchor: true }).waits).toBeNull();
  });

  it('run now at a limit waits too, and says so', async () => {
    const { scheduler, records, tool, clock, runs } = setup('2026-01-05T09:30');
    const made = scheduler.schedule(routine({ kind: 'daily', time: '09:00' }));
    scheduler.start();
    tool.wait = { for: 'limit', until: utc('2026-01-05T12:00') };
    expect(scheduler.runNow(made)?.outcome).toBe('postponed');
    expect(records.get('r1')?.waits).toMatchObject({ for: 'limit', since: clock.now() });
    tool.wait = null;
    scheduler.toolsChanged();
    await flush();
    expect(runs().map((r) => r.outcome)).toEqual(['postponed', 'completed']);
  });

  it('a one-time routine that was missed never reads as if it had run', () => {
    const { clock, scheduler, records } = setup('2026-01-05T08:00');
    scheduler.schedule(routine({ kind: 'once', at: '2026-01-05T09:00' }));
    clock.sleep(3 * HOUR);
    scheduler.start();
    const missed = records.get('r1') as RoutineRecord;
    expect(missed).toMatchObject({ active: false, lastOutcome: 'missed' });
    expect(publicRoutine(missed, false, false).ended).toBeNull();
    const ran = { ...missed, lastOutcome: 'completed' as const };
    expect(publicRoutine(ran, false, false).ended).toMatchObject({ by: 'ran' });
  });

  it('tells what was missed together, each routine’s last time and count', () => {
    const { scheduler, records, missed } = setup('2026-01-05T12:00');
    scheduler.schedule(routine({ kind: 'daily', time: '09:00' }));
    scheduler.schedule(routine({ kind: 'daily', time: '10:30' }, { id: 'r2' }));
    for (const id of ['r1', 'r2']) {
      const record = records.get(id) as RoutineRecord;
      records.set(id, {
        ...record,
        nextRunAt: utc(`2026-01-04T${id === 'r1' ? '09:00' : '10:30'}`),
      });
    }
    scheduler.start();
    expect(missed.map((list) => list.map((m) => [m.routine.id, iso(m.at), m.count]))).toEqual([
      [
        ['r1', '2026-01-05T09:00', 2],
        ['r2', '2026-01-05T10:30', 2],
      ],
    ]);
  });

  it('holds no timer when nothing is scheduled', () => {
    const { clock, scheduler } = setup('2026-01-05T09:00');
    scheduler.start();
    expect(clock.armed()).toBeNull();
    expect(scheduler.next()).toBeNull();
  });
});
