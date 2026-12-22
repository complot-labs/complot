import { useLayoutEffect, useRef } from 'react';
import { MOTION } from '../../../styles/motion';
import type { Box } from './model';
import { edge, solid } from './shapes';

/**
 * Where what is carried would land. One sheet over the grid, cut to the place: from one place to
 * the next only the cut moves, and nothing under it is laid out.
 */
export function Landing({ box, still }: { readonly box: Box; readonly still: boolean }) {
  const fill = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLDivElement>(null);
  const last = useRef<Box | null>(null);
  const { x, y, w, h } = box;

  useLayoutEffect(() => {
    if (fill.current === null || line.current === null) return;
    const next = { x, y, w, h };
    const radius = Number.parseFloat(getComputedStyle(fill.current).borderTopLeftRadius) || 0;
    const from = last.current;
    last.current = next;
    const cuts: readonly (readonly [HTMLElement, (box: Box) => string])[] = [
      [fill.current, (one) => solid(one, radius)],
      [line.current, (one) => edge(one, radius, 1)],
    ];
    for (const [element, cut] of cuts) {
      element.style.clipPath = cut(next);
      if (from === null || still) continue;
      element.animate([{ clipPath: cut(from) }, { clipPath: cut(next) }], {
        duration: MOTION.landing,
        easing: 'ease-out',
      });
    }
  }, [x, y, w, h, still]);

  return (
    <div className="desk-landing" aria-hidden="true">
      <div ref={fill} />
      <div ref={line} data-line="" />
    </div>
  );
}
