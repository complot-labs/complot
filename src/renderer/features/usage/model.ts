/**
 * Which plan window speaks for a tool, and in which tone. Everything is read
 * from what the tool reported (`sessions.limits`): a window's name is read
 * from the tool's label or id and written in the app's words; a tool that
 * reports nothing has no indicator at all.
 */
import type { Item, LimitWindow, ProviderLimits } from '../../../shared/sessions';
import { planWindowName } from '../../../shared/wording';

export type UsageTone = 'neutral' | 'warn' | 'bad';

/** A tool's windows, when it reports any. */
export function reported(limits: ProviderLimits | undefined): limits is ProviderLimits {
  return limits !== undefined && limits.unavailable === null && limits.windows.length > 0;
}

/** The words a window's name is made of, in one language (the usage strings hold them). */
export interface WindowWords {
  readonly windowMinutes: (count: number) => string;
  readonly windowHours: (count: number) => string;
  readonly windowDays: (count: number) => string;
  readonly windowDaily: string;
  readonly windowWeekly: string;
  readonly windowMonthly: string;
  readonly windowAnnual: string;
  readonly windowFor: (window: string, scope: string) => string;
  readonly limitOf: (window: string) => string;
  readonly limitFor: (window: string, scope: string) => string;
  /** A window the tool counts in credits: "Monthly credits". */
  readonly creditsOf: (window: string) => string;
  /** The same inside a sentence: "Monthly credit limit". */
  readonly creditLimitOf: (window: string) => string;
}

function spanAndScope(window: LimitWindow, s: WindowWords): { span: string; scope: string | null } {
  const name = planWindowName(window);
  if (name.span === null) return { span: name.plain, scope: null };
  const span = name.span;
  switch (span.unit) {
    case 'minute':
      return { span: s.windowMinutes(span.count), scope: name.scope };
    case 'hour':
      return { span: s.windowHours(span.count), scope: name.scope };
    case 'day':
      return { span: s.windowDays(span.count), scope: name.scope };
    case 'daily':
      return { span: s.windowDaily, scope: name.scope };
    case 'weekly':
      return { span: s.windowWeekly, scope: name.scope };
    case 'monthly':
      return { span: s.windowMonthly, scope: name.scope };
    case 'annual':
      return { span: s.windowAnnual, scope: name.scope };
  }
}

/**
 * A window's name as a label: "5-hour", "Weekly", "Weekly · Opus". Read from
 * what the tool sent (`five_hour`, `5h`, `seven_day_opus`), never the id itself.
 */
export function windowName(window: LimitWindow, s: WindowWords): string {
  const { span, scope } = spanAndScope(window, s);
  const counted = planWindowName(window).measure === 'credits' ? s.creditsOf(span) : span;
  return scope === null ? counted : s.windowFor(counted, scope);
}

/** The same window inside a sentence: "5-hour limit", "Weekly limit for Opus". */
export function limitName(window: LimitWindow, s: WindowWords): string {
  const { span, scope } = spanAndScope(window, s);
  if (planWindowName(window).measure === 'credits') {
    return scope === null ? s.creditLimitOf(span) : s.limitFor(s.creditsOf(span), scope);
  }
  return scope === null ? s.limitOf(span) : s.limitFor(span, scope);
}

export interface Constrained {
  readonly providerId: string;
  readonly window: LimitWindow;
}

/** The fullest window of these tools; `null` when none reports one. */
export function mostConstrained(list: readonly ProviderLimits[]): Constrained | null {
  let best: Constrained | null = null;
  for (const limits of list) {
    if (!reported(limits)) continue;
    for (const window of limits.windows) {
      if (best === null || window.usedPercent > best.window.usedPercent) {
        best = { providerId: limits.providerId, window };
      }
    }
  }
  return best;
}

/** A figure this fresh is what the meters already say: its age is not written. */
export const STALE_MS = 5 * 60_000;

export interface Staleness {
  /** How long ago the tool gave the figure. */
  readonly ageMs: number;
  /** Why the last ask did not bring a new one; `null` when it was simply not asked yet. */
  readonly error: string | null;
}

/**
 * How old a tool's figure is, when that is worth saying: old enough to doubt,
 * or not read again because the last ask failed. `null` for a fresh figure.
 */
export function staleness(entry: ProviderLimits, now: number): Staleness | null {
  if (entry.updatedAt === null || entry.windows.length === 0) return null;
  const ageMs = Math.max(0, now - entry.updatedAt);
  const error = entry.error ?? null;
  if (error === null && ageMs < STALE_MS) return null;
  return { ageMs, error };
}

/**
 * A tool that reports usage but has no figure to show now: not read yet, its
 * reset passed, or another account signed in. `failed` when the last ask failed.
 */
export function awaiting(
  entry: ProviderLimits | undefined,
): { readonly failed: string | null } | null {
  if (entry === undefined || entry.unavailable !== null || entry.windows.length > 0) return null;
  return { failed: entry.error ?? null };
}

/** Neutral below the warning share, the warning color from it, failure at the limit. */
export function toneOf(percent: number, warnAt: number): UsageTone {
  if (percent >= 100) return 'bad';
  if (percent >= warnAt) return 'warn';
  return 'neutral';
}

/** The share drawn on a ring or a bar, kept inside 0 – 100. */
export function clampPercent(value: number): number {
  return Math.min(100, Math.max(0, Number.isFinite(value) ? value : 0));
}

/** For the composer: a window past the warning share, the fullest first. */
export function warningWindow(
  limits: ProviderLimits | undefined,
  warnAt: number,
): LimitWindow | null {
  if (!reported(limits)) return null;
  const sorted = [...limits.windows].sort((a, b) => b.usedPercent - a.usedPercent);
  const first = sorted[0];
  return first !== undefined && first.usedPercent >= warnAt ? first : null;
}

/**
 * The moment a notice of the thread's last turn writes ("· resets 3:00 pm"):
 * the latest such notice after the person's last message, or `null`. The
 * turn may go on after its notice (the tool's last words); once the person
 * writes again, the notice belongs to an older turn.
 */
export function resetSaid(items: readonly Item[]): number | null {
  for (let at = items.length - 1; at >= 0; at--) {
    const item = items[at];
    if (item === undefined || item.kind === 'user') return null;
    if (item.kind === 'notice' && item.notice.resetsAt !== null) return item.notice.resetsAt;
  }
  return null;
}

const MINUTE = 60_000;

/**
 * When the warning line says the window resets: never once it is past, and
 * not beside a notice that already writes that moment (`said`, to the
 * minute, which is all a clock time shows). A moment is written once.
 */
export function resetToWrite(window: LimitWindow, said: number | null, now: number): number | null {
  const reset = window.resetsAt;
  if (reset === null || reset <= now) return null;
  if (said !== null && Math.floor(said / MINUTE) === Math.floor(reset / MINUTE)) return null;
  return reset;
}
