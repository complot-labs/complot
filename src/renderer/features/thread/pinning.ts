/**
 * Scroll pinning and the window of rows that is mounted. Pure: the timeline
 * feeds it numbers read from the scroller.
 *
 * Pinned means the view follows the newest content. The person leaves it by
 * moving up; they come back by reaching the bottom again (or with "Jump to
 * latest"). Nothing the app does on its own changes the state.
 */

/** Within this many pixels of the bottom, moving down pins again. */
export const PIN_SLACK = 24;

export interface ScrollMove {
  /** scrollTop before and after the event. */
  readonly previousTop: number;
  readonly top: number;
  /** Pixels between the bottom of the view and the bottom of the content. */
  readonly distance: number;
  /** The app set this position itself (following the stream, keeping the view still). */
  readonly programmatic: boolean;
  /**
   * The view's width just changed: the browser is laying the rows out again (a side panel
   * opened, the window narrowed) and moved the view itself, by a clamp or its scroll anchoring.
   * Not the person's move. Absent: `false`.
   */
  readonly reflowed?: boolean;
}

export function nextPinned(pinned: boolean, move: ScrollMove): boolean {
  if (move.programmatic || move.reflowed === true) return pinned;
  if (move.top < move.previousTop - 0.5) {
    // Moving up leaves the bottom, unless the content shrank and the view is still at its end.
    return move.distance <= 1;
  }
  if (move.distance <= PIN_SLACK) return true;
  return pinned;
}

/**
 * Where a view that appears stands: on the row it was left at, or at its end (`null`), when it was
 * at its end, or when it is one that opens at what was said last (`opensAtEnd`).
 */
export function startsAt<Place>(
  left: { readonly pinned: boolean; readonly anchor: Place | null },
  opensAtEnd: boolean,
): Place | null {
  return opensAtEnd || left.pinned ? null : left.anchor;
}

export interface RowLayout {
  /** Top of each row, in pixels from the top of the list; one extra entry holds the total. */
  readonly tops: Float64Array;
  readonly total: number;
}

export function layoutRows(heights: ArrayLike<number>): RowLayout {
  const tops = new Float64Array(heights.length + 1);
  let total = 0;
  for (let index = 0; index < heights.length; index++) {
    tops[index] = total;
    total += heights[index] as number;
  }
  tops[heights.length] = total;
  return { tops, total };
}

/**
 * The height to keep for a row the page measured, or `null` to keep what is known.
 * A row that is not drawn at all (its section is hidden) measures 0: that is not its
 * height, and kept it would leave a single row on screen when the section shows again.
 */
export function heightToKeep(
  before: number | undefined,
  measured: number,
  drawn: boolean,
): number | null {
  if (!drawn) return null;
  if (before !== undefined && Math.abs(before - measured) <= 0.5) return null;
  return measured;
}

/** The last row whose top is at or above `offset`. */
export function rowAt(layout: RowLayout, offset: number): number {
  const count = layout.tops.length - 1;
  if (count <= 0) return 0;
  let low = 0;
  let high = count - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if ((layout.tops[middle] as number) <= offset) low = middle;
    else high = middle - 1;
  }
  return low;
}

export interface RowRange {
  /** First mounted row. */
  readonly start: number;
  /** One past the last mounted row. */
  readonly end: number;
}

/** The rows that intersect the view, plus `overscan` pixels on both sides. */
export function visibleRange(
  layout: RowLayout,
  scrollTop: number,
  viewport: number,
  overscan: number,
): RowRange {
  const count = layout.tops.length - 1;
  if (count <= 0) return { start: 0, end: 0 };
  const start = rowAt(layout, Math.max(0, scrollTop - overscan));
  const end = rowAt(layout, Math.max(0, scrollTop + viewport + overscan)) + 1;
  return { start, end: Math.min(count, Math.max(end, start + 1)) };
}

/** The rows that make up the end of the list, enough to fill `fill` pixels. */
export function tailRange(layout: RowLayout, fill: number): RowRange {
  const count = layout.tops.length - 1;
  if (count <= 0) return { start: 0, end: 0 };
  return { start: rowAt(layout, Math.max(0, layout.total - fill)), end: count };
}

/** At most this many rows stay mounted for a selection that reaches outside the window. */
export const SELECTION_SPAN = 400;

/**
 * Row indexes to mount, in order: the window, plus the rows a text selection
 * touches so the selection survives scrolling and streaming. A selection wider
 * than `SELECTION_SPAN` rows keeps only its two ends.
 */
export function mountedRows(
  range: RowRange,
  selection: RowRange | null,
  count: number,
): readonly number[] {
  const clamp = (index: number): number => Math.max(0, Math.min(index, count));
  const mounted = new Set<number>();
  for (let index = clamp(range.start); index < clamp(range.end); index++) mounted.add(index);
  if (selection !== null && selection.end > selection.start) {
    const first = clamp(selection.start);
    const last = clamp(selection.end);
    if (last - first > SELECTION_SPAN) {
      mounted.add(first);
      mounted.add(last - 1);
    } else {
      for (let index = first; index < last; index++) mounted.add(index);
    }
  }
  return [...mounted].sort((a, b) => a - b);
}
