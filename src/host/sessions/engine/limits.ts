import type { Logger } from '../../../node/log';
import type { LimitWindow, ProviderId, ProviderLimits } from '../../../shared/sessions';
import type { SessionStrings } from '../strings';
import { errorText, isTimeout, type ProviderRegistry, withTimeout } from './providers';
import type { SessionStore } from './store';

/** A tool started only to be asked (Grok's agent, Claude Code) answers within this. */
const LIMITS_TIMEOUT_MS = 25_000;
/**
 * How old a figure must be before focusing the window asks for it again: the
 * slow timer's period (the renderer's `USAGE_PERIOD_MS`), as a read can start a tool.
 */
export const LIMITS_FOCUS_MS = 5 * 60_000;
/** A timer never waits longer than this before it looks at the resets again. */
const LONGEST_WAIT_MS = 6 * 60 * 60_000;

/**
 * Plan usage, one record per tool: the figure the tool itself reports for the
 * whole account, read through the tool (its own command, its own protocol, an
 * event it emits while it runs), never counted by the app and never by
 * spending a turn. Never invents a number: a tool that reports nothing gets
 * its reason instead.
 *
 * The figure keeps its age (`updatedAt`) and the last ask its time and its
 * failure (`checkedAt`, `error`), so a figure that could not be read again is
 * never shown as current. A window whose reset has passed is left out until
 * the tool is asked again, and the state follows the windows that are left:
 * an account at its limit leaves it at the reset, live. A figure read under
 * another plan or account than the one signed in now is dropped.
 */
export class LimitsBook {
  readonly #store: SessionStore;
  readonly #providers: ProviderRegistry;
  readonly #strings: () => SessionStrings;
  readonly #log: Logger;
  readonly #onChange: (limits: readonly ProviderLimits[]) => void;
  readonly #now: () => number;
  readonly #warnAt: () => number;
  readonly #latest = new Map<ProviderId, ProviderLimits>();
  /** When each tool was last asked, and why that ask failed. */
  readonly #asked = new Map<ProviderId, { at: number; error: string | null }>();
  readonly #reading = new Map<ProviderId, Promise<void>>();
  /** What a tool said when it refused a turn on its limit, until a turn of it completes. */
  readonly #refusals = new Map<ProviderId, { text: string; at: number }>();
  #timer: ReturnType<typeof setTimeout> | null = null;
  #stopped = false;

  constructor(options: {
    store: SessionStore;
    providers: ProviderRegistry;
    strings: () => SessionStrings;
    log: Logger;
    onChange: (limits: readonly ProviderLimits[]) => void;
    now?: () => number;
    /** The share from which a window counts as close to its limit (`limits.warnAt`). */
    warnAt?: () => number;
  }) {
    this.#store = options.store;
    this.#providers = options.providers;
    this.#strings = options.strings;
    this.#log = options.log;
    this.#onChange = options.onChange;
    this.#now = options.now ?? Date.now;
    this.#warnAt = options.warnAt ?? (() => 90);
    for (const limits of this.#store.allLimits()) this.#latest.set(limits.providerId, limits);
    this.#arm();
  }

  /** The engine stopped: nothing is read, stored, timed or reported afterwards. */
  stop(): void {
    this.#stopped = true;
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
  }

  /** A snapshot a tool reported while it ran (complete for that tool: it replaces the last one). */
  record(limits: ProviderLimits): void {
    if (this.#stopped || !this.#providers.has(limits.providerId)) return;
    this.#keep(limits.providerId, limits);
    this.#asked.set(limits.providerId, { at: this.#now(), error: null });
    this.#changed();
  }

  /**
   * A turn ended on the tool's limit (its `limitReached` notice): for a tool
   * with no figure, its sentence is the one thing it can say about its usage.
   */
  refused(id: ProviderId, text: string): void {
    if (this.#stopped || !this.#providers.has(id) || text.trim() === '') return;
    this.#refusals.set(id, { text: text.trim(), at: this.#now() });
    this.#changed();
  }

  /** A turn of the tool completed: whatever it refused before no longer holds. */
  turnCompleted(id: ProviderId): void {
    if (this.#stopped || !this.#refusals.delete(id)) return;
    this.#changed();
  }

  /** One entry per registered provider, in registry order. */
  snapshot(): readonly ProviderLimits[] {
    return this.#figures().map((entry) =>
      entry.windows.length > 0
        ? entry
        : { ...entry, refusal: this.#refusals.get(entry.providerId) ?? null },
    );
  }

  #figures(): readonly ProviderLimits[] {
    const strings = this.#strings();
    const now = this.#now();
    return this.#providers.ids().map((id) => {
      const status = this.#providers.status(id);
      const asked = this.#asked.get(id);
      const checks = { checkedAt: asked?.at ?? null, error: asked?.error ?? null };
      const reports = status?.capabilities.includes('limits') ?? false;
      if (!reports) {
        return {
          providerId: id,
          account: null,
          state: 'unknown',
          windows: [],
          updatedAt: null,
          unavailable: status?.missing.limits ?? strings.limitsNotReported(status?.name ?? id),
        } satisfies ProviderLimits;
      }
      const reported = this.#latest.get(id);
      if (reported === undefined || this.#otherAccount(reported)) {
        return {
          providerId: id,
          account: status?.account?.label ?? null,
          state: 'unknown',
          windows: [],
          updatedAt: null,
          unavailable: null,
          ...checks,
        } satisfies ProviderLimits;
      }
      const windows = reported.windows.filter(
        (window) => window.resetsAt === null || window.resetsAt > now,
      );
      // A tool that said it is at its limit with no full window (a spending cap) is
      // believed until one of its windows resets.
      const held = reported.state === 'reached' && windows.length === reported.windows.length;
      const state = stateOf(windows, reported.updatedAt, this.#warnAt());
      return {
        ...reported,
        account: reported.account ?? status?.account?.label ?? null,
        windows,
        state: held && state !== 'unknown' ? 'reached' : state,
        unavailable: windows.length === 0 ? reported.unavailable : null,
        ...checks,
      };
    });
  }

  /**
   * Asks the tools that can report outside a session, through each tool's own
   * way: every ready one, or the one named.
   */
  refresh(providerId?: ProviderId | null): Promise<void> {
    if (this.#stopped) return Promise.resolve();
    const ids =
      providerId === undefined || providerId === null
        ? this.#providers.ids()
        : this.#providers.has(providerId)
          ? [providerId]
          : [];
    const reads = ids
      .filter((id) => this.#providers.status(id)?.state === 'ready')
      // A tool that is updating is left alone (`ProviderRegistry.quiet`).
      .filter((id) => !this.#providers.isQuiet(id))
      .filter((id) => this.#providers.status(id)?.capabilities.includes('limits') ?? false)
      .map((id) => this.#read(id));
    return Promise.all(reads).then(() => undefined);
  }

  /** Asks again the tools whose last ask is older than `maxAgeMs`. */
  refreshIfOlder(maxAgeMs: number, providerId?: ProviderId | null): void {
    if (this.#stopped) return;
    const now = this.#now();
    const ids =
      providerId === undefined || providerId === null ? this.#providers.ids() : [providerId];
    const due = ids.filter((id) => {
      const asked = this.#asked.get(id)?.at ?? Number.NEGATIVE_INFINITY;
      return !this.#reading.has(id) && now - asked >= maxAgeMs;
    });
    // One after another: a read can start the tool, and nobody waits for all of them at once.
    void (async () => {
      for (const id of due) await this.refresh(id);
    })();
  }

  /**
   * The tools were looked at again: a figure read under another plan or
   * account than the one signed in now belongs to someone else. It goes, and
   * the tool is asked again.
   */
  providersChanged(): void {
    if (this.#stopped) return;
    let dropped = false;
    for (const [id, limits] of this.#latest) {
      if (!this.#otherAccount(limits)) continue;
      this.#latest.delete(id);
      dropped = true;
      void this.refresh(id);
    }
    if (dropped) this.#changed();
  }

  #read(id: ProviderId): Promise<void> {
    const running = this.#reading.get(id);
    if (running !== undefined) return running;
    const driver = this.#providers.driver(id);
    if (driver?.limits === undefined) return Promise.resolve();
    const reading = (async () => {
      try {
        const limits = await withTimeout(
          driver.limits?.() ?? Promise.resolve(null),
          LIMITS_TIMEOUT_MS,
        );
        if (this.#stopped) return;
        this.#asked.set(id, { at: this.#now(), error: null });
        if (limits !== null) this.#keep(id, limits);
      } catch (error) {
        if (this.#stopped) return;
        const reason = isTimeout(error) ? this.#strings().limitsTimedOut : errorText(error);
        this.#asked.set(id, { at: this.#now(), error: reason });
        this.#log.warn('limits refresh failed', { provider: id, error: reason });
      }
      this.#changed();
    })().finally(() => {
      this.#reading.delete(id);
    });
    this.#reading.set(id, reading);
    return reading;
  }

  /** Keeps a tool's figure, stamped with when it was read and the plan it was read under. */
  #keep(id: ProviderId, limits: ProviderLimits): void {
    const status = this.#providers.status(id);
    const stamped: ProviderLimits = {
      ...limits,
      providerId: id,
      updatedAt: limits.updatedAt ?? this.#now(),
      plan: limits.plan ?? status?.account?.plan ?? null,
      account: limits.account ?? status?.account?.label ?? null,
    };
    this.#latest.set(id, stamped);
    try {
      this.#store.setLimits(stamped);
    } catch (error) {
      this.#log.warn('limits not saved', { provider: id, error });
    }
  }

  /** The figure was read under another plan or another account than the one signed in now. */
  #otherAccount(limits: ProviderLimits): boolean {
    const account = this.#providers.status(limits.providerId)?.account;
    if (account === undefined || account === null) return false;
    const plan = limits.plan ?? null;
    if (plan !== null && account.plan !== null && plan !== account.plan) return true;
    // The label lives only while the app runs (it is never stored): compared when both are known.
    return limits.account !== null && account.label !== null && limits.account !== account.label;
  }

  #changed(): void {
    if (this.#stopped) return;
    this.#onChange(this.snapshot());
    this.#arm();
  }

  /** One timer, at the next reset of any window: the window leaves, the state follows. */
  #arm(): void {
    if (this.#stopped) return;
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
    const now = this.#now();
    let next: number | null = null;
    for (const limits of this.#latest.values()) {
      for (const window of limits.windows) {
        if (window.resetsAt !== null && window.resetsAt > now) {
          next = next === null ? window.resetsAt : Math.min(next, window.resetsAt);
        }
      }
    }
    if (next === null) return;
    const due = next;
    const wait = Math.min(due - now + 50, LONGEST_WAIT_MS);
    this.#timer = setTimeout(() => {
      this.#timer = null;
      if (this.#stopped) return;
      if (this.#now() >= due) this.#onChange(this.snapshot());
      this.#arm();
    }, wait);
    this.#timer.unref?.();
  }
}

/**
 * The state the windows say: at the limit when one is full, close to it from
 * the warning share, else fine. Nothing known yet is `unknown`.
 */
export function stateOf(
  windows: readonly LimitWindow[],
  updatedAt: number | null,
  warnAt: number,
): ProviderLimits['state'] {
  if (updatedAt === null || windows.length === 0) return 'unknown';
  if (windows.some((window) => window.usedPercent >= 100)) return 'reached';
  if (windows.some((window) => window.usedPercent >= warnAt)) return 'warning';
  return 'ok';
}
