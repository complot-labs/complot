import type { ProviderLimits } from '../../../../shared/sessions';
import type { UsageSample } from './usage-model';

/**
 * What each usage window read over time, kept in memory while the app runs:
 * the only material a forecast is made from. Bounded per window.
 */
const MAX_SAMPLES = 240;
const samples = new Map<string, UsageSample[]>();

function keyOf(providerId: string, windowId: string): string {
  return `${providerId}/${windowId}`;
}

export function recordLimits(list: readonly ProviderLimits[]): void {
  for (const entry of list) {
    if (entry.updatedAt === null) continue;
    for (const window of entry.windows) {
      const key = keyOf(entry.providerId, window.id);
      // A new reset time is a new window: what was read before says nothing about it.
      const kept = (samples.get(key) ?? []).filter((sample) => sample.resetsAt === window.resetsAt);
      if (kept.at(-1)?.at === entry.updatedAt) continue;
      kept.push({
        at: entry.updatedAt,
        usedPercent: window.usedPercent,
        resetsAt: window.resetsAt,
      });
      samples.set(key, kept.slice(-MAX_SAMPLES));
    }
  }
}

export function samplesOf(providerId: string, windowId: string): readonly UsageSample[] {
  return samples.get(keyOf(providerId, windowId)) ?? [];
}

/** For development pages and tests. */
export function setSamples(
  providerId: string,
  windowId: string,
  list: readonly UsageSample[],
): void {
  samples.set(keyOf(providerId, windowId), [...list]);
}
