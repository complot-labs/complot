import { useMemo } from 'react';
import { qrOf } from './qr';

/** Light around it that a camera needs to find it, in squares. */
const QUIET = 4;

export interface QrCodeProps {
  readonly text: string;
  readonly label: string;
}

/** Dark on light in every theme: a camera reads it that way and no other. */
export function QrCode({ text, label }: QrCodeProps) {
  const { path, size } = useMemo(() => {
    const rows = qrOf(text);
    let drawn = '';
    rows.forEach((line, row) => {
      line.forEach((dark, col) => {
        if (dark) drawn += `M${col} ${row}h1v1h-1z`;
      });
    });
    return { path: drawn, size: rows.length + QUIET * 2 };
  }, [text]);
  return (
    <svg
      className="phone-qr"
      viewBox={`${-QUIET} ${-QUIET} ${size} ${size}`}
      role="img"
      aria-label={label}
      shapeRendering="crispEdges"
    >
      <path d={path} />
    </svg>
  );
}
