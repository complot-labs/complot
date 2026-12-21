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

/** What the kit marks the focus guards with: 1 px spans it keeps at a popup's corner. */
export const FOCUS_GUARD = 'data-base-ui-focus-guard';

/** An element as far as its box goes: the DOM's own, or a test's stand-in. */
export interface Boxed {
  getBoundingClientRect(): Edges & { readonly width: number; readonly height: number };
  hasAttribute(name: string): boolean;
  readonly children: Iterable<Boxed>;
}

const edgesOf = (element: Boxed): Edges | null => {
  const rect = element.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0 ? rect : null;
};

/**
 * Where a floating surface of the kit is: the union of what its positioner
 * holds. Never its first child alone: a menu or a popover that holds the
 * keyboard starts with a focus guard, a 1 px span at its corner, and that span
 * is all a page under the menu would see of it.
 */
export function surfaceOf(positioner: Boxed): Edges | null {
  let left = Number.POSITIVE_INFINITY;
  let top = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  for (const child of positioner.children) {
    if (child.hasAttribute(FOCUS_GUARD)) continue;
    const edges = edgesOf(child);
    if (edges === null) continue;
    left = Math.min(left, edges.left);
    top = Math.min(top, edges.top);
    right = Math.max(right, edges.right);
    bottom = Math.max(bottom, edges.bottom);
  }
  return right > left && bottom > top ? { left, top, right, bottom } : edgesOf(positioner);
}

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
