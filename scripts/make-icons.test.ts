import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  GLYPH_FRAMES,
  ICON_SIZES,
  markDisc,
  TRAY_ATTENTION,
  TRAY_INK,
  TRAY_SIZES,
  type TrayTone,
} from '../src/renderer/features/motif/mark/definition.ts';
import { iconFiles, type Picture, readIco, readPng } from './lib/icon-files.ts';

const resource = (name: string): Buffer =>
  readFileSync(new URL(`../resources/${name}`, import.meta.url));

/** The path of the approved 16 px drawing, as the owner saw it. */
const APPROVED_16 =
  'M1 4.5A3.5 3.5 0 0 1 4.5 1L11.5 1A3.5 3.5 0 0 1 15 4.5L15 6.5A0.5 0.5 0 0 1 14.5 7L8 7A1 1 0 0 0 7 8L7 14.5A0.5 0.5 0 0 1 6.5 15L4.5 15A3.5 3.5 0 0 1 1 11.5Z' +
  'M8 11.5A3.5 3.5 0 1 0 15 11.5A3.5 3.5 0 1 0 8 11.5Z';

type Point = readonly [number, number];

/**
 * Turns path data of M, L, A (circular, unrotated) and Z into closed polygons,
 * each arc cut into short chords. Written apart from the generator, so the
 * comparison below checks one against the other.
 */
function polygons(path: string): Point[][] {
  const tokens = path.match(/[MLAZ]|-?\d*\.?\d+/g) ?? [];
  const shapes: Point[][] = [];
  let current: Point[] = [];
  let at = 0;
  const number = (): number => Number(tokens[at++]);
  while (at < tokens.length) {
    const command = tokens[at++];
    if (command === 'M') {
      current = [[number(), number()]];
      shapes.push(current);
    } else if (command === 'L') {
      current.push([number(), number()]);
    } else if (command === 'A') {
      const radius = number();
      number(); // the second radius: circles only
      number(); // rotation
      const large = number();
      const sweep = number();
      const to: Point = [number(), number()];
      const from = current[current.length - 1] ?? to;
      const half = Math.hypot(to[0] - from[0], to[1] - from[1]) / 2;
      const rise = Math.sqrt(Math.max(0, radius * radius - half * half));
      const sign = large === sweep ? -1 : 1;
      const cx = (from[0] + to[0]) / 2 + ((sign * rise) / half) * ((from[1] - to[1]) / 2);
      const cy = (from[1] + to[1]) / 2 + ((sign * rise) / half) * ((to[0] - from[0]) / 2);
      const start = Math.atan2(from[1] - cy, from[0] - cx);
      let turn = Math.atan2(to[1] - cy, to[0] - cx) - start;
      if (sweep === 1 && turn <= 0) turn += Math.PI * 2;
      if (sweep === 0 && turn >= 0) turn -= Math.PI * 2;
      const steps = 512;
      for (let step = 1; step <= steps; step++) {
        const angle = start + (turn * step) / steps;
        current.push([cx + radius * Math.cos(angle), cy + radius * Math.sin(angle)]);
      }
    }
  }
  return shapes;
}

/** Alpha of each pixel: the share of a 16 × 16 grid of points inside the polygons (even-odd). */
function rasterize(shapes: Point[][], size: number): number[] {
  const inside = (x: number, y: number): boolean => {
    let odd = false;
    for (const shape of shapes) {
      for (let i = 0, j = shape.length - 1; i < shape.length; j = i++) {
        const [xi, yi] = shape[i] ?? [0, 0];
        const [xj, yj] = shape[j] ?? [0, 0];
        if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) odd = !odd;
      }
    }
    return odd;
  };
  const out: number[] = [];
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let hits = 0;
      for (let sy = 0; sy < 16; sy++) {
        for (let sx = 0; sx < 16; sx++) {
          if (inside(px + (sx + 0.5) / 16, py + (sy + 0.5) / 16)) hits++;
        }
      }
      out.push(Math.round((hits / 256) * 255));
    }
  }
  return out;
}

const sizes = (pictures: readonly Picture[]): number[] => pictures.map((picture) => picture.size);

describe('the icon files', { timeout: 60_000 }, () => {
  it('are exactly what the script writes', () => {
    const files = iconFiles();
    expect(files.map((file) => file.name).sort()).toEqual(
      [
        'icon.ico',
        'icon.png',
        'icon.svg',
        ...ICON_SIZES.map((size) => `icons/icon-${size}.png`),
        'tray-on-dark.ico',
        'tray-on-dark-attention.ico',
        'tray-on-light.ico',
        'tray-on-light-attention.ico',
      ].sort(),
    );
    for (const file of files) {
      expect(
        resource(file.name).equals(file.data),
        `${file.name} is stale: run node scripts/make-icons.ts`,
      ).toBe(true);
    }
  });

  it('hold every size', () => {
    expect(sizes(readIco(resource('icon.ico')))).toEqual([...ICON_SIZES]);
    expect(readPng(resource('icon.png')).size).toBe(512);
    for (const size of ICON_SIZES) {
      expect(readPng(resource(`icons/icon-${size}.png`)).size).toBe(size);
    }
    for (const name of ['on-dark', 'on-dark-attention', 'on-light', 'on-light-attention']) {
      expect(sizes(readIco(resource(`tray-${name}.ico`)))).toEqual([...TRAY_SIZES]);
    }
  });

  it('light only the disc when something needs the person', () => {
    for (const tone of ['on-dark', 'on-light'] as const satisfies readonly TrayTone[]) {
      const plain = readIco(resource(`tray-${tone}.ico`));
      const lit = readIco(resource(`tray-${tone}-attention.ico`));
      TRAY_SIZES.forEach((size, index) => {
        const before = plain[index]?.pixels ?? new Uint8ClampedArray();
        const after = lit[index]?.pixels ?? new Uint8ClampedArray();
        const { cx, cy, r } = markDisc(GLYPH_FRAMES[size]);
        let outside = 0;
        let discPixels = 0;
        for (let y = 0; y < size; y++) {
          for (let x = 0; x < size; x++) {
            const at = (y * size + x) * 4;
            // The nearest point of this pixel to the disc's center.
            const nearX = Math.max(x, Math.min(cx, x + 1));
            const nearY = Math.max(y, Math.min(cy, y + 1));
            const inDisc = Math.hypot(nearX - cx, nearY - cy) < r;
            const same = [0, 1, 2, 3].every((c) => before[at + c] === after[at + c]);
            if (!inDisc) {
              if (!same) outside++;
              continue;
            }
            // Same coverage; the disc's pixels change from the ink to the attention color.
            expect(after[at + 3]).toBe(before[at + 3]);
            if ((after[at + 3] ?? 0) === 0) continue;
            discPixels++;
            expect([after[at], after[at + 1], after[at + 2]]).toEqual([...TRAY_ATTENTION[tone]]);
            expect([before[at], before[at + 1], before[at + 2]]).toEqual([...TRAY_INK[tone]]);
          }
        }
        expect(outside, `${tone} ${size} px`).toBe(0);
        expect(discPixels, `${tone} ${size} px`).toBeGreaterThan(size);
      });
    }
  });

  it('light the disc in the warning-mark color of each theme', () => {
    const tokens = readFileSync(
      new URL('../src/renderer/styles/tokens.css', import.meta.url),
      'utf8',
    );
    const theme = (name: string): string => {
      const start = tokens.indexOf(`:root[data-theme="${name}"] {`);
      expect(start, name).toBeGreaterThan(-1);
      return tokens.slice(start, tokens.indexOf('\n}', start));
    };
    const seed = (css: string, name: string): string =>
      new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`).exec(css)?.[1]?.toLowerCase() ?? '';
    const hex = (color: readonly number[]): string =>
      `#${color.map((part) => part.toString(16).padStart(2, '0')).join('')}`;
    // Dark draws a warning mark in --warn itself; light has a seed of its own.
    expect(theme('dark')).toContain('--warn-mark: var(--warn);');
    expect(hex(TRAY_ATTENTION['on-dark'])).toBe(seed(theme('dark'), '--warn'));
    expect(hex(TRAY_ATTENTION['on-light'])).toBe(seed(theme('light'), '--warn-mark'));
  });

  it('draws the 16 px tray frame as the approved 16 px drawing', () => {
    const expected = rasterize(polygons(APPROVED_16), 16);
    for (const tone of ['on-dark', 'on-light'] as const) {
      const frame = readIco(resource(`tray-${tone}.ico`)).find((picture) => picture.size === 16);
      const actual = Array.from({ length: 256 }, (_, index) => frame?.pixels[index * 4 + 3] ?? -1);
      const off = actual.map((value, index) => Math.abs(value - (expected[index] ?? 0)));
      // Chords stand in for the arcs: a sample on the curve may fall either way.
      expect(Math.max(...off), tone).toBeLessThanOrEqual(2);
      expect(actual.filter((value) => value === 255).length).toBe(
        expected.filter((value) => value === 255).length,
      );
    }
  });
});
