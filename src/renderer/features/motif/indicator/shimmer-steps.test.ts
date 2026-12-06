import { describe, expect, it } from 'vitest';
import { SHIMMER_FRAME_MS, SHIMMER_STEPS, shimmerAt } from './shimmer-steps';

describe('the shimmer as held pictures', () => {
  it('keeps the lit copy exactly over the label at every picture', () => {
    // The band is two fifths of the label wide; the copy is as wide as the label.
    for (let frame = 0; frame < SHIMMER_STEPS * 2; frame++) {
      const { band, light } = shimmerAt(frame);
      expect(Math.abs(0.4 * band + light)).toBeLessThan(0.02);
    }
  });

  it('rests before the label and sweeps across it once per loop', () => {
    expect(shimmerAt(0)).toEqual({ band: -100, light: 40 });
    expect(shimmerAt(SHIMMER_STEPS)).toEqual(shimmerAt(0));
    const bands = Array.from({ length: SHIMMER_STEPS }, (_, frame) => shimmerAt(frame).band);
    expect([...bands].sort((a, b) => a - b)).toEqual(bands);
    expect(bands.at(-1)).toBeGreaterThan(200);
  });

  it('takes about the time of one sweep of the stylesheet, on the grid of the indicator', () => {
    expect(SHIMMER_STEPS * SHIMMER_FRAME_MS).toBeGreaterThanOrEqual(1500);
    expect(SHIMMER_STEPS * SHIMMER_FRAME_MS).toBeLessThanOrEqual(1700);
    expect(250 % SHIMMER_FRAME_MS).toBe(0);
  });
});
