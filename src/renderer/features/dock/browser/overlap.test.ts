import { describe, expect, it } from 'vitest';
import {
  type Boxed,
  FOCUS_GUARD,
  intersects,
  type Layer,
  NEAR,
  overlapped,
  surfaceOf,
} from './overlap';

const rect = (left: number, top: number, width: number, height: number) => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
});

/** The page box of a panel docked on the right of a 1440 x 900 window. */
const page = rect(800, 124, 620, 760);
const menu = (edges: ReturnType<typeof rect>): Layer => ({ rect: edges, modal: false });

describe('what lies over the page', () => {
  it('sees two boxes that share an area', () => {
    expect(intersects(rect(0, 0, 10, 10), rect(5, 5, 10, 10))).toBe(true);
    expect(intersects(rect(0, 0, 10, 10), rect(20, 0, 10, 10))).toBe(false);
    // Boxes that only touch share nothing.
    expect(intersects(rect(0, 0, 10, 10), rect(10, 0, 10, 10))).toBe(false);
    expect(intersects(rect(0, 0, 10, 10), rect(0, 10, 10, 10))).toBe(false);
    // A box without a size is not there.
    expect(intersects(rect(0, 0, 10, 10), rect(5, 5, 0, 10))).toBe(false);
  });

  it('gives way to a menu that hangs over the page', () => {
    // The More menu, opened from the tool row above the page.
    expect(overlapped(page, [menu(rect(1200, 96, 210, 240))])).toBe(true);
    // The tab strip's + menu, which starts in the panel's head.
    expect(overlapped(page, [menu(rect(1250, 50, 160, 100))])).toBe(true);
  });

  it('stays live under a menu elsewhere in the window', () => {
    expect(overlapped(page, [menu(rect(40, 60, 220, 300))])).toBe(false);
    // The composer's menu, left of the panel.
    expect(overlapped(page, [menu(rect(300, 500, 400, 200))])).toBe(false);
    expect(overlapped(page, [])).toBe(false);
  });

  it('counts a surface right beside the page: its shadow would be cut', () => {
    expect(overlapped(page, [menu(rect(1000, 60, 200, 124 - 60 - (NEAR - 1)))])).toBe(true);
    expect(overlapped(page, [menu(rect(1000, 20, 200, 124 - 20 - NEAR))])).toBe(false);
  });

  it('always gives way to a dialog, wherever its panel sits', () => {
    expect(overlapped(page, [{ rect: null, modal: true }])).toBe(true);
    expect(overlapped(page, [{ rect: rect(100, 100, 300, 200), modal: true }])).toBe(true);
  });

  it('gives way to a toast in the corner of the page', () => {
    expect(overlapped(page, [menu(rect(1080, 820, 320, 44))])).toBe(true);
  });

  it('ignores a surface that has no size yet, and a page that is not on screen', () => {
    expect(overlapped(page, [{ rect: null, modal: false }])).toBe(false);
    expect(overlapped(rect(0, 0, 0, 0), [menu(rect(0, 0, 100, 100))])).toBe(false);
    expect(overlapped(rect(0, 0, 0, 0), [{ rect: null, modal: true }])).toBe(false);
  });
});

describe('where a floating surface is', () => {
  const box = (edges: ReturnType<typeof rect>, children: Boxed[] = [], guard = false): Boxed => ({
    getBoundingClientRect: () => ({
      ...edges,
      width: edges.right - edges.left,
      height: edges.bottom - edges.top,
    }),
    hasAttribute: (name) => guard && name === FOCUS_GUARD,
    children,
  });
  // The Device tab's room, and its menu of phones as it opens over the phone's top right.
  const room = rect(1205, 182, 692, 811);
  const popup = rect(1636, 170, 179, 195);

  it('is the popup a menu holds, not the focus guard at its corner', () => {
    const guard = box(rect(1635, 168, 1, 1), [], true);
    const positioner = box(popup, [guard, box(popup), box(rect(1635, 168, 1, 1), [], true)]);
    expect(surfaceOf(positioner)).toEqual(popup);
    expect(overlapped(room, [menu(surfaceOf(positioner) ?? rect(0, 0, 0, 0))])).toBe(true);
    // What was measured before: the guard alone, which never reaches the phone.
    expect(overlapped(room, [menu(rect(1635, 168, 1, 1))])).toBe(false);
  });

  it('takes in every part a positioner holds', () => {
    const arrow = rect(1700, 160, 12, 10);
    expect(surfaceOf(box(popup, [box(arrow), box(popup)]))).toEqual({
      left: 1636,
      top: 160,
      right: 1815,
      bottom: 365,
    });
  });

  it('falls back to the positioner itself, and is nowhere while nothing has a size', () => {
    expect(surfaceOf(box(popup, [box(rect(0, 0, 0, 0))]))).toEqual(
      box(popup).getBoundingClientRect(),
    );
    expect(surfaceOf(box(rect(0, 0, 0, 0), [box(rect(5, 5, 1, 1), [], true)]))).toBeNull();
  });
});
