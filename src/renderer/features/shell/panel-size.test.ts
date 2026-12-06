import { describe, expect, it } from 'vitest';
import { sheetWidth } from './panel-size';

describe('the side panel as a sheet', () => {
  it('leaves a column a person can read beside it', () => {
    expect(sheetWidth(880)).toBe(528);
    expect(880 - sheetWidth(880)).toBeGreaterThanOrEqual(200);
    expect(sheetWidth(560)).toBe(340);
  });

  it('takes the whole card when what is left would be a strip', () => {
    // A 720 px window: the card is 448 wide and the sheet left 108 px of thread.
    expect(sheetWidth(448)).toBe(448);
    expect(sheetWidth(539)).toBe(539);
    expect(sheetWidth(540)).toBe(340);
    expect(sheetWidth(300)).toBe(300);
  });
});
