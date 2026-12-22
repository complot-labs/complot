/**
 * What the backdrop draws, in numbers. One canvas pixel is one grain cell; a
 * scene says how many cells there are and where nothing may be drawn, a moment
 * says where the swells are. The same arithmetic runs in the worker's fragment
 * shader and in its software fallback.
 *
 * The backdrop is a glow: a soft light in the ink (or the accent), heaviest
 * past one corner of the box and almost nothing across the middle, laid down
 * as a fine grain so it never bands. It is still at rest. A press on the
 * background swells the light there for a moment and lets it settle.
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
  /** Where the greeting and the composer are: the dissolve leaves from the last of them. */
  readonly zones: readonly Zone[];
}

/** One swell: where it was pressed, in cells, and the seconds since; a negative age is no swell. */
export interface Wave {
  readonly x: number;
  readonly y: number;
  readonly age: number;
}

export interface Moment {
  /** The swells still alive, newest last; at most `MAX_WAVES`. */
  readonly waves: readonly Wave[];
  /** How far the dissolve is, 0 to 1, and where it starts (the composer), in cells. */
  readonly dissolve: number;
  readonly originX: number;
  readonly originY: number;
}

export const REST: Moment = {
  waves: [],
  dissolve: 0,
  originX: 0,
  originY: 0,
};

/** The most zones a scene holds. */
export const MAX_ZONES = 4;
/** The most swells alive at once: a fourth press takes the place of the oldest. */
export const MAX_WAVES = 3;

/** Design values. Distances in CSS pixels, places as shares of the box. */
export const TUNING = {
  /** Where the light comes from: past the bottom right corner, so its source is never on screen. */
  anchorX: 0.98,
  anchorY: 1.16,
  /**
   * How far it reaches, as a share of the box's diagonal (where it is down to about a third): the
   * corner and no more. The greeting and the box stand on the plain surface, and it is gone well
   * before the window's strip, so nothing has to cut it there.
   */
  reach: 0.3,
  /** The size of the clouds that break its edge, large and small. */
  cloud: 460,
  cloudFine: 170,
  /** How the light falls from the corner: above 1 it gathers there and leaves the middle dark. */
  gamma: 1.7,
  /** How fast the light saturates toward its brightest: softly, so it never flattens into a plateau. */
  knee: 1.8,
  /** How many steps of brightness the grain has. */
  levels: 8,
  /** How much of a cell is the grain, and how much a smooth wash under it. */
  grain: 0.12,
  /**
   * A swell: the radius it starts at and the one it grows to, how long it lives (seconds), how
   * long it takes to come up, and how much light it adds at its heart.
   */
  swellFrom: 60,
  swellTo: 380,
  swellLife: 2.6,
  swellRise: 0.18,
  swellGain: 0.9,
} as const;

/** The size of a grain cell on screen for the Grain setting (3, 4 or 5), in CSS pixels: 2, 3 or 4. */
export function cellSize(grain: number): number {
  return Math.max(2, Math.round(grain) - 1);
}

/** How many cells a box of CSS pixels holds. */
export function cellsFor(pixels: number, cell: number): number {
  return Math.max(1, Math.ceil(pixels / cell));
}
