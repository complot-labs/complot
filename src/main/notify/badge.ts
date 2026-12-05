/**
 * The taskbar badge: how many things wait for the person, drawn as a disc in
 * the warning color with the count in dot-matrix digits (the app's motif).
 * Drawn here, pixel by pixel, because main has no canvas; the result is a
 * BGRA bitmap at 16 px and 32 px for `setOverlayIcon`.
 */

/** RGB of the disc and the digits for each taskbar theme. The disc is `--warn` (tokens.css). */
export const BADGE_COLORS = {
  dark: { disc: [0xe3, 0xa3, 0x3e], ink: [0x14, 0x14, 0x14] },
  light: { disc: [0xa8, 0x65, 0x0a], ink: [0xff, 0xff, 0xff] },
} as const;

type Glyph = readonly string[];

/** 5 × 7 digits, for counts 1 – 9. */
const LARGE: Readonly<Record<string, Glyph>> = {
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  '3': ['11111', '00010', '00100', '00010', '00001', '10001', '01110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['00110', '01000', '10000', '11110', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
};

/** 3 × 5 glyphs, for "9+". */
const SMALL: Readonly<Record<string, Glyph>> = {
  '9': ['111', '101', '111', '001', '111'],
  '+': ['000', '010', '111', '010', '000'],
};

/** The text of the badge: the count, or "9+" past nine. Empty for none. */
export function badgeText(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return '';
  return count > 9 ? '9+' : String(Math.floor(count));
}

/**
 * A `size` × `size` BGRA bitmap (premultiplied alpha, as Windows wants it)
 * of the badge for `count`. `size` is 16 or 32.
 */
export function drawBadge(count: number, size: 16 | 32, tone: 'dark' | 'light'): Buffer {
  const pixels = Buffer.alloc(size * size * 4);
  const text = badgeText(count);
  if (text === '') return pixels;
  const { disc, ink } = BADGE_COLORS[tone];
  const scale = size / 16;
  const center = size / 2;
  const radius = size / 2 - 0.25 * scale;

  const put = (x: number, y: number, rgb: readonly number[], alpha: number): void => {
    const at = (y * size + x) * 4;
    const a = Math.round(alpha * 255);
    // BGRA, premultiplied.
    pixels[at] = Math.round((rgb[2] ?? 0) * alpha);
    pixels[at + 1] = Math.round((rgb[1] ?? 0) * alpha);
    pixels[at + 2] = Math.round((rgb[0] ?? 0) * alpha);
    pixels[at + 3] = a;
  };

  // The disc, with a smooth edge (4 × 4 samples per pixel).
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let inside = 0;
      for (let sy = 0; sy < 4; sy++) {
        for (let sx = 0; sx < 4; sx++) {
          const dx = x + (sx + 0.5) / 4 - center;
          const dy = y + (sy + 0.5) / 4 - center;
          if (dx * dx + dy * dy <= radius * radius) inside++;
        }
      }
      if (inside > 0) put(x, y, disc, inside / 16);
    }
  }

  // The digits, each lit cell a square of `scale` pixels.
  const glyphs = text.length === 1 ? [LARGE[text] ?? []] : [...text].map((c) => SMALL[c] ?? []);
  const cellWidth = (glyphs[0]?.[0]?.length ?? 0) + 0;
  const gap = 1;
  const width = glyphs.length * cellWidth + (glyphs.length - 1) * gap;
  const height = glyphs[0]?.length ?? 0;
  const left = Math.floor((16 - width) / 2);
  const top = Math.floor((16 - height) / 2);
  glyphs.forEach((glyph, index) => {
    const x0 = left + index * (cellWidth + gap);
    glyph.forEach((row, gy) => {
      for (let gx = 0; gx < row.length; gx++) {
        if (row[gx] !== '1') continue;
        for (let py = 0; py < scale; py++) {
          for (let px = 0; px < scale; px++) {
            put((x0 + gx) * scale + px, (top + gy) * scale + py, ink, 1);
          }
        }
      }
    });
  });
  return pixels;
}
