import { describe, expect, it } from 'vitest';
import { cellOf, gridIn } from './measure';

describe('the size a terminal will have', () => {
  it('measures a cell in whole pixels of the screen, as it is drawn', () => {
    // A 7.8 px character at 100 %: seven whole pixels; at 125 %, nine of the screen's.
    expect(cellOf({ width: 7.8, height: 17 }, 18.01 / 17, 1)).toEqual({ width: 7, height: 18 });
    expect(cellOf({ width: 7.8, height: 17 }, 18.01 / 17, 1.25).width).toBeCloseTo(9 / 1.25);
  });

  it('leaves the scroll bar its room, and says nothing of a box too small to draw in', () => {
    expect(gridIn({ width: 714, height: 361 }, { width: 7, height: 18 })).toEqual({
      cols: 100,
      rows: 20,
    });
    expect(gridIn({ width: 20, height: 361 }, { width: 7, height: 18 })).toBeNull();
    expect(gridIn({ width: 714, height: 10 }, { width: 7, height: 18 })).toBeNull();
  });
});
