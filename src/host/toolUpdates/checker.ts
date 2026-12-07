/**
 * When the tools are checked, what was found, and an update the person started.
 *
 * The first check waits until the window has been on screen for a short while (never on the
 * way to a usable window), then one runs every six hours. A check that falls due while the
 * window is hidden waits until it is shown again: nothing runs for a window nobody sees. One
 * timer at a time, never a loop; with the switch off there is no timer and nothing is read.
 */
import type { ProviderStatus } from '../../shared/sessions';
import {
  isNewerVersion,
  type ToolUpdate,
  type ToolUpdatesState,
  type UpdateFailure,
} from '../../shared/toolUpdates';
import { type Plan, typedCommand } from './plans';

/** After the window is first shown, or shown again with a check due. */
export const START_DELAY_MS = 30_000;
export const EVERY_MS = 6 * 60 * 60 * 1000;

/** The newest version of each tool the person was told about (`providerId` → version). */
export interface AnnouncedStore {
  all(): ReadonlyMap<string, string>;
  put(entries: readonly (readonly [string, string])[]): void;
}

export interface UpdateRun {
  readonly terminalId: string;
  /** The command's exit code once it ended; null when the shell did not say. */
  readonly ended: Promise<number | null>;
}

export interface Timers {
  set(run: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

export interface CheckerOptions {
  readonly providers: () => Promise<readonly ProviderStatus[]>;
  /** Asks every tool again (after an update). */
  readonly refresh: () => Promise<readonly ProviderStatus[]>;
  readonly plan: (provider: ProviderStatus) => Plan | null;
  /** The installed version: what the driver read from the tool. */
  readonly installed: (provider: ProviderStatus) => Promise<string | null>;
  readonly latest: (plan: Plan, signal: AbortSignal) => Promise<string>;
  readonly enabled: () => boolean;
  readonly announced: AnnouncedStore;
  /** Starts the command in a terminal the person can watch. */
  readonly run: (provider: { id: string; name: string }, command: string) => Promise<UpdateRun>;
  readonly close: (terminalId: string) => Promise<void>;
  readonly emit: (state: ToolUpdatesState) => void;
  readonly log: { warn(message: string, data?: Record<string, unknown>): void };
  readonly timers?: Timers;
  readonly now?: () => number;
  /** How long after the window is shown the first check runs (`START_DELAY_MS`). */
  readonly startDelayMs?: number;
}

interface Entry {
  readonly providerId: string;
  readonly name: string;
  installed: string;
  latest: string | null;
  plan: Plan;
  terminalId: string | null;
  running: boolean;
  failure: UpdateFailure | null;
  error: string | null;
}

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
      // With the switch off, only an update the person started stays until it is closed.
      if (!enabled && entry.terminalId === null && !entry.running) continue;
      tools.push({
        providerId: entry.providerId,
        installed: entry.installed,
        latest: enabled ? entry.latest : null,
        available: enabled && this.#available(entry),
        updatable: entry.plan.command !== null,
        command: entry.plan.command === null ? null : typedCommand(entry.plan.command),
        terminalId: entry.terminalId,
        running: entry.running,
        failure: entry.failure,
        error: enabled ? entry.error : null,
      });
    }
    return {
      enabled,
      checking: this.#checking !== null,
      checkedAt: this.#checkedAt,
      tools,
      unannounced: enabled ? this.#unannounced() : null,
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
    this.#checking ??= this.#run().finally(() => {
      this.#checking = null;
      this.#emit();
    });
    await this.#checking;
    return this.state();
  }

  async update(providerId: string): Promise<ToolUpdatesState> {
    const entry = this.#entries.get(providerId);
    if (entry === undefined) throw new Error('No update is known for this tool');
    const command = entry.plan.command;
    if (command === null) throw new Error('The app cannot update this tool');
    if (entry.running) return this.state();
    entry.running = true;
    entry.failure = null;
    const previous = entry.terminalId;
    entry.terminalId = null;
    this.#emit();
    if (previous !== null) await this.#o.close(previous).catch(() => undefined);
    let run: UpdateRun;
    try {
      run = await this.#o.run({ id: entry.providerId, name: entry.name }, command);
    } catch (error) {
      entry.running = false;
      entry.failure = { kind: 'start', message: message(error) };
      this.#emit();
      return this.state();
    }
    entry.terminalId = run.terminalId;
    this.#emit();
    void run.ended.then(
      (code) => this.#ended(entry, code),
      () => this.#ended(entry, null),
    );
    return this.state();
  }

  /** Closes the terminal of a finished update, and what it said with it. */
  async dismiss(providerId: string): Promise<ToolUpdatesState> {
    const entry = this.#entries.get(providerId);
    if (entry === undefined || entry.running) return this.state();
    const id = entry.terminalId;
    entry.terminalId = null;
    entry.failure = null;
    this.#emit();
    if (id !== null) await this.#o.close(id).catch(() => undefined);
    return this.state();
  }

  /** The window told the person about the updates under `key` (`id@version,…`). */
  announced(key: string): void {
    const known = new Map([...this.#entries.values()].map((entry) => [entry.providerId, entry]));
    const told: [string, string][] = [];
    for (const part of key.split(',')) {
      const at = part.lastIndexOf('@');
      if (at <= 0) continue;
      const id = part.slice(0, at);
      const version = part.slice(at + 1);
      // Only what is known: a key cannot write anything else.
      if (known.get(id)?.latest === version) told.push([id, version]);
    }
    if (told.length === 0) return;
    this.#o.announced.put(told);
    this.#emit();
  }

  stop(): void {
    this.#stopped = true;
    this.#clearTimer();
    this.#abort?.abort();
  }

  // ---------------------------------------------------------------- inside

  #available(entry: Entry): boolean {
    return entry.latest !== null && isNewerVersion(entry.latest, entry.installed);
  }

  #unannounced(): ToolUpdatesState['unannounced'] {
    const told = this.#o.announced.all();
    const fresh = [...this.#entries.values()]
      .filter((entry) => this.#available(entry) && told.get(entry.providerId) !== entry.latest)
      .map((entry) => `${entry.providerId}@${entry.latest}`)
      .sort();
    return fresh.length === 0 ? null : { key: fresh.join(','), count: fresh.length };
  }

  #emit(): void {
    if (!this.#stopped) this.#o.emit(this.state());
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
    this.#emit();
    try {
      const providers = (await this.#o.providers()).filter(
        (provider) => provider.state !== 'notInstalled',
      );
      const found = await Promise.all(providers.map((provider) => this.#read(provider, abort)));
      if (abort.signal.aborted || this.#stopped) return;
      const next = new Map<string, Entry>();
      for (const entry of found) if (entry !== null) next.set(entry.providerId, entry);
      // An update the person started stays, whatever this check found.
      for (const entry of this.#entries.values()) {
        if ((entry.running || entry.terminalId !== null) && !next.has(entry.providerId)) {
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
      terminalId: before?.terminalId ?? null,
      running: before?.running ?? false,
      failure: before?.failure ?? null,
      error: null,
    };
    if (before?.running) entry.plan = before.plan;
    try {
      entry.latest = await this.#o.latest(plan, abort.signal);
    } catch (error) {
      if (!abort.signal.aborted) entry.error = message(error);
    }
    return entry;
  }

  async #ended(entry: Entry, code: number | null): Promise<void> {
    const before = entry.installed;
    try {
      const providers = await this.#o.refresh();
      const provider = providers.find((candidate) => candidate.id === entry.providerId);
      if (provider !== undefined) {
        const now = await this.#o.installed(provider).catch(() => null);
        if (now !== null) entry.installed = now;
        entry.plan = this.#o.plan(provider) ?? entry.plan;
      }
    } catch (error) {
      this.#o.log.warn('tool updates: reading the version again failed', {
        error: message(error),
      });
    }
    entry.running = false;
    if (code !== 0) entry.failure = { kind: 'exit', code };
    else if (!isNewerVersion(entry.installed, before)) entry.failure = { kind: 'unchanged' };
    else entry.failure = null;
    this.#emit();
  }
}
