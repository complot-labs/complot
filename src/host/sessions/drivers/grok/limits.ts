/**
 * Plan usage as Grok reports it over its own agent protocol: the answer to
 * its `_x.ai/billing` request, the figure behind its own `/usage`. Grok counts
 * the plan in credits over one period at a time (a week on the plans seen),
 * and says how much of the period's credits are used.
 *
 * Checked on Grok 1.0.112 (2026-12-14): its usage screen titles the figure
 * "Usage" and names the row by the period, "Weekly limit" or "Monthly limit";
 * its `grok usage` command refuses to show the plan's usage on this computer
 * ("Run /usage inside grok instead"), so the billing request is the one way.
 * Its answer leaves a field out when the value is zero: at the start of a
 * week nobody has used yet, `creditUsagePercent` is absent while the period
 * is there (recorded in `fixtures/billing-new-week.jsonl`).
 */

import type { LimitWindow, ProviderLimits } from '../../../../shared/sessions.ts';

/** Grok's own request for its billing figure. */
export const BILLING_METHOD = '_x.ai/billing';

/**
 * Grok 2's request for the same figure. On 2.0.21 (run signed out in a scratch home, 2026-12-15)
 * `_x.ai/billing` answers "unknown ACP extension method", and `_x.ai/account/usage`, a method
 * 1.0.112's program does not hold, asks for a sign-in ("Authentication required"). Its answer to a
 * signed-in account was not seen: it is read as the billing answer is, and an answer this reader
 * does not know says only that no figure came.
 */
export const ACCOUNT_USAGE_METHOD = '_x.ai/account/usage';

/** The usage requests to try, the one of this version first. */
export function usageMethods(version: string | null): readonly string[] {
  const major = Number.parseInt(version ?? '', 10);
  return major >= 2
    ? [ACCOUNT_USAGE_METHOD, BILLING_METHOD]
    : [BILLING_METHOD, ACCOUNT_USAGE_METHOD];
}

/**
 * The plan a usage answer names, as Grok writes it (`subscription_tier`, beside the figure), or
 * null. On 1.0.112 this answer carries it when the settings Grok announces after starting do not
 * (none came within 14 s of a start without a session, 2026-12-15).
 */
export function grokPlan(answer: unknown): string | null {
  const tier = record(answer)?.subscription_tier;
  return typeof tier === 'string' && tier.trim() !== '' ? tier : null;
}

/** Grok's period types, to the name its usage screen gives the row. */
const PERIODS: Readonly<Record<string, { id: string; label: string }>> = {
  USAGE_PERIOD_TYPE_DAILY: { id: 'daily', label: 'Daily limit' },
  USAGE_PERIOD_TYPE_WEEKLY: { id: 'weekly', label: 'Weekly limit' },
  USAGE_PERIOD_TYPE_MONTHLY: { id: 'monthly', label: 'Monthly limit' },
  USAGE_PERIOD_TYPE_YEARLY: { id: 'annual', label: 'Annual limit' },
  USAGE_PERIOD_TYPE_ANNUAL: { id: 'annual', label: 'Annual limit' },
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
 * period to count in (a plan billed some other way): nothing is made up then.
 * A period it names with no share is a period nothing was used in yet: 0 %.
 */
export function grokWindows(answer: unknown): LimitWindow[] | null {
  const config = record(record(answer)?.config);
  if (config === null) return null;
  const given = config.creditUsagePercent;
  const period = record(config.currentPeriod);
  const named = PERIODS[typeof period?.type === 'string' ? period.type : ''];
  let percent: number;
  if (typeof given === 'number' && Number.isFinite(given)) percent = given;
  // Left out beside a period it names: the zero Grok's answer does not write.
  else if (given === undefined && named !== undefined) percent = 0;
  else return null;
  const start = isoMs(period?.start) ?? isoMs(config.billingPeriodStart);
  const end = isoMs(period?.end) ?? isoMs(config.billingPeriodEnd);
  const duration = start !== null && end !== null && end > start ? end - start : null;
  return [
    {
      id: named?.id ?? 'credits',
      // Grok's own row name; a period it gives no name is counted in credits, as it says.
      label: named?.label ?? 'credits',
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
