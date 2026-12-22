import { describe, expect, it } from 'vitest';
import {
  COARSE,
  framesOf,
  INDICATOR_FRAME_MS,
  INDICATOR_PATTERNS,
  isCoarse,
  levelAt,
  REST_LEVEL,
} from './patterns';

const frame = (pattern: (typeof INDICATOR_PATTERNS)[number], at: number): number[] =>
  Array.from({ length: 9 }, (_, dot) => levelAt(pattern, dot, at));
/** The brightest dot of a frame. */
const head = (levels: readonly number[]): number => levels.indexOf(Math.max(...levels));

describe('the sign of work: nine dots and one light', () => {
  it.each(INDICATOR_PATTERNS)('%s loops, and moves while it does', (pattern) => {
    const frames = framesOf(pattern);
    expect(frame(pattern, frames)).toEqual(frame(pattern, 0));
    expect(frame(pattern, frames * 3 + 2)).toEqual(frame(pattern, 2));
    const different = new Set(
      Array.from({ length: frames }, (_, at) => frame(pattern, at).join(' ')),
    );
    expect(different.size).toBeGreaterThanOrEqual(7);
    expect(frame(pattern, 1)).not.toEqual(frame(pattern, 0));
  });

  it.each(INDICATOR_PATTERNS)(
    '%s keeps every dot of its shape between rest and full',
    (pattern) => {
      for (let at = 0; at < framesOf(pattern); at++) {
        for (const level of frame(pattern, at)) {
          if (level === 0) continue;
          expect(level).toBeGreaterThanOrEqual(REST_LEVEL);
          expect(level).toBeLessThanOrEqual(1);
        }
      }
    },
  );

  it.each(INDICATOR_PATTERNS)('%s never jumps: no dot changes by more than half', (pattern) => {
    for (let at = 0; at < framesOf(pattern); at++) {
      const now = frame(pattern, at);
      const next = frame(pattern, at + 1);
      now.forEach((level, dot) => {
        expect(Math.abs((next[dot] ?? 0) - level)).toBeLessThanOrEqual(0.5);
      });
    }
  });

  it('thinking is a row of three and nothing else, so its shape is told from work at a glance', () => {
    for (let at = 0; at < framesOf('think'); at++) {
      frame('think', at).forEach((level, dot) => {
        if (dot >= 3 && dot <= 5) expect(level).toBeGreaterThan(0);
        else expect(level).toBe(0);
      });
    }
    // Left, middle, right.
    expect([2, 5, 8].map((at) => head(frame('think', at)))).toEqual([3, 4, 5]);
  });

  it('work carries one light around the outer dots, clockwise, and leaves the center alone', () => {
    const ring = [0, 1, 2, 5, 8, 7, 6, 3];
    ring.forEach((dot, place) => {
      const levels = frame('work', place * 2 + 1);
      expect(head(levels)).toBe(dot);
      expect(levels.filter((level) => level === 1)).toHaveLength(1);
      expect(levels[4]).toBe(REST_LEVEL);
      // The tail follows the head.
      expect(levels[ring[(place + 7) % 8] ?? 0]).toBeGreaterThan(REST_LEVEL);
    });
  });

  it('a team is two lights, one across from the other', () => {
    const across = [8, 7, 6, 5, 4, 3, 2, 1, 0];
    for (let at = 0; at < framesOf('team'); at++) {
      const levels = frame('team', at);
      expect(across.map((dot) => levels[dot])).toEqual(levels);
      if (at % 2 === 1) expect(levels.filter((level) => level === 1)).toHaveLength(2);
    }
  });

  it('writing fills the rows in order and clears them together', () => {
    const lit = (at: number): number =>
      frame('write', at).filter((level) => level > REST_LEVEL).length;
    expect([0, 1, 4, 8].map(lit)).toEqual([1, 2, 5, 9]);
    expect(new Set(frame('write', 11)).size).toBe(1);
    expect(lit(15)).toBe(0);
  });

  it('shows every other frame while a step runs and in a list, the light full on a dot in each', () => {
    expect(isCoarse('work', 16)).toBe(true);
    expect(isCoarse('think', 16)).toBe(false);
    expect(isCoarse('think', 12)).toBe(true);
    expect(1000 % (INDICATOR_FRAME_MS * COARSE.step)).toBe(0);
    for (const pattern of INDICATOR_PATTERNS) expect(framesOf(pattern) % COARSE.step).toBe(0);
    for (let at = COARSE.from; at < framesOf('work'); at += COARSE.step) {
      expect(Math.max(...frame('work', at))).toBe(1);
    }
  });
});
