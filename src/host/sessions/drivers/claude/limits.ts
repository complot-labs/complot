import type { LimitWindow, ProviderLimits } from '../../../../shared/sessions';

/** The part of a `rate_limit_event` the driver reads. Its shares are fractions (0.14 is 14 %). */
export interface RateLimitInfo {
  readonly status?: 'allowed' | 'allowed_warning' | 'rejected';
  readonly resetsAt?: number;
  readonly rateLimitType?: string;
  readonly utilization?: number;
  /** Every window the tool tracks, by its id; sent by some versions. */
  readonly unifiedWindows?: Readonly<
    Record<
      string,
      { readonly utilization?: number; readonly resetsAt?: number; readonly status?: string }
    >
  >;
}

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

/** The windows the tool names in its usage report, by the id it gives each one. Shares are percents. */
const NAMED: readonly {
  readonly id: string;
  readonly label: string;
  readonly durationMs: number;
}[] = [
  { id: 'five_hour', label: '', durationMs: 5 * HOUR },
  { id: 'seven_day', label: '', durationMs: 7 * DAY },
  { id: 'seven_day_opus', label: '', durationMs: 7 * DAY },
  { id: 'seven_day_sonnet', label: '', durationMs: 7 * DAY },
];

/** The span a row of the report's `limits` list is counted over, by its group. */
const GROUPS: Readonly<Record<string, { readonly id: string; readonly durationMs: number }>> = {
  session: { id: 'five_hour', durationMs: 5 * HOUR },
  five_hour: { id: 'five_hour', durationMs: 5 * HOUR },
  weekly: { id: 'seven_day', durationMs: 7 * DAY },
  seven_day: { id: 'seven_day', durationMs: 7 * DAY },
};

/** Seconds or milliseconds since the epoch, to milliseconds. */
export function epochMs(value: number | undefined): number | null {
  if (value === undefined || !Number.isFinite(value) || value <= 0) return null;
  return value < 1e12 ? Math.round(value * 1000) : Math.round(value);
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function finite(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

/** An ISO time the report writes, to milliseconds. */
const MINUTE = 60_000;

/**
 * A report's reset, to the nearest minute. Claude Code 2.1.346 gives a moment just
 * before the minute its window turns at (14:59:59.52, .68, .74 in three reads of one
 * week) and writes that week as resetting at the hour itself ("12pm" in Asunción).
 */
function isoMs(value: unknown): number | null {
  const at = typeof value === 'string' ? Date.parse(value) : Number.NaN;
  return Number.isFinite(at) ? Math.round(at / MINUTE) * MINUTE : null;
}

function share(percent: number): number {
  return Math.max(0, Math.min(100, Math.round(percent * 10) / 10));
}

function slug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

/** What the tool's usage report says, ready to keep. */
export type UsageReading =
  | {
      readonly kind: 'windows';
      readonly windows: readonly LimitWindow[];
      readonly reached: boolean;
    }
  | { readonly kind: 'none' };

/**
 * Reads the report behind Claude Code's own `/usage` (its `get_usage`
 * answer): the rows its `/usage` screen draws (`rate_limits.limits`), each
 * window under the span the tool counts it over and, for a window kept for
 * one model, that model's name as the tool writes it. Older reports without
 * the rows give the same windows through their named fields. A report that
 * says the account has no plan limits gives `none`.
 */
export function readUsage(report: unknown): UsageReading | null {
  const root = record(report);
  if (root === null) return null;
  if (root.rate_limits_available === false) return { kind: 'none' };
  const limits = record(root.rate_limits);
  if (limits === null) return null;
  const windows: LimitWindow[] = [];
  const seen = new Set<string>();
  const add = (window: LimitWindow) => {
    if (seen.has(window.id)) return;
    seen.add(window.id);
    windows.push(window);
  };
  const rows = Array.isArray(limits.limits) ? limits.limits : [];
  for (const raw of rows) {
    const row = record(raw);
    // The whole percent is what the tool itself writes ("22% used" for 21.2): the figure shown.
    const percent = finite(row?.percent) ?? finite(row?.percent_precise);
    if (row === null || percent === null) continue;
    const group = text(row.group)?.toLowerCase() ?? '';
    const span = GROUPS[group];
    const scope = record(row.scope);
    const model = text(record(scope?.model)?.display_name);
    const surface = text(record(scope?.surface)?.display_name) ?? text(scope?.surface);
    const scopeName = model ?? surface;
    const kind = text(row.kind) ?? group;
    const base = span?.id ?? kind;
    const spanWord = span === undefined ? '' : span.id === 'five_hour' ? '5h' : 'Weekly';
    add({
      id: scopeName === null ? base : `${base}_${slug(scopeName)}`,
      label: scopeName === null ? '' : [spanWord, scopeName].join(' ').trim(),
      usedPercent: share(percent),
      resetsAt: isoMs(row.resets_at),
      ...(span === undefined ? {} : { durationMs: span.durationMs }),
    });
  }
  if (windows.length === 0) {
    for (const named of NAMED) {
      const window = record(limits[named.id]);
      const percent = finite(window?.utilization) ?? finite(window?.utilization_precise);
      if (window === null || percent === null) continue;
      add({
        id: named.id,
        label: named.label,
        usedPercent: share(percent),
        resetsAt: isoMs(window.resets_at),
        durationMs: named.durationMs,
      });
    }
    const scoped = Array.isArray(limits.model_scoped) ? limits.model_scoped : [];
    for (const raw of scoped) {
      const window = record(raw);
      const name = text(window?.display_name);
      const percent = finite(window?.utilization) ?? finite(window?.utilization_precise);
      if (window === null || name === null || percent === null) continue;
      add({
        id: `seven_day_${slug(name)}`,
        label: `Weekly ${name}`,
        usedPercent: share(percent),
        resetsAt: isoMs(window.resets_at),
        durationMs: 7 * DAY,
      });
    }
  }
  const reached = rows.some((raw) => {
    const severity = text(record(raw)?.severity)?.toLowerCase();
    return severity === 'blocked' || severity === 'exceeded' || severity === 'reached';
  });
  return { kind: 'windows', windows, reached };
}

/**
 * Plan usage as Claude Code reports it, shared by every session of the
 * driver. The report behind its own `/usage` is the figure; an event the tool
 * emits while it works updates the windows it names and says, first, when a
 * limit is reached.
 */
export class ClaudeLimits {
  #windows: LimitWindow[] = [];
  #reached = false;
  #updatedAt: number | null = null;
  #none = false;

  /** The tool's usage report: a complete figure, replacing the last one. */
  fromReport(reading: UsageReading, now = Date.now()): ProviderLimits {
    this.#updatedAt = now;
    if (reading.kind === 'none') {
      this.#none = true;
      this.#windows = [];
      this.#reached = false;
      return this.snapshot();
    }
    this.#none = false;
    this.#windows = [...reading.windows];
    this.#reached = reading.reached || reading.windows.some((window) => window.usedPercent >= 100);
    return this.snapshot();
  }

  /** An event from a turn: the windows it names move, a refusal marks the limit reached. */
  update(info: RateLimitInfo, now = Date.now()): ProviderLimits {
    this.#updatedAt = now;
    this.#none = false;
    const rejected = info.status === 'rejected';
    const named =
      typeof info.unifiedWindows === 'object' && info.unifiedWindows !== null
        ? Object.entries(info.unifiedWindows)
        : [];
    if (named.length > 0) {
      for (const [id, window] of named) {
        this.#move(id, window?.utilization, window?.resetsAt, window?.status === 'rejected');
      }
    } else if (info.rateLimitType !== undefined) {
      this.#move(info.rateLimitType, info.utilization, info.resetsAt, rejected);
    }
    if (rejected) this.#reached = true;
    else if (!this.#windows.some((window) => window.usedPercent >= 100)) this.#reached = false;
    return this.snapshot();
  }

  #move(id: string, utilization: unknown, resetsAt: unknown, full: boolean): void {
    const fraction = finite(utilization);
    const reset = epochMs(finite(resetsAt) ?? undefined);
    const known = this.#windows.findIndex((window) => window.id === id);
    const before = known === -1 ? undefined : this.#windows[known];
    if (fraction === null && !full && before === undefined) return;
    const percent = full
      ? 100
      : fraction === null
        ? (before?.usedPercent ?? 0)
        : share(fraction * 100);
    const duration = GROUPS[id]?.durationMs ?? before?.durationMs;
    const window: LimitWindow = {
      id,
      label: before?.label ?? '',
      usedPercent: percent,
      resetsAt: reset ?? before?.resetsAt ?? null,
      ...(duration === undefined ? {} : { durationMs: duration }),
    };
    if (known === -1) this.#windows.push(window);
    else this.#windows[known] = window;
  }

  snapshot(): ProviderLimits {
    const windows = [...this.#windows];
    return {
      providerId: 'claude',
      account: null,
      state:
        this.#updatedAt === null || windows.length === 0
          ? 'unknown'
          : this.#reached
            ? 'reached'
            : 'ok',
      windows,
      updatedAt: this.#updatedAt,
      unavailable: null,
    };
  }

  /** The account has no plan limits, as the tool's report says. */
  get none(): boolean {
    return this.#none;
  }
}
