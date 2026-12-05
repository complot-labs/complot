/**
 * The agent's computer at rest: a small landscape in the app's dots that
 * follows the time of day. Everything here is arithmetic: the same hour, size
 * and agent always give the same picture, so it is drawn once and stays.
 */

/** When the sun comes up and goes down on the wallpaper, in hours. The same everywhere, on purpose. */
const RISE = 6.5;
const SET = 19.5;

export type DayPart = 'morning' | 'day' | 'evening' | 'night';

export interface Sky {
  /** How light the sky is: 0 at night, 1 through the middle of the day. */
  readonly day: number;
  /** How warm the horizon is: it peaks at sunrise and at sunset. */
  readonly warm: number;
  readonly part: DayPart;
  /** The sun by day, the moon by night: how far across (0 to 1) and how high (0 at the horizon, 1 at the top). */
  readonly body: { readonly kind: 'sun' | 'moon'; readonly across: number; readonly up: number };
}

const clamp = (value: number, low: number, high: number): number =>
  Math.min(high, Math.max(low, value));

/** 0 before `from`, 1 after `to`, smooth between. */
function smooth(from: number, to: number, value: number): number {
  const t = clamp((value - from) / (to - from), 0, 1);
  return t * t * (3 - 2 * t);
}

/** 1 at `centre`, 0 from `width` away. */
function bump(value: number, centre: number, width: number): number {
  const t = clamp(1 - Math.abs(value - centre) / width, 0, 1);
  return t * t;
}

/** The sky at an hour of the day (0 to 24, with fractions). */
export function skyAt(hour: number): Sky {
  const h = ((hour % 24) + 24) % 24;
  const day = smooth(RISE - 1, RISE + 2.5, h) * (1 - smooth(SET - 2.5, SET + 1, h));
  const warm = clamp(bump(h, RISE, 1.6) + bump(h, SET, 1.8), 0, 1);
  const part: DayPart =
    h >= RISE - 1 && h < 11
      ? 'morning'
      : h >= 11 && h < 17
        ? 'day'
        : h >= 17 && h < SET + 1
          ? 'evening'
          : 'night';
  const up = h >= RISE && h < SET;
  const along = up ? (h - RISE) / (SET - RISE) : ((h - SET + 24) % 24) / (24 - (SET - RISE));
  return {
    day,
    warm,
    part,
    body: {
      kind: up ? 'sun' : 'moon',
      across: 0.14 + 0.72 * along,
      // The sun meets the land at both ends of the day. The moon stays clear of it: a crescent
      // cut by a ridge is a few stray dots.
      up: up ? Math.sin(Math.PI * along) : 0.2 + 0.7 * Math.sin(Math.PI * along),
    },
  };
}

/** The hour of a moment in the computer's own time, to the quarter: the picture changes that often at most. */
export function quarterHour(at: Date): number {
  return at.getHours() + Math.floor(at.getMinutes() / 15) / 4;
}

// ------------------------------------------------------------------ picture

/** What a dot is drawn with. Each ink is one color and one path. */
export const WALL_INKS = ['haze', 'star', 'halo', 'shine', 'far', 'near'] as const;
export type WallInk = (typeof WALL_INKS)[number];

export interface WallDot {
  /** The cell: column and row. */
  readonly col: number;
  readonly row: number;
  /** The dot's radius as a share of the distance between two dots (at most 0.42). */
  readonly r: number;
  readonly ink: WallInk;
}

/** A number from 0 to 1 that is always the same for the same words. */
function hash(text: string): number {
  let value = 2166136261;
  for (let index = 0; index < text.length; index++) {
    value ^= text.charCodeAt(index);
    value = Math.imul(value, 16777619);
  }
  return ((value >>> 0) % 100000) / 100000;
}

/** A number from 0 to 1 for a cell, the same every time. */
function cellNoise(col: number, row: number, salt: number): number {
  let value = Math.imul(col + 374761393, 668265263) ^ Math.imul(row + salt, 2246822519);
  value = Math.imul(value ^ (value >>> 13), 3266489917);
  return ((value ^ (value >>> 16)) >>> 0) / 4294967295;
}

/**
 * Every dot of the picture for a grid of `cols` by `rows` cells: a sky that
 * thickens toward the horizon, the sun or the moon with its light, stars when
 * it is dark, and two lines of hills. `seed` is the agent: its hills and its
 * stars are its own.
 */
export function wallDots(cols: number, rows: number, sky: Sky, seed: string): readonly WallDot[] {
  if (cols <= 0 || rows <= 0) return [];
  const a = hash(`${seed}:a`) * Math.PI * 2;
  const b = hash(`${seed}:b`) * Math.PI * 2;
  const c = hash(`${seed}:c`) * Math.PI * 2;
  const salt = Math.floor(hash(`${seed}:s`) * 9973);
  const horizon = rows * 0.7;
  const far = (col: number): number =>
    horizon + (Math.sin(col / 6.1 + a) * 0.6 + Math.sin(col / 2.7 + b) * 0.4) * rows * 0.035;
  const near = (col: number): number =>
    rows * 0.83 + (Math.sin(col / 8.3 + c) * 0.7 + Math.sin(col / 3.4 + a) * 0.3) * rows * 0.045;

  const size = clamp(Math.min(cols, rows) * 0.085, 2.2, 5);
  const bodyX = sky.body.across * cols;
  const bodyY = horizon - sky.body.up * (horizon - rows * 0.16);
  const moon = sky.body.kind === 'moon';
  const reach = size * (moon ? 1.9 : 2.7);
  const starry = clamp(1 - sky.day / 0.35, 0, 1);

  const dots: WallDot[] = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const x = col + 0.5;
      const y = row + 0.5;
      const underNear = y - near(col);
      if (underNear >= 0) {
        dots.push({ col, row, r: Math.min(0.42, 0.3 + underNear * 0.04), ink: 'near' });
        continue;
      }
      const underFar = y - far(col);
      if (underFar >= 0) {
        dots.push({ col, row, r: 0.24 + Math.min(0.1, underFar * 0.05), ink: 'far' });
        continue;
      }
      const away = Math.hypot(x - bodyX, y - bodyY);
      if (away <= size) {
        // The moon is a crescent: a second disc takes a bite out of it.
        const bitten =
          moon && Math.hypot(x - (bodyX + size * 0.55), y - (bodyY - size * 0.25)) < size * 0.9;
        if (!bitten) {
          dots.push({ col, row, r: 0.42, ink: 'shine' });
          continue;
        }
      } else if (away <= reach) {
        const fall = 1 - (away - size) / (reach - size);
        const r = 0.3 * fall ** 1.5;
        if (r >= 0.06) {
          dots.push({ col, row, r, ink: 'halo' });
          continue;
        }
      }
      if (starry > 0 && y < horizon * 0.86 && away > reach) {
        const chance = cellNoise(col, row, salt);
        if (chance < 0.034 * starry) {
          dots.push({ col, row, r: 0.1 + cellNoise(col, row, salt + 7) * 0.1, ink: 'star' });
          continue;
        }
      }
      const low = (y / horizon - 0.45) / 0.55;
      if (low > 0) {
        const r = 0.05 + 0.13 * low * low;
        if (r >= 0.07) dots.push({ col, row, r, ink: 'haze' });
      }
    }
  }
  return dots;
}

const round = (value: number): string => String(Math.round(value * 100) / 100);

/** One path per ink, each dot a circle, in units of the distance between two dots. */
export function wallPaths(dots: readonly WallDot[]): Readonly<Record<WallInk, string>> {
  const parts: Record<WallInk, string[]> = {
    haze: [],
    star: [],
    halo: [],
    shine: [],
    far: [],
    near: [],
  };
  for (const dot of dots) {
    const r = round(dot.r);
    const d = round(dot.r * 2);
    parts[dot.ink].push(
      `M${round(dot.col + 0.5 - dot.r)} ${dot.row + 0.5}a${r} ${r} 0 1 0 ${d} 0a${r} ${r} 0 1 0 -${d} 0`,
    );
  }
  return {
    haze: parts.haze.join(''),
    star: parts.star.join(''),
    halo: parts.halo.join(''),
    shine: parts.shine.join(''),
    far: parts.far.join(''),
    near: parts.near.join(''),
  };
}
