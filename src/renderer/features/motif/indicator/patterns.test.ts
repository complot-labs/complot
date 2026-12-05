import { describe, expect, it } from 'vitest';
import { framesOf, INDICATOR_PATTERNS, levelAt, REST_LEVEL } from './patterns';

const frame = (pattern: (typeof INDICATOR_PATTERNS)[number], at: number): number[] =>
  Array.from({ length: 9 }, (_, dot) => levelAt(pattern, dot, at));

describe('the indicator patterns', () => {
  it.each(INDICATOR_PATTERNS)('%s loops, and moves while it does', (pattern) => {
    const frames = framesOf(pattern);
    expect(frame(pattern, frames)).toEqual(frame(pattern, 0));
    expect(frame(pattern, frames * 3 + 2)).toEqual(frame(pattern, 2));
    // A loop may rest for a few frames at its end, but most of it moves.
    const different = new Set(
      Array.from({ length: frames }, (_, at) => frame(pattern, at).join(' ')),
    );
    expect(different.size).toBeGreaterThanOrEqual(5);
    expect(frame(pattern, 1)).not.toEqual(frame(pattern, 0));
  });

  it.each(INDICATOR_PATTERNS)('%s keeps every dot between rest and full', (pattern) => {
    for (let at = 0; at < framesOf(pattern); at++) {
      for (const level of frame(pattern, at)) {
        expect(level).toBeGreaterThanOrEqual(REST_LEVEL);
        expect(level).toBeLessThanOrEqual(1);
      }
    }
  });

  it('orbit carries one light around the outer dots, clockwise, and leaves the center alone', () => {
    const ring = [0, 1, 2, 5, 8, 7, 6, 3];
    for (let at = 0; at < 8; at++) {
      const levels = frame('orbit', at);
      expect(levels.indexOf(1)).toBe(ring[at]);
      expect(levels.filter((level) => level === 1)).toHaveLength(1);
      expect(levels[4]).toBe(REST_LEVEL);
      // The tail follows the head.
      expect(levels[ring[(at + 7) % 8] ?? 0]).toBe(0.66);
      expect(levels[ring[(at + 6) % 8] ?? 0]).toBe(0.44);
    }
  });

  it('scan lights a whole column at a time, left to right', () => {
    expect(frame('scan', 0).map((level) => level === 1)).toEqual([
      true,
      false,
      false,
      true,
      false,
      false,
      true,
      false,
      false,
    ]);
    expect(frame('scan', 2).map((level) => level === 1)).toEqual([
      false,
      true,
      false,
      false,
      true,
      false,
      false,
      true,
      false,
    ]);
    expect(frame('scan', 4).map((level) => level === 1)).toEqual([
      false,
      false,
      true,
      false,
      false,
      true,
      false,
      false,
      true,
    ]);
  });

  it('pulse starts at the center and reaches the corners last', () => {
    expect(frame('pulse', 0)[4]).toBe(1);
    expect(frame('pulse', 1)[1]).toBe(1);
    expect(frame('pulse', 2)[0]).toBe(1);
  });
});
