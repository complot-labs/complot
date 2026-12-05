import type { Delegation } from '../../../../shared/agents';
import type { ChiefStrings } from './strings';

/**
 * Why a specialist did not take a task, in the app's own words. The engine
 * writes its reason as a sentence for the agent that assigned it; a person
 * reads the cause from here: out of quota (with when it comes back, in the
 * app's time), or paused. Any other cause has no words, and the state alone says it.
 */
export function refusalWords(
  delegation: Pick<Delegation, 'error' | 'resetsAt'>,
  name: string,
  s: ChiefStrings,
  when: (at: number) => string,
): string | null {
  if (delegation.resetsAt !== null) return s.refusedLimitUntil(name, when(delegation.resetsAt));
  const reason = delegation.error ?? '';
  if (reason.includes('plan limit')) return s.refusedLimit(name);
  if (reason.includes('paused')) return s.refusedPaused(name);
  return null;
}
