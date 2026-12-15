import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Logger } from '../../../node/log';
import type {
  Capability,
  ProviderId,
  ProviderStatus,
  SessionControl,
} from '../../../shared/sessions';
import { planName, presentControls } from '../../../shared/wording';
import type { DriverContext, DriverFactory, ProviderDriver } from '../driver';
import { DISPOSE_LIMIT_MS, settlesWithin } from '../drivers/lifecycle';
import type { SessionStrings } from '../strings';

/** What a driver folder's `index.ts` exports. */
export interface DriverModule {
  readonly default: DriverFactory;
  /** Present when the driver only exists in some builds (the demo driver). */
  readonly enabled?: () => boolean;
}

export type DriverLoader = () => Promise<DriverModule>;

export interface ProviderRegistryOptions {
  readonly loaders: Readonly<Record<string, DriverLoader>>;
  readonly context: (id: ProviderId) => DriverContext;
  readonly log: Logger;
  readonly strings: () => SessionStrings;
  readonly onChange: (statuses: readonly ProviderStatus[]) => void;
  readonly probeTimeoutMs?: number;
  /**
   * Where what each tool said last is kept, so the next start answers at once with it while
   * every tool is looked at again. None: every start begins with each tool being looked at.
   */
  readonly cacheFile?: string;
  /** Pauses before a failed look is tried again, quietly; the last failure is the one shown. */
  readonly retryDelaysMs?: readonly number[];
  readonly now?: () => number;
}

interface Entry {
  readonly id: ProviderId;
  readonly driver: ProviderDriver | null;
  status: ProviderStatus;
  /** Counts looks: a newer one makes the retries of an older one moot. */
  looks: number;
  retry: ReturnType<typeof setTimeout> | undefined;
}

const PROBE_TIMEOUT_MS = 20_000;
/** A tool that answers slowly on a cold start (several tools at once on a busy machine) gets two more tries. */
const RETRY_DELAYS_MS: readonly number[] = [2_000, 8_000];
/** What a tool said that is still true on the next start; a failure or a look in progress is not kept. */
const KEPT_STATES: ReadonlySet<string> = new Set([
  'ready',
  'notInstalled',
  'signedOut',
  'unsupported',
]);
/** Focus refreshes at most this often. */
export const FOCUS_REFRESH_MS = 60_000;

class TimeoutError extends Error {}

/** Resolves with `work`, or rejects when it takes longer than `ms`. */
export function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new TimeoutError(`timed out after ${ms} ms`)), ms);
    timer.unref?.();
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export function isTimeout(error: unknown): boolean {
  return error instanceof TimeoutError;
}

export function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  return typeof error === 'string' ? error : 'unknown error';
}

/**
 * The registered drivers and what their tools can do right now. Probes run in
 * parallel with a timeout; a driver that throws never takes the others down.
 */
export class ProviderRegistry {
  readonly #options: ProviderRegistryOptions;
  readonly #entries = new Map<ProviderId, Entry>();
  readonly #now: () => number;
  #probing: Promise<readonly ProviderStatus[]> | null = null;
  #firstProbe: Promise<readonly ProviderStatus[]> | null = null;
  #probedAt = 0;
  /** Set by `dispose`: nothing is probed or reported afterwards. */
  #disposed: Promise<void> | null = null;
  /** Tools whose account in use is another than their own, and signed in (`signedInElsewhere`). */
  readonly #elsewhere = new Set<ProviderId>();
  /** Tools kept quiet while they update (`quiet`), each with what wakes it. */
  readonly #quiet = new Map<
    ProviderId,
    { count: number; awake: Promise<void>; wake: () => void }
  >();
  /** Each tool's model names by id, as its last model list gave them (see `modelName`). */
  readonly #modelNames = new Map<ProviderId, ReadonlyMap<string, string>>();

  constructor(options: ProviderRegistryOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
  }

  /**
   * Imports and builds every enabled driver. Failures become an `error` status. Each tool starts
   * as the last run left it (`cacheFile`), or as being looked at (`checking`).
   */
  async load(): Promise<void> {
    const ids = Object.keys(this.#options.loaders);
    const kept = this.#kept();
    const loaded = await Promise.all(
      ids.map(async (id): Promise<Entry | null> => {
        try {
          const loader = this.#options.loaders[id];
          if (loader === undefined) return null;
          const module = await loader();
          if (module.enabled !== undefined && !module.enabled()) return null;
          const driver = module.default(this.#options.context(id));
          const status = kept.get(id) ?? { ...placeholder(id, driver.name), state: 'checking' };
          return { id, driver, status, looks: 0, retry: undefined };
        } catch (error) {
          this.#options.log.error('driver failed to load', { provider: id, error });
          const status: ProviderStatus = {
            ...placeholder(id, id),
            state: 'error',
            reason: this.#options.strings().driverFailed(errorText(error)),
          };
          return { id, driver: null, status, looks: 0, retry: undefined };
        }
      }),
    );
    for (const entry of loaded) if (entry !== null) this.#entries.set(entry.id, entry);
  }

  /**
   * Looks at every tool now (joins a look already running). Each tool's answer is published as
   * it lands, so one slow tool never holds the others; a look that fails or runs out of time is
   * tried again quietly, the tool keeping what was known of it meanwhile. Resolves once every
   * tool's first try is done.
   */
  probe(): Promise<readonly ProviderStatus[]> {
    if (this.#disposed !== null) return Promise.resolve(this.statuses());
    if (this.#probing !== null) return this.#probing;
    const started = this.#now();
    this.#probing = Promise.all([...this.#entries.values()].map((entry) => this.#probeOne(entry)))
      .then(() => {
        // A probe that ends after dispose reports nothing.
        if (this.#disposed !== null) return this.statuses();
        this.#probedAt = this.#now();
        const statuses = this.statuses();
        this.#options.log.info('providers probed', {
          ms: this.#now() - started,
          states: Object.fromEntries(statuses.map((s) => [s.id, s.state])),
        });
        return statuses;
      })
      .finally(() => {
        this.#probing = null;
      });
    this.#firstProbe ??= this.#probing;
    return this.#probing;
  }

  /** Statuses once the first probe has finished. */
  async ready(): Promise<readonly ProviderStatus[]> {
    if (this.#firstProbe === null) return this.probe();
    await this.#firstProbe;
    return this.statuses();
  }

  /**
   * Keeps a tool quiet while it updates: it is not probed (its last status stays), and
   * `whenAwake` holds whatever would start it (a session, its controls) until the returned
   * function is called. Plan usage and one-shot writing leave it alone meanwhile (`isQuiet`).
   */
  quiet(id: ProviderId): () => void {
    let entry = this.#quiet.get(id);
    if (entry === undefined) {
      let wake: () => void = () => undefined;
      const awake = new Promise<void>((resolve) => {
        wake = resolve;
      });
      entry = { count: 0, awake, wake };
      this.#quiet.set(id, entry);
    }
    const held = entry;
    held.count++;
    let woken = false;
    return () => {
      if (woken) return;
      woken = true;
      held.count--;
      if (held.count > 0) return;
      if (this.#quiet.get(id) === held) this.#quiet.delete(id);
      held.wake();
    };
  }

  isQuiet(id: ProviderId): boolean {
    return this.#quiet.has(id);
  }

  /** Resolves at once, or when a quiet tool is woken. */
  whenAwake(id: ProviderId): Promise<void> {
    return this.#quiet.get(id)?.awake ?? Promise.resolve();
  }

  /** Probes again when the last probe is older than `maxAgeMs`. */
  refreshIfOlder(maxAgeMs: number): void {
    if (this.#disposed !== null) return;
    if (this.#probing !== null || this.#now() - this.#probedAt < maxAgeMs) return;
    void this.probe();
  }

  statuses(): readonly ProviderStatus[] {
    return [...this.#entries.values()].map((entry) => this.#published(entry));
  }

  status(id: ProviderId): ProviderStatus | undefined {
    const entry = this.#entries.get(id);
    return entry === undefined ? undefined : this.#published(entry);
  }

  /**
   * Says whether the account in use for a tool is another than its own, and signed in (an added
   * account). While it is, a tool whose own account is signed out counts as signed in everywhere:
   * it is ready, and `own` keeps what its own account's probe said.
   */
  signedInElsewhere(id: ProviderId, signedIn: boolean): void {
    const entry = this.#entries.get(id);
    if (entry === undefined || this.#elsewhere.has(id) === signedIn) return;
    if (signedIn) this.#elsewhere.add(id);
    else this.#elsewhere.delete(id);
    if (entry.status.state === 'signedOut' && this.#disposed === null) {
      this.#options.onChange(this.statuses());
    }
  }

  #published(entry: Entry): ProviderStatus {
    const own = entry.status;
    if (own.state !== 'signedOut' || !this.#elsewhere.has(entry.id)) return own;
    return { ...own, state: 'ready', reason: null, own: { state: own.state, reason: own.reason } };
  }

  driver(id: ProviderId): ProviderDriver | undefined {
    return this.#entries.get(id)?.driver ?? undefined;
  }

  has(id: ProviderId): boolean {
    return this.#entries.has(id);
  }

  can(id: ProviderId, capability: Capability): boolean {
    return this.#entries.get(id)?.status.capabilities.includes(capability) ?? false;
  }

  ids(): ProviderId[] {
    return [...this.#entries.keys()];
  }

  async controls(
    id: ProviderId,
    values: Readonly<Record<string, string>>,
  ): Promise<readonly SessionControl[]> {
    const driver = this.driver(id);
    if (driver === undefined) return [];
    await this.whenAwake(id);
    // Every list a tool gives leaves the host written for reading: no raw id as a label.
    const controls = presentControls(id, await driver.controls(values));
    const model = controls.find((control) => control.role === 'model');
    if (model !== undefined) {
      this.#modelNames.set(id, new Map(model.options.map((option) => [option.id, option.label])));
    }
    return controls;
  }

  /** The name a tool's model list gave this model id, once its controls were read. */
  modelName(id: ProviderId, modelId: string): string | null {
    return this.#modelNames.get(id)?.get(modelId) ?? null;
  }

  /** Disposes every driver (each stops what it started). Idempotent; nothing is probed after. */
  /**
   * Disposes every driver: each resolves once the processes it started are
   * gone. A driver still stopping after `DISPOSE_LIMIT_MS` is the error path:
   * it is logged and no longer waited for.
   */
  dispose(): Promise<void> {
    // What waits for a quiet tool goes on, and finds the drivers stopped.
    for (const entry of this.#quiet.values()) entry.wake();
    this.#quiet.clear();
    for (const entry of this.#entries.values()) clearTimeout(entry.retry);
    this.#disposed ??= Promise.all(
      [...this.#entries.values()].map(async (entry) => {
        const driver = entry.driver;
        if (driver === null) return;
        const started = performance.now();
        const disposing = driver.dispose().catch((error: unknown) => {
          this.#options.log.warn('driver dispose failed', { provider: entry.id, error });
        });
        if (!(await settlesWithin(disposing, DISPOSE_LIMIT_MS))) {
          this.#options.log.error('driver did not stop in time', {
            provider: entry.id,
            ms: Math.round(performance.now() - started),
          });
        }
      }),
    ).then(() => undefined);
    return this.#disposed;
  }

  /** Probes one tool now, also while it is quiet: its update asks it again before waking it. */
  async probeOne(id: ProviderId): Promise<ProviderStatus | undefined> {
    const entry = this.#entries.get(id);
    if (entry === undefined || this.#disposed !== null)
      return entry === undefined ? undefined : this.#published(entry);
    await this.#probeOne(entry, true);
    return this.#published(entry);
  }

  /** One look at a tool, published when it lands; a failed one is tried again later. */
  async #probeOne(entry: Entry, evenQuiet = false): Promise<void> {
    const driver = entry.driver;
    if (driver === null) return;
    // A tool that is updating keeps its last status: its update asks it again (`probeOne`).
    if (!evenQuiet && this.#quiet.has(entry.id)) return;
    clearTimeout(entry.retry);
    entry.retry = undefined;
    entry.looks++;
    await this.#look(entry, driver, entry.looks, 0);
  }

  async #look(entry: Entry, driver: ProviderDriver, look: number, attempt: number): Promise<void> {
    const { status, failed } = await this.#ask(entry.id, driver);
    // Disposed, or a newer look took over: this one reports nothing.
    if (this.#disposed !== null || entry.looks !== look) return;
    const delay = failed ? (this.#options.retryDelaysMs ?? RETRY_DELAYS_MS)[attempt] : undefined;
    if (delay !== undefined) {
      // Tried again quietly: what was known of the tool stays meanwhile.
      this.#options.log.info('provider look tried again', { provider: entry.id, attempt, delay });
      entry.retry = setTimeout(() => {
        entry.retry = undefined;
        // A tool that went quiet for its update is asked again by the update itself.
        if (entry.looks !== look || this.#quiet.has(entry.id)) return;
        void this.#look(entry, driver, look, attempt + 1);
      }, delay);
      entry.retry.unref?.();
      return;
    }
    entry.status = status;
    this.#keep();
    this.#options.onChange(this.statuses());
  }

  /** Asks the tool once: what it said, and whether that is a failure worth another try. */
  async #ask(
    id: ProviderId,
    driver: ProviderDriver,
  ): Promise<{ status: ProviderStatus; failed: boolean }> {
    const started = this.#now();
    try {
      const probe = await withTimeout(
        driver.probe(),
        this.#options.probeTimeoutMs ?? PROBE_TIMEOUT_MS,
      );
      this.#options.log.info('provider looked at', {
        provider: id,
        ms: this.#now() - started,
        state: probe.state,
      });
      // A plan a tool reports by id (`free`, `edu_plus`) reaches the screen as words.
      const account =
        probe.account?.plan != null
          ? { ...probe.account, plan: planName(probe.account.plan) }
          : probe.account;
      const status: ProviderStatus = { id, name: driver.name, ...probe, account };
      return { status, failed: probe.state === 'error' };
    } catch (error) {
      if (this.#disposed === null) {
        this.#options.log.warn('probe failed', { provider: id, ms: this.#now() - started, error });
      }
      const strings = this.#options.strings();
      const status: ProviderStatus = {
        ...placeholder(id, driver.name),
        state: 'error',
        reason: isTimeout(error) ? strings.probeTimedOut : strings.probeFailed(errorText(error)),
      };
      return { status, failed: true };
    }
  }

  /** What the last run knew of each tool, by id (only answers that are still true later). */
  #kept(): Map<ProviderId, ProviderStatus> {
    const kept = new Map<ProviderId, ProviderStatus>();
    const file = this.#options.cacheFile;
    if (file === undefined) return kept;
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      return kept;
    }
    if (!Array.isArray(raw)) return kept;
    for (const item of raw as unknown[]) {
      if (isKeptStatus(item)) kept.set(item.id, item);
    }
    return kept;
  }

  /** Writes what each tool said, for the next start. A failure to write costs only that. */
  #keep(): void {
    const file = this.#options.cacheFile;
    if (file === undefined) return;
    const list = [...this.#entries.values()]
      .map((entry) => entry.status)
      .filter((status) => KEPT_STATES.has(status.state));
    try {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(`${file}.tmp`, JSON.stringify(list));
      renameSync(`${file}.tmp`, file);
    } catch (error) {
      this.#options.log.warn('provider statuses could not be kept', { error });
    }
  }
}

function isKeptStatus(value: unknown): value is ProviderStatus {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.id === 'string' &&
    typeof v.name === 'string' &&
    typeof v.state === 'string' &&
    KEPT_STATES.has(v.state) &&
    (v.reason === null || typeof v.reason === 'string') &&
    (v.version === null || typeof v.version === 'string') &&
    (v.path === null || typeof v.path === 'string') &&
    (v.account === null || typeof v.account === 'object') &&
    Array.isArray(v.capabilities) &&
    typeof v.missing === 'object' &&
    v.missing !== null
  );
}

function placeholder(id: ProviderId, name: string): ProviderStatus {
  return {
    id,
    name,
    state: 'error',
    reason: null,
    version: null,
    path: null,
    account: null,
    capabilities: [],
    missing: {},
  };
}
