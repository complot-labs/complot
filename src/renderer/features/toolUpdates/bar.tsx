/**
 * The bar of an update that runs: with no amount yet, a short stretch that sweeps the track;
 * once the tool reports a percent, a fill to that amount. Drawn the same under a row at the
 * foot of the left column and under an Accounts card. CSS only: the sweep is a stepped
 * transform that stops while the window is hidden or in the background and under reduced
 * motion; the fill moves only when the percent changes.
 */
import type { CSSProperties } from 'react';

export function UpdateBar({
  progress,
  label,
}: {
  /** The percent the tool reports, or `null` while it reports none. */
  readonly progress: number | null;
  /** What runs, for assistive technology. */
  readonly label: string;
}) {
  const known = progress !== null;
  const amount = known ? Math.min(100, Math.max(0, progress)) : 0;
  return (
    <div
      className="tu-bar"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={known ? amount : undefined}
      data-amount={known ? '' : undefined}
      style={known ? ({ '--tu-amount': amount / 100 } as CSSProperties) : undefined}
    >
      <span className="tu-bar-fill" />
    </div>
  );
}
