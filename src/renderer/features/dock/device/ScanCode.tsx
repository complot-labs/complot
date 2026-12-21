import { useMemo } from 'react';
import { qrMatrix } from '../../../../shared/qr';

/** Light modules around the code, as the standard asks, so a camera finds its edges. */
const QUIET = 4;

/**
 * The code Expo's phone app scans to open the same server, drawn here from
 * the address the server announced; nothing is sent anywhere to draw it.
 * Under it, the address itself, and one line that says what to scan with.
 */
export function ScanCode({ link, line }: { readonly link: string; readonly line: string }) {
  const drawn = useMemo(() => {
    const matrix = qrMatrix(link);
    if (matrix === null) return null;
    let path = '';
    matrix.forEach((row, y) => {
      row.forEach((dark, x) => {
        if (dark) path += `M${x + QUIET} ${y + QUIET}h1v1h-1z`;
      });
    });
    return { size: matrix.length + QUIET * 2, path };
  }, [link]);
  if (drawn === null) return null;
  return (
    <div className="dv-code">
      <svg
        viewBox={`0 0 ${drawn.size} ${drawn.size}`}
        role="img"
        aria-label={link}
        shapeRendering="crispEdges"
      >
        <rect className="dv-code-light" width={drawn.size} height={drawn.size} />
        <path className="dv-code-dark" d={drawn.path} />
      </svg>
      <p className="ui-empty-line">{line}</p>
      <p className="dv-code-link">{link}</p>
    </div>
  );
}
