import { type RefObject, useLayoutEffect, useState } from 'react';
import { pagesMoved } from '../../browser/views';

/**
 * Whether the place among the terminals this stands in is on its way, null until that is read
 * (before the first picture). A place that only changes where it stands stays settled, and its
 * movement is a script's: the page inside would be left behind. The place says so on its own
 * element.
 */
export function useTravels(root: RefObject<HTMLElement | null>): boolean | null {
  const [travels, setTravels] = useState<boolean | null>(null);
  useLayoutEffect(() => {
    const place = root.current?.closest<HTMLElement>('[data-leaf]') ?? null;
    if (place === null) {
      setTravels(false);
      return;
    }
    const read = (): void => {
      setTravels(place.dataset.moving !== undefined);
      pagesMoved();
    };
    const watch = new MutationObserver(read);
    watch.observe(place, { attributes: true, attributeFilter: ['data-moving', 'style'] });
    read();
    return () => watch.disconnect();
  }, [root]);
  return travels;
}
