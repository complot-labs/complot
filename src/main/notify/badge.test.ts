import { describe, expect, it } from 'vitest';
import { BADGE_COLORS, badgeText, drawBadge } from './badge';

const pixel = (buffer: Buffer, size: number, x: number, y: number) => {
  const at = (y * size + x) * 4;
  return { b: buffer[at], g: buffer[at + 1], r: buffer[at + 2], a: buffer[at + 3] };
};

describe('the taskbar badge', () => {
  it('reads the count, and "9+" past nine', () => {
    expect(badgeText(0)).toBe('');
    expect(badgeText(3)).toBe('3');
    expect(badgeText(9)).toBe('9');
    expect(badgeText(12)).toBe('9+');
  });

  it('is empty for nothing', () => {
    expect(drawBadge(0, 16, 'dark').every((byte) => byte === 0)).toBe(true);
  });

  it('is a disc in the warning color with the digits in ink', () => {
    for (const size of [16, 32] as const) {
      const image = drawBadge(1, size, 'dark');
      expect(image.length).toBe(size * size * 4);
      // The corners are clear; the edge of the disc is soft.
      expect(pixel(image, size, 0, 0).a).toBe(0);
      const [r, g, b] = BADGE_COLORS.dark.disc;
      expect(pixel(image, size, Math.round(size * 0.2), size / 2)).toEqual({ r, g, b, a: 255 });
      // The digit "1" lights its stem in the middle column.
      const ink = pixel(image, size, (size / 16) * 7, size / 2);
      expect(ink).toEqual({ r: 0x14, g: 0x14, b: 0x14, a: 255 });
    }
  });

  it('draws two small glyphs for "9+"', () => {
    const image = drawBadge(15, 16, 'light');
    let ink = 0;
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) if (pixel(image, 16, x, y).r === 0xff) ink++;
    }
    // "9" has 12 lit cells and "+" has 5.
    expect(ink).toBe(17);
  });
});
