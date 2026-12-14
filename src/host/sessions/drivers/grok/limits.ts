/**
 * Plan usage as Grok reports it over its own agent protocol: the answer to
 * its `_x.ai/billing` request, the figure behind its own `/usage`. Grok counts
 * the plan in credits over one period at a time (a week on the plans seen),
 * and says how much of the period's credits are used.
 */

import type { LimitWindow, ProviderLimits } from '../../../../shared/sessions.ts';

/** Grok's own request for its billing figure. */
export const BILLING_METHOD = '_x.ai/billing';

/** What Grok calls the length of a period, to the span a window is named by. */
const PERIODS: Readonly<Record<string, string>> = {
  USAGE_PERIOD_TYPE_DAILY: 'daily',
  USAGE_PERIOD_TYPE_WEEKLY: 'weekly',
  USAGE_PERIOD_TYPE_MONTHLY: 'monthly',
  USAGE_PERIOD_TYPE_YEARLY: 'annual',
  USAGE_PERIOD_TYPE_ANNUAL: 'annual',
};

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function isoMs(value: unknown): number | null {
  const at = typeof value === 'string' ? Date.parse(value) : Number.NaN;
  return Number.isFinite(at) ? at : null;
}

/**
 * The windows Grok's billing answer holds; `null` when the answer carries no
 * share of a period (a plan billed some other way): nothing is made up then.
 */
export function grokWindows(answer: unknown): LimitWindow[] | null {
  const config = record(record(answer)?.config);
  const percent = config?.creditUsagePercent;
  if (config === null || typeof percent !== 'number' || !Number.isFinite(percent)) return null;
  const period = record(config.currentPeriod);
  const start = isoMs(period?.start) ?? isoMs(config.billingPeriodStart);
  const end = isoMs(period?.end) ?? isoMs(config.billingPeriodEnd);
  const type = typeof period?.type === 'string' ? period.type : '';
  const span = PERIODS[type] ?? '';
  const duration = start !== null && end !== null && end > start ? end - start : null;
  return [
    {
      id: span === '' ? 'credits' : span,
      // Grok counts credits: "Weekly credits", as its period is named.
      label: span === '' ? 'credits' : `${span} credits`,
      usedPercent: Math.max(0, Math.min(100, Math.round(percent * 10) / 10)),
      resetsAt: end,
      ...(duration === null ? {} : { durationMs: duration }),
    },
  ];
}

/** Grok's figure as the app keeps it; the plan comes from the tool's own probe. */
export function grokLimits(answer: unknown, unavailable: string, now: number): ProviderLimits {
  const windows = grokWindows(answer);
  return {
    providerId: 'grok',
    account: null,
    state:
      windows === null ? 'unknown' : windows.some((w) => w.usedPercent >= 100) ? 'reached' : 'ok',
    windows: windows ?? [],
    updatedAt: now,
    unavailable: windows === null ? unavailable : null,
  };
}
