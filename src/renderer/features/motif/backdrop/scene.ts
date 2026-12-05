/**
 * What the backdrop draws, in numbers. One canvas pixel is one dot cell; a
 * scene says how many cells there are and where nothing may be drawn, a moment
 * says what time it is and where the pointer is. The same arithmetic runs in
 * the worker's fragment shader, in its software fallback and in the thumbs.
 */

/** The variants that are drawn by the worker. `still` is plain CSS and `none` is nothing. */
export const DRAWN_VARIANTS = ['field', 'matrix', 'picture'] as const;
export type DrawnVariant = (typeof DRAWN_VARIANTS)[number];

/** A rectangle, in cells. */
export interface Zone {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** A picture reduced to brightness: one byte per sample, row by row. */
export interface LuminanceMap {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

export interface Scene {
  readonly variant: DrawnVariant;
  readonly cols: number;
  readonly rows: number;
  /** The size of a cell on screen, in CSS pixels: distances are designed in pixels. */
  readonly cell: number;
  /** Where the greeting and the composer are: nothing is drawn there. */
  readonly zones: readonly Zone[];
  /** Picture only: dots mark the dark parts instead of the bright ones (ink on a light theme). */
  readonly invert: boolean;
  readonly picture?: LuminanceMap;
  /** Picture only: the tile of stipple thresholds, one byte per cell, square. */
  readonly stipple?: Uint8Array;
}

export interface Moment {
  /** Seconds. */
  readonly time: number;
  /** The pointer, in cells, and how much of its light is on (0 to 1). */
  readonly pointerX: number;
  readonly pointerY: number;
  readonly light: number;
  /** The last click on empty space, in cells, and the seconds since; a negative age is no ripple. */
  readonly rippleX: number;
  readonly rippleY: number;
  readonly rippleAge: number;
  /** How far the dissolve is, 0 to 1, and where it starts (the composer), in cells. */
  readonly dissolve: number;
  readonly originX: number;
  readonly originY: number;
}

export const REST: Moment = {
  time: 0,
  pointerX: 0,
  pointerY: 0,
  light: 0,
  rippleX: 0,
  rippleY: 0,
  rippleAge: -1,
  dissolve: 0,
  originX: 0,
  originY: 0,
};

/** The most zones a scene holds. */
export const MAX_ZONES = 4;

/** Design distances, in CSS pixels. */
export const TUNING = {
  /** How far from an edge of the box the dots reach full strength. */
  vignetteX: 180,
  vignetteY: 130,
  /** How far outside a zone the dots reach full strength; a picture keeps closer, to stay readable. */
  feather: 120,
  featherPicture: 72,
  /** The size of one unit of the slowest noise. */
  noise: 300,
  /** The radius of the light that follows the pointer. */
  lightField: 180,
  lightMatrix: 140,
  /** A click's ripple: its speed (per second), the width of its ring, how long it lasts (seconds). */
  rippleSpeed: 560,
  rippleWidth: 46,
  rippleLife: 1.2,
  /** The distance between the dots of the matrix, in dot sizes. */
  matrixPitch: 3.5,
} as const;

/** The distance between dot cells on screen for a variant and a dot size, in CSS pixels. */
export function cellSize(variant: DrawnVariant | 'still', dotSize: number): number {
  return variant === 'matrix' ? Math.round(dotSize * TUNING.matrixPitch) : dotSize;
}

/** How many cells a box of CSS pixels holds. */
export function cellsFor(pixels: number, cell: number): number {
  return Math.max(1, Math.ceil(pixels / cell));
}
