/**
 * When the tools are checked, what was found, and the updates the person asked for.
 *
 * The first check waits until the window has been on screen for a short while (never on the
 * way to a usable window), then one runs every six hours. A check that falls due while the
 * window is hidden waits until it is shown again: nothing runs for a window nobody sees. One
 * timer at a time, never a loop; with the switch off there is no timer and nothing is read.
 *
 * Updates run together, in the background (`runner.ts`, `unpack.ts`): each one asked for starts at
 * once, and none waits for another tool's update. Only one whose own tool is working (a thread's
 * turn, an agent's) waits, until the tool has finished. npm updates into one prefix at the same
 * moment were proven whole (`npm-together.test.ts`: stand-in packages, 20 rounds of two and three
 * at once, npm 11.9.0, 2026-12-14; and `live.test.ts`: Grok's and OpenCode's real updates at
 * once into one scratch prefix), so they take no turns either. Before it runs, the tool is made quiet: its idle sessions and
 * shared processes close and nothing new of it starts; after, the tool is asked again (version,
 * models, abilities) and what waited for it goes on, on the new version. A failure ends only its
 * own update. An update ended well is told as done once the tool reports the new version, or
 * after `READ_LIMIT_MS` with the version it installed. A newer version is an update whatever
 * its number.
 */
import type { ProviderStatus } from '../../shared/sessions';
import {
  isNewerVersion,
  type PutBack,
  pending,
  type ToolUpdate,
  type ToolUpdatesState,
  type UpdateFailure,
  type UpdateHold,
  type UpdatePhase,
} from '../../shared/toolUpdates';
import { type Classified, classify } from './classify';
import { outputForLog, saidOf } from './mask';
import {
  commandLine,
  type Launch,
  launchAt,
  launchLine,
  type NpmMove,
  type Plan,
  typedCommand,
} from './plans';
import { UPDATE_LIMIT_MS, type UpdateProcess } from './runner';

/** After the window is first shown, or shown again with a check due. */
export const START_DELAY_MS = 30_000;
export const EVERY_MS = 6 * 60 * 60 * 1000;
/**
 * How long a finished update waits for the tool to be read again before it is told as done with
 * the version it installed; the read goes on and its version follows.
 */
export const READ_LIMIT_MS = 20_000;

/**
 * Where a move between packages is noted while it runs (`index.ts`: one row in the app's
 * database), so a start that finds the tool gone after a move that never ended can install it.
 */
export interface MoveNote {
  begin(providerId: string, move: NpmMove, version: string): void;
  end(providerId: string): void;
}

export interface Timers {
  set(run: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

export interface CheckerOptions {
  readonly providers: () => Promise<readonly ProviderStatus[]>;
  readonly plan: (provider: ProviderStatus) => Plan | null;
  /** The installed version: what the driver read from the tool. */
  readonly installed: (provider: ProviderStatus) => Promise<string | null>;
  readonly latest: (plan: Plan, signal: AbortSignal) => Promise<string>;
  readonly enabled: () => boolean;
  /** Starts the tool's own update command in the background. */
  readonly start: (launch: Launch, onProgress: (percent: number) => void) => UpdateProcess;
  /** The longest an update may run (`UPDATE_LIMIT_MS`), as the runner was told. */
  readonly limitMs?: number;
  /** The tool's threads and agents that are working now; null when none is. */
  readonly working: (providerId: string) => UpdateHold | null;
  /**
   * Makes the tool quiet before its update (see `SessionsService.quiet`). Resolves with what
   * wakes it: the tool is asked again, then what waited for it goes on.
   */
  readonly quiet: (providerId: string) => Promise<() => Promise<void>>;
  /** Counts the running update as work in progress (the quit prompt counts it); returns the end. */
  readonly busy: (label: string) => () => void;
  /** Why it failed (see `classify`); the real one, with the real folder check, when left out. */
  readonly classify?: (run: Classified) => UpdateFailure | null;
  readonly emit: (state: ToolUpdatesState) => void;
  readonly log: {
    info(message: string, data?: Record<string, unknown>): void;
    warn(message: string, data?: Record<string, unknown>): void;
  };
  readonly timers?: Timers;
  readonly now?: () => number;
  /** How long after the window is shown the first check runs (`START_DELAY_MS`). */
  readonly startDelayMs?: number;
  /** How long a finished update waits for the tool's new version (`READ_LIMIT_MS`). */
  readonly readLimitMs?: number;
  /** Notes a move between packages while it runs. */
  readonly note?: MoveNote;
}

/** What one check found about one tool. */
interface Entry {
  readonly providerId: string;
  readonly name: string;
  installed: string;
  latest: string | null;
  plan: Plan;
  error: string | null;
}

/** An update the person asked for, until it is dismissed. */
interface Asked {
  /** The order it was asked in: the earliest that can run, runs. */
  readonly order: number;
  /** What runs: the plan as it was when it was asked, its launch at the version read. */
  readonly plan: Plan;
  /** The version the check read when it was asked: what the update installs. */
  readonly target: string | null;
  phase: UpdatePhase;
  hold: UpdateHold | null;
  after: string | null;
  progress: number | null;
  updatedTo: string | null;
  failure: UpdateFailure | null;
  /** A failed move between packages: the old version put back, or the line that does it. */
  putBack: PutBack | null;
  /** What the failed step printed, when the update had steps: where its last line is read. */
  said: string | null;
}

/** A read that did not end in time. */
const LATE = Symbol('late');

const realTimers: Timers = {
  set: (run, ms) => setTimeout(run, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export class ToolUpdatesChecker {
  readonly #o: CheckerOptions;
  readonly #timers: Timers;
  readonly #now: () => number;
  #entries = new Map<string, Entry>();
  /** Updates asked for, by tool; kept apart from the check, which replaces its entries. */
  readonly #asked = new Map<string, Asked>();
  /** What the last update of each tool printed. */
  readonly #output = new Map<string, string>();
  #order = 0;
  /** What the waiting updates last said, to tell only a change. */
  #told = '';
  /** The updates running now, by tool: each one's process (null while the tool is made quiet). */
  readonly #running = new Map<string, { process: UpdateProcess | null }>();
  /** A failed update's tool being woken and read again, after its failure was told. */
  readonly #reading = new Map<string, Promise<void>>();
  #checkedAt: number | null = null;
  #checking: Promise<void> | null = null;
  #abort: AbortController | null = null;
  #timer: unknown = null;
  /** A check is owed: the first one, or one that fell due while the window was hidden. */
  #due = true;
  #visible = false;
  #stopped = false;

  constructor(options: CheckerOptions) {
    this.#o = options;
    this.#timers = options.timers ?? realTimers;
    this.#now = options.now ?? Date.now;
  }

  state(): ToolUpdatesState {
    const enabled = this.#o.enabled();
    const tools: ToolUpdate[] = [];
    for (const entry of this.#entries.values()) {
      const asked = this.#asked.get(entry.providerId) ?? null;
      // With the switch off, only an update the person asked for stays until it is dismissed.
      if (!enabled && asked === null) continue;
      const plan = asked?.plan ?? entry.plan;
      tools.push({
        providerId: entry.providerId,
        name: entry.name,
        installed: entry.installed,
        latest: enabled ? entry.latest : null,
        available: enabled && this.#available(entry),
        updatable: plan.launch !== null,
        command: plan.command === null ? null : typedCommand(plan.command),
        phase: asked?.phase ?? null,
        hold: asked?.hold ?? null,
        after: asked?.after ?? null,
        progress: asked?.progress ?? null,
        updatedTo: asked?.updatedTo ?? null,
        failure: asked?.failure ?? null,
        error: enabled ? entry.error : null,
        putBack: asked?.phase === 'failed' ? asked.putBack : null,
        said:
          asked?.phase === 'failed'
            ? saidOf(asked.said ?? this.#output.get(entry.providerId) ?? '')
            : null,
      });
    }
    return {
      enabled,
      checking: this.#checking !== null,
      checkedAt: this.#checkedAt,
      tools,
    };
  }

  /** The window is on screen, or no longer. */
  visible(visible: boolean): void {
    this.#visible = visible;
    if (visible && this.#due && this.#timer === null && this.#checking === null) {
      this.#schedule(this.#o.startDelayMs ?? START_DELAY_MS);
    }
  }

  /** The switch changed: off stops everything now; on looks soon. */
  switched(): void {
    if (!this.#o.enabled()) {
      this.#clearTimer();
      this.#abort?.abort();
      this.#due = true;
    } else if (this.#visible && this.#checking === null) {
      void this.check();
    }
    this.#emit();
  }

  /** Looks now. Resolves with the state once the check ended (at once with the switch off). */
  async check(): Promise<ToolUpdatesState> {
    if (this.#stopped || !this.#o.enabled()) return this.state();
    if (this.#checking === null) {
      this.#checking = this.#run().finally(() => {
        this.#checking = null;
        this.#emit();
      });
      // Told once it is noted as running: told before, the window would hear that nothing is, and
      // Check again would rest while the search goes on.
      this.#emit();
    }
    await this.#checking;
    return this.state();
  }

  /** Asks for the tool's update: it runs as soon as it can. */
  update(providerId: string): ToolUpdatesState {
    const entry = this.#entries.get(providerId);
    if (entry === undefined) throw new Error('No update is known for this tool');
    if (entry.plan.launch === null) throw new Error('The app cannot update this tool');
    this.#ask(entry);
    this.#next();
    return this.state();
  }

  /** Asks for every update the app can run, in the order the tools are listed. */
  updateAll(): ToolUpdatesState {
    for (const entry of this.#entries.values()) {
      if (this.#available(entry) && entry.plan.launch !== null) this.#ask(entry);
    }
    this.#next();
    return this.state();
  }

  /** Takes back an update that has not started. */
  cancel(providerId: string): ToolUpdatesState {
    const asked = this.#asked.get(providerId);
    if (asked !== undefined && (asked.phase === 'waiting' || asked.phase === 'queued')) {
      this.#asked.delete(providerId);
      this.#emit();
      this.#next();
    }
    return this.state();
  }

  /** Forgets what came of a finished update. */
  dismiss(providerId: string): ToolUpdatesState {
    const asked = this.#asked.get(providerId);
    if (asked !== undefined && !pending(asked)) {
      this.#asked.delete(providerId);
      this.#emit();
    }
    return this.state();
  }

  /** What the last update of the tool printed. */
  output(providerId: string): string {
    return this.#output.get(providerId) ?? '';
  }

  /** The tools' threads or agents changed: an update that waits for them may start. */
  workChanged(): void {
    if ([...this.#asked.values()].some((asked) => asked.phase === 'waiting')) this.#next();
  }

  /** The app stops: nothing starts, and every running update is stopped with its whole tree. */
  async stop(): Promise<void> {
    this.#stopped = true;
    this.#clearTimer();
    this.#abort?.abort();
    await Promise.all([...this.#running.values()].map((running) => running.process?.stop()));
  }

  // ---------------------------------------------------------------- inside

  /** An update the app may run: the maker publishes a newer version, whatever its number. */
  #available(entry: Entry): boolean {
    return entry.latest !== null && isNewerVersion(entry.latest, entry.installed);
  }

  #emit(): void {
    if (!this.#stopped) this.#o.emit(this.state());
  }

  #ask(entry: Entry): void {
    const before = this.#asked.get(entry.providerId);
    if (before !== undefined && pending(before)) return;
    // A move between packages runs at the version the check read (the one the row offered).
    const launch = launchAt(entry.plan, entry.latest, entry.installed);
    const plan =
      launch === entry.plan.launch || launch === null
        ? entry.plan
        : { ...entry.plan, launch, command: launchLine(launch) };
    this.#asked.set(entry.providerId, {
      order: this.#order++,
      plan,
      target: entry.latest,
      phase: 'queued',
      hold: null,
      after: null,
      progress: null,
      updatedTo: null,
      failure: null,
      putBack: null,
      said: null,
    });
  }

  /** Starts every asked update whose tool is not working, and says of the rest whom they wait for. */
  #next(): void {
    if (this.#stopped) return;
    const waiting = [...this.#asked.entries()]
      .filter(([, asked]) => asked.phase === 'waiting' || asked.phase === 'queued')
      .sort(([, a], [, b]) => a.order - b.order);
    const start: string[] = [];
    for (const [providerId, asked] of waiting) {
      const hold = this.#o.working(providerId);
      asked.after = null;
      if (hold !== null) {
        asked.phase = 'waiting';
        asked.hold = hold;
      } else {
        start.push(providerId);
        asked.phase = 'running';
        asked.hold = null;
      }
    }
    // Every change is told, also a hold that only changed its count.
    this.#emitIfChanged();
    for (const providerId of start) void this.#runOne(providerId);
  }

  #emitIfChanged(): void {
    const now = JSON.stringify(
      [...this.#asked.entries()].map(([id, asked]) => [id, asked.phase, asked.hold, asked.after]),
    );
    if (now === this.#told) return;
    this.#told = now;
    this.#emit();
  }

  async #runOne(providerId: string): Promise<void> {
    const asked = this.#asked.get(providerId);
    const launch = asked?.plan.launch ?? null;
    if (asked === undefined || launch === null) return;
    const current: { process: UpdateProcess | null } = { process: null };
    this.#running.set(providerId, current);
    asked.progress = null;
    asked.failure = null;
    asked.updatedTo = null;
    asked.putBack = null;
    asked.said = null;
    this.#emit();
    // The tool's last update may still be waking it: this one starts once that ended.
    const waking = this.#reading.get(providerId);
    if (waking !== undefined) {
      await waking;
      this.#reading.delete(providerId);
    }
    const before = this.#entries.get(providerId)?.installed ?? null;
    let wake: () => Promise<void> = () => Promise.resolve();
    try {
      wake = await this.#o.quiet(providerId);
    } catch (error) {
      this.#o.log.warn('tool updates: the tool could not be made quiet', {
        provider: providerId,
        error: message(error),
      });
    }
    // A turn may have started while the tool was made quiet: then the update waits for it.
    const hold = this.#o.working(providerId);
    if (hold !== null || this.#stopped || this.#asked.get(providerId) !== asked) {
      await wake().catch(() => undefined);
      if (this.#asked.get(providerId) === asked) {
        asked.phase = 'waiting';
        asked.hold = hold;
      }
      this.#running.delete(providerId);
      this.#emit();
      this.#next();
      return;
    }
    const done = this.#o.busy(`toolUpdate:${providerId}`);
    const limitMs = this.#o.limitMs ?? UPDATE_LIMIT_MS;
    const started = this.#now();
    let failure: UpdateFailure | null;
    let output = '';
    // A move between packages is noted until its steps end: a start after a move cut short
    // installs the new package when the tool is gone. Steps stopped (the app quitting) did not
    // end: their note stays for that start.
    const move = launch.steps !== undefined ? asked.plan.move : undefined;
    const noted = move !== undefined && asked.target !== null;
    let stoppedSteps = false;
    if (noted) this.#note(() => this.#o.note?.begin(providerId, move, asked.target ?? ''));
    try {
      const process = this.#o.start(launch, (percent) => {
        asked.progress = percent;
        this.#emit();
      });
      current.process = process;
      const end = await process.ended;
      stoppedSteps = end.how === 'stopped';
      output = process.output();
      asked.said = process.failedOutput?.() ?? null;
      const restored = process.restored?.() ?? null;
      const restore = launch.steps?.restore;
      if (restored !== null && restore !== undefined && before !== null) {
        asked.putBack = {
          version: before,
          done: restored,
          command: typedCommand(commandLine(restore)),
        };
      }
      const read = this.#o.classify ?? ((run: Classified) => classify(run));
      failure = read({ end, output, launch, folder: asked.plan.folder, limitMs });
      if (end.how === 'notStarted' && end.error !== null && output === '') output = end.error;
    } catch (error) {
      failure = { kind: 'start', message: message(error) };
    }
    if (noted && !stoppedSteps) this.#note(() => this.#o.note?.end(providerId));
    this.#output.set(providerId, output);
    // The tool is woken and read again after every update; the quit prompt's hold and the tool's
    // next update wait for that read, which can take long.
    const reading = this.#readAgain(providerId, wake);
    const after = reading.then(() => {
      done();
      this.#emit();
    });
    this.#reading.set(providerId, after);
    if (failure !== null) {
      // A failure does not depend on the version: it is told at once.
      this.#end(providerId, asked, failure, output, started);
      return;
    }
    const installed = await this.#within(reading, this.#o.readLimitMs ?? READ_LIMIT_MS);
    if (installed === LATE) {
      // The update ended well and the tool is slow to answer: told as done with the version it
      // installed; the version the tool reports replaces it when the read ends.
      asked.phase = 'done';
      asked.updatedTo = asked.target;
      const entry = this.#entries.get(providerId);
      if (entry !== undefined && asked.target !== null) entry.installed = asked.target;
      this.#o.log.info('tool updates: told as done before the tool was read again', {
        provider: providerId,
      });
    } else if (installed !== null && (before === null || isNewerVersion(installed, before))) {
      asked.phase = 'done';
      asked.updatedTo = installed;
    } else {
      failure = { kind: 'unchanged' };
    }
    this.#end(providerId, asked, failure, output, started);
  }

  /** What a read gives within `ms`, or `LATE` when it takes longer. */
  #within<T>(read: Promise<T>, ms: number): Promise<T | typeof LATE> {
    return new Promise((resolve) => {
      const handle = this.#timers.set(() => resolve(LATE), ms);
      void read.then((value) => {
        this.#timers.clear(handle);
        resolve(value);
      });
    });
  }

  /** Writes or clears a move's note; a failure to write it never stops the update. */
  #note(write: () => void): void {
    try {
      write();
    } catch (error) {
      this.#o.log.warn('tool updates: the move could not be noted', { error: message(error) });
    }
  }

  /** Says how an update ended: done, or failed with why. */
  #end(
    providerId: string,
    asked: Asked,
    failure: UpdateFailure | null,
    output: string,
    started: number,
  ): void {
    if (failure !== null) {
      asked.phase = 'failed';
      asked.failure = failure;
      // The whole of what it printed, bounded and masked, for whoever reads the host log.
      this.#o.log.warn('tool update failed', {
        provider: providerId,
        kind: failure.kind,
        code: 'code' in failure ? failure.code : null,
        output: outputForLog(output),
      });
    }
    asked.progress = null;
    this.#o.log.info('tool update ended', {
      provider: providerId,
      ms: this.#now() - started,
      outcome: failure?.kind ?? 'done',
    });
    this.#running.delete(providerId);
    this.#emit();
    this.#next();
  }

  /** Wakes the tool, which asks it again, and reads the version it reports now. */
  async #readAgain(providerId: string, wake: () => Promise<void>): Promise<string | null> {
    try {
      await wake();
      if (this.#stopped) return null;
      const providers = await this.#o.providers();
      const provider = providers.find((candidate) => candidate.id === providerId);
      if (provider === undefined) return null;
      const now = await this.#o.installed(provider).catch(() => null);
      const entry = this.#entries.get(providerId);
      if (entry !== undefined) {
        if (now !== null) entry.installed = now;
        entry.plan = this.#o.plan(provider) ?? entry.plan;
      }
      return now;
    } catch (error) {
      this.#o.log.warn('tool updates: reading the version again failed', {
        error: message(error),
      });
      return null;
    }
  }

  #schedule(ms: number): void {
    this.#clearTimer();
    this.#timer = this.#timers.set(() => {
      this.#timer = null;
      if (this.#stopped || !this.#o.enabled()) return;
      if (!this.#visible) {
        // Due while nobody sees the window: it waits for the window.
        this.#due = true;
        return;
      }
      void this.check();
    }, ms);
  }

  #clearTimer(): void {
    if (this.#timer === null) return;
    this.#timers.clear(this.#timer);
    this.#timer = null;
  }

  async #run(): Promise<void> {
    this.#clearTimer();
    const abort = new AbortController();
    this.#abort = abort;
    try {
      const providers = (await this.#o.providers()).filter(
        (provider) => provider.state !== 'notInstalled',
      );
      const found = await Promise.all(providers.map((provider) => this.#read(provider, abort)));
      if (abort.signal.aborted || this.#stopped) return;
      const next = new Map<string, Entry>();
      for (const entry of found) if (entry !== null) next.set(entry.providerId, entry);
      // A tool with an update the person asked for stays, whatever this check found.
      for (const entry of this.#entries.values()) {
        if (this.#asked.has(entry.providerId) && !next.has(entry.providerId)) {
          next.set(entry.providerId, entry);
        }
      }
      this.#entries = next;
      this.#checkedAt = this.#now();
    } catch (error) {
      this.#o.log.warn('tool updates: the check failed', { error: message(error) });
    } finally {
      if (this.#abort === abort) this.#abort = null;
      if (!abort.signal.aborted) this.#due = false;
      if (!this.#stopped && this.#o.enabled()) this.#schedule(EVERY_MS);
    }
  }

  async #read(provider: ProviderStatus, abort: AbortController): Promise<Entry | null> {
    const plan = this.#o.plan(provider);
    if (plan === null) return null;
    const installed = await this.#o.installed(provider).catch(() => null);
    if (installed === null) return null;
    const before = this.#entries.get(provider.id);
    const entry: Entry = {
      providerId: provider.id,
      name: provider.name,
      installed,
      latest: before?.latest ?? null,
      plan,
      error: null,
    };
    try {
      entry.latest = await this.#o.latest(plan, abort.signal);
    } catch (error) {
      if (!abort.signal.aborted) entry.error = message(error);
    }
    return entry;
  }
}
