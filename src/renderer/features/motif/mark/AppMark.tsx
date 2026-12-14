import { markFor, markPath } from './definition';
import '../motif.css';

interface AppMarkProps {
  /** Side of the box, in pixels. */
  readonly size?: number;
  /** Accessible name. Without it the mark is decoration. */
  readonly title?: string;
  readonly className?: string;
}

/** The device pixels a box of `size` takes on this display. */
function devicePixels(size: number): number {
  return typeof window === 'undefined' ? size : Math.round(size * window.devicePixelRatio);
}

/**
 * The app's mark as a vector, in the current color: one path, one ink. When
 * the box lands on a size with a drawing of its own (16, 20, 24, 32, 40, 48
 * device pixels) that drawing is used, so every edge falls on a whole pixel;
 * any other size scales the 24 box.
 */
export function AppMark({ size = 16, title, className }: AppMarkProps) {
  const { box, mark } = markFor(devicePixels(size));
  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${box} ${box}`}
      fill="currentColor"
      role={title === undefined ? undefined : 'img'}
      aria-label={title}
      aria-hidden={title === undefined ? true : undefined}
      focusable="false"
      className={className === undefined ? 'motif-mark' : `motif-mark ${className}`}
    >
      <path d={markPath(mark)} />
    </svg>
  );
}
