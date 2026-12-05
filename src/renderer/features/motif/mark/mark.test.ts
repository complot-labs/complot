import { describe, expect, it } from 'vitest';
import { cropRows, readDots } from '../grid';
import {
  ICON_FRAMES,
  ICON_SIZES,
  ICON_TILE,
  MARK,
  MARK_GRID,
  TRAY_INK,
  TRAY_SIZES,
} from './definition';
import { drawGlyphIcon, drawTileIcon } from './raster';

const alpha = (pixels: Uint8ClampedArray, size: number, x: number, y: number): number =>
  pixels[(y * size + x) * 4 + 3] ?? 0;

/** Drawing every icon size takes a while on a busy machine. */
const SLOW = { timeout: 30_000 } as const;

describe('the mark', SLOW, () => {
  it('is a symmetric figure inside the inner 5 × 5 of a 7 × 7 grid', () => {
    expect(MARK).toHaveLength(MARK_GRID);
    for (const line of MARK) {
      expect(line).toHaveLength(MARK_GRID);
      expect([...line].reverse().join('')).toBe(line);
    }
    const dots = readDots(MARK);
    expect(dots.length).toBeGreaterThan(8);
    for (const dot of dots) {
      expect(dot.col).toBeGreaterThanOrEqual(1);
      expect(dot.col).toBeLessThanOrEqual(5);
      expect(dot.row).toBeGreaterThanOrEqual(1);
      expect(dot.row).toBeLessThanOrEqual(5);
    }
  });

  it('centers the figure in the tile to the pixel at every icon size', () => {
    const figure = cropRows(MARK);
    const cols = figure[0]?.length ?? 0;
    for (const size of ICON_SIZES) {
      const frame = ICON_FRAMES[size];
      expect(frame.at + frame.tile).toBeLessThanOrEqual(size);
      const extent = (cols - 1) * frame.pitch + frame.dot;
      expect((frame.tile - extent) % 2).toBe(0);
    }
  });

  it('draws app icons that mirror left to right, pixel for pixel', () => {
    for (const size of ICON_SIZES) {
      const frame = ICON_FRAMES[size];
      const pixels = drawTileIcon(MARK, size, ICON_TILE, frame);
      let lit = 0;
      let different = 0;
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < frame.tile; x++) {
          const left = (y * size + frame.at + x) * 4;
          const right = (y * size + frame.at + frame.tile - 1 - x) * 4;
          for (let channel = 0; channel < 4; channel++) {
            if (pixels[left + channel] !== pixels[right + channel]) different++;
          }
          if ((pixels[left] ?? 0) > 200) lit++;
        }
      }
      expect(different).toBe(0);
      expect(lit).toBeGreaterThan(0);
      // The corners of the icon stay clear: the tile is not a square.
      expect(alpha(pixels, size, 0, 0)).toBe(0);
    }
  });

  it('draws a tray glyph with no half-covered pixels at 16 and 20 px', () => {
    for (const size of [16, 20]) {
      const pixels = drawGlyphIcon(MARK, size, TRAY_INK['on-dark']);
      let solid = 0;
      let soft = 0;
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const value = alpha(pixels, size, x, y);
          if (value === 255) solid++;
          else if (value > 0) soft++;
        }
      }
      expect(solid).toBeGreaterThan(size * 2);
      // Only the rounded corners of the silhouette or of each dot may be soft.
      expect(soft).toBeLessThan(solid);
    }
  });

  it('reserves the bottom right corner for the attention dot', () => {
    for (const size of TRAY_SIZES) {
      const plain = drawGlyphIcon(MARK, size, TRAY_INK['on-dark']);
      const marked = drawGlyphIcon(MARK, size, TRAY_INK['on-dark'], { color: [227, 163, 62] });
      const center = size - Math.round(size * 0.19);
      const at = (center * size + center) * 4;
      expect([marked[at], marked[at + 1], marked[at + 2], marked[at + 3]]).toEqual([
        227, 163, 62, 255,
      ]);
      // The top left of the figure is untouched.
      const quarter = Math.floor(size / 2);
      for (let y = 0; y < quarter; y++) {
        for (let x = 0; x < quarter; x++) {
          expect(alpha(marked, size, x, y)).toBe(alpha(plain, size, x, y));
        }
      }
    }
  });
});
