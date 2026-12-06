import { describe, expect, it } from 'vitest';
import { dockStrings } from '../strings';
import { findCountWords } from './find-count';

const en = dockStrings.en;
const es = dockStrings.es;

describe('the count of the find row, in every tab', () => {
  it('says which match the keys are on and how many there are, with the cap', () => {
    expect(findCountWords({ active: 3, total: 30 }, false, en)).toBe('3 of 30');
    expect(findCountWords({ active: 1, total: 1000, more: true }, false, en)).toBe('1 of 1000+');
    expect(findCountWords({ active: 3, total: 30 }, false, es)).toBe('3 de 30');
  });

  it('says how many there are when no match is selected, or the selected one is past the cap', () => {
    expect(findCountWords({ active: null, total: 12 }, false, en)).toBe('12 matches');
    expect(findCountWords({ active: null, total: 1 }, false, en)).toBe('1 match');
    expect(findCountWords({ active: null, total: 1000, more: true }, false, en)).toBe(
      '1000+ matches',
    );
    expect(findCountWords({ active: null, total: 12 }, false, es)).toBe('12 coincidencias');
    expect(findCountWords({ active: null, total: 1 }, false, es)).toBe('1 coincidencia');
  });

  it('says nothing matched, and nothing at all when the tab cannot count', () => {
    expect(findCountWords(null, true, en)).toBe('No matches');
    expect(findCountWords({ active: null, total: 0 }, true, es)).toBe('Sin coincidencias');
    expect(findCountWords(null, false, en)).toBeNull();
  });
});
