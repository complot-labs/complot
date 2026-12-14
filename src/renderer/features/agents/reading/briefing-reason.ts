import type { ReadingStrings } from './strings';

/**
 * Why a briefing was not written, from the host's own reasons (`src/host/agents/core.ts` writes
 * them in English), said in the screen's language. A failure is never left without a reason:
 * when the tool gave none, that is what is said.
 */
export function briefingReason(error: string | null, r: ReadingStrings): string {
  const said = (error ?? '').trim().replace(/[.:]\s*$/, '');
  if (said === '') return r.briefingNoReason;
  if (said === 'Complot stopped before the briefing was written') return r.briefingStopped;
  if (said === 'The turn ended interrupted') return r.briefingInterrupted;
  if (said === 'The turn ended failed') return r.briefingNoReason;
  return said;
}
