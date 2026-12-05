/**
 * The app's mark. This is the one definition: the interface draws it through
 * `AppMark` and `scripts/make-icons.ts` generates every icon file from it.
 * Keep this module free of imports that need a browser.
 */
import type { DotRows } from '../grid.ts';

/**
 * A calm little being on the 7 × 7 grid: a dome with two eyes, kept inside the
 * inner 5 × 5 so the outer ring stays free (the unlit dots of the icon tile at
 * large sizes, plain margin at small ones).
 */
export const MARK: DotRows = [
  '.......',
  '..###..',
  '.#####.',
  '.#.#.#.',
  '.#####.',
  '.#####.',
  '.......',
];

export const MARK_GRID = 7;

/**
 * Icon colors. Icon files cannot read tokens, so these repeat the dark seeds of
 * the design language: the surface for the tile, the ink for the dots.
 */
export const ICON_INK = [243, 243, 243] as const;
export const ICON_TILE = {
  top: [36, 36, 36],
  bottom: [16, 16, 16],
  rim: ICON_INK,
  rimTop: 0.2,
  rimBottom: 0.07,
  ink: ICON_INK,
  unlit: 0.09,
} as const;

/** Tray glyphs: light dots for a dark taskbar, dark dots for a light one. */
export const TRAY_INK = {
  'on-dark': [255, 255, 255],
  'on-light': [20, 20, 20],
} as const;
/** The attention dot of the tray icon: the warning color of each theme. */
export const TRAY_ATTENTION = {
  'on-dark': [227, 163, 62],
  'on-light': [168, 101, 10],
} as const;

export type TrayTone = keyof typeof TRAY_INK;

/**
 * How the app icon is built at each size, tuned by hand on the pixel grid.
 * `tile` is the side of the dark tile and `at` its offset from the corner;
 * the figure is centered in it with the given pitch and dot. Tile and figure
 * always share parity, so the figure is centered to the pixel. A dot as large
 * as the pitch fuses the figure into a silhouette (the small sizes); `matrix`
 * also shows the unlit dots of the whole grid (the large ones).
 */
export const ICON_FRAMES = {
  16: { tile: 16, at: 0, pitch: 2, dot: 2 },
  20: { tile: 18, at: 1, pitch: 2, dot: 2 },
  24: { tile: 23, at: 0, pitch: 3, dot: 3 },
  32: { tile: 31, at: 0, pitch: 4, dot: 3 },
  40: { tile: 36, at: 2, pitch: 5, dot: 4 },
  48: { tile: 44, at: 2, pitch: 6, dot: 4 },
  64: { tile: 58, at: 3, pitch: 8, dot: 6 },
  128: { tile: 116, at: 6, pitch: 15, dot: 10, matrix: true },
  256: { tile: 232, at: 12, pitch: 30, dot: 22, matrix: true },
  512: { tile: 464, at: 24, pitch: 60, dot: 44, matrix: true },
} as const satisfies Record<number, IconFrame>;

export interface IconFrame {
  readonly tile: number;
  readonly at: number;
  readonly pitch: number;
  readonly dot: number;
  readonly matrix?: boolean;
}

export type IconSize = keyof typeof ICON_FRAMES;
/** The sizes inside `icon.ico`. */
export const ICON_SIZES = [
  16, 20, 24, 32, 40, 48, 64, 128, 256,
] as const satisfies readonly IconSize[];
/** The sizes inside each tray icon: 100 % to 300 % display scaling. */
export const TRAY_SIZES = [16, 20, 24, 32, 40, 48] as const;
