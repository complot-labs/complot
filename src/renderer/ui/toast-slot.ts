/**
 * Where the one toast stands: the box the window's title bar leaves free in its middle,
 * between the section switch and whatever stands at the other end at that moment (the gear,
 * what a section puts there, the caption buttons). The title bar names that box; this keeps
 * two lengths on the toast's layer in step with it, its distance from each side of the window
 * (`.ui-toasts` reads them). So a toast is never wider than what is free: it shrinks, and its
 * line is cut, before it reaches either end.
 *
 * On the layer itself, never on the root: the bar's middle changes with every section, thread
 * and name shown in it, and a length on the root restyles every element of the window.
 *
 * Measured again whenever the box or one of its two neighbours changes size, and when the
 * window does. Until a title bar names a box the layer keeps its own fixed clearance.
 */
interface Clear {
  readonly left: number;
  readonly right: number;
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

export function watchToastSlot(slot: HTMLElement): () => void {
  const measure = (): void => {
    const box = slot.getBoundingClientRect();
    const next: Clear = {
      left: Math.max(0, Math.ceil(box.left)),
      right: Math.max(0, Math.ceil(document.documentElement.clientWidth - box.right)),
    };
    if (clear !== null && clear.left === next.left && clear.right === next.right) return;
    clear = next;
    place();
  };
  const observer = new ResizeObserver(measure);
  observer.observe(slot);
  for (const side of [slot.previousElementSibling, slot.nextElementSibling]) {
    if (side !== null) observer.observe(side);
  }
  window.addEventListener('resize', measure);
  measure();
  return () => {
    observer.disconnect();
    window.removeEventListener('resize', measure);
    clear = null;
    place();
  };
}
