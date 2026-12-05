import { describe, expect, it } from 'vitest';
import { resolveSize } from './splitter-size';

describe('resolveSize', () => {
  const rules = { min: 208, max: 420, snap: [264], snapDistance: 8 };

  it('clamps to the range and rounds to whole pixels', () => {
    expect(resolveSize(100, rules)).toBe(208);
    expect(resolveSize(900, rules)).toBe(420);
    expect(resolveSize(300.6, rules)).toBe(301);
  });

  it('snaps within reach and lets go beyond it', () => {
    expect(resolveSize(258, rules)).toBe(264);
    expect(resolveSize(272, rules)).toBe(264);
    expect(resolveSize(273, rules)).toBe(273);
    expect(resolveSize(255, rules)).toBe(255);
  });

  it('takes the nearest snap point and ignores points outside the range', () => {
    expect(resolveSize(305, { min: 0, max: 600, snap: [300, 308], snapDistance: 8 })).toBe(308);
    expect(resolveSize(205, { min: 208, max: 420, snap: [200] })).toBe(208);
  });
});
