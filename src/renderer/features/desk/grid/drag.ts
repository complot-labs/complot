/**
 * One press held and moved, from start to end, however it ends: let go, let go out of the window,
 * Escape, the window losing the focus, the pointer taken away by the system, a release nobody
 * told of. The element that takes it must outlive it, so it is the grid itself and never the
 * place that was pressed: that one can go in the middle.
 */

export interface Drag {
  /** The pointer is here, once a frame at most. */
  readonly move: (x: number, y: number) => void;
  /** Let go here, or taken back: `null`. `escaped`: the person said no. */
  readonly end: (at: { readonly x: number; readonly y: number } | null, escaped: boolean) => void;
}

export interface Press {
  readonly pointerId: number;
}

/** Follows the pointer until the drag ends. Returns the way to call it off. */
export function follow(element: HTMLElement, press: Press, drag: Drag): () => void {
  let over = false;
  const finish = (at: { x: number; y: number } | null, escaped = false): void => {
    if (over) return;
    over = true;
    element.removeEventListener('pointermove', onMove);
    element.removeEventListener('pointerup', onUp);
    element.removeEventListener('pointercancel', onLost);
    element.removeEventListener('lostpointercapture', onLost);
    window.removeEventListener('blur', onLost);
    window.removeEventListener('keydown', onKey, true);
    if (element.hasPointerCapture(press.pointerId)) element.releasePointerCapture(press.pointerId);
    drag.end(at, escaped);
  };
  const mine = (event: PointerEvent): boolean => event.pointerId === press.pointerId;
  const onMove = (event: PointerEvent): void => {
    if (!mine(event)) return;
    // The button is up already: it was let go where nobody could tell.
    if ((event.buttons & 1) === 0) finish(null);
    else drag.move(event.clientX, event.clientY);
  };
  const onUp = (event: PointerEvent): void => {
    if (mine(event) && event.button === 0) finish({ x: event.clientX, y: event.clientY });
  };
  const onLost = (): void => finish(null);
  const onKey = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape') return;
    // It says no to this, and to nothing else: the program in the terminal does not hear it.
    event.preventDefault();
    event.stopImmediatePropagation();
    finish(null, true);
  };
  try {
    element.setPointerCapture(press.pointerId);
  } catch {
    // The pointer is gone already: there is nothing to follow.
    finish(null);
    return () => undefined;
  }
  element.addEventListener('pointermove', onMove);
  element.addEventListener('pointerup', onUp);
  element.addEventListener('pointercancel', onLost);
  element.addEventListener('lostpointercapture', onLost);
  window.addEventListener('blur', onLost);
  window.addEventListener('keydown', onKey, true);
  return () => finish(null);
}
