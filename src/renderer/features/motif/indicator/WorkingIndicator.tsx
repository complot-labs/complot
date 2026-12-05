import { useRef } from 'react';
import { useOffscreenMark } from '../on-screen';
import '../motif.css';

export const INDICATOR_PATTERNS = ['orbit', 'wave', 'pulse', 'scan'] as const;
export type IndicatorPattern = (typeof INDICATOR_PATTERNS)[number];
export type IndicatorSize = 12 | 14 | 16;

interface WorkingIndicatorProps {
  /** Side of the box, in pixels. */
  readonly size?: IndicatorSize;
  readonly pattern?: IndicatorPattern;
  /** Accessible name. Without it the glyph is decoration next to a label that says the same. */
  readonly label?: string;
  readonly className?: string;
}

const DOTS = [0, 1, 2, 3, 4, 5, 6, 7, 8] as const;

/**
 * The "working" glyph: three by three dots that light in a loop, in the
 * current color. The loop is CSS only (opacity, ten frames a second), so it
 * never touches the main thread; it pauses off screen and while the window is
 * hidden, and holds its rest frame under reduced motion.
 */
export function WorkingIndicator({
  size = 14,
  pattern = 'orbit',
  label,
  className,
}: WorkingIndicatorProps) {
  const ref = useRef<HTMLSpanElement>(null);
  useOffscreenMark(ref);
  const naming =
    label === undefined ? { 'aria-hidden': true } : { role: 'img', 'aria-label': label };
  return (
    <span
      ref={ref}
      className={className === undefined ? 'motif-ind' : `motif-ind ${className}`}
      data-size={size}
      data-pattern={pattern}
      {...naming}
    >
      {DOTS.map((dot) => (
        <i key={dot} />
      ))}
    </span>
  );
}
