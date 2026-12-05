import { describe, expect, it } from 'vitest';
import { cropRows, fitGrid, isFused, placeDots, readDots } from './grid';

describe('dot grids', () => {
  it('reads lit and dim dots and crops empty borders', () => {
    const rows = ['.....', '.#+..', '..#..', '.....'];
    expect(readDots(rows).map((dot) => [dot.col, dot.row, dot.level === 1])).toEqual([
      [1, 1, true],
      [2, 1, false],
      [2, 2, true],
    ]);
    expect(cropRows(rows)).toEqual(['#+', '.#']);
  });

  it('fits dots on whole pixels', () => {
    for (const cells of [3, 5, 7, 9]) {
      for (let size = cells * 2; size <= 128; size++) {
        const layout = fitGrid(size, cells, cells);
        expect(Number.isInteger(layout.pitch)).toBe(true);
        expect(Number.isInteger(layout.dot)).toBe(true);
        expect(layout.dot).toBeGreaterThanOrEqual(1);
        const extent = (cells - 1) * layout.pitch + layout.dot;
        expect(layout.x).toBeGreaterThanOrEqual(0);
        expect(layout.x + extent).toBeLessThanOrEqual(size);
      }
    }
  });

  it('keeps small dots on the pixel grid', () => {
    const layout = fitGrid(20, 5, 5, { fill: 0.7 });
    expect(layout).toEqual({ pitch: 3, dot: 2, x: 3, y: 3 });
    for (const dot of placeDots(readDots(['#####']), layout)) {
      expect(Number.isInteger(dot.cx - dot.r)).toBe(true);
    }
  });

  it('fuses dots that would be too small to stand apart', () => {
    const small = fitGrid(16, 5, 5, { minDot: 3 });
    expect(isFused(small)).toBe(true);
    expect(small.pitch).toBe(3);
    const large = fitGrid(20, 5, 5, { minDot: 3 });
    expect(isFused(large)).toBe(false);
    expect(large).toMatchObject({ pitch: 4, dot: 3 });
  });
});
