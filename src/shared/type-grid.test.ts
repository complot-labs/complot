/**
 * Type stands on the pixel grid at every text size a person can choose (docs/design.md §2.2):
 * a size on a half pixel, a line on whole pixels and, where a line is centred in a control, on
 * an even number of them, and no step under its floor.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('../renderer/styles/tokens.css', import.meta.url), 'utf8');

/** `max(11px, round(nearest, 0.75rem, 0.5px))` at a root of `root` pixels. */
function at(token: string, root: number): number {
  const declared = new RegExp(`--type-${token}:\\s*([^;]+);`).exec(css)?.[1]?.replace(/\s+/g, ' ');
  const parts =
    /^(?:max\(([\d.]+)px, )?round\((nearest|up|down), ([\d.]+)rem, ([\d.]+)px\)\)?$/.exec(
      declared ?? '',
    );
  if (parts === null) throw new Error(`--type-${token} is not on the grid: ${declared}`);
  const [, floor = '0', way, rem, step] = parts;
  const steps = (Number(rem) * root) / Number(step);
  const whole =
    way === 'up' ? Math.ceil(steps) : way === 'down' ? Math.floor(steps) : Math.floor(steps + 0.5);
  return Math.max(Number(floor), whole * Number(step));
}

const SIZES = ['micro', 'meta', 'ui', 'prose', 'code', 'term', 'title', 'hero', 'display'] as const;
const STACKED = new Set<string>(['code', 'term']);
const FLOOR: Readonly<Record<string, number>> = {
  micro: 10.5,
  meta: 11,
  ui: 11.5,
  code: 11,
  term: 11,
};
const SCALES = Array.from({ length: 41 }, (_, i) => 85 + i);

describe('type on the pixel grid', () => {
  for (const name of SIZES) {
    it(`${name} at every text size`, () => {
      for (const scale of SCALES) {
        const root = (16 * scale) / 100;
        const size = at(name, root);
        const line = at(`${name}-line`, root);
        expect((size * 2) % 1, `${name} at ${scale} %: ${size}px`).toBe(0);
        expect(
          line % (STACKED.has(name) ? 1 : 2),
          `${name} at ${scale} %: a line of ${line}px`,
        ).toBe(0);
        expect(size).toBeGreaterThanOrEqual(FLOOR[name] ?? 0);
        // A line is never tighter than its letters need, never so loose that it falls apart.
        expect(line / size).toBeGreaterThanOrEqual(1.14);
        expect(line / size).toBeLessThanOrEqual(1.72);
      }
    });
  }

  it('the scale keeps its order: a name is never smaller than its metadata', () => {
    for (const scale of SCALES) {
      const root = (16 * scale) / 100;
      const [micro, meta, ui, title, hero] = ['micro', 'meta', 'ui', 'title', 'hero'].map((n) =>
        at(n, root),
      );
      expect(micro).toBeLessThanOrEqual(meta as number);
      expect(meta).toBeLessThan(ui as number);
      expect(ui).toBeLessThan(title as number);
      expect(title).toBeLessThan(hero as number);
    }
  });

  it('at 100 % the scale is the one of docs/design.md', () => {
    const values = SIZES.map((name) => [name, at(name, 16), at(`${name}-line`, 16)]);
    expect(values).toEqual([
      ['micro', 11, 14],
      ['meta', 12, 16],
      ['ui', 14, 20],
      ['prose', 14, 22],
      ['code', 12.5, 19],
      ['term', 13, 18],
      ['title', 18, 24],
      ['hero', 22, 28],
      ['display', 30, 36],
    ]);
  });
});
