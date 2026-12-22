/**
 * Where the one toast stands: what the window's title bar leaves free in its middle, between the
 * section switch and whatever stands at the other end at that moment (the gear, what a section
 * puts there, the caption buttons). The title bar names those two, never the title's own box: that
 * one lies over the whole strip so the title stays centred on the window. This keeps two lengths
 * on the toast's layer in step with them, its distance from each side of the window
 * (`.ui-toasts` reads them). So a toast is never wider than what is free: it shrinks, and its
 * line is cut, before it reaches either end.
 *
 * On the layer itself, never on the root: the bar's middle changes with every section, thread
 * and name shown in it, and a length on the root restyles every element of the window.
 *
 * Measured again whenever one of the two changes size, and when the window does. Until a title
 * bar names them the layer keeps its own fixed clearance.
 */
interface Clear {
  readonly left: number;
  readonly right: number;
}

/** The bar's own gap between what stands in it (`--space-8`). */
const GAP = 8;

/** What is kept clear at each side of a window this wide, given where the free middle begins and ends. */
export function clearSides(start: number, end: number, width: number): Clear {
  return {
    left: Math.max(0, Math.ceil(start + GAP)),
    right: Math.max(0, Math.ceil(width - end + GAP)),
  };
}

let layer: HTMLElement | null = null;
let clear: Clear | null = null;

function place(): void {
  if (layer === null) return;
  if (clear === null) {
    layer.style.removeProperty('--toast-left');
    layer.style.removeProperty('--toast-right');
    return;
  }
  layer.style.setProperty('--toast-left', `${clear.left}px`);
  layer.style.setProperty('--toast-right', `${clear.right}px`);
}

/** The toast's layer, once it is on the page: it takes the box named so far and follows it. */
export function toastLayer(element: HTMLElement): () => void {
  layer = element;
  place();
  return () => {
    if (layer === element) layer = null;
  };
}

/** `start` is the last thing at the bar's beginning, `end` the box of what stands at its other end. */
export function watchToastSlot(start: HTMLElement, end: HTMLElement): () => void {
  const measure = (): void => {
    const next = clearSides(
      start.getBoundingClientRect().right,
      end.getBoundingClientRect().left,
      document.documentElement.clientWidth,
    );
    if (clear !== null && clear.left === next.left && clear.right === next.right) return;
    clear = next;
    place();
  };
  const observer = new ResizeObserver(measure);
  observer.observe(start);
  observer.observe(end);
  window.addEventListener('resize', measure);
  measure();
  return () => {
    observer.disconnect();
    window.removeEventListener('resize', measure);
    clear = null;
    place();
  };
}
