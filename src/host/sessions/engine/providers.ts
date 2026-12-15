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
  readonly now?: () => number;
}

interface Entry {
  readonly id: ProviderId;
  readonly driver: ProviderDriver | null;
  status: ProviderStatus;
}

const PROBE_TIMEOUT_MS = 20_000;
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

  /** Imports and builds every enabled driver. Failures become an `error` status. */
  async load(): Promise<void> {
    const ids = Object.keys(this.#options.loaders);
    const loaded = await Promise.all(
      ids.map(async (id) => {
        try {
          const loader = this.#options.loaders[id];
          if (loader === undefined) return null;
          const module = await loader();
          if (module.enabled !== undefined && !module.enabled()) return null;
          const driver = module.default(this.#options.context(id));
          return { id, driver, status: placeholder(id, driver.name) } satisfies Entry;
        } catch (error) {
          this.#options.log.error('driver failed to load', { provider: id, error });
          const status: ProviderStatus = {
            ...placeholder(id, id),
            state: 'error',
            reason: this.#options.strings().driverFailed(errorText(error)),
          };
          return { id, driver: null, status } satisfies Entry;
        }
      }),
    );
    for (const entry of loaded) if (entry !== null) this.#entries.set(entry.id, entry);
  }

  /** Probes now (joins a probe already running). */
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
        this.#options.onChange(statuses);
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
    if (this.#disposed === null) this.#options.onChange(this.statuses());
    return this.#published(entry);
  }

  async #probeOne(entry: Entry, evenQuiet = false): Promise<void> {
    const driver = entry.driver;
    if (driver === null) return;
    // A tool that is updating keeps its last status: its update asks it again (`probeOne`).
    if (!evenQuiet && this.#quiet.has(entry.id)) return;
    const strings = this.#options.strings();
    try {
      const probe = await withTimeout(
        driver.probe(),
        this.#options.probeTimeoutMs ?? PROBE_TIMEOUT_MS,
      );
      // A plan a tool reports by id (`free`, `edu_plus`) reaches the screen as words.
      const account =
        probe.account?.plan != null
          ? { ...probe.account, plan: planName(probe.account.plan) }
          : probe.account;
      entry.status = { id: entry.id, name: driver.name, ...probe, account };
    } catch (error) {
      if (this.#disposed !== null) return;
      this.#options.log.warn('probe failed', { provider: entry.id, error });
      entry.status = {
        ...placeholder(entry.id, driver.name),
        state: 'error',
        reason: isTimeout(error) ? strings.probeTimedOut : strings.probeFailed(errorText(error)),
      };
    }
  }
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
