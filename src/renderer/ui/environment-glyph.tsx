/**
 * The Environment's glyph: a list whose rows each start with a small ring, the line of a
 * list and the ring of a state joined in one mark. On the set's 24 grid, with its line.
 */
import type { CSSProperties } from 'react';

/** The three rows: a ring at the left, a line after it. */
const ROWS = [6, 12, 18] as const;
const RING = { cx: 5, r: 2 } as const;
const LINE = { from: 10, to: 20 } as const;

interface GlyphProps {
  readonly size?: number | string;
  readonly strokeWidth?: number | string;
  readonly className?: string;
  readonly style?: CSSProperties;
  readonly 'aria-hidden'?: boolean | 'true' | 'false';
  readonly focusable?: boolean | 'true' | 'false';
}

export function EnvironmentGlyph({ size = 16, strokeWidth = 1.5, className, style }: GlyphProps) {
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
      {ROWS.map((y) => (
        <g key={y}>
          <circle cx={RING.cx} cy={y} r={RING.r} />
          <path d={`M${LINE.from} ${y}H${LINE.to}`} />
        </g>
      ))}
    </svg>
  );
}
