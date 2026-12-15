import { describe, expect, it } from 'vitest';
import { formatElapsed, percentOf } from './format';

describe('formatElapsed', () => {
  it('reads as m:ss, with no limit past an hour', () => {
    expect(formatElapsed(0)).toBe('0:00');
    expect(formatElapsed(7_400)).toBe('0:07');
    expect(formatElapsed(65_000)).toBe('1:05');
    expect(formatElapsed(59 * 60_000 + 59_999)).toBe('59:59');
    expect(formatElapsed(3_600_000 + 61_000)).toBe('1:01:01');
    expect(formatElapsed(-5)).toBe('0:00');
  });
});

describe('percentOf', () => {
  it('counts whole percent and says 100 only when everything came', () => {
    expect(percentOf(0, 740)).toBe(0);
    expect(percentOf(370, 740)).toBe(50);
    expect(percentOf(739, 740)).toBe(99);
    expect(percentOf(740, 740)).toBe(100);
    expect(percentOf(5, 0)).toBe(0);
  });
});
