/**
 * Glyphs of our own for an ask for permission: the shield the icon set draws as a bare
 * outline, here with what the ask is about inside it. On a 16 box, one stroke of 1.5, in
 * the current color.
 *
 *   ask-waits    a keyhole, solid: the ask is open
 *   ask-allowed  a check in its place: the ask was allowed
 *
 * They take the same props as the set's glyphs (`Icon` draws them like any other); the
 * line keeps its own weight on the 16 box rather than the set's on the 24 one.
 */
import type { CSSProperties } from 'react';

const SHIELD = 'M8 1.6 13.2 3.5v4.1c0 3.3-2.1 5.8-5.2 7-3.1-1.2-5.2-3.7-5.2-7V3.5Z';
const KEYHOLE = 'M8 5.1a1.55 1.55 0 0 0-.8 2.88L6.85 10.5h2.3L8.8 7.98A1.55 1.55 0 0 0 8 5.1Z';
const CHECK = 'M5.8 8 7.4 9.6l2.9-3.2';
/** The line, on the 16 box. */
export const ASK_STROKE = 1.5;

interface GlyphProps {
  readonly size?: number | string;
  readonly strokeWidth?: number | string;
  readonly className?: string;
  readonly style?: CSSProperties;
  readonly 'aria-hidden'?: boolean | 'true' | 'false';
  readonly focusable?: boolean | 'true' | 'false';
}

function Shield({
  size = 16,
  className,
  style,
  inside,
}: GlyphProps & { readonly inside: 'keyhole' | 'check' }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={ASK_STROKE}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={className}
      style={style}
    >
      <path d={SHIELD} />
      {inside === 'keyhole' ? (
        <path d={KEYHOLE} fill="currentColor" stroke="none" />
      ) : (
        <path d={CHECK} />
      )}
    </svg>
  );
}

export function AskWaits(props: GlyphProps) {
  return <Shield {...props} inside="keyhole" />;
}

export function AskAllowed(props: GlyphProps) {
  return <Shield {...props} inside="check" />;
}
