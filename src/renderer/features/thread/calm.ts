import { useLayoutEffect, useRef, useState } from 'react';
import { MOTION } from '../../styles/motion';

/** What the line shows, and since when. */
interface Held<T> {
  readonly value: T;
  readonly key: string;
  readonly at: number;
}

/** How long what is shown must still stand before the next may take its place; 0 when it may now. */
export function calmLeft(shownAt: number, now: number, hold: number): number {
  return Math.max(0, shownAt + hold - now);
}

/**
 * Words that change by themselves, at a pace a person can read. A turn may go through five
 * steps in a second: each shown for its own instant is a flicker that says nothing. What is
 * shown stays at least `MOTION.calmWords`, then the newest takes its place, whatever came and
 * went in between. A value that changes under the same key (a count, a result) shows at once.
 */
export function useCalm<T>(value: T, key: string): { readonly value: T; readonly key: string } {
  const [held, setHeld] = useState<Held<T>>(() => ({ value, key, at: performance.now() }));
  const latest = useRef({ value, key });
  latest.current = { value, key };
  useLayoutEffect(() => {
    if (key === held.key) return;
    const take = (): void => setHeld({ ...latest.current, at: performance.now() });
    const left = calmLeft(held.at, performance.now(), MOTION.calmWords);
    if (left === 0) {
      take();
      return;
    }
    const timer = setTimeout(take, left);
    return () => clearTimeout(timer);
  }, [key, held]);
  return key === held.key ? { value, key } : held;
}
