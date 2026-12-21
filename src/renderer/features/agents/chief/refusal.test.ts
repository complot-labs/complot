import { describe, expect, it } from 'vitest';
import { DELEGATION_REASONS, type DelegationReason } from '../../../../shared/agents';
import { failureWords, refusalWords } from './refusal';
import { chiefStrings } from './strings';

const en = chiefStrings.en;
const es = chiefStrings.es;
const when = (): string => 'tomorrow at 9:00 am';
const refused = (reason: DelegationReason | null, resetsAt: number | null = null) => ({
  reason,
  resetsAt,
});

describe('why a task was not taken, in the app’s words', () => {
  it('says the plan limit with when it comes back, from the code and the time', () => {
    const words = refusalWords(refused('limited', 1_796_576_400_000), 'Scout', en, when);
    expect(words).toBe('Scout reached its plan limit ·\u00a0resets tomorrow at 9:00 am');
    expect(words).not.toContain('2026-12-06T');
  });

  it('says the plan limit alone when nobody knows when it resets', () => {
    expect(refusalWords(refused('limited'), 'Scout', es, when)).toBe(
      'Scout alcanzó el límite de su plan',
    );
  });

  it('says the reason once on the task’s card, without the name its head carries', () => {
    expect(refusalWords(refused('paused'), 'Scout', en, when, false)).toBe('Paused');
    expect(refusalWords(refused('paused'), 'Scout', es, when, false)).toBe('En pausa');
    expect(refusalWords(refused('capacity'), 'Scout', en, when, false)).toBe(
      'Already has as many tasks as it takes at once',
    );
    expect(refusalWords(refused('limited'), 'Scout', en, when, false)).toBe('At its plan limit');
  });

  it('says a paused agent is paused', () => {
    expect(refusalWords(refused('paused'), 'Scout', en, when)).toBe('Scout is paused');
    expect(refusalWords(refused('paused'), 'Scout', es, when)).toBe('Scout está en pausa');
  });

  it('has words for every code a refusal can carry, in both languages', () => {
    const refusals: readonly DelegationReason[] = [
      'paused',
      'limited',
      'capacity',
      'duplicate',
      'chain',
      'rate',
      'unknownAgent',
      'self',
    ];
    for (const reason of refusals) {
      for (const s of [en, es]) {
        const words = refusalWords(refused(reason), 'Scout', s, when);
        expect(words, reason).not.toBeNull();
        expect(words, reason).not.toMatch(/[a-z][A-Z]|_|\.$/);
      }
    }
    expect(refusalWords(refused('unknownAgent'), 'Nobody', en, when)).toBe(
      'There is no agent called Nobody',
    );
    expect(refusalWords(refused('capacity'), 'Scout', es, when)).toBe(
      'Scout ya tiene todos los encargos que admite a la vez',
    );
  });

  it('has no words for a task kept without a code, and shows none', () => {
    expect(refusalWords(refused(null), 'Scout', en, when)).toBeNull();
  });
});

describe('why a task did not finish', () => {
  it('says how it ended, or the tool’s own words when it failed', () => {
    const ended = (reason: DelegationReason, toolError: string | null = null) => ({
      reason,
      toolError,
    });
    expect(failureWords(ended('stopped'), en)).toBe('Stopped before it finished');
    expect(failureWords(ended('cancelled'), es)).toBe('Retirado de la cola antes de empezar');
    expect(failureWords(ended('appStopped'), en)).toBe('Complot closed before the answer came');
    expect(failureWords(ended('notStarted'), en)).toBe(
      'Did not start: the turn before it did not finish',
    );
    expect(failureWords(ended('failed', 'Network down'), en)).toBe('Network down');
    expect(failureWords(ended('failed'), en)).toBeNull();
    expect(DELEGATION_REASONS).toContain('appStopped');
  });
});
