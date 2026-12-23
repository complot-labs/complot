import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Logger } from '../../../node/log';
import { maskAddress } from '../../../shared/accounts';
import type {
  Capability,
  ProviderId,
  ProviderStatus,
  SessionControl,
} from '../../../shared/sessions';
import { planName, presentControls } from '../../../shared/wording';
import { letThrough } from '../../kernel/first-start';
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
  /** What tells one build of a tool's program from the next (its size and time); null: no file. */
  readonly programMark?: (path: string) => string | null;
  readonly now?: () => number;
}

interface Entry {
  readonly id: ProviderId;
  readonly driver: ProviderDriver | null;
  status: ProviderStatus;
  /** Counts looks: a newer one makes the retries of an older one moot. */
  looks: number;
  /** The look going on, up to its first answer (a retry comes later, on its own). */
  looking: Promise<void> | null;
  /** When its last look answered, in this run; null: not looked at yet. */
  lookedAt: number | null;
  /** The program as that look found it. */
  mark: string | null;
  retry: ReturnType<typeof setTimeout> | undefined;
}

const PROBE_TIMEOUT_MS = 20_000;
/** A start the system held longer than this is written in the log. */
const HELD_MS = 1_000;
/** A tool that answers slowly on a cold start (several tools at once on a busy machine) gets two more tries. */
const RETRY_DELAYS_MS: readonly number[] = [2_000, 8_000];
/** What a tool said that is still true on the next start; a failure or a look in progress is not kept. */
const KEPT_STATES: ReadonlySet<string> = new Set([
  'ready',
  'notInstalled',
  'signedOut',
  'unsupported',
]);
/** A tool that is not ready is looked at again on focus at most this often. */
export const FOCUS_REFRESH_MS = 60_000;
/** A tool that is ready is looked at again when it is used, or on focus, after this long. */
export const LOOK_AGAIN_MS = 60 * 60_000;
/** How many tools are looked at together when nobody waits for them: each look starts one or two programs. */
const LOOK_TOGETHER = 2;
/** What a tool offers waits for its first look at most this long, then is asked as it is. */
const CONTROLS_WAIT_MS = 10_000;

/** The program's size and time: another build of it has others. */
function markOf(path: string): string | null {
  try {
    const { size, mtimeMs } = statSync(path);
    return `${size}:${Math.round(mtimeMs)}`;
  } catch {
    return null;
  }
}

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
  #firstProbe: Promise<unknown> | null = null;
  /** While the window is on its way: no tool is started to be looked at (`waitForStart`). */
  #start: PromiseWithResolvers<void> | null = null;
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
          return entryOf(id, driver, status);
        } catch (error) {
          this.#options.log.error('driver failed to load', { provider: id, error });
          const status: ProviderStatus = {
            ...placeholder(id, id),
            state: 'error',
            reason: this.#options.strings().driverFailed(errorText(error)),
          };
          return entryOf(id, null, status);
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

  /** Statuses once every tool has been looked at once in this run. */
  async ready(): Promise<readonly ProviderStatus[]> {
    // The first look waits for the window: what asks for it waits as well.
    await this.#start?.promise;
    if (this.#firstProbe === null) return this.probe();
    await this.#firstProbe;
    return this.statuses();
  }

  /**
   * Until `firstLook`, no tool is looked at by itself: what is known of each is what it said last
   * time. A tool that is used before then is looked at there and then (`forUse`).
   */
  waitForStart(): void {
    if (this.#firstProbe === null) this.#start ??= Promise.withResolvers<void>();
  }

  /**
   * The first look at every tool of this run, two at a time, the one named first before the
   * others. `after` runs for each once it has answered, before the next is started.
   */
  firstLook(first: ProviderId | null, after: (id: ProviderId) => Promise<void>): Promise<void> {
    const ids = this.ids();
    const order = first === null ? ids : [...ids].sort((a, b) => rank(a, first) - rank(b, first));
    const round = this.#inTurn(order, after);
    this.#firstProbe ??= round;
    this.#start?.resolve();
    this.#start = null;
    return round;
  }

  /** Looks at these tools, `LOOK_TOGETHER` at a time, in this order. */
  async #inTurn(
    ids: readonly ProviderId[],
    after?: (id: ProviderId) => Promise<void>,
  ): Promise<void> {
    const waiting = [...ids];
    const next = async (): Promise<void> => {
      for (let id = waiting.shift(); id !== undefined; id = waiting.shift()) {
        const entry = this.#entries.get(id);
        if (entry === undefined || this.#disposed !== null) continue;
        // The first round leaves out one that was used, and so looked at, before its turn came.
        if (after === undefined || entry.lookedAt === null) {
          await (entry.looking ?? this.#probeOne(entry));
        }
        if (this.#disposed === null) await after?.(id).catch(() => undefined);
      }
    };
    await Promise.all(Array.from({ length: LOOK_TOGETHER }, next));
  }

  /**
   * Before a tool is started for a conversation: it has been looked at in this run, and since
   * its program last changed (an update from outside the app). One looked at long ago is looked
   * at again beside it, without waiting.
   */
  async forUse(id: ProviderId): Promise<void> {
    const entry = this.#entries.get(id);
    if (entry === undefined || entry.driver === null || this.#disposed !== null) return;
    if (entry.lookedAt === null || this.#changed(entry)) {
      await (entry.looking ?? this.#probeOne(entry));
      return;
    }
    if (this.#now() - entry.lookedAt >= LOOK_AGAIN_MS) void this.#probeOne(entry);
  }

  /** The tool's program is another one than its last look found. */
  #changed(entry: Entry): boolean {
    const path = entry.status.path;
    if (entry.mark === null || path === null) return false;
    const now = (this.#options.programMark ?? markOf)(path);
    return now !== null && now !== entry.mark;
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

  /**
   * The person came back to the window: only what may have changed meanwhile is looked at again,
   * a tool that was not ready (just installed, just signed in), one whose program is another
   * now, or one last looked at an hour ago. Nothing while the first look has not begun.
   */
  lookAfterAbsence(): Promise<void> {
    if (this.#disposed !== null || this.#start !== null || this.#probing !== null) {
      return Promise.resolve();
    }
    const now = this.#now();
    const due = [...this.#entries.values()].filter((entry) => {
      if (entry.driver === null || entry.lookedAt === null || entry.looking !== null) return false;
      const age = now - entry.lookedAt;
      if (this.#published(entry).state !== 'ready') return age >= FOCUS_REFRESH_MS;
      return age >= LOOK_AGAIN_MS || this.#changed(entry);
    });
    return this.#inTurn(due.map((entry) => entry.id));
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
    // What a tool offers depends on which version it is: its first look comes before.
    if (this.#entries.get(id)?.lookedAt === null) {
      await Promise.race([this.#firstLookOf(id), pause(CONTROLS_WAIT_MS)]);
    }
    // Every list a tool gives leaves the host written for reading: no raw id as a label.
    const controls = presentControls(id, await driver.controls(values));
    const model = controls.find((control) => control.role === 'model');
    if (model !== undefined) {
      this.#modelNames.set(id, new Map(model.options.map((option) => [option.id, option.label])));
    }
    return controls;
  }

  /** The tool's first look of this run is done; it is started now if the window already shows. */
  async #firstLookOf(id: ProviderId): Promise<void> {
    await this.#start?.promise;
    const entry = this.#entries.get(id);
    if (entry === undefined || entry.lookedAt !== null || this.#disposed !== null) return;
    await (entry.looking ?? this.#probeOne(entry));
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
    // So does what waits for the first look.
    this.#firstProbe ??= Promise.resolve();
    this.#start?.resolve();
    this.#start = null;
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
    const look = entry.looks;
    const looking = this.#look(entry, driver, look, 0).finally(() => {
      if (entry.looks !== look) return;
      entry.looking = null;
      entry.lookedAt = this.#now();
      const path = entry.status.path;
      entry.mark = path === null ? null : (this.#options.programMark ?? markOf)(path);
    });
    entry.looking = looking;
    await looking;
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
    // The wait for a program to be let through is the system's, not the tool's: not counted.
    const path = driver.where?.() ?? null;
    const held = path === null ? 0 : await letThrough(path);
    if (held > HELD_MS)
      this.#options.log.info('a tool was held at its start', { provider: id, held });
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
    let text: string;
    try {
      // What a write cut short left beside the file goes: only this file's own unfinished copy.
      rmSync(`${file}.tmp`, { force: true });
      text = readFileSync(file, 'utf8');
    } catch {
      return kept;
    }
    const list = keptIn(text);
    for (const status of list) kept.set(status.id, status);
    // Builds before 0.2.21 wrote the account's address here: it goes now, not at the next look.
    if (JSON.stringify(list) !== text) this.#writeKept(file, list);
    return kept;
  }

  /** Writes what each tool said, for the next start. */
  #keep(): void {
    const file = this.#options.cacheFile;
    if (file === undefined) return;
    this.#writeKept(
      file,
      [...this.#entries.values()]
        .map((entry) => entry.status)
        .filter((status) => KEPT_STATES.has(status.state))
        .map(withoutAddress),
    );
  }

  /** A failure to write costs only what the next start would have known. */
  #writeKept(file: string, list: readonly ProviderStatus[]): void {
    try {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(`${file}.tmp`, JSON.stringify(list));
      renameSync(`${file}.tmp`, file);
    } catch (error) {
      this.#options.log.warn('provider statuses could not be kept', { error });
    }
  }
}

function entryOf(id: ProviderId, driver: ProviderDriver | null, status: ProviderStatus): Entry {
  return {
    id,
    driver,
    status,
    looks: 0,
    looking: null,
    lookedAt: null,
    mark: null,
    retry: undefined,
  };
}

const rank = (id: ProviderId, first: ProviderId): number => (id === first ? 0 : 1);

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms).unref?.();
  });
}

/** The statuses in the kept file's text, as they may be kept; none when it is not one. */
function keptIn(text: string): ProviderStatus[] {
  try {
    const raw: unknown = JSON.parse(text);
    return Array.isArray(raw) ? raw.filter(isKeptStatus).map(withoutAddress) : [];
  } catch {
    return [];
  }
}

const ADDRESS = /[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}/gi;

/**
 * A status as it is written to disk: who is signed in is read from the tool when it is shown and
 * never kept (the first look of a run brings it back), nor is an address a reason happens to name.
 */
function withoutAddress(status: ProviderStatus): ProviderStatus {
  const plain = (reason: string | null): string | null =>
    reason?.replace(ADDRESS, (address) => maskAddress(address)) ?? null;
  return {
    ...status,
    reason: plain(status.reason),
    account: status.account === null ? null : { label: null, plan: status.account.plan },
    ...(status.own === undefined
      ? {}
      : { own: { ...status.own, reason: plain(status.own.reason) } }),
  };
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
