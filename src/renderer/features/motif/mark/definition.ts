/**
 * The app's mark. This is the one definition: the interface draws it through
 * `AppMark` and `scripts/make-icons.ts` generates every icon file from it.
 * Keep this module free of imports that need a browser.
 *
 * The mark is two parts in one ink: a rounded square with its lower right
 * corner cut out (the piece: the agents' work, handed back as one) and a disc
 * that sits in the cut and completes the square (the person). Every drawing of
 * it, at every size, is the same five measures.
 */

/**
 * One drawing of the mark, in pixels or in units of a view box. The piece is a
 * square of side `arm + gap + disc` whose lower right corner is cut away; the
 * disc sits in the cut, `gap` from both arms. The corners follow from the
 * measures: the three outer corners take the disc's radius, the two ends of
 * the arms half the gap, and the corner inside the cut the whole gap.
 */
export interface MarkDrawing {
  /** Left and top edge of the piece. */
  readonly x: number;
  readonly y: number;
  /** Thickness of each of the piece's two arms. */
  readonly arm: number;
  /** The space between the piece and the disc. */
  readonly gap: number;
  /** The disc's diameter. */
  readonly disc: number;
  /** How far the disc's radius grows past its square, so the disc looks as large as it is. */
  readonly swell: number;
}

/** The side of the square the piece and the disc make together. */
export const markSide = (mark: MarkDrawing): number => mark.arm + mark.gap + mark.disc;

/** The radii of a drawing's corners, all derived from the disc and the gap. */
export function markCorners(mark: MarkDrawing): {
  readonly outer: number;
  readonly end: number;
  readonly inner: number;
} {
  return { outer: mark.disc / 2, end: mark.gap / 2, inner: mark.gap };
}

/** Center and radius of the disc. */
export function markDisc(mark: MarkDrawing): {
  readonly cx: number;
  readonly cy: number;
  readonly r: number;
} {
  const offset = mark.arm + mark.gap + mark.disc / 2;
  return { cx: mark.x + offset, cy: mark.y + offset, r: mark.disc / 2 + mark.swell };
}

/** The view box the mark is designed on. */
export const MARK_BOX = 24;

/** The mark on its 24 box: arm 8, gap 2, disc 10 (4 : 1 : 5), the disc swollen by a tenth. */
export const MARK: MarkDrawing = { x: 2, y: 2, arm: 8, gap: 2, disc: 10, swell: 0.1 };

/**
 * Its own drawing for 16 px, on whole pixels: arm 6, gap 1, disc 7, one pixel
 * of margin. Small sizes follow this one, not a scaled `MARK`.
 */
export const MARK_16: MarkDrawing = { x: 1, y: 1, arm: 6, gap: 1, disc: 7, swell: 0 };

/** `MARK` scaled by `scale`, its piece placed at (`at`, `at`). */
export function scaledMark(scale: number, at: number): MarkDrawing {
  return {
    x: at,
    y: at,
    arm: MARK.arm * scale,
    gap: MARK.gap * scale,
    disc: MARK.disc * scale,
    swell: MARK.swell * scale,
  };
}

/**
 * The mark alone, tuned by hand for each pixel size: straight edges on whole
 * pixels, the disc's center on a pixel's center or corner so it rasterizes
 * round, and at least one clear pixel between piece and disc. The tray draws
 * these, and `AppMark` uses one whenever its box is one of these sizes.
 */
export const GLYPH_FRAMES = {
  16: MARK_16,
  20: { x: 1, y: 1, arm: 7, gap: 2, disc: 9, swell: 0 },
  24: { ...MARK, swell: 0 },
  32: { x: 2, y: 2, arm: 11, gap: 3, disc: 14, swell: 0 },
  40: { x: 2, y: 2, arm: 14, gap: 4, disc: 18, swell: 0 },
  48: { x: 3, y: 3, arm: 17, gap: 4, disc: 21, swell: 0 },
} as const satisfies Record<number, MarkDrawing>;

export type GlyphSize = keyof typeof GLYPH_FRAMES;

/** The drawing for a box of `size` pixels, and the view box it is drawn in. */
export function markFor(size: number): { readonly box: number; readonly mark: MarkDrawing } {
  const hinted = (GLYPH_FRAMES as Readonly<Record<number, MarkDrawing>>)[size];
  return hinted === undefined ? { box: MARK_BOX, mark: MARK } : { box: size, mark: hinted };
}

/**
 * Icon colors. Icon files cannot read tokens, so these are written here: the
 * dark tile, its hairline rim (strong at the top, faint in the middle, a
 * little stronger again at the foot) and the ink of the mark.
 */
export const ICON_INK = [243, 243, 243] as const;
export const ICON_TILE = {
  top: [42, 42, 42],
  bottom: [15, 15, 15],
  rim: [255, 255, 255],
  rimTop: 0.22,
  rimMiddle: 0.06,
  rimBottom: 0.1,
  ink: ICON_INK,
} as const;

/** Tray glyphs: a light mark for a dark taskbar, a dark one for a light taskbar. */
export const TRAY_INK = {
  'on-dark': [255, 255, 255],
  'on-light': [20, 20, 20],
} as const;
/**
 * The disc of the tray glyph while something waits for the person: the
 * seeds of `--warn-mark` (a warning drawn as a mark, not as text) of each
 * theme. The only place the disc takes a color. At 16 px the darker amber
 * once used on a light taskbar read as brown beside the near-black piece.
 */
export const TRAY_ATTENTION = {
  'on-dark': [227, 163, 62],
  'on-light': [194, 122, 12],
} as const;

export type TrayTone = keyof typeof TRAY_INK;

export interface IconFrame {
  readonly tile: number;
  readonly at: number;
  readonly mark: MarkDrawing;
}

/**
 * How the app icon is built at each size: the dark tile (`tile` its side,
 * `at` its offset from the corner) and the mark inside it. Up to 48 px every
 * measure is whole pixels, tuned by hand; from 64 px up the mark is `MARK`
 * scaled, its straight edges still on whole pixels, sitting a little toward
 * the disc because the piece's weight is up and to the left.
 */
export const ICON_FRAMES = {
  16: { tile: 16, at: 0, mark: { x: 3, y: 3, arm: 4, gap: 1, disc: 5, swell: 0 } },
  20: { tile: 20, at: 0, mark: { x: 4, y: 4, arm: 5, gap: 1, disc: 6, swell: 0 } },
  24: { tile: 22, at: 1, mark: { ...MARK_16, x: 5, y: 5 } },
  32: { tile: 30, at: 1, mark: { x: 7, y: 7, arm: 7, gap: 2, disc: 9, swell: 0 } },
  40: { tile: 36, at: 2, mark: { x: 9, y: 9, arm: 9, gap: 2, disc: 11, swell: 0 } },
  48: { tile: 44, at: 2, mark: { x: 11, y: 11, arm: 10, gap: 3, disc: 13, swell: 0 } },
  64: { tile: 58, at: 3, mark: scaledMark(1.75, 15) },
  128: { tile: 116, at: 6, mark: scaledMark(3.5, 30) },
  256: { tile: 232, at: 12, mark: scaledMark(7, 60) },
  512: { tile: 464, at: 24, mark: scaledMark(14, 120) },
} as const satisfies Record<number, IconFrame>;

export type IconSize = keyof typeof ICON_FRAMES;
/** The sizes inside `icon.ico`. */
export const ICON_SIZES = [
  16, 20, 24, 32, 40, 48, 64, 128, 256,
] as const satisfies readonly IconSize[];
/** The sizes inside each tray icon: 100 % to 300 % display scaling. */
export const TRAY_SIZES = [16, 20, 24, 32, 40, 48] as const satisfies readonly GlyphSize[];

const trim = (value: number): string => String(Math.round(value * 1000) / 1000);

/**
 * The drawing as SVG path data: the piece, then the disc. For `MARK` and
 * `MARK_16` this is, character for character, the path of the approved files.
 */
export function markPath(mark: MarkDrawing): string {
  const { x, y, arm } = mark;
  const side = markSide(mark);
  const { outer: r, end: e, inner: k } = markCorners(mark);
  const right = x + side;
  const bottom = y + side;
  const armX = x + arm;
  const armY = y + arm;
  const n = (...values: number[]): string => values.map(trim).join(' ');
  const arc = (radius: number, sweep: 0 | 1, toX: number, toY: number): string =>
    `A${n(radius, radius)} 0 0 ${sweep} ${n(toX, toY)}`;
  const piece =
    `M${n(x, y + r)}${arc(r, 1, x + r, y)}` +
    `L${n(right - r, y)}${arc(r, 1, right, y + r)}` +
    `L${n(right, armY - e)}${arc(e, 1, right - e, armY)}` +
    `L${n(armX + k, armY)}${arc(k, 0, armX, armY + k)}` +
    `L${n(armX, bottom - e)}${arc(e, 1, armX - e, bottom)}` +
    `L${n(x + r, bottom)}${arc(r, 1, x, bottom - r)}Z`;
  const { cx, cy, r: radius } = markDisc(mark);
  const disc =
    `M${n(cx - radius, cy)}A${n(radius, radius)} 0 1 0 ${n(cx + radius, cy)}` +
    `A${n(radius, radius)} 0 1 0 ${n(cx - radius, cy)}Z`;
  return piece + disc;
}
