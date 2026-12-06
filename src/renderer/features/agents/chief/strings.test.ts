import { describe, expect, it } from 'vitest';
import { chiefStrings } from './strings';

describe('the count on the chief of staff', () => {
  // It counts the rows of the list it opens: things that wait (a question, an offer, a paused
  // routine), not agents. Words that read as agents ("2 need you") were checked against the
  // roster's group of agents under them, and disagreed whenever one agent had two things.
  it('names things, in both languages', () => {
    expect(chiefStrings.en.teamNeedsYou(1)).toBe('1 thing needs you');
    expect(chiefStrings.en.teamNeedsYou(3)).toBe('3 things need you');
    expect(chiefStrings.es.teamNeedsYou(1)).toBe('1 cosa pendiente');
    expect(chiefStrings.es.teamNeedsYou(3)).toBe('3 cosas pendientes');
  });

  it('fits the line of the tile in Spanish too', () => {
    // "2 cosas requieren atención" was cut at the tile's width ("2 cosas requieren atenc…"):
    // the tile's line holds about as many letters as "12 things need you".
    for (const count of [1, 2, 12]) {
      expect(chiefStrings.es.teamNeedsYou(count).length).toBeLessThanOrEqual(
        chiefStrings.en.teamNeedsYou(12).length + 2,
      );
    }
  });
});
