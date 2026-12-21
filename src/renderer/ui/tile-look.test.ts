import { describe, expect, it } from 'vitest';
import { lookOf, readPixels, SAMPLE_PX } from './tile-look';

/** A sample of one color, with the first `clear` of its pixels empty. */
const sample = (color: readonly [number, number, number], clear = 0): number[] =>
  Array.from({ length: SAMPLE_PX * SAMPLE_PX }, (_, at) =>
    at < clear * SAMPLE_PX * SAMPLE_PX ? [0, 0, 0, 0] : [...color, 255],
  ).flat();

describe('how a picture lies in its tile', () => {
  it('fills the square with a screenshot, keeping the top of a tall one', () => {
    const opaque = sample([30, 30, 30]);
    expect(lookOf(1920, 1080, opaque)).toEqual({ fit: 'cover', focus: 'middle', plate: null });
    expect(lookOf(1179, 2556, opaque)).toEqual({ fit: 'cover', focus: 'top', plate: null });
    expect(lookOf(1000, 1200, opaque).focus).toBe('middle');
  });

  it('never draws an icon larger than it is', () => {
    expect(lookOf(32, 32, sample([242, 109, 79])).fit).toBe('own');
    expect(lookOf(64, 20, sample([242, 109, 79])).fit).toBe('own');
    expect(lookOf(65, 20, sample([242, 109, 79])).fit).toBe('cover');
  });

  it('shows a picture with nothing behind it whole, on the plate its ink reads on', () => {
    expect(lookOf(900, 360, sample([24, 26, 32], 0.6))).toEqual({
      fit: 'whole',
      focus: 'middle',
      plate: 'light',
    });
    expect(lookOf(900, 360, sample([250, 250, 250], 0.6)).plate).toBe('dark');
  });

  it('takes the soft corners of a window as an opaque picture', () => {
    expect(lookOf(1200, 800, sample([40, 40, 40], 0.01)).fit).toBe('cover');
  });

  it('is a plain cover when the pixels cannot be read, or there is no size yet', () => {
    expect(lookOf(900, 360, null)).toEqual({ fit: 'cover', focus: 'middle', plate: null });
    expect(lookOf(0, 0, null).fit).toBe('cover');
  });

  it('weighs the ink by how opaque it is', () => {
    const read = readPixels([255, 255, 255, 255, 0, 0, 0, 0]);
    expect(read.clear).toBe(0.5);
    expect(read.ink).toBeCloseTo(1);
  });
});
