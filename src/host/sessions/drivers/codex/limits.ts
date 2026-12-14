/**
 * Plan usage as the tool reports it: a full read (`account/rateLimits/read`)
 * and sparse rolling updates (`account/rateLimits/updated`) that are merged
 * into the last full read. A missing value in an update never clears one
 * seen before.
 */

import type { LimitWindow, ProviderLimits } from '../../../../shared/sessions.ts';
import { planName } from '../../../../shared/wording.ts';
import type { RateLimitSnapshot, RateLimitsRead, RateLimitWindow } from './protocol.ts';

const WARNING_PERCENT = 80;
const MINUTES_PER_DAY = 1_440;

/**
 * Codex's own names for the plans it reports by id, read from the installed
 * tool (0.172.0 lists them next to its plan ids). Only the ids whose name is
 * certain are here; any other id is written as words (`prolite` → "Prolite").
 */
const PLAN_NAMES: Readonly<Record<string, string>> = {
  free: 'Free',
  go: 'Go',
  plus: 'Plus',
  business: 'Business',
  enterprise: 'Enterprise',
  edu: 'Edu',
  edu_plus: 'Edu Plus',
  edu_pro: 'Edu Pro',
  education: 'Education',
};

/** A plan id as Codex names the plan: `free` → "Free". */
export function planNameOf(planType: string): string {
  return planName(planType, PLAN_NAMES);
}

/**
 * The window's name from its length, as the tool presents it: `5h`, `Daily`,
 * `Weekly`. A month-long window is what Codex calls its "Monthly credit
 * limit" (shown as "… of … credits used"): what it counts are credits.
 */
export function windowLabel(minutes: number | null): string {
  if (minutes === null || !Number.isFinite(minutes) || minutes <= 0) return '';
  if (minutes < 60) return `${Math.round(minutes)}m`;
  if (minutes < MINUTES_PER_DAY) return `${Math.round(minutes / 60)}h`;
  const days = minutes / MINUTES_PER_DAY;
  if (Math.abs(days - 1) < 0.01) return 'Daily';
  if (Math.abs(days - 7) < 0.01) return 'Weekly';
  if (days >= 28 && days <= 31) return 'Monthly credits';
  if (days >= 365 && days <= 366) return 'Annual';
  return `${Math.round(days)}d`;
}

function mergeWindow(
  previous: RateLimitWindow | null,
  next: RateLimitWindow | null,
): RateLimitWindow | null {
  if (!next) return previous;
  return {
    usedPercent: next.usedPercent,
    windowDurationMins: next.windowDurationMins ?? previous?.windowDurationMins ?? null,
    resetsAt: next.resetsAt ?? previous?.resetsAt ?? null,
  };
}

function mergeSnapshot(previous: RateLimitSnapshot | undefined, next: RateLimitSnapshot) {
  if (!previous) return next;
  return {
    limitId: next.limitId ?? previous.limitId,
    limitName: next.limitName ?? previous.limitName,
    primary: mergeWindow(previous.primary, next.primary),
    secondary: mergeWindow(previous.secondary, next.secondary),
    planType: next.planType ?? previous.planType,
    rateLimitReachedType: next.rateLimitReachedType ?? null,
    spendControlReached: next.spendControlReached ?? previous.spendControlReached ?? null,
  } satisfies RateLimitSnapshot;
}

/** The driver's memory of the account's usage, shared by every session. */
export class LimitsStore {
  private main: RateLimitSnapshot | null = null;
  private readonly buckets = new Map<string, RateLimitSnapshot>();
  private allowed: boolean | null = null;
  private updatedAt: number | null = null;
  private fullRead = false;

  /** True once a full read was merged; sparse updates alone are not a full picture. */
  get hasFullRead(): boolean {
    return this.fullRead;
  }

  applyRead(read: RateLimitsRead, now = Date.now()): void {
    this.fullRead = true;
    this.allowed = read.ordinaryUsageAllowed ?? null;
    this.main = read.rateLimits;
    this.buckets.clear();
    for (const [id, snapshot] of Object.entries(read.rateLimitsByLimitId ?? {})) {
      if (snapshot) this.buckets.set(id, snapshot);
    }
    this.updatedAt = now;
  }

  applyUpdate(update: RateLimitSnapshot, now = Date.now()): void {
    const mainId = this.main?.limitId ?? null;
    if (update.limitId === null || update.limitId === mainId || this.main === null) {
      this.main = mergeSnapshot(this.main ?? undefined, update);
    }
    if (update.limitId !== null) {
      this.buckets.set(update.limitId, mergeSnapshot(this.buckets.get(update.limitId), update));
    }
    this.updatedAt = now;
  }

  /** When the window that is full resets, for a `limitReached` notice. */
  reachedResetAt(): number | null {
    const windows = this.toLimits(null).windows;
    const full = windows.filter((window) => window.usedPercent >= 100);
    const pool = full.length > 0 ? full : windows;
    const resets = pool.map((window) => window.resetsAt).filter((at): at is number => at !== null);
    return resets.length > 0 ? Math.max(...resets) : null;
  }

  toLimits(account: string | null): ProviderLimits {
    const windows: LimitWindow[] = [];
    const reached: boolean[] = [];
    const snapshots: [string, RateLimitSnapshot, boolean][] = [];
    if (this.main) snapshots.push([this.main.limitId ?? 'main', this.main, true]);
    for (const [id, snapshot] of this.buckets) {
      if (id !== (this.main?.limitId ?? null)) snapshots.push([id, snapshot, false]);
    }
    for (const [bucket, snapshot, isMain] of snapshots) {
      reached.push(snapshot.rateLimitReachedType !== null || snapshot.spendControlReached === true);
      for (const slot of ['primary', 'secondary'] as const) {
        const window = snapshot[slot];
        if (!window) continue;
        const duration = windowLabel(window.windowDurationMins);
        const name = isMain ? duration : [snapshot.limitName ?? bucket, duration].join(' ').trim();
        windows.push({
          id: isMain ? slot : `${bucket}.${slot}`,
          label: name,
          usedPercent: Math.max(0, Math.min(100, window.usedPercent)),
          resetsAt: window.resetsAt === null ? null : window.resetsAt * 1000,
          durationMs:
            window.windowDurationMins === null || !Number.isFinite(window.windowDurationMins)
              ? null
              : window.windowDurationMins * 60_000,
        });
      }
    }
    const anyReached =
      reached.some(Boolean) ||
      this.allowed === false ||
      windows.some((window) => window.usedPercent >= 100);
    const state: ProviderLimits['state'] =
      windows.length === 0 && !anyReached
        ? 'unknown'
        : anyReached
          ? 'reached'
          : windows.some((window) => window.usedPercent >= WARNING_PERCENT)
            ? 'warning'
            : 'ok';
    return {
      providerId: 'codex',
      account,
      state,
      windows,
      updatedAt: this.updatedAt,
      unavailable: null,
    };
  }
}
