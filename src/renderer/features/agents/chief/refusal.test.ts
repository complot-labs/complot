import { describe, expect, it } from 'vitest';
import { refusalWords } from './refusal';
import { chiefStrings } from './strings';

const en = chiefStrings.en;
const es = chiefStrings.es;
const when = (): string => 'tomorrow at 9:00 AM';

describe('why a task was not taken, in the app’s words', () => {
  it('says the plan limit with when it comes back, never the stored sentence or its timestamp', () => {
    const stored = 'Scout is at its plan limit until 2026-12-06T17:00:00.000Z.';
    const words = refusalWords({ error: stored, resetsAt: 1_796_576_400_000 }, 'Scout', en, when);
    expect(words).toBe('Scout reached its plan limit · resets tomorrow at 9:00 AM');
    expect(words).not.toContain('2026-12-06T');
  });

  it('says the plan limit alone when nobody knows when it resets', () => {
    expect(
      refusalWords({ error: 'Scout is at its plan limit.', resetsAt: null }, 'Scout', es, when),
    ).toBe('Scout alcanzó el límite de su plan');
  });

  it('says a paused agent is paused', () => {
    expect(refusalWords({ error: 'Scout is paused.', resetsAt: null }, 'Scout', en, when)).toBe(
      'Scout is paused',
    );
    expect(refusalWords({ error: 'Scout is paused.', resetsAt: null }, 'Scout', es, when)).toBe(
      'Scout está en pausa',
    );
  });

  it('has no words for a cause it does not know, and shows none', () => {
    expect(
      refusalWords({ error: 'Something else.', resetsAt: null }, 'Scout', en, when),
    ).toBeNull();
    expect(refusalWords({ error: null, resetsAt: null }, 'Scout', en, when)).toBeNull();
  });
});
