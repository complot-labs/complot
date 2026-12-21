import { describe, expect, it } from 'vitest';
import { DRAWN } from '.';
import { FRAME, type Glyph, picture, type Size } from './draw';
import { STATUS } from './status';

const SIZES: readonly Size[] = [20, 16, 14, 12];
const glyphs = Object.entries(DRAWN) as [string, Glyph][];

/** Every corner a path passes through: the last two numbers of each of its commands. */
function stops(data: string): { command: string; x: number; y: number }[] {
  return [...data.matchAll(/([A-Z])([^A-Z]*)/g)]
    .filter(([, command]) => command !== 'Z')
    .map(([, command = '', numbers = '']) => {
      const values = numbers
        .trim()
        .split(/[\s,]+/)
        .map(Number);
      return { command, x: values.at(-2) ?? Number.NaN, y: values.at(-1) ?? Number.NaN };
    });
}

describe('the icon set', () => {
  it('draws every glyph at every size, inside its slot', () => {
    const outside: string[] = [];
    for (const [name, glyph] of glyphs) {
      for (const size of SIZES) {
        const [low = 0, , side = 0] = FRAME[size].split(' ').map(Number);
        for (const filled of [false, true]) {
          const { line, tone, ink } = picture(glyph, size, filled);
          expect(line + ink, `${name} at ${size}`).not.toBe('');
          for (const { x, y } of stops(line + tone + ink)) {
            const inside = [x, y].every((value) => value >= low && value <= low + side);
            if (!inside) outside.push(`${name} at ${size}: ${x} ${y}`);
          }
        }
      }
    }
    expect(outside).toEqual([]);
  });

  it('keeps every upright and level line on whole pixels, at every size', () => {
    const between: string[] = [];
    for (const [name, glyph] of glyphs) {
      for (const size of SIZES) {
        const at = stops(picture(glyph, size, false).line);
        at.forEach((stop, index) => {
          const before = at[index - 1];
          if (stop.command !== 'L' || before === undefined) return;
          const level = stop.y === before.y && Math.abs(stop.x - before.x) > 1.5;
          const upright = stop.x === before.x && Math.abs(stop.y - before.y) > 1.5;
          const on = level ? stop.y : upright ? stop.x : 0.5;
          if (Math.abs(on % 1) !== 0.5) between.push(`${name} at ${size}: ${on}`);
        });
      }
    }
    expect(between).toEqual([]);
  });

  it('tells the states apart by shape alone', () => {
    for (const size of SIZES) {
      const shapes = Object.values(STATUS).map((glyph) =>
        JSON.stringify(picture(glyph, size, false)),
      );
      expect(new Set(shapes).size).toBe(shapes.length);
    }
  });

  it('fills what is on and leaves the rest as it is', () => {
    expect(picture(DRAWN.folder, 16, true).tone).toBe('');
    expect(picture(DRAWN.folder, 16, true).ink).not.toBe('');
    expect(picture(DRAWN.plus, 16, true)).toEqual(picture(DRAWN.plus, 16, false));
  });
});
