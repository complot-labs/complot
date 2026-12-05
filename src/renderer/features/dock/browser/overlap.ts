/**
 * Whether something of the app's own lies over the page. A browser page is a
 * native view drawn above the window's content: a menu, a dialog or a toast
 * that reaches it would be hidden behind it, so the page gives way to a still
 * image for as long as one does.
 */

export interface Edges {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** A floating surface of the app. */
export interface Layer {
  /** Where it is; null while it has no size yet. */
  readonly rect: Edges | null;
  /** It dims or blocks the whole window (a dialog, the palette): the page gives way wherever it is. */
  readonly modal: boolean;
}

/** A surface this close to the page counts as over it: its shadow would be cut. */
export const NEAR = 8;

export function intersects(a: Edges, b: Edges, near = 0): boolean {
  if (a.right <= a.left || a.bottom <= a.top || b.right <= b.left || b.bottom <= b.top) {
    return false;
  }
  return (
    a.left < b.right + near &&
    b.left - near < a.right &&
    a.top < b.bottom + near &&
    b.top - near < a.bottom
  );
}

/** True while any layer lies over (or right beside) the page box. */
export function overlapped(box: Edges, layers: readonly Layer[], near = NEAR): boolean {
  if (box.right <= box.left || box.bottom <= box.top) return false;
  return layers.some(
    (layer) => layer.modal || (layer.rect !== null && intersects(box, layer.rect, near)),
  );
}
