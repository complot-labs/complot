import {
  cropRows,
  type DotRows,
  fitGrid,
  type GridLayout,
  isFused,
  placeDots,
  readDots,
} from '../grid';
import { MARK } from './definition';
import { MARK_MIN_DOT } from './raster';
import '../motif.css';

const FIGURE = cropRows(MARK);
const DOTS = readDots(FIGURE);
const COLS = FIGURE[0]?.length ?? 0;

/** The figure as one outline: square where cells meet, round on its outer corners. */
function silhouette(rows: DotRows, layout: GridLayout): string {
  const lit = (col: number, row: number): boolean => {
    const cell = rows[row]?.[col];
    return cell === '#' || cell === '+';
  };
  const p = layout.pitch;
  const k = p / 2;
  let path = '';
  rows.forEach((line, row) => {
    for (let col = 0; col < line.length; col++) {
      if (!lit(col, row)) continue;
      const x0 = layout.x + col * p;
      const y0 = layout.y + row * p;
      const x1 = x0 + p;
      const y1 = y0 + p;
      const up = lit(col, row - 1);
      const down = lit(col, row + 1);
      const left = lit(col - 1, row);
      const right = lit(col + 1, row);
      const tl = !up && !left ? k : 0;
      const tr = !up && !right ? k : 0;
      const br = !down && !right ? k : 0;
      const bl = !down && !left ? k : 0;
      const arc = (radius: number, x: number, y: number): string =>
        radius === 0 ? '' : `A${radius} ${radius} 0 0 1 ${x} ${y}`;
      path +=
        `M${x0 + tl} ${y0}H${x1 - tr}${arc(tr, x1, y0 + tr)}` +
        `V${y1 - br}${arc(br, x1 - br, y1)}` +
        `H${x0 + bl}${arc(bl, x0, y1 - bl)}` +
        `V${y0 + tl}${arc(tl, x0 + tl, y0)}Z`;
    }
  });
  return path;
}

interface AppMarkProps {
  /** Side of the box, in pixels. */
  readonly size?: number;
  /** Accessible name. Without it the mark is decoration. */
  readonly title?: string;
  readonly className?: string;
}

/**
 * The app's mark, in the current color. Everything lands on whole pixels: from
 * 20 px up the dots stand apart, below that the figure is a crisp silhouette.
 */
export function AppMark({ size = 16, title, className }: AppMarkProps) {
  const layout = fitGrid(size, COLS, FIGURE.length, { minDot: MARK_MIN_DOT });
  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      fill="currentColor"
      role={title === undefined ? undefined : 'img'}
      aria-label={title}
      aria-hidden={title === undefined ? true : undefined}
      focusable="false"
      className={className === undefined ? 'motif-mark' : `motif-mark ${className}`}
    >
      {isFused(layout) ? (
        <path d={silhouette(FIGURE, layout)} />
      ) : (
        placeDots(DOTS, layout).map((dot) => (
          <circle
            key={`${dot.cx},${dot.cy}`}
            cx={dot.cx}
            cy={dot.cy}
            r={dot.r}
            opacity={dot.level}
          />
        ))
      )}
    </svg>
  );
}
