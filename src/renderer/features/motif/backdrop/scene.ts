/**
 * What the backdrop draws, in numbers. One canvas pixel is one dot cell; a
 * scene says how many cells there are and where nothing may be drawn, a moment
 * says what time it is, where the pointer is and where the waves are. The same
 * arithmetic runs in the worker's fragment shader and in its software fallback.
 *
 * The backdrop is one grid of round dots whose brightness breathes at rest. A
 * press on the background sends a wave through the dots from that point: a
 * bright crest with a softer wake, crossing the whole box and dying away.
 */

/** A rectangle, in cells. */
export interface Zone {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface Scene {
  readonly cols: number;
  readonly rows: number;
  /** The size of a cell on screen, in CSS pixels: distances are designed in pixels. */
  readonly cell: number;
  /** Where the greeting and the composer are: nothing is drawn there. */
  readonly zones: readonly Zone[];
}

/** One wave: where it started, in cells, and the seconds since; a negative age is no wave. */
export interface Wave {
  readonly x: number;
  readonly y: number;
  readonly age: number;
}

export interface Moment {
  /** Seconds. */
  readonly time: number;
  /** The pointer, in cells, and how much of its light is on (0 to 1). */
  readonly pointerX: number;
  readonly pointerY: number;
  readonly light: number;
  /** The waves still crossing the box, newest last; at most `MAX_WAVES`. */
  readonly waves: readonly Wave[];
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
  waves: [],
  dissolve: 0,
  originX: 0,
  originY: 0,
};

/** The most zones a scene holds. */
export const MAX_ZONES = 4;
/** The most waves crossing at once: a fourth press takes the place of the oldest. */
export const MAX_WAVES = 3;

/** Design distances, in CSS pixels. */
export const TUNING = {
  /** How far from an edge of the box the dots reach full strength. */
  vignetteX: 180,
  vignetteY: 130,
  /** How far outside a zone the dots reach full strength. */
  feather: 120,
  /** The size of one unit of the slowest noise. */
  noise: 300,
  /** The radius of the light that follows the pointer. */
  light: 140,
  /**
   * A wave: its speed (per second), the width of its ring, the width of the softer wake behind
   * it and how much of the ring's strength the wake keeps, how long it lasts (seconds).
   */
  waveSpeed: 520,
  waveCrest: 40,
  waveWake: 120,
  wakeShare: 0.3,
  waveLife: 3.6,
  /** The distance between the dots, in dot sizes. */
  pitch: 3.5,
} as const;

/** The distance between dot cells on screen for a dot size, in CSS pixels. */
export function cellSize(dotSize: number): number {
  return Math.round(dotSize * TUNING.pitch);
}

/** How many cells a box of CSS pixels holds. */
export function cellsFor(pixels: number, cell: number): number {
  return Math.max(1, Math.ceil(pixels / cell));
}
