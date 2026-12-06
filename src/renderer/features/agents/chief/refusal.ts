import type { Delegation } from '../../../../shared/agents';
import type { ChiefStrings } from './strings';

/**
 * Why a task was not taken, in the app's own words, from the code the engine
 * keeps beside the sentence it wrote for the assigning agent: paused, out of
 * quota (with when it comes back, in the app's time), already busy enough,
 * the same task elsewhere, a chain or an hour too full, nobody of that name,
 * or itself. A task kept without a code has no words; the state alone says it.
 */
export function refusalWords(
  delegation: Pick<Delegation, 'reason' | 'resetsAt'>,
  name: string,
  s: ChiefStrings,
  when: (at: number) => string,
): string | null {
  switch (delegation.reason) {
    case 'paused':
      return s.refusedPaused(name);
    case 'limited':
      return delegation.resetsAt === null
        ? s.refusedLimit(name)
        : s.refusedLimitUntil(name, when(delegation.resetsAt));
    case 'capacity':
      return s.refusedCapacity(name);
    case 'duplicate':
      return s.refusedDuplicate;
    case 'chain':
      return s.refusedChain;
    case 'rate':
      return s.refusedRate;
    case 'unknownAgent':
      return s.refusedUnknown(name);
    case 'self':
      return s.refusedSelf;
    default:
      return null;
  }
}

/**
 * Why a task that was taken did not finish: stopped, taken off the queue,
 * the app closed, or the tool's own words when it failed (none when it gave none).
 */
export function failureWords(
  delegation: Pick<Delegation, 'reason' | 'toolError'>,
  s: ChiefStrings,
): string | null {
  switch (delegation.reason) {
    case 'stopped':
      return s.failedStopped;
    case 'cancelled':
      return s.failedCancelled;
    case 'appStopped':
      return s.failedAppStopped;
    default:
      return delegation.toolError;
  }
}
