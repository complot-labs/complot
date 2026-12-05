/**
 * Which plan window speaks for a tool, and in which tone. Everything is read
 * from what the tool reported (`sessions.limits`): a window's name is the
 * tool's own, or its id when the tool sends no name; a tool that reports
 * nothing has no indicator at all.
 */
import type { LimitWindow, ProviderLimits } from '../../../shared/sessions';

export type UsageTone = 'neutral' | 'warn' | 'bad';

/** A tool's windows, when it reports any. */
export function reported(limits: ProviderLimits | undefined): limits is ProviderLimits {
  return limits !== undefined && limits.unavailable === null && limits.windows.length > 0;
}

/** A window's name: the tool's own, or its id when the tool sends no name. */
export function windowName(window: LimitWindow): string {
  return window.label.trim() !== '' ? window.label : window.id.replaceAll('_', ' ');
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
