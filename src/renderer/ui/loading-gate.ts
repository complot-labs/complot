import { MOTION } from '../styles/motion';

export type GatePhase = 'content' | 'waiting' | 'skeleton';

export interface LoadingGate {
  /** `content`: show the real thing. `waiting`: loading, but too briefly to say so. `skeleton`: show the skeleton. */
  phase(): GatePhase;
  set(loading: boolean): void;
  subscribe(listener: () => void): () => void;
  dispose(): void;
}

/**
 * The skeleton rule: nothing is shown for the first `delay` ms of loading (a
 * fast answer never flashes a skeleton), and a skeleton that did appear stays
 * at least `min` ms (it never blinks).
 */
export function createLoadingGate(
  loading: boolean,
  delay: number = MOTION.skeletonDelay,
  min: number = MOTION.skeletonMin,
): LoadingGate {
  let phase: GatePhase = 'content';
  let shownAt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();

  const go = (next: GatePhase): void => {
    if (next === phase) return;
    phase = next;
    for (const listener of [...listeners]) listener();
  };
  const clear = (): void => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };

  const set = (next: boolean): void => {
    if (next) {
      if (phase === 'content') {
        clear();
        go('waiting');
        timer = setTimeout(() => {
          timer = undefined;
          shownAt = Date.now();
          go('skeleton');
        }, delay);
      } else if (phase === 'skeleton') {
        // Loading again before the skeleton left: it simply stays.
        clear();
      }
      return;
    }
    if (phase === 'waiting') {
      clear();
      go('content');
    } else if (phase === 'skeleton' && timer === undefined) {
      const left = min - (Date.now() - shownAt);
      if (left <= 0) go('content');
      else {
        timer = setTimeout(() => {
          timer = undefined;
          go('content');
        }, left);
      }
    }
  };

  set(loading);
  return {
    phase: () => phase,
    set,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    dispose: clear,
  };
}
