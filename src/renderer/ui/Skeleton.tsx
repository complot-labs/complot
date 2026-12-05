import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useState,
  useSyncExternalStore,
} from 'react';
import { cx } from './cx';
import { createLoadingGate, type GatePhase } from './loading-gate';

export interface SkeletonProps {
  /** Any CSS length; a line of text is usually a percentage. */
  readonly width?: string;
  readonly height?: string;
  readonly shape?: 'line' | 'circle';
  readonly className?: string;
}

/** A static placeholder in `--fill-2`. It does not shimmer. */
export function Skeleton({ width, height, shape = 'line', className }: SkeletonProps) {
  return (
    <span
      className={cx('ui-skeleton', className)}
      data-shape={shape}
      aria-hidden="true"
      style={{ width, height } as CSSProperties}
    />
  );
}

/**
 * What to draw while something loads: `content`, `waiting` (draw nothing yet)
 * or `skeleton`. Shown only after 200 ms, then kept at least 400 ms.
 */
export function useLoadingGate(loading: boolean): GatePhase {
  const [gate] = useState(() => createLoadingGate(loading));
  useEffect(() => {
    gate.set(loading);
  }, [gate, loading]);
  useEffect(() => () => gate.dispose(), [gate]);
  return useSyncExternalStore(gate.subscribe, gate.phase);
}

export interface LoadingProps {
  readonly loading: boolean;
  /** The skeleton: shaped like the content it stands for. */
  readonly skeleton: ReactNode;
  readonly children: ReactNode;
}

/** Applies the skeleton rule around a piece of content. */
export function Loading({ loading, skeleton, children }: LoadingProps) {
  const phase = useLoadingGate(loading);
  if (phase === 'skeleton') return <>{skeleton}</>;
  if (phase === 'waiting' || loading) return null;
  return <>{children}</>;
}
