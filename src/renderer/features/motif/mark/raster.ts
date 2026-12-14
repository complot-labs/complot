/**
 * Draws the mark into pixels. Pure arithmetic, no canvas: the icon script runs
 * it under Node and the dev page runs it in the browser, so what the page
 * shows is exactly what the icon files hold.
 *
 * Every pixel takes the share of it each shape covers, counted on a 16 × 16
 * grid of points inside it (256 steps, as many as an 8-bit alpha holds). Only
 * pixels an edge crosses are counted; the others are wholly in or out.
 */
import { type IconFrame, type MarkDrawing, markCorners, markDisc, markSide } from './definition.ts';

export type Rgb = readonly [number, number, number];

/** Straight (not premultiplied) RGBA, `size` × `size`. */
export type Pixels = Uint8ClampedArray<ArrayBuffer>;

/** Colors of the app icon's tile. Icons are files for the OS and cannot read tokens. */
export interface TileStyle {
  readonly top: Rgb;
  readonly bottom: Rgb;
  /** The hairline inside the edge, and how strong it is at the top, the middle and the foot. */
  readonly rim: Rgb;
  readonly rimTop: number;
  readonly rimMiddle: number;
  readonly rimBottom: number;
  readonly ink: Rgb;
}

/** Points counted along each side of a pixel. */
const SAMPLES = 16;
/** Exponent of the tile's superellipse: between a rounded square and a circle. */
export const TILE_CURVE = 5;
/** Half a pixel's diagonal: a center farther than this from an edge has the whole pixel on one side. */
const HALF_DIAGONAL = Math.SQRT1_2 + 1e-9;

interface Shape {
  /** Whether a point is inside the shape. */
  contains(x: number, y: number): boolean;
  /** For the pixel at (px, py): 1 or 0 when it is wholly inside or outside, `undefined` when an edge crosses it. */
  whole(px: number, py: number): 0 | 1 | undefined;
}

function coverage(shape: Shape, px: number, py: number): number {
  const whole = shape.whole(px, py);
  if (whole !== undefined) return whole;
  let hits = 0;
  for (let sy = 0; sy < SAMPLES; sy++) {
    const y = py + (sy + 0.5) / SAMPLES;
    for (let sx = 0; sx < SAMPLES; sx++) {
      if (shape.contains(px + (sx + 0.5) / SAMPLES, y)) hits++;
    }
  }
  return hits / (SAMPLES * SAMPLES);
}

/** The tile: a superellipse of the given center and half side. */
function superellipse(center: number, half: number): Shape {
  const contains = (x: number, y: number): boolean => {
    const dx = Math.abs(x - center) / half;
    const dy = Math.abs(y - center) / half;
    return dx * dx * dx * dx * dx + dy * dy * dy * dy * dy <= 1;
  };
  return {
    contains,
    whole(px, py) {
      const inside =
        Number(contains(px, py)) +
        Number(contains(px + 1, py)) +
        Number(contains(px, py + 1)) +
        Number(contains(px + 1, py + 1));
      // The shape is convex: four corners inside hold the whole pixel.
      if (inside === 4) return 1;
      if (inside > 0) return undefined;
      // With no corner inside, an edge can still bulge into the pixel where it runs
      // parallel to the pixel's side: at the four extremes, on the lines through the center.
      const nearAxis = Math.abs(px + 0.5 - center) < 1.5 || Math.abs(py + 0.5 - center) < 1.5;
      return nearAxis ? undefined : 0;
    },
  };
}

function discShape(mark: MarkDrawing): Shape {
  const { cx, cy, r } = markDisc(mark);
  return {
    contains: (x, y) => (x - cx) * (x - cx) + (y - cy) * (y - cy) <= r * r,
    whole(px, py) {
      const distance = Math.hypot(px + 0.5 - cx, py + 0.5 - cy) - r;
      if (distance > HALF_DIAGONAL) return 0;
      if (distance < -HALF_DIAGONAL) return 1;
      return undefined;
    },
  };
}

type Box = readonly [x0: number, y0: number, x1: number, y1: number];

function pieceShape(mark: MarkDrawing): Shape {
  const { x, y, arm: a } = mark;
  const side = markSide(mark);
  const { outer: r, end: e, inner: k } = markCorners(mark);
  const right = x + side;
  const bottom = y + side;
  const armX = x + a;
  const armY = y + a;
  const sq = (value: number): number => value * value;

  const contains = (px: number, py: number): boolean => {
    const u = px - x;
    const v = py - y;
    if (u < 0 || v < 0 || u > side || v > side) return false;
    // The cut, its corner rounded by the gap.
    if (u > a && v > a) return u < a + k && v < a + k && sq(u - a - k) + sq(v - a - k) > k * k;
    // The three outer corners take the disc's radius.
    if (u < r && v < r) return sq(u - r) + sq(v - r) <= r * r;
    if (u > side - r && v < r) return sq(u - side + r) + sq(v - r) <= r * r;
    if (u < r && v > side - r) return sq(u - r) + sq(v - side + r) <= r * r;
    // The ends of the arms take half the gap.
    if (u > side - e && v > a - e) return sq(u - side + e) + sq(v - a + e) <= e * e;
    if (v > side - e && u > a - e) return sq(u - a + e) + sq(v - side + e) <= e * e;
    return true;
  };

  // The outline, piece by piece: straight edges as thin boxes, each corner as the box of its arc.
  const outline: readonly Box[] = [
    [x, y, x + r, y + r],
    [x + r, y, right - r, y],
    [right - r, y, right, y + r],
    [right, y + r, right, armY - e],
    [right - e, armY - e, right, armY],
    [armX + k, armY, right - e, armY],
    [armX, armY, armX + k, armY + k],
    [armX, armY + k, armX, bottom - e],
    [armX - e, bottom - e, armX, bottom],
    [x + r, bottom, armX - e, bottom],
    [x, bottom - r, x + r, bottom],
    [x, y + r, x, bottom - r],
  ];

  return {
    contains,
    whole(px, py) {
      for (const [x0, y0, x1, y1] of outline) {
        // An edge on a pixel line crosses no pixel; one inside the pixel's span does.
        if (px < x1 && px + 1 > x0 && py < y1 && py + 1 > y0) return undefined;
      }
      return contains(px + 0.5, py + 0.5) ? 1 : 0;
    },
  };
}

/** How much of each pixel the piece and the disc cover, 0 to 1. */
export function markCoverage(
  size: number,
  mark: MarkDrawing,
): { readonly piece: Float64Array; readonly disc: Float64Array } {
  const pieceOf = pieceShape(mark);
  const discOf = discShape(mark);
  const piece = new Float64Array(size * size);
  const disc = new Float64Array(size * size);
  // Only the mark's own square can hold any of it (the swell reaches a little past it).
  const reach = markDisc(mark).r - mark.disc / 2;
  const from = Math.max(0, Math.floor(Math.min(mark.x, mark.y)));
  const to = Math.min(size, Math.ceil(Math.max(mark.x, mark.y) + markSide(mark) + reach));
  for (let py = from; py < to; py++) {
    for (let px = from; px < to; px++) {
      piece[py * size + px] = coverage(pieceOf, px, py);
      disc[py * size + px] = coverage(discOf, px, py);
    }
  }
  return { piece, disc };
}

const mix = (from: number, to: number, t: number): number => from + (to - from) * t;

/** The app icon: the mark in ink on the dark tile. */
export function drawTileIcon(size: number, frame: IconFrame, style: TileStyle): Pixels {
  const out: Pixels = new Uint8ClampedArray(size * size * 4);
  const half = frame.tile / 2;
  const center = frame.at + half;
  const rimWidth = Math.max(1, size / 128);
  const tile = superellipse(center, half);
  const inner = superellipse(center, half - rimWidth);
  const { piece, disc } = markCoverage(size, frame.mark);
  for (let py = 0; py < size; py++) {
    const t = (py + 0.5 - frame.at) / frame.tile;
    const rimStrength =
      t < 0.5
        ? mix(style.rimTop, style.rimMiddle, t / 0.5)
        : mix(style.rimMiddle, style.rimBottom, (t - 0.5) / 0.5);
    for (let px = 0; px < size; px++) {
      const covered = coverage(tile, px, py);
      if (covered === 0) continue;
      const within = coverage(inner, px, py);
      const ink = (piece[py * size + px] ?? 0) + (disc[py * size + px] ?? 0);
      const at = (py * size + px) * 4;
      for (let channel = 0; channel < 3; channel++) {
        const base = mix(style.top[channel] ?? 0, style.bottom[channel] ?? 0, t);
        const rim = mix(base, style.rim[channel] ?? 0, rimStrength);
        const sum =
          (within - ink) * base + (covered - within) * rim + ink * (style.ink[channel] ?? 0);
        out[at + channel] = Math.round(sum / covered);
      }
      out[at + 3] = Math.round(covered * 255);
    }
  }
  return out;
}

/**
 * The mark alone in one ink, as the tray shows it. `discInk` colors the disc
 * alone: the tray's attention state.
 */
export function drawGlyph(size: number, mark: MarkDrawing, ink: Rgb, discInk: Rgb = ink): Pixels {
  const out: Pixels = new Uint8ClampedArray(size * size * 4);
  const { piece, disc } = markCoverage(size, mark);
  for (let index = 0; index < size * size; index++) {
    const p = piece[index] ?? 0;
    const d = disc[index] ?? 0;
    const covered = p + d;
    if (covered === 0) continue;
    for (let channel = 0; channel < 3; channel++) {
      out[index * 4 + channel] = Math.round(
        (p * (ink[channel] ?? 0) + d * (discInk[channel] ?? 0)) / covered,
      );
    }
    out[index * 4 + 3] = Math.round(covered * 255);
  }
  return out;
}
