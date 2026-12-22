import { useEffect, useRef } from 'react';
import { paceStats, stepWhileSeen } from '../../../lib/pacer';
import {
  COARSE,
  framesOf,
  INDICATOR_FRAME_MS,
  type IndicatorPattern,
  isCoarse,
  levelAt,
} from './patterns';
import '../motif.css';

export { INDICATOR_PATTERNS, type IndicatorPattern } from './patterns';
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

/** How many loops of the window are stepped right now, and how many frames were shown so far. */
export function indicatorStats(): { loops: number; ticks: number } {
  const { live, frames } = paceStats();
  return { loops: live, ticks: frames };
}

/**
 * The sign of work: nine dots and one light, in the current color (what each
 * path of the light says is in `patterns.ts`). Only the opacity of the dots
 * changes, eight times a second while it thinks or writes, four while a step
 * runs and in a list, on the window's one pace (`pacer.ts`): every sign on screen, the light over
 * a word and the seconds a thread counts change in the same picture. A dot is
 * written only when its level changes. Nothing runs off screen, while the
 * window is hidden or covered, or while it is in the background, and under
 * reduced motion the sign holds its rest frame.
 */
export function WorkingIndicator({
  size = 14,
  pattern = 'work',
  label,
  className,
}: WorkingIndicatorProps) {
  const ref = useRef<HTMLSpanElement>(null);
  const { step, from } = isCoarse(pattern, size) ? COARSE : { step: 1, from: 0 };

  useEffect(() => {
    const element = ref.current;
    if (element === null) return;
    const dots = Array.from(element.children) as HTMLElement[];
    const frames = framesOf(pattern);
    // Start from the rest frame whatever the last loop left on the dots.
    dots.forEach((dot, index) => {
      dot.style.opacity = String(levelAt(pattern, index, from));
    });
    let shown = from;
    const show = (frame: number): void => {
      const next = (frame * step + from) % frames;
      dots.forEach((dot, index) => {
        const level = levelAt(pattern, index, next);
        if (level !== levelAt(pattern, index, shown)) dot.style.opacity = String(level);
      });
      shown = next;
    };
    return stepWhileSeen(element, INDICATOR_FRAME_MS * step, show);
  }, [pattern, step, from]);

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
        <i key={dot} style={{ opacity: levelAt(pattern, dot, from) }} />
      ))}
    </span>
  );
}
