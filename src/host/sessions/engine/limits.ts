import type { Logger } from '../../../node/log';
import type { ProviderId, ProviderLimits } from '../../../shared/sessions';
import type { SessionStrings } from '../strings';
import { errorText, type ProviderRegistry, withTimeout } from './providers';
import type { SessionStore } from './store';

const LIMITS_TIMEOUT_MS = 15_000;

/**
 * The last plan usage each tool reported, from session events and from the
 * driver's own `limits()`. Never invents a number: a tool that reports nothing
 * gets its reason instead.
 */
export class LimitsBook {
  readonly #store: SessionStore;
  readonly #providers: ProviderRegistry;
  readonly #strings: () => SessionStrings;
  readonly #log: Logger;
  readonly #onChange: (limits: readonly ProviderLimits[]) => void;
  readonly #now: () => number;
  readonly #latest = new Map<ProviderId, ProviderLimits>();
  #refreshing: Promise<void> | null = null;
  #refreshedAt = 0;
  #stopped = false;

  constructor(options: {
    store: SessionStore;
    providers: ProviderRegistry;
    strings: () => SessionStrings;
    log: Logger;
    onChange: (limits: readonly ProviderLimits[]) => void;
    now?: () => number;
  }) {
    this.#store = options.store;
    this.#providers = options.providers;
    this.#strings = options.strings;
    this.#log = options.log;
    this.#onChange = options.onChange;
    this.#now = options.now ?? Date.now;
    for (const limits of this.#store.allLimits()) this.#latest.set(limits.providerId, limits);
  }

  /** The engine stopped: nothing is read, stored or reported afterwards. */
  stop(): void {
    this.#stopped = true;
  }

  /** A snapshot a tool reported (complete for that tool: it replaces the last one). */
  record(limits: ProviderLimits): void {
    if (this.#stopped || !this.#providers.has(limits.providerId)) return;
    const stamped: ProviderLimits = { ...limits, updatedAt: limits.updatedAt ?? this.#now() };
    this.#latest.set(limits.providerId, stamped);
    try {
      this.#store.setLimits(stamped);
    } catch (error) {
      this.#log.warn('limits not saved', { provider: limits.providerId, error });
    }
    this.#onChange(this.snapshot());
  }

  /** One entry per registered provider, in registry order. */
  snapshot(): readonly ProviderLimits[] {
    const strings = this.#strings();
    return this.#providers.ids().map((id) => {
      const status = this.#providers.status(id);
      const reported = this.#latest.get(id);
      const reports = status?.capabilities.includes('limits') ?? false;
      if (!reports) {
        return {
          providerId: id,
          account: null,
          state: 'unknown',
          windows: [],
          updatedAt: null,
          unavailable: status?.missing.limits ?? strings.limitsNotReported,
        } satisfies ProviderLimits;
      }
      if (reported !== undefined) {
        return { ...reported, account: reported.account ?? status?.account?.label ?? null };
      }
      return {
        providerId: id,
        account: status?.account?.label ?? null,
        state: 'unknown',
        windows: [],
        updatedAt: null,
        unavailable: strings.limitsNotYet,
      } satisfies ProviderLimits;
    });
  }

  /** Asks every ready driver that can report outside a session. */
  refresh(): Promise<void> {
    if (this.#stopped) return Promise.resolve();
    if (this.#refreshing !== null) return this.#refreshing;
    this.#refreshing = (async () => {
      const ids = this.#providers
        .ids()
        // A tool that is updating is left alone (`ProviderRegistry.quiet`).
        .filter(
          (id) => this.#providers.status(id)?.state === 'ready' && !this.#providers.isQuiet(id),
        );
      let changed = false;
      await Promise.all(
        ids.map(async (id) => {
          const driver = this.#providers.driver(id);
          if (driver?.limits === undefined) return;
          try {
            const limits = await withTimeout(driver.limits(), LIMITS_TIMEOUT_MS);
            if (limits === null || this.#stopped) return;
            const stamped = {
              ...limits,
              providerId: id,
              updatedAt: limits.updatedAt ?? this.#now(),
            };
            this.#latest.set(id, stamped);
            this.#store.setLimits(stamped);
            changed = true;
          } catch (error) {
            if (this.#stopped) return;
            this.#log.warn('limits refresh failed', { provider: id, error: errorText(error) });
          }
        }),
      );
      this.#refreshedAt = this.#now();
      if (changed && !this.#stopped) this.#onChange(this.snapshot());
    })().finally(() => {
      this.#refreshing = null;
    });
    return this.#refreshing;
  }

  refreshIfOlder(maxAgeMs: number): void {
    if (this.#stopped) return;
    if (this.#refreshing !== null || this.#now() - this.#refreshedAt < maxAgeMs) return;
    void this.refresh();
  }
}
