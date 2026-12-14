import type { RoutineRun, RunHold, RunOutcome } from '../../shared/agents';
import type { RoutineRecord } from './routines';
import { nextRun } from './schedule';

/** A run that ended. */
export interface RunResult {
  readonly outcome: Exclude<RunOutcome, 'missed' | 'skipped'>;
  readonly threadId: string | null;
  readonly turnId: string | null;
  readonly error: string | null;
  /** A briefing that found nothing new: no turn was spent. */
  readonly nothingNew?: boolean;
}

/** Time as the scheduler sees it. Tests pass a fake one: nothing ever waits for real. */
export interface SchedulerClock {
  /** Wall-clock time: may jump (clock changes, sleep). */
  now(): number;
  /** Elapsed time: never jumps. */
  monotonic(): number;
  setTimeout(task: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export const realClock: SchedulerClock = {
  now: () => Date.now(),
  monotonic: () => performance.now(),
  setTimeout: (task, ms) => {
    const handle = setTimeout(task, ms);
    // Routines never keep the host alive on their own.
    handle.unref?.();
    return handle;
  },
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export interface SchedulerHost {
  /** Active routines of agents that are not paused. */
  routines(): RoutineRecord[];
  get(id: string): RoutineRecord | null;
  save(record: RoutineRecord): void;
  addRun(run: RoutineRun): void;
  saveRun(run: RoutineRun): void;
  /**
   * Starts the routine's turn and resolves when it ends. `progress` reports
   * the conversation and the turn as soon as they are known.
   */
  run(
    routine: RoutineRecord,
    run: RoutineRun,
    progress: (patch: { threadId?: string; turnId?: string }) => void,
  ): Promise<RunResult>;
  /** The `agents.catchUpMissed` setting. */
  catchUp(): boolean;
  /** Three failures in a row paused the routine. */
  onAutoPaused(routine: RoutineRecord): void;
  onRoutine(routine: RoutineRecord): void;
  onRun(run: RoutineRun): void;
  /** The next run time or the running set changed. */
  onStatus(): void;
  /**
   * What else holds a fire back (`holds.ts`): the routine's last run still waits for the
   * person. A run in progress is the scheduler's own to see.
   */
  held?(record: RoutineRecord): RunHold | null;
  /** Another time the engine must look at, on this same timer (a wait reaching its check-in). */
  deadline?(): number | null;
  onDeadline?(now: number): void;
}

export interface SchedulerOptions {
  /** A run this late is treated as missed (the app was closed or the computer slept). */
  readonly graceMs?: number;
  /** The longest the scheduler sleeps before it looks at the clock again. */
  readonly maxSleepMs?: number;
  /** A difference between wall and elapsed time beyond this is a clock change. */
  readonly jumpMs?: number;
  /** Failures in a row that pause a routine. */
  readonly failureLimit?: number;
}

const MAX_MISSED_COUNT = 10_000;

/**
 * Wakes routines on time while the app runs. One timer for all routines,
 * never longer than `maxSleepMs`, so a sleep or a clock change is noticed
 * within that time: times that passed meanwhile are missed (one late run each
 * when the setting says so), and a clock set back recomputes every next run.
 * Never two runs of one routine at once.
 */
export class Scheduler {
  readonly #host: SchedulerHost;
  readonly #clock: SchedulerClock;
  readonly #grace: number;
  readonly #maxSleep: number;
  readonly #jump: number;
  readonly #failureLimit: number;
  readonly #inflight = new Map<string, RoutineRun>();
  readonly #startedAt: number;
  #timer: unknown = null;
  #lastWall = 0;
  #lastMono = 0;
  #stopped = true;

  constructor(
    host: SchedulerHost,
    clock: SchedulerClock = realClock,
    options: SchedulerOptions = {},
  ) {
    this.#host = host;
    this.#clock = clock;
    this.#grace = options.graceMs ?? 2 * 60_000;
    this.#maxSleep = options.maxSleepMs ?? 60_000;
    this.#jump = options.jumpMs ?? 5_000;
    this.#failureLimit = options.failureLimit ?? 3;
    this.#startedAt = clock.now();
  }

  get startedAt(): number {
    return this.#startedAt;
  }

  /** Looks at every routine once (times missed while the app was closed) and arms the timer. */
  start(): void {
    this.#stopped = false;
    this.#lastWall = this.#clock.now();
    this.#lastMono = this.#clock.monotonic();
    this.#check(this.#clock.now(), false);
  }

  stop(): void {
    this.#stopped = true;
    this.#disarm();
  }

  isRunning(routineId: string): boolean {
    return this.#inflight.has(routineId);
  }

  running(): readonly RoutineRun[] {
    return [...this.#inflight.values()];
  }

  /** The earliest scheduled run. */
  next(): { readonly routineId: string; readonly agentId: string; readonly at: number } | null {
    let best: RoutineRecord | null = null;
    for (const routine of this.#host.routines()) {
      if (routine.nextRunAt === null) continue;
      if (best === null || routine.nextRunAt < (best.nextRunAt ?? Infinity)) best = routine;
    }
    return best === null || best.nextRunAt === null
      ? null
      : { routineId: best.id, agentId: best.agentId, at: best.nextRunAt };
  }

  /** Recomputes a routine's next run (after it was created, edited, resumed) and re-arms. */
  schedule(record: RoutineRecord, options: { reanchor?: boolean } = {}): RoutineRecord {
    const now = this.#clock.now();
    const anchor = options.reanchor === true ? now : record.anchor;
    const next = record.active ? this.#nextAfter({ ...record, anchor }, now) : null;
    const updated: RoutineRecord = {
      ...record,
      anchor,
      nextRunAt: next,
      ...(record.active && next === null && record.schedule.kind === 'once'
        ? { active: false, pausedReason: 'finished' as const }
        : {}),
    };
    this.#host.save(updated);
    this.#arm();
    this.#host.onStatus();
    return updated;
  }

  /** Re-arms after the host's deadline moved; nothing else changes. */
  rearm(): void {
    this.#arm();
  }

  /** Re-arms after routines changed outside the scheduler (an agent paused or resumed). */
  refresh(): void {
    this.#arm();
    this.#host.onStatus();
  }

  /** Runs a routine now, outside its schedule. `null` while it already runs. */
  runNow(record: RoutineRecord): RoutineRun | null {
    if (this.#inflight.has(record.id)) return null;
    return this.#start(record, this.#clock.now(), false, 0);
  }

  /** The timer fired. Public for tests that drive the clock by hand. */
  wake(): void {
    this.#timer = null;
    if (this.#stopped) return;
    const now = this.#clock.now();
    const mono = this.#clock.monotonic();
    const drift = now - this.#lastWall - (mono - this.#lastMono);
    this.#lastWall = now;
    this.#lastMono = mono;
    this.#check(now, drift < -this.#jump);
  }

  // ------------------------------------------------------------ internals

  #check(now: number, clockWentBack: boolean): void {
    for (const routine of this.#host.routines()) {
      let record = routine;
      if (clockWentBack || record.nextRunAt === null) {
        // Counted again from now: a clock set back must not hold routines for that long.
        const anchor = clockWentBack && record.schedule.kind === 'interval' ? now : record.anchor;
        record = { ...record, anchor, nextRunAt: this.#nextAfter({ ...record, anchor }, now) };
        if (record.nextRunAt === null && record.schedule.kind === 'once') {
          record = { ...record, active: false, pausedReason: 'finished' };
        }
        this.#host.save(record);
        this.#host.onRoutine(record);
        continue;
      }
      if (record.nextRunAt <= now) this.#due(record, now);
    }
    const deadline = this.#host.deadline?.() ?? null;
    if (deadline !== null && deadline <= now) this.#host.onDeadline?.(now);
    this.#arm();
    this.#host.onStatus();
  }

  #due(record: RoutineRecord, now: number): void {
    const due = record.nextRunAt as number;
    const late = now - due;
    const following = this.#nextAfter(record, now);
    let updated: RoutineRecord = { ...record, nextRunAt: following, updatedAt: now };
    if (following === null && record.schedule.kind === 'once') {
      updated = { ...updated, active: false, pausedReason: 'finished' };
    }
    // One run at a time: a run in progress, or one still waiting for the person, holds it back.
    const inflight = this.#inflight.get(record.id);
    const hold: RunHold | null =
      inflight !== undefined
        ? { reason: 'running', since: inflight.scheduledFor }
        : (this.#host.held?.(record) ?? null);
    if (hold !== null) {
      this.#record(record, due, 'skipped', 0, hold);
      // The fire's own time and why it did not start: the side panel says both.
      updated = { ...updated, lastOutcome: 'skipped', lastRunAt: due, lastHold: hold };
    } else if (late > this.#grace) {
      const missed = this.#countBetween(record, due, now);
      if (this.#host.catchUp()) {
        this.#host.save(updated);
        this.#start(updated, due, true, missed);
        return;
      }
      this.#record(record, due, 'missed', missed);
      updated = { ...updated, lastOutcome: 'missed' };
    } else {
      this.#host.save(updated);
      this.#start(updated, due, false, 0);
      return;
    }
    this.#host.save(updated);
    this.#host.onRoutine(updated);
  }

  #start(
    record: RoutineRecord,
    scheduledFor: number,
    catchUp: boolean,
    missedCount: number,
  ): RoutineRun {
    const now = this.#clock.now();
    let run: RoutineRun = {
      id: crypto.randomUUID(),
      routineId: record.id,
      agentId: record.agentId,
      threadId: null,
      turnId: null,
      scheduledFor,
      startedAt: now,
      endedAt: null,
      outcome: 'running',
      catchUp,
      missedCount,
      error: null,
      nothingNew: false,
    };
    this.#inflight.set(record.id, run);
    this.#host.addRun(run);
    this.#host.onRun(run);
    this.#host.onRoutine(record);
    const progress = (patch: { threadId?: string; turnId?: string }): void => {
      if (this.#inflight.get(record.id)?.id !== run.id) return;
      run = { ...run, ...patch };
      this.#inflight.set(record.id, run);
      this.#host.saveRun(run);
      this.#host.onRun(run);
    };
    let started: Promise<RunResult>;
    try {
      started = this.#host.run(record, run, progress);
    } catch (error) {
      started = Promise.reject(error);
    }
    started.then(
      (result) => this.#finish(record.id, result),
      (error: unknown) =>
        this.#finish(record.id, {
          outcome: 'failed',
          threadId: null,
          turnId: null,
          error: error instanceof Error ? error.message : String(error),
        }),
    );
    return run;
  }

  #finish(routineId: string, result: RunResult): void {
    const run = this.#inflight.get(routineId);
    if (run === undefined) return;
    this.#inflight.delete(routineId);
    const now = this.#clock.now();
    const ended: RoutineRun = {
      ...run,
      threadId: result.threadId ?? run.threadId,
      turnId: result.turnId ?? run.turnId,
      endedAt: now,
      outcome: result.outcome,
      error: result.error,
      nothingNew: result.nothingNew === true,
    };
    this.#host.saveRun(ended);
    this.#host.onRun(ended);
    const current = this.#host.get(routineId);
    if (current === null) {
      this.#host.onStatus();
      return;
    }
    let updated: RoutineRecord = {
      ...current,
      lastRunAt: run.startedAt,
      lastOutcome: result.outcome,
      lastHold: null,
      updatedAt: now,
    };
    if (result.outcome === 'failed') {
      updated = { ...updated, failures: current.failures + 1 };
      if (updated.failures >= this.#failureLimit && updated.active) {
        updated = { ...updated, active: false, pausedReason: 'failures', nextRunAt: null };
        this.#host.save(updated);
        this.#host.onRoutine(updated);
        this.#host.onAutoPaused(updated);
        this.#arm();
        this.#host.onStatus();
        return;
      }
    } else if (result.outcome === 'completed') {
      updated = { ...updated, failures: 0 };
    }
    this.#host.save(updated);
    this.#host.onRoutine(updated);
    this.#arm();
    this.#host.onStatus();
  }

  #record(
    record: RoutineRecord,
    scheduledFor: number,
    outcome: 'missed' | 'skipped',
    missed: number,
    heldBy: RunHold | null = null,
  ): void {
    const run: RoutineRun = {
      id: crypto.randomUUID(),
      routineId: record.id,
      agentId: record.agentId,
      threadId: null,
      turnId: null,
      scheduledFor,
      startedAt: null,
      endedAt: null,
      outcome,
      catchUp: false,
      missedCount: missed,
      error: null,
      nothingNew: false,
      heldBy,
    };
    this.#host.addRun(run);
    this.#host.onRun(run);
  }

  /** How many scheduled times fell in [from, to]. */
  #countBetween(record: RoutineRecord, from: number, to: number): number {
    let count = 1;
    let cursor = from;
    while (count < MAX_MISSED_COUNT) {
      const next = this.#nextAfter(record, cursor);
      if (next === null || next > to) break;
      count++;
      cursor = next;
    }
    return count;
  }

  #nextAfter(record: RoutineRecord, after: number): number | null {
    try {
      return nextRun(record.schedule, record.timeZone, after, record.anchor);
    } catch {
      return null;
    }
  }

  #arm(): void {
    this.#disarm();
    if (this.#stopped) return;
    const next = this.next()?.at ?? null;
    const deadline = this.#host.deadline?.() ?? null;
    const at = next === null ? deadline : deadline === null ? next : Math.min(next, deadline);
    if (at === null) return;
    const delay = Math.min(Math.max(0, at - this.#clock.now()), this.#maxSleep);
    this.#timer = this.#clock.setTimeout(() => this.wake(), delay);
  }

  #disarm(): void {
    if (this.#timer !== null) {
      this.#clock.clearTimeout(this.#timer);
      this.#timer = null;
    }
  }
}
