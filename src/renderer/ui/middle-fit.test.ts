import { describe, expect, it } from 'vitest';
import { longestFit } from './middle-fit';

/** A face where every character is as wide as the number says. */
const widths = (each: readonly number[]) => (count: number) =>
  each.slice(0, count).reduce((sum, width) => sum + width, 0);

describe('longestFit', () => {
  it('takes the longest beginning that fits beside the dots', () => {
    const text = widths([7, 7, 7, 7, 7, 7, 7, 7]);
    // 40 px of room, 10 px of dots: four characters are 28, five would be 35 + 10.
    expect(longestFit(8, 40, 10, text)).toBe(4);
    expect(longestFit(8, 45, 10, text)).toBe(5);
    expect(longestFit(8, 44.9, 10, text)).toBe(4);
  });

  it('measures, it does not count: a wide character ends the beginning sooner', () => {
    const narrow = widths([3, 3, 3, 3, 3, 3, 3, 3]);
    const wide = widths([3, 3, 11, 11, 11, 3, 3, 3]);
    expect(longestFit(8, 30, 10, narrow)).toBe(6);
    expect(longestFit(8, 30, 10, wide)).toBe(3);
  });

  it('shows the dots alone when not even one character fits, and everything when all of it does', () => {
    const text = widths([9, 9, 9]);
    expect(longestFit(3, 12, 10, text)).toBe(0);
    expect(longestFit(3, 5, 10, text)).toBe(0);
    expect(longestFit(3, 37, 10, text)).toBe(3);
  });
});
