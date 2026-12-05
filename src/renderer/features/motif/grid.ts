/**
 * Dot grids, the family's common ground: a figure is rows of characters and a
 * layout says where its dots land on the pixel grid.
 */

/** Rows of equal length: `#` is a lit dot, `+` a dim one, anything else is empty. */
export type DotRows = readonly string[];

export interface GridDot {
  readonly col: number;
  readonly row: number;
  /** 1 for a lit dot, `DIM_LEVEL` for a dim one. */
  readonly level: number;
}

export const DIM_LEVEL = 0.38;

export function readDots(rows: DotRows): GridDot[] {
  const dots: GridDot[] = [];
  rows.forEach((line, row) => {
    for (let col = 0; col < line.length; col++) {
      const cell = line[col];
      if (cell === '#') dots.push({ col, row, level: 1 });
      else if (cell === '+') dots.push({ col, row, level: DIM_LEVEL });
    }
  });
  return dots;
}

/** The smallest rows that still hold every dot (empty borders removed). */
export function cropRows(rows: DotRows): DotRows {
  const dots = readDots(rows);
  if (dots.length === 0) return rows;
  const cols = dots.map((dot) => dot.col);
  const lines = dots.map((dot) => dot.row);
  const left = Math.min(...cols);
  const right = Math.max(...cols);
  return rows
    .slice(Math.min(...lines), Math.max(...lines) + 1)
    .map((line) => line.slice(left, right + 1));
}

export interface GridLayout {
  /** Distance between dot centers, in pixels. */
  readonly pitch: number;
  /** Dot diameter, in pixels. */
  readonly dot: number;
  /** Left edge of the first column's dot and top edge of the first row's dot. */
  readonly x: number;
  readonly y: number;
}

/** The share of the pitch a dot takes when there is room to choose. */
const DUTY = 0.72;
/** Below this pitch every dot must sit on whole pixels to stay crisp. */
const SNAP_BELOW = 6;

export interface FitOptions {
  /** The share of the box the grid may take. */
  readonly fill?: number;
  /**
   * The smallest dot worth drawing apart. When the box only has room for
   * smaller ones the dots fuse instead (dot = pitch): a silhouette reads
   * better than specks.
   */
  readonly minDot?: number;
}

/** True when the dots of a layout touch: the figure is drawn as one silhouette. */
export function isFused(layout: GridLayout): boolean {
  return layout.dot >= layout.pitch;
}

/**
 * Fits `cols` × `rows` dots into a `size` pixel box. Pitch and dot are whole
 * pixels, so every dot rasterizes the same; small dots are also snapped to the
 * pixel grid (at the cost of half a pixel of centering when the leftover is
 * odd).
 */
export function fitGrid(
  size: number,
  cols: number,
  rows: number,
  { fill = 1, minDot = 2 }: FitOptions = {},
): GridLayout {
  const cells = Math.max(cols, rows);
  const room = size * fill;
  let pitch = Math.floor(room / (cells - 1 + 0.6));
  let dot = 0;
  if (pitch === 2) {
    dot = 1;
  } else if (pitch >= 3) {
    const ideal = pitch * DUTY;
    const most = Math.min(pitch - 1, Math.floor(room - (cells - 1) * pitch));
    dot = Math.max(1, Math.min(most, Math.round(ideal)));
    // Prefer the dot whose leftover splits evenly, when it stays a believable dot.
    if ((size - (cells - 1) * pitch - dot) % 2 !== 0) {
      const options = [dot + 1, dot - 1].filter(
        (option) => option <= most && option >= Math.ceil(pitch * 0.6),
      );
      const closest = options.sort((x, y) => Math.abs(x - ideal) - Math.abs(y - ideal))[0];
      if (closest !== undefined) dot = closest;
    }
  }
  if (dot < minDot) {
    pitch = Math.max(1, Math.floor(room / cells));
    dot = pitch;
  }
  const place = (count: number): number => {
    const start = (size - ((count - 1) * pitch + dot)) / 2;
    return pitch < SNAP_BELOW ? Math.floor(start) : start;
  };
  return { pitch, dot, x: place(cols), y: place(rows) };
}

export interface PlacedDot {
  readonly cx: number;
  readonly cy: number;
  readonly r: number;
  readonly level: number;
}

export function placeDots(dots: readonly GridDot[], layout: GridLayout): PlacedDot[] {
  const r = layout.dot / 2;
  return dots.map((dot) => ({
    cx: layout.x + dot.col * layout.pitch + r,
    cy: layout.y + dot.row * layout.pitch + r,
    r,
    level: dot.level,
  }));
}
