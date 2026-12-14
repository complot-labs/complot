import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  GLYPH_FRAMES,
  ICON_FRAMES,
  ICON_SIZES,
  ICON_TILE,
  type IconFrame,
  MARK,
  MARK_16,
  type MarkDrawing,
  markCorners,
  markDisc,
  markFor,
  markPath,
  markSide,
  TRAY_ATTENTION,
  TRAY_INK,
  TRAY_SIZES,
} from './definition';
import { drawGlyph, drawTileIcon, markCoverage } from './raster';

/** The paths of the approved drawings, as the owner saw them: the 24 box and the 16 px drawing. */
const APPROVED_24 =
  'M2 7A5 5 0 0 1 7 2L17 2A5 5 0 0 1 22 7L22 9A1 1 0 0 1 21 10L12 10A2 2 0 0 0 10 12L10 21A1 1 0 0 1 9 22L7 22A5 5 0 0 1 2 17Z' +
  'M11.9 17A5.1 5.1 0 1 0 22.1 17A5.1 5.1 0 1 0 11.9 17Z';
const APPROVED_16 =
  'M1 4.5A3.5 3.5 0 0 1 4.5 1L11.5 1A3.5 3.5 0 0 1 15 4.5L15 6.5A0.5 0.5 0 0 1 14.5 7L8 7A1 1 0 0 0 7 8L7 14.5A0.5 0.5 0 0 1 6.5 15L4.5 15A3.5 3.5 0 0 1 1 11.5Z' +
  'M8 11.5A3.5 3.5 0 1 0 15 11.5A3.5 3.5 0 1 0 8 11.5Z';

/** Drawing every icon size takes a while on a busy machine. */
const SLOW = { timeout: 30_000 } as const;

const glyphs = TRAY_SIZES.map((size) => ({ size, mark: GLYPH_FRAMES[size] }));
const icons = ICON_SIZES.map((size) => ({ size, frame: ICON_FRAMES[size] as IconFrame }));
/** Every drawing tuned by hand on the pixel grid. */
const hinted: { size: number; mark: MarkDrawing }[] = [
  ...glyphs,
  ...icons.filter(({ size }) => size <= 48).map(({ size, frame }) => ({ size, mark: frame.mark })),
];

const alpha = (pixels: Uint8ClampedArray, size: number, x: number, y: number): number =>
  pixels[(y * size + x) * 4 + 3] ?? 0;

/** The boxes where the outline curves: its corners and the disc. Soft pixels belong only there. */
function curvedBoxes(mark: MarkDrawing): [number, number, number, number][] {
  const { x, y, arm } = mark;
  const side = markSide(mark);
  const { outer: r, end: e, inner: k } = markCorners(mark);
  const { cx, cy, r: radius } = markDisc(mark);
  return [
    [x, y, x + r, y + r],
    [x + side - r, y, x + side, y + r],
    [x, y + side - r, x + r, y + side],
    [x + side - e, y + arm - e, x + side, y + arm],
    [x + arm - e, y + side - e, x + arm, y + side],
    [x + arm, y + arm, x + arm + k, y + arm + k],
    [cx - radius, cy - radius, cx + radius, cy + radius],
  ];
}

describe('the mark', SLOW, () => {
  it('draws the approved files, character for character', () => {
    expect(markPath(MARK)).toBe(APPROVED_24);
    expect(markPath(MARK_16)).toBe(APPROVED_16);
  });

  it('keeps the 4 : 1 : 5 measures and takes its corners from the disc and the gap', () => {
    expect([MARK.arm / MARK.gap, MARK.disc / MARK.gap]).toEqual([4, 5]);
    expect(markCorners(MARK)).toEqual({ outer: 5, end: 1, inner: 2 });
    expect(markCorners(MARK_16)).toEqual({ outer: 3.5, end: 0.5, inner: 1 });
  });

  it('lights the tray disc in the --warn-mark seed of each theme', () => {
    const tokens = readFileSync(new URL('../../../styles/tokens.css', import.meta.url), 'utf8');
    const block = (theme: string): string => {
      const start = tokens.indexOf(`:root[data-theme="${theme}"] {`);
      return tokens.slice(start, tokens.indexOf('\n}', start));
    };
    const hex = (css: string, name: string): string =>
      new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`).exec(css)?.[1]?.toLowerCase() ?? '';
    const rgb = (color: readonly number[]): string =>
      `#${color.map((part) => part.toString(16).padStart(2, '0')).join('')}`;
    // Dark: `--warn-mark: var(--warn)`; light: a seed of its own.
    expect(block('dark')).toContain('--warn-mark: var(--warn);');
    expect(rgb(TRAY_ATTENTION['on-dark'])).toBe(hex(block('dark'), '--warn'));
    expect(rgb(TRAY_ATTENTION['on-light'])).toBe(hex(block('light'), '--warn-mark'));
  });

  it('draws 16 px with its own drawing and 24 px with the 24 box', () => {
    expect(GLYPH_FRAMES[16]).toBe(MARK_16);
    expect(GLYPH_FRAMES[24]).toEqual({ ...MARK, swell: 0 });
    expect(markFor(16)).toEqual({ box: 16, mark: MARK_16 });
    expect(markFor(24).box).toBe(24);
    // A size with no drawing of its own scales the 24 box.
    expect(markFor(18)).toEqual({ box: 24, mark: MARK });
  });

  it('puts every hand-tuned drawing on whole pixels, square and in its box', () => {
    for (const { size, mark } of hinted) {
      for (const measure of [mark.x, mark.y, mark.arm, mark.gap, mark.disc]) {
        expect(Number.isInteger(measure), `${size} px`).toBe(true);
      }
      expect(mark.x).toBe(mark.y);
      expect(mark.swell).toBe(0);
      expect(mark.gap).toBeGreaterThanOrEqual(1);
      // The rounded corners never meet the ends of the arms.
      expect(markCorners(mark).outer).toBeLessThanOrEqual(mark.arm - markCorners(mark).end);
      expect(mark.x + markSide(mark)).toBeLessThanOrEqual(size - 1);
    }
  });

  it('keeps the straight edges of the large icons on whole pixels', () => {
    for (const { size, frame } of icons) {
      const { mark, tile, at } = frame;
      const edges = [mark.x, mark.x + mark.arm, mark.x + markSide(mark), tile, at];
      for (const edge of edges) expect(Number.isInteger(edge), `${size} px`).toBe(true);
      expect(at + tile).toBeLessThanOrEqual(size);
      expect(mark.x - at).toBeGreaterThan(markCorners(mark).outer / 2);
    }
  });

  it('leaves the gap open at every size', () => {
    const all = [...hinted, ...icons.map(({ size, frame }) => ({ size, mark: frame.mark }))];
    for (const { size, mark } of all) {
      const { piece, disc } = markCoverage(size, mark);
      // No pixel holds both parts.
      let shared = 0;
      for (let index = 0; index < size * size; index++) {
        if ((piece[index] ?? 0) > 0 && (disc[index] ?? 0) > 0) shared++;
      }
      expect(shared, `${size} px`).toBe(0);
      // Along the disc's middle row, a clear pixel stands between the arm and the disc.
      const row = Math.floor(markDisc(mark).cy);
      let seenPiece = false;
      let clear = false;
      for (let x = 0; x < size; x++) {
        const p = piece[row * size + x] ?? 0;
        const d = disc[row * size + x] ?? 0;
        if (p > 0) seenPiece = true;
        if (seenPiece && p === 0 && d === 0) clear = true;
        if (d > 0) break;
      }
      expect(seenPiece && clear, `${size} px`).toBe(true);
    }
  });

  it('draws tray glyphs crisp: soft pixels only where the outline curves', () => {
    for (const { size, mark } of glyphs) {
      const pixels = drawGlyph(size, mark, TRAY_INK['on-dark']);
      const boxes = curvedBoxes(mark);
      const stray: string[] = [];
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const value = alpha(pixels, size, x, y);
          if (value === 0 || value === 255) continue;
          const curved = boxes.some(
            ([x0, y0, x1, y1]) => x < x1 && x + 1 > x0 && y < y1 && y + 1 > y0,
          );
          if (!curved) stray.push(`${x},${y}`);
        }
      }
      expect(stray, `${size} px`).toEqual([]);
    }
  });

  it('draws the disc round and the mark the same across its diagonal', () => {
    for (const { size, mark } of hinted) {
      const { piece, disc } = markCoverage(size, mark);
      const { cx, cy } = markDisc(mark);
      expect(Number.isInteger(cx * 2) && Number.isInteger(cy * 2), `${size} px`).toBe(true);
      let unlike = 0;
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const here = y * size + x;
          // The mark mirrors across the line from its top left to its bottom right.
          if (piece[x * size + y] !== piece[here] || disc[x * size + y] !== disc[here]) unlike++;
          // The disc mirrors about its own center, left to right.
          const mirrored = Math.round(2 * cx - x - 1);
          if (mirrored >= 0 && mirrored < size && disc[y * size + mirrored] !== disc[here])
            unlike++;
        }
      }
      expect(unlike, `${size} px`).toBe(0);
    }
  });

  it('draws app icons whose tile is symmetric and whose corners stay clear', () => {
    for (const { size, frame } of icons) {
      const pixels = drawTileIcon(size, frame, ICON_TILE);
      // The tile's outline mirrors left to right and across its diagonal.
      let unlike = 0;
      for (let y = frame.at; y < frame.at + frame.tile; y++) {
        for (let x = frame.at; x < frame.at + frame.tile; x++) {
          const value = alpha(pixels, size, x, y);
          const mirror = 2 * frame.at + frame.tile - 1 - x;
          if (alpha(pixels, size, mirror, y) !== value || alpha(pixels, size, y, x) !== value) {
            unlike++;
          }
        }
      }
      expect(unlike, `${size} px`).toBe(0);
      expect(alpha(pixels, size, 0, 0)).toBe(0);
      // The ink reaches full strength inside the mark.
      const { x, arm } = frame.mark;
      const inside = Math.floor(x + arm / 2);
      const at = (inside * size + inside) * 4;
      expect([pixels[at], pixels[at + 1], pixels[at + 2], pixels[at + 3]]).toEqual([
        ...ICON_TILE.ink,
        255,
      ]);
    }
  });
});
