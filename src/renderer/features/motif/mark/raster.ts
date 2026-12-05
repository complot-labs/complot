/**
 * Draws the mark into pixels. Pure arithmetic, no canvas: the icon script runs
 * it under Node and the dev page runs it in the browser, so what the page
 * shows is exactly what the icon files hold.
 */
import { cropRows, type DotRows, fitGrid, type GridLayout, isFused, readDots } from '../grid.ts';
import type { IconFrame } from './definition.ts';

export type Rgb = readonly [number, number, number];

/** Colors of the app icon's tile. Icons are files for the OS and cannot read tokens. */
export interface TileStyle {
  readonly top: Rgb;
  readonly bottom: Rgb;
  /** The hairline inside the edge, and how strong it is at the top and at the bottom. */
  readonly rim: Rgb;
  readonly rimTop: number;
  readonly rimBottom: number;
  readonly ink: Rgb;
  /** Strength of the unlit dots of the matrix, shown only on large icons. */
  readonly unlit: number;
}

export interface Badge {
  readonly color: Rgb;
}

/** Straight (not premultiplied) RGBA, `size` × `size`. */
export type Pixels = Uint8ClampedArray<ArrayBuffer>;

const SAMPLES = 6;
/** Exponent of the tile's superellipse: between a rounded square and a circle. */
export const TILE_CURVE = 5;
/** The mark's dots stand apart from three pixels up; smaller, the figure is a silhouette. */
export const MARK_MIN_DOT = 3;

type Sample = readonly [number, number, number, number];
type Shader = (x: number, y: number) => Sample | undefined;

function rasterize(size: number, shade: Shader): Pixels {
  const out: Pixels = new Uint8ClampedArray(size * size * 4);
  const count = SAMPLES * SAMPLES;
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < SAMPLES; sy++) {
        for (let sx = 0; sx < SAMPLES; sx++) {
          const sample = shade(px + (sx + 0.5) / SAMPLES, py + (sy + 0.5) / SAMPLES);
          if (sample === undefined) continue;
          r += sample[0] * sample[3];
          g += sample[1] * sample[3];
          b += sample[2] * sample[3];
          a += sample[3];
        }
      }
      if (a === 0) continue;
      const at = (py * size + px) * 4;
      out[at] = Math.round(r / a);
      out[at + 1] = Math.round(g / a);
      out[at + 2] = Math.round(b / a);
      out[at + 3] = Math.round((a / count) * 255);
    }
  }
  return out;
}

const mix = (from: number, to: number, t: number): number => from + (to - from) * t;
const mixRgb = (from: Rgb, to: Rgb, t: number): Rgb => [
  mix(from[0], to[0], t),
  mix(from[1], to[1], t),
  mix(from[2], to[2], t),
];

/** Levels of a grid of cells: 1 lit, less for dim, 0 unlit, -1 for no dot at all. */
interface Cells {
  readonly cols: number;
  readonly rows: number;
  readonly level: Float32Array;
  /** Grid coordinates of the first cell (the full matrix starts before the figure). */
  readonly col0: number;
  readonly row0: number;
}

function figureCells(rows: DotRows): Cells {
  const cols = rows[0]?.length ?? 0;
  const level = new Float32Array(cols * rows.length).fill(-1);
  for (const dot of readDots(rows)) level[dot.row * cols + dot.col] = dot.level;
  return { cols, rows: rows.length, level, col0: 0, row0: 0 };
}

function levelOf(cells: Cells, col: number, row: number): number {
  const c = col - cells.col0;
  const w = row - cells.row0;
  if (c < 0 || w < 0 || c >= cells.cols || w >= cells.rows) return -1;
  return cells.level[w * cells.cols + c] ?? -1;
}

/** Looks up the dot under a point: its level, or `undefined` between dots. */
function dotAt(x: number, y: number, layout: GridLayout, cells: Cells): number | undefined {
  const r = layout.dot / 2;
  const col = Math.round((x - layout.x - r) / layout.pitch);
  const row = Math.round((y - layout.y - r) / layout.pitch);
  const level = levelOf(cells, col, row);
  if (level < 0) return undefined;
  const dx = x - (layout.x + col * layout.pitch + r);
  const dy = y - (layout.y + row * layout.pitch + r);
  if (isFused(layout)) {
    // One silhouette: square where a neighbor continues it, round on outer corners.
    const side = dx < 0 ? -1 : 1;
    const lift = dy < 0 ? -1 : 1;
    if (levelOf(cells, col + side, row) > 0 || levelOf(cells, col, row + lift) > 0) return level;
    return dx * dx + dy * dy <= r * r ? level : undefined;
  }
  // Dots of two pixels are drawn as whole pixels: a circle that small is only a blur.
  const inside =
    layout.dot <= 2 ? Math.abs(dx) <= r && Math.abs(dy) <= r : dx * dx + dy * dy <= r * r;
  return inside ? level : undefined;
}

/** The app icon: the figure in lit dots on a dark tile. */
export function drawTileIcon(
  rows: DotRows,
  size: number,
  style: TileStyle,
  frame: IconFrame,
): Pixels {
  const figure = cropRows(rows);
  const cols = figure[0]?.length ?? 0;
  const lit = figureCells(figure);
  const { tile, at, pitch, dot } = frame;
  const layout: GridLayout = {
    pitch,
    dot,
    x: at + (tile - ((cols - 1) * pitch + dot)) / 2,
    y: at + (tile - ((figure.length - 1) * pitch + dot)) / 2,
  };
  // Every cell of the full grid, in the cropped figure's coordinates.
  const dots = readDots(rows);
  const fullCols = rows[0]?.length ?? 0;
  const all: Cells = {
    cols: fullCols,
    rows: rows.length,
    level: new Float32Array(fullCols * rows.length),
    col0: -Math.min(...dots.map((each) => each.col)),
    row0: -Math.min(...dots.map((each) => each.row)),
  };
  const matrix = frame.matrix === true;
  const half = tile / 2;
  const center = at + half;
  const rimWidth = Math.max(1, size / 128);
  const inSuper = (x: number, y: number, radius: number): boolean =>
    (Math.abs(x - center) / radius) ** TILE_CURVE + (Math.abs(y - center) / radius) ** TILE_CURVE <=
    1;

  return rasterize(size, (x, y) => {
    if (!inSuper(x, y, half)) return undefined;
    const t = (y - at) / tile;
    let color = mixRgb(style.top, style.bottom, t);
    if (!inSuper(x, y, half - rimWidth)) {
      color = mixRgb(color, style.rim, mix(style.rimTop, style.rimBottom, t));
    }
    const level = dotAt(x, y, layout, lit) ?? (matrix ? dotAt(x, y, layout, all) : undefined);
    if (level !== undefined) {
      color = mixRgb(color, style.ink, level === 0 ? style.unlit : level);
    }
    return [color[0], color[1], color[2], 1];
  });
}

/** The figure alone in one color, as large as the box allows: the tray icon. */
export function drawGlyphIcon(rows: DotRows, size: number, ink: Rgb, badge?: Badge): Pixels {
  const figure = cropRows(rows);
  const layout = fitGrid(size, figure[0]?.length ?? 0, figure.length, { minDot: MARK_MIN_DOT });
  const cells = figureCells(figure);
  // The attention dot sits in the bottom right corner, where the figure has no
  // features to lose, with a clear ring around it.
  const badgeRadius = Math.round(size * 0.19);
  const badgeX = size - badgeRadius;
  const badgeY = size - badgeRadius;
  const ring = Math.max(1, Math.round(size / 16));

  return rasterize(size, (x, y) => {
    if (badge !== undefined) {
      const distance = Math.hypot(x - badgeX, y - badgeY);
      if (distance <= badgeRadius) return [badge.color[0], badge.color[1], badge.color[2], 1];
      if (distance <= badgeRadius + ring) return undefined;
    }
    const level = dotAt(x, y, layout, cells);
    if (level === undefined) return undefined;
    return [ink[0], ink[1], ink[2], level];
  });
}
