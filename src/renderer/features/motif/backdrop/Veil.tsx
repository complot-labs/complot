import { useEffect, useRef } from 'react';
import { type VeilBox, veils } from './shared';

/**
 * Where a chat column's veil stands. Lay it in the thread's stage, under the timeline: it draws
 * nothing itself, it is laid out as wide as the column, its gutters and the veil's eased sides,
 * and tells the background the shell draws (the translucent window) where that is. The
 * background then dims and blurs itself there, over the window's whole height, and stays whole
 * at the sides. Elsewhere (a solid window, a new thread over the glow) it is not laid out.
 */
export function BackdropVeil() {
  const slot = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = slot.current;
    if (element === null) return;
    let mine: VeilBox | undefined;
    const publish = (): void => {
      const rect = element.getBoundingClientRect();
      const next = rect.width > 0 ? { left: rect.left, right: rect.right } : undefined;
      if (next?.left === mine?.left && next?.right === mine?.right) return;
      const others = veils.get().filter((box) => box !== mine);
      mine = next;
      veils.set(next === undefined ? others : [...others, next]);
    };
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(element);
    window.addEventListener('resize', publish);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', publish);
      const box = mine;
      if (box !== undefined) veils.set(veils.get().filter((other) => other !== box));
    };
  }, []);
  return <div ref={slot} className="motif-veil-slot" aria-hidden="true" />;
}
