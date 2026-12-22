/**
 * How a picture lies in a small square: read once from the picture itself, so it looks right
 * wherever it came from (a screenshot, a phone, an icon, a logo with nothing behind it) and
 * the same in the message box and in the sent message.
 */

/** The side of a tile, in CSS pixels (styles/ui/tile.css). */
export const TILE_PX = 64;
/** A picture this much taller than wide is a phone's screen or a long page: its top says what it is. */
const TALL = 1.4;
/** The side of the sample its colors are read from. */
export const SAMPLE_PX = 24;
/** A pixel under this alpha lets what is behind it through. */
const CLEAR = 200;
/** The share of clear pixels that makes a picture one with nothing behind it; under it, soft edges. */
const CLEAR_SHARE = 0.04;
/** Ink darker than this reads on the light plate, anything lighter on the dark one. */
const DARK_INK = 0.45;

export interface TileLook {
  /**
   * `cover`: it fills the square and is cut to it. `whole`: seen whole, with air around it (a
   * logo, a drawing with nothing behind it). `own`: no larger than it is (an icon).
   */
  readonly fit: 'cover' | 'whole' | 'own';
  /** Which part of a picture that is cut stays. */
  readonly focus: 'middle' | 'top';
  /** What stands behind a picture with nothing behind it: the plate its ink reads on. */
  readonly plate: 'light' | 'dark' | null;
}

export const PLAIN_LOOK: TileLook = { fit: 'cover', focus: 'middle', plate: null };

/** The share of clear pixels, and how light the ink of the others is (0 to 1), in RGBA pixels. */
export function readPixels(rgba: ArrayLike<number>): {
  readonly clear: number;
  readonly ink: number;
} {
  let clear = 0;
  let weight = 0;
  let light = 0;
  const pixels = Math.floor(rgba.length / 4);
  for (let at = 0; at < pixels; at++) {
    const alpha = rgba[at * 4 + 3] ?? 255;
    if (alpha < CLEAR) clear++;
    if (alpha === 0) continue;
    const [r, g, b] = [rgba[at * 4] ?? 0, rgba[at * 4 + 1] ?? 0, rgba[at * 4 + 2] ?? 0];
    light += ((0.2126 * r + 0.7152 * g + 0.0722 * b) / 255) * alpha;
    weight += alpha;
  }
  return { clear: pixels === 0 ? 0 : clear / pixels, ink: weight === 0 ? 1 : light / weight };
}

/** The look of a picture by its size and a sample of it; without a sample it is taken as opaque. */
export function lookOf(width: number, height: number, sample: ArrayLike<number> | null): TileLook {
  if (width <= 0 || height <= 0) return PLAIN_LOOK;
  const read = sample === null ? { clear: 0, ink: 1 } : readPixels(sample);
  const bare = read.clear >= CLEAR_SHARE;
  const plate = !bare ? null : read.ink < DARK_INK ? 'light' : 'dark';
  if (Math.max(width, height) <= TILE_PX) return { fit: 'own', focus: 'middle', plate };
  if (bare) return { fit: 'whole', focus: 'middle', plate };
  return { fit: 'cover', focus: height / width >= TALL ? 'top' : 'middle', plate: null };
}

const known = new Map<string, TileLook>();
const KNOWN_MAX = 200;

/** The look of a picture that has loaded, read from what the page drew; kept by its address. */
export function lookOfImage(image: HTMLImageElement): TileLook {
  const address = image.currentSrc;
  const before = known.get(address);
  if (before !== undefined) return before;
  let sample: Uint8ClampedArray | null = null;
  try {
    const canvas = new OffscreenCanvas(SAMPLE_PX, SAMPLE_PX);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context?.drawImage(image, 0, 0, SAMPLE_PX, SAMPLE_PX);
    sample = context?.getImageData(0, 0, SAMPLE_PX, SAMPLE_PX).data ?? null;
  } catch {
    // A picture whose pixels the page may not read is taken as an opaque one.
  }
  const look = lookOf(image.naturalWidth, image.naturalHeight, sample);
  if (known.size >= KNOWN_MAX) known.clear();
  known.set(address, look);
  return look;
}
