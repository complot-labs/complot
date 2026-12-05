import { describe, expect, it } from 'vitest';
import type { RoutineRun, RoutineSchedule } from '../../shared/agents';
import type { RoutineRecord } from './routines';
import { type RunResult, Scheduler, type SchedulerClock } from './scheduler';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const utc = (iso: string): number => Date.parse(`${iso}Z`);
const iso = (instant: number | null): string | null =>
  instant === null ? null : new Date(instant).toISOString().slice(0, 16);
const flush = () => new Promise((resolve) => setImmediate(resolve));

/** Wall and elapsed time under the test's control. Nothing waits for real. */
class FakeClock implements SchedulerClock {
  wall: number;
  mono = 0;
  readonly #timers = new Map<number, { at: number; task: () => void }>();
  #id = 0;

  constructor(start: number) {
    this.wall = start;
  }

  now(): number {
    return this.wall;
  }

  monotonic(): number {
    return this.mono;
  }

  setTimeout(task: () => void, ms: number): unknown {
    const id = ++this.#id;
    this.#timers.set(id, { at: this.mono + ms, task });
    return id;
  }

  clearTimeout(handle: unknown): void {
    this.#timers.delete(handle as number);
  }

  /** The delay of the one armed timer, or `null`. */
  armed(): number | null {
    const timers = [...this.#timers.values()];
    expect(timers.length).toBeLessThanOrEqual(1);
    return timers[0] === undefined ? null : timers[0].at - this.mono;
  }

  /** Time passes normally, firing timers in order. */
  async advance(ms: number): Promise<void> {
    const end = this.mono + ms;
    for (;;) {
      let next: [number, { at: number; task: () => void }] | null = null;
      for (const entry of this.#timers) {
        if (entry[1].at <= end && (next === null || entry[1].at < next[1].at)) next = entry;
      }
      if (next === null) break;
      const step = next[1].at - this.mono;
      this.mono += step;
      this.wall += step;
      this.#timers.delete(next[0]);
      next[1].task();
      await flush();
    }
    this.wall += end - this.mono;
    this.mono = end;
    await flush();
  }

  /** The computer sleeps: wall time passes, elapsed time and timers stand still. */
  sleep(ms: number): void {
    this.wall += ms;
  }

  /** The person sets the clock. */
  setClock(ms: number): void {
    this.wall += ms;
  }
}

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
  };
  return {
    host,
    records,
    pending,
    paused,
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
    pausedReason: null,
    createdBy: 'person',
    anchor: 0,
    nextRunAt: null,
    lastRunAt: null,
    lastOutcome: null,
    failures: 0,
    createdAt: 0,
    updatedAt: 0,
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

  it('holds no timer when nothing is scheduled', () => {
    const { clock, scheduler } = setup('2026-01-05T09:00');
    scheduler.start();
    expect(clock.armed()).toBeNull();
    expect(scheduler.next()).toBeNull();
  });
});
