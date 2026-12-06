/**
 * Where the one toast stands: the box the window's title bar leaves free in its middle,
 * between the section switch and whatever stands at the other end at that moment (the gear,
 * what a section puts there, the caption buttons). The title bar names that box; this keeps
 * two lengths on the root in step with it, its distance from each side of the window, and the
 * toast's layer reads them (`.ui-toasts`). So a toast is never wider than what is free: it
 * shrinks, and its line is cut, before it reaches either end.
 *
 * Measured again whenever the box or one of its two neighbours changes size, and when the
 * window does. Until a title bar names a box the layer keeps its own fixed clearance.
 */
export function watchToastSlot(slot: HTMLElement): () => void {
  const root = document.documentElement;
  const measure = (): void => {
    const box = slot.getBoundingClientRect();
    root.style.setProperty('--toast-left', `${Math.max(0, Math.ceil(box.left))}px`);
    root.style.setProperty(
      '--toast-right',
      `${Math.max(0, Math.ceil(root.clientWidth - box.right))}px`,
    );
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
    root.style.removeProperty('--toast-left');
    root.style.removeProperty('--toast-right');
  };
}
