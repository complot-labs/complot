import type { ReadingStrings } from './strings';

/**
 * Why a briefing was not written, from the host's own reasons (`src/host/agents/core.ts` writes
 * them in English), said in the screen's language. `null` when the reason would only repeat
 * that it failed.
 */
export function briefingReason(error: string | null, r: ReadingStrings): string | null {
  const said = (error ?? '').trim().replace(/[.:]\s*$/, '');
  if (said === '') return null;
  if (said === 'Complot stopped before the briefing was written') return r.briefingStopped;
  if (said === 'The turn ended interrupted') return r.briefingInterrupted;
  if (said === 'The turn ended failed') return null;
  return said;
}
