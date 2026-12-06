import { describe, expect, it } from 'vitest';
import { FIND_CAP, findCount, findDecorations, opaqueHex } from './find';

describe("the terminal find's count", () => {
  it('is the match the keys are on and how many there are, as the files viewer says it', () => {
    expect(findCount({ resultIndex: 0, resultCount: 30 })).toEqual({ active: 1, total: 30 });
    expect(findCount({ resultIndex: 29, resultCount: 30 })).toEqual({ active: 30, total: 30 });
  });

  it('is nothing when nothing matched: the row says "No matches" from the search itself', () => {
    expect(findCount({ resultIndex: -1, resultCount: 0 })).toBeNull();
  });

  it('stops at the cap and says there are more', () => {
    // The library counts one past the cap, so "more" is told apart from exactly the cap.
    expect(findCount({ resultIndex: 4, resultCount: FIND_CAP + 1 })).toEqual({
      active: 5,
      total: FIND_CAP,
      more: true,
    });
    expect(findCount({ resultIndex: 4, resultCount: FIND_CAP })).toEqual({
      active: 5,
      total: FIND_CAP,
    });
  });

  it('has no position when no match is selected or the selected one is past the cap', () => {
    // A click in the terminal drops the selection; a step past the counted ones is uncounted.
    expect(findCount({ resultIndex: -1, resultCount: 12 })).toEqual({ active: null, total: 12 });
    expect(findCount({ resultIndex: FIND_CAP, resultCount: FIND_CAP + 1 })).toEqual({
      active: null,
      total: FIND_CAP,
      more: true,
    });
  });
});

describe('the colors of the matches', () => {
  it('are opaque hex colors, the only kind the library draws', () => {
    expect(opaqueHex('rgba(245, 165, 36, 1)')).toBe('#f5a524');
    expect(opaqueHex('rgba(0, 0, 0, 0.5)')).toBe('#000000');
    expect(opaqueHex('rgb(9, 10, 255)')).toBe('#090aff');
    expect(opaqueHex('not a color')).toBeNull();
  });

  it('mark every match and outline the one the keys are on', () => {
    const colors = { match: '#3d3320', active: '#8a6420', border: '#f5a524' };
    expect(findDecorations(colors)).toEqual({
      matchBackground: '#3d3320',
      matchOverviewRuler: '#f5a524',
      activeMatchBackground: '#8a6420',
      activeMatchBorder: '#f5a524',
      activeMatchColorOverviewRuler: '#f5a524',
    });
  });
});
