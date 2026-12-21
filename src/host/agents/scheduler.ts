import type { RoutineRun, RunHold, RunOutcome, ToolWait } from '../../shared/agents';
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
  /** It met its tool's limit or a sign-out: not a failure, it runs again when that is over. */
  readonly waits?: ToolWait | null;
}

/** Times of one routine that passed with the app closed or the computer asleep, found together. */
export interface MissedRuns {
  readonly routine: RoutineRecord;
  /** The last of them. */
  readonly at: number;
  readonly count: number;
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
  /**
   * What the routine's tool makes a run wait for now: its plan's limit, or a sign-in. `null`: it
   * can run. A run due meanwhile waits and then happens once (`RoutineRecord.waits`).
   */
  waits?(record: RoutineRecord): ToolWait | null;
  /** Runs were missed (and are not made up): every routine's, once per look. */
  onMissed?(missed: readonly MissedRuns[]): void;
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
 * Never two runs of one routine at once. A run due while the routine's tool is at its plan's
 * limit or signed out is neither tried nor missed: it waits, and runs once when that is over.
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
      // A run that waited was the old schedule's.
      ...(options.reanchor === true || !record.active ? { waits: null } : {}),
      ...(record.active &&
      next === null &&
      record.schedule.kind === 'once' &&
      (record.waits == null || options.reanchor === true)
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

  /**
   * Runs a routine now, outside its schedule. `null` while it already runs. While its tool can
   * take no turn, the run waits as one of its schedule does (outcome `postponed`).
   */
  runNow(record: RoutineRecord): RoutineRun | null {
    if (this.#inflight.has(record.id)) return null;
    const now = this.#clock.now();
    const wait = record.active ? (this.#host.waits?.(record) ?? null) : null;
    if (wait === null) return this.#start(record, now, false, 0);
    const run = this.#record(record, now, 'postponed', 0);
    this.#postpone(record, wait, now, 1);
    this.#arm();
    this.#host.onStatus();
    return run;
  }

  /** A tool's limit or its sign-in changed: a run that waited for it goes on. */
  toolsChanged(): void {
    if (this.#stopped) return;
    const now = this.#clock.now();
    const waiting = this.#host.routines().filter((record) => record.waits != null);
    if (waiting.length === 0) return;
    for (const record of waiting) this.#resume(record, now);
    this.#arm();
    this.#host.onStatus();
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
    const missed: MissedRuns[] = [];
    for (const routine of this.#host.routines()) {
      let record = routine;
      const waits = record.waits != null;
      if (clockWentBack || (record.nextRunAt === null && !waits)) {
        // Counted again from now: a clock set back must not hold routines for that long.
        const anchor = clockWentBack && record.schedule.kind === 'interval' ? now : record.anchor;
        record = { ...record, anchor, nextRunAt: this.#nextAfter({ ...record, anchor }, now) };
        if (record.nextRunAt === null && record.schedule.kind === 'once' && !waits) {
          record = { ...record, active: false, pausedReason: 'finished' };
        }
        this.#host.save(record);
        this.#host.onRoutine(record);
        continue;
      }
      if (record.nextRunAt !== null && record.nextRunAt <= now) this.#due(record, now, missed);
      if (waits) {
        const current = this.#host.get(record.id);
        if (current?.active === true && current.waits != null) this.#resume(current, now);
      }
    }
    if (missed.length > 0) this.#host.onMissed?.(missed);
    const deadline = this.#host.deadline?.() ?? null;
    if (deadline !== null && deadline <= now) this.#host.onDeadline?.(now);
    this.#arm();
    this.#host.onStatus();
  }

  #due(record: RoutineRecord, now: number, missedNow: MissedRuns[]): void {
    const due = record.nextRunAt as number;
    const late = now - due;
    const following = this.#nextAfter(record, now);
    let updated: RoutineRecord = { ...record, nextRunAt: following, updatedAt: now };
    if (record.waits != null) {
      // One of its runs waits already: this time is one more it stands for.
      const times = record.waits.times + this.#between(record, due, now).count;
      this.#host.save({ ...updated, waits: { ...record.waits, times } });
      return;
    }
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
      const missed = this.#between(record, due, now);
      if (this.#host.catchUp()) {
        this.#startOrWait(updated, due, true, missed.count, now);
        return;
      }
      this.#record(record, missed.last, 'missed', missed.count);
      updated = { ...updated, lastOutcome: 'missed' };
      missedNow.push({ routine: updated, at: missed.last, count: missed.count });
    } else {
      this.#startOrWait(updated, due, false, 0, now);
      return;
    }
    this.#host.save(updated);
    this.#host.onRoutine(updated);
  }

  /** Starts a run that is due, or leaves it waiting while its tool can take no turn. */
  #startOrWait(
    record: RoutineRecord,
    due: number,
    catchUp: boolean,
    missedCount: number,
    now: number,
  ): void {
    const wait = this.#host.waits?.(record) ?? null;
    if (wait !== null) {
      this.#postpone(record, wait, due, Math.max(1, missedCount));
      return;
    }
    this.#host.save({ ...record, updatedAt: now });
    this.#start(record, due, catchUp, missedCount);
  }

  /** A run waits for its tool: said by the routine, one quiet state, with nothing in its runs. */
  #postpone(record: RoutineRecord, wait: ToolWait, since: number, times: number): void {
    const waiting: RoutineRecord = {
      ...record,
      ...unfinished(record),
      waits: { for: wait.for, until: wait.until, since, times },
      updatedAt: this.#clock.now(),
    };
    this.#host.save(waiting);
    this.#host.onRoutine(waiting);
  }

  /** A routine whose run waits: it runs now, once, if its tool can take a turn again. */
  #resume(record: RoutineRecord, now: number): void {
    const waits = record.waits;
    if (waits == null || this.#inflight.has(record.id)) return;
    const wait = this.#host.waits?.(record) ?? null;
    if (wait !== null) {
      if (wait.for === waits.for && wait.until === waits.until) return;
      this.#postpone(record, wait, waits.since, waits.times);
      return;
    }
    let updated: RoutineRecord = { ...record, waits: null, updatedAt: now };
    if (record.nextRunAt === null && record.schedule.kind === 'once') {
      updated = { ...updated, active: false, pausedReason: 'finished' };
    }
    this.#host.save(updated);
    this.#start(updated, waits.since, true, waits.times);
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
    if (record.waits != null) {
      // Run by hand while one waited: this is that run.
      record = { ...record, waits: null };
      this.#host.save(record);
    }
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
    const before = this.#host.get(routineId);
    // It met its tool's limit or a sign-out, and the routine is still on: it runs again, once,
    // when that is over. Never a failure, and never three of them.
    const wait = result.waits ?? null;
    const waits = wait !== null && before !== null && { ...before, ...unfinished(before) }.active;
    const outcome: RunOutcome = waits ? 'postponed' : result.outcome;
    const ended: RoutineRun = {
      ...run,
      threadId: result.threadId ?? run.threadId,
      turnId: result.turnId ?? run.turnId,
      endedAt: now,
      outcome,
      error: result.error,
      nothingNew: result.nothingNew === true,
    };
    this.#host.saveRun(ended);
    this.#host.onRun(ended);
    // Read again: the run's end counted on it (`lives.ts`).
    const current = this.#host.get(routineId);
    if (current === null) {
      this.#host.onStatus();
      return;
    }
    let updated: RoutineRecord = {
      ...current,
      lastRunAt: run.startedAt,
      lastOutcome: outcome,
      lastHold: null,
      updatedAt: now,
    };
    if (wait !== null && waits) {
      this.#postpone(updated, wait, run.scheduledFor, Math.max(1, run.missedCount));
      this.#arm();
      this.#host.onStatus();
      return;
    }
    if (outcome === 'failed') {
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
    } else if (outcome === 'completed') {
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
    outcome: 'missed' | 'skipped' | 'postponed',
    missed: number,
    heldBy: RunHold | null = null,
  ): RoutineRun {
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
    return run;
  }

  /** How many scheduled times fell in [from, to], and the last of them. */
  #between(record: RoutineRecord, from: number, to: number): { count: number; last: number } {
    let count = 1;
    let cursor = from;
    while (count < MAX_MISSED_COUNT) {
      const next = this.#nextAfter(record, cursor);
      if (next === null || next > to) break;
      count++;
      cursor = next;
    }
    return { count, last: cursor };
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
    const now = this.#clock.now();
    let at = this.#host.deadline?.() ?? Number.POSITIVE_INFINITY;
    for (const { nextRunAt, waits } of this.#host.routines()) {
      if (nextRunAt !== null) at = Math.min(at, nextRunAt);
      if (waits == null) continue;
      // A limit's reset; one with no known end, or a sign-in, is looked at again meanwhile.
      const over = waits.until !== null && waits.until > now ? waits.until : now + this.#maxSleep;
      at = Math.min(at, over);
    }
    if (at === Number.POSITIVE_INFINITY) return;
    const delay = Math.min(Math.max(0, at - now), this.#maxSleep);
    this.#timer = this.#clock.setTimeout(() => this.wake(), delay);
  }

  #disarm(): void {
    if (this.#timer !== null) {
      this.#clock.clearTimeout(this.#timer);
      this.#timer = null;
    }
  }
}

/** A one-time routine marked finished as its run started is on again: that run did not happen. */
function unfinished(record: RoutineRecord): Partial<RoutineRecord> {
  const once = record.schedule.kind === 'once' && record.pausedReason === 'finished';
  return once && record.ended === null ? { active: true, pausedReason: null } : {};
}
