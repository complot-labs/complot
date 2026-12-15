/**
 * A glyph of our own for a sub-agent: a spark that branches off a point, the work handed on
 * from the thread to an agent of its own. Drawn on the set's 24 grid with the set's line (the
 * stroke `Icon` passes), round ends and joins, in the current color, so it sits among the
 * set's glyphs as one of them.
 */
import type { CSSProperties } from 'react';

/** Where the work comes from: the thread. */
const ORIGIN = { cx: 6, cy: 5.5, r: 2.5 } as const;
/** The line from it, turning into the spark's left point. */
const BRANCH = 'M6 8v3a3.5 3.5 0 0 0 3.5 3.5';
/** The spark: four points, its sides drawn in. */
const SPARK =
  'M15.5 8.5Q16.2 13.8 21.5 14.5Q16.2 15.2 15.5 20.5Q14.8 15.2 9.5 14.5Q14.8 13.8 15.5 8.5Z';

interface GlyphProps {
  readonly size?: number | string;
  readonly strokeWidth?: number | string;
  readonly className?: string;
  readonly style?: CSSProperties;
  readonly 'aria-hidden'?: boolean | 'true' | 'false';
  readonly focusable?: boolean | 'true' | 'false';
}

export function SubagentGlyph({ size = 16, strokeWidth = 1.5, className, style }: GlyphProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={className}
      style={style}
    >
      <circle {...ORIGIN} />
      <path d={BRANCH} />
      <path d={SPARK} />
    </svg>
  );
}
