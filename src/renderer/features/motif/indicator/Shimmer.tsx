import { type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useOffscreenMark } from '../on-screen';
import { shimmerRegistry } from './shimmer-registry';
import '../motif.css';

interface ShimmerProps {
  readonly children: ReactNode;
  readonly className?: string;
}

/**
 * A label with a band of light sweeping across it. The band is a second copy
 * of the label inside a moving window: the window slides one way and the copy
 * slides back by the same amount, so only two transforms change and nothing
 * repaints. At most one shimmer runs at a time: the newest one mounted. The
 * others show their label still.
 */
export function Shimmer({ children, className }: ShimmerProps) {
  const ref = useRef<HTMLSpanElement>(null);
  const [id] = useState(() => Symbol('shimmer'));
  useEffect(() => shimmerRegistry.claim(id), [id]);
  const active = useSyncExternalStore(shimmerRegistry.subscribe, () =>
    shimmerRegistry.isActive(id),
  );
  useOffscreenMark(ref);
  return (
    <span
      ref={ref}
      className={className === undefined ? 'motif-shimmer' : `motif-shimmer ${className}`}
      data-active={active}
    >
      {children}
      {active && (
        <span className="motif-shimmer-window" aria-hidden="true">
          <span className="motif-shimmer-light">{children}</span>
        </span>
      )}
    </span>
  );
}
