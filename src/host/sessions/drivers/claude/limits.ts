import type { LimitWindow, ProviderLimits } from '../../../../shared/sessions';

/** The part of a `rate_limit_event` the driver reads. */
export interface RateLimitInfo {
  readonly status?: 'allowed' | 'allowed_warning' | 'rejected';
  readonly resetsAt?: number;
  readonly rateLimitType?: string;
  readonly utilization?: number;
  /** Every window the tool tracks, by its id; sent by recent versions. */
  readonly unifiedWindows?: Readonly<
    Record<
      string,
      { readonly utilization?: number; readonly resetsAt?: number; readonly status?: string }
    >
  >;
}

function stateOf(status: string | undefined): WindowState {
  return status === 'rejected' ? 'reached' : status === 'allowed_warning' ? 'warning' : 'ok';
}

type WindowState = 'ok' | 'warning' | 'reached';

const ORDER: Record<WindowState, number> = { ok: 0, warning: 1, reached: 2 };

/** Seconds or milliseconds since the epoch, to milliseconds. */
export function epochMs(value: number | undefined): number | null {
  if (value === undefined || !Number.isFinite(value) || value <= 0) return null;
  return value < 1e12 ? Math.round(value * 1000) : Math.round(value);
}

/**
 * Plan usage as Claude Code reports it, one window per event, kept across
 * sessions so each snapshot is complete. A window appears only once the
 * tool reported how much of it is used.
 */
export class ClaudeLimits {
  readonly #windows = new Map<string, { window: LimitWindow; state: WindowState }>();
  #lastState: WindowState = 'ok';
  #updatedAt: number | null = null;

  update(info: RateLimitInfo, now = Date.now()): ProviderLimits {
    const state = stateOf(info.status);
    this.#lastState = state;
    this.#updatedAt = now;
    const windows =
      typeof info.unifiedWindows === 'object' && info.unifiedWindows !== null
        ? Object.entries(info.unifiedWindows)
        : [];
    if (windows.length > 0) {
      for (const [id, window] of windows) {
        this.#setWindow(id, window?.utilization, window?.resetsAt, stateOf(window?.status));
      }
    } else if (info.rateLimitType !== undefined) {
      this.#setWindow(info.rateLimitType, info.utilization, info.resetsAt, state);
    }
    return this.snapshot();
  }

  /** A window shows only once the tool reported how much of it is used. It sends ids, not names. */
  #setWindow(id: string, utilization: unknown, resetsAt: unknown, state: WindowState): void {
    if (typeof utilization !== 'number' || !Number.isFinite(utilization)) return;
    const percent = utilization <= 1 ? utilization * 100 : utilization;
    this.#windows.set(id, {
      window: {
        id,
        label: '',
        usedPercent: Math.max(0, Math.min(100, Math.round(percent * 10) / 10)),
        resetsAt: epochMs(typeof resetsAt === 'number' ? resetsAt : undefined),
      },
      state,
    });
  }

  snapshot(): ProviderLimits {
    let worst: WindowState = this.#lastState;
    for (const { state } of this.#windows.values()) {
      if (ORDER[state] > ORDER[worst]) worst = state;
    }
    return {
      providerId: 'claude',
      account: null,
      state: this.#updatedAt === null ? 'unknown' : worst,
      windows: [...this.#windows.values()].map((entry) => entry.window),
      updatedAt: this.#updatedAt,
      unavailable: null,
    };
  }
}
