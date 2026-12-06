import { type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { stepWhileSeen } from '../../../lib/pacer';
import { shimmerRegistry } from './shimmer-registry';
import { SHIMMER_FRAME_MS, shimmerAt } from './shimmer-steps';
import '../motif.css';

interface ShimmerProps {
  readonly children: ReactNode;
  readonly className?: string;
}

/**
 * A label with a band of light sweeping across it. The band is a second copy
 * of the label inside a moving window: the window slides one way and the copy
 * slides back by the same amount, so only two transforms change and nothing
 * repaints. The sweep is held pictures on the window's one pace (eight a
 * second), not an animation the display would sample at its own rate. At most
 * one shimmer runs at a time: the newest one mounted. The others show their
 * label still. Nothing moves off screen, in a hidden or background window, or
 * under reduced motion.
 */
export function Shimmer({ children, className }: ShimmerProps) {
  const ref = useRef<HTMLSpanElement>(null);
  const band = useRef<HTMLSpanElement>(null);
  const light = useRef<HTMLSpanElement>(null);
  const [id] = useState(() => Symbol('shimmer'));
  useEffect(() => shimmerRegistry.claim(id), [id]);
  const active = useSyncExternalStore(shimmerRegistry.subscribe, () =>
    shimmerRegistry.isActive(id),
  );

  useEffect(() => {
    const element = ref.current;
    const sweep = band.current;
    const lit = light.current;
    if (!active || element === null || sweep === null || lit === null) return;
    const show = (frame: number): void => {
      const at = shimmerAt(frame);
      sweep.style.transform = `translateX(${at.band}%)`;
      lit.style.transform = `translateX(${at.light}%)`;
    };
    show(0);
    return stepWhileSeen(element, SHIMMER_FRAME_MS, show);
  }, [active]);

  return (
    <span
      ref={ref}
      className={className === undefined ? 'motif-shimmer' : `motif-shimmer ${className}`}
      data-active={active}
    >
      {children}
      {active && (
        <span ref={band} className="motif-shimmer-window" aria-hidden="true">
          <span ref={light} className="motif-shimmer-light">
            {children}
          </span>
        </span>
      )}
    </span>
  );
}
