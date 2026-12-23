import { type RefObject, useEffect, useLayoutEffect, useState } from 'react';
import { createStore } from '../../../lib/store';
import { type Edges, type Layer, overlapped, surfaceOf } from './overlap';

/**
 * The side panel of the Terminals view while it stands over them, for want of room beside them:
 * the pages under it give way, its own do not.
 */
export const panelOver = createStore<Element | null>(null);

/** The kit portals every floating surface into its own element under the body. */
const PORTAL = 'data-base-ui-portal';
/** Inside a portal: what moves or changes a surface. Portals are small and live only while open. */
const INSIDE: MutationObserverInit = {
  childList: true,
  subtree: true,
  attributes: true,
  attributeFilter: ['style'],
};

const edgesOf = (element: Element): Edges | null => {
  const rect = element.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0 ? rect : null;
};

/** The app's floating surfaces on screen now: menus and popovers, dialogs and the palette, toasts. */
function layersNow(): Layer[] {
  const layers: Layer[] = [];
  for (const portal of document.body.children) {
    if (!portal.hasAttribute(PORTAL)) continue;
    // A dialog (and the palette) takes the whole window, wherever its panel sits.
    if (portal.querySelector('.ui-backdrop, .ui-dialog-viewport') !== null) {
      layers.push({ rect: null, modal: true });
      continue;
    }
    // Tooltips are left out: they come and go under the pointer, and a swap for each would flicker.
    for (const positioner of portal.querySelectorAll('.ui-positioner:not([data-layer="tip"])')) {
      layers.push({ rect: surfaceOf(positioner), modal: false });
    }
  }
  for (const toast of document.querySelectorAll('.ui-toasts > .ui-toast')) {
    layers.push({ rect: edgesOf(toast), modal: false });
  }
  return layers;
}

/**
 * True while something of the app's own lies over `box` (the page). The page
 * is a native view above the window's content, so its owner swaps it for a
 * still image for as long as this is true.
 *
 * Cheap by construction: it listens only while `active` (a page is on
 * screen), to the body's own child list (a portal appears or goes), to the
 * inside of the portals that are open, and to the toast list; each burst of
 * changes costs one geometry check on the next frame. Nothing polls.
 */
export function useCoverWhenOverlapped(box: RefObject<Element | null>, active: boolean): boolean {
  const [covered, setCovered] = useState(false);

  useEffect(() => {
    if (!active) {
      setCovered(false);
      return;
    }
    let frame = 0;
    const check = (): void => {
      frame = 0;
      const element = box.current;
      const edges = element === null ? null : edgesOf(element);
      const over = panelOver.get();
      const under = over !== null && !over.contains(element);
      setCovered(edges !== null && (under || overlapped(edges, layersNow())));
    };
    const schedule = (): void => {
      if (frame === 0) frame = requestAnimationFrame(check);
    };

    const inside = new MutationObserver(schedule);
    const watched = new WeakSet<Element>();
    const watchPortals = (): void => {
      for (const portal of document.body.children) {
        if (!portal.hasAttribute(PORTAL) || watched.has(portal)) continue;
        watched.add(portal);
        inside.observe(portal, INSIDE);
      }
      schedule();
    };
    const outside = new MutationObserver(watchPortals);
    outside.observe(document.body, { childList: true });
    const toasts = document.querySelector('.ui-toasts');
    if (toasts !== null) inside.observe(toasts, { childList: true });
    const resize = new ResizeObserver(schedule);
    if (box.current !== null) resize.observe(box.current);
    const offPanel = panelOver.subscribe(schedule);
    watchPortals();

    return () => {
      cancelAnimationFrame(frame);
      offPanel();
      inside.disconnect();
      outside.disconnect();
      resize.disconnect();
    };
  }, [box, active]);

  return covered;
}

/** Whether an element is narrower than a limit; measured before the first paint, then on resize. */
export function useNarrowerThan(element: RefObject<Element | null>, limit: number): boolean {
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const target = element.current;
    if (target === null) return;
    const measure = (width: number): void => {
      if (width > 0) setNarrow(width < limit);
    };
    measure(target.getBoundingClientRect().width);
    const resize = new ResizeObserver((entries) => measure(entries[0]?.contentRect.width ?? 0));
    resize.observe(target);
    return () => resize.disconnect();
  }, [element, limit]);
  return narrow;
}
