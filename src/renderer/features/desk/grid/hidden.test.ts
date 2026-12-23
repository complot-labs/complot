import { describe, expect, it } from 'vitest';
import type { DeskLayout, DeskPage, DeskTree } from '../../../../shared/desk';
import { cleanSpots, hideLeaf, renameSpots, type Screen, showLeaf } from './hidden';
import {
  allLeaves,
  canEvenOut,
  focusLeaf,
  focusOf,
  leavesOf,
  NO_LAYOUT,
  pageOf,
  placesOf,
  putLeaf,
  standing,
  takeLeaf,
} from './model';
import type { DeskZone } from './props';
import type { DeskRoom } from './room';

const ROOM: DeskRoom = { w: 1650, h: 985 };
const ZONES: readonly DeskZone[] = ['left', 'right', 'top', 'bottom'];
const split = (dir: 'row' | 'col', kids: DeskTree[], sizes?: number[]): DeskTree => ({
  dir,
  kids,
  sizes: sizes ?? kids.map(() => 1),
});
const row = (...kids: DeskTree[]): DeskTree => split('row', kids);
const col = (...kids: DeskTree[]): DeskTree => split('col', kids);
const on = (...trees: DeskTree[]): Screen => ({
  layout: { pages: trees.map((tree) => ({ tree, auto: false, focus: null })), at: 0 },
  spots: [],
});
/** Arranged by the app. */
const own = (...ids: string[]): Screen => ({
  layout: ids.reduce<DeskLayout>((all, id) => putLeaf(all, id, { page: 0 }, ROOM), NO_LAYOUT),
  spots: [],
});
const hide = (screen: Screen, ...ids: string[]): Screen =>
  ids.reduce((now, id) => hideLeaf(now, id, ROOM), screen);
const show = (screen: Screen, ...ids: string[]): Screen =>
  ids.reduce((now, id) => showLeaf(now, id, ROOM), screen);
const tree = (screen: Screen, at = 0): DeskTree | undefined => screen.layout.pages[at]?.tree;
/** Where each one of a page stands. */
const places = (page: DeskPage | undefined): Map<string, number[]> => {
  if (page === undefined) return new Map();
  const { leaves } = placesOf(standing(page, ROOM), { x: 0, y: 0, ...ROOM }, undefined);
  return new Map([...leaves].map(([id, { x, y, w, h }]) => [id, [x, y, w, h]]));
};

describe('one that is hidden', () => {
  it('leaves its room and the keys to the one beside it, and comes back as it was', () => {
    const was = split('row', ['a', split('col', ['b', 'c'], [3, 1])], [2, 1]);
    const away = hide(on(was), 'b');
    expect(tree(away)).toEqual(split('row', ['a', 'c'], [2, 1]));
    const back = show(away, 'b');
    expect(tree(back)).toEqual(was);
    expect(focusOf(back.layout)).toBe('b');
    expect(back.spots).toEqual([]);
  });

  it('keeps its share of what the others were sized to since', () => {
    const away = hide(on(row('a', 'b', 'c')), 'b');
    const page = away.layout.pages[0] as DeskPage;
    const sized: Screen = {
      ...away,
      layout: { ...away.layout, pages: [{ ...page, tree: split('row', ['a', 'c'], [3, 1]) }] },
    };
    expect(tree(show(sized, 'b'))).toEqual(split('row', ['a', 'b', 'c'], [3, 2, 1]));
  });

  it('stands in its order again where the app arranges the page, which stays the app’s', () => {
    const screen = own('a', 'b', 'c', 'd');
    const back = show(hide(screen, 'b', 'a'), 'a', 'b');
    expect(back.layout.pages[0]).toMatchObject({ tree: tree(screen), auto: true });
    // Two that were arranged by hand are back as they were, also after one stood alone.
    const hand = on(split('row', ['a', 'b'], [2, 1]));
    const two = show(hide(hand, 'b'), 'b');
    expect(two.layout.pages[0]).toMatchObject({ tree: tree(hand), auto: false });
    expect(canEvenOut(two.layout)).toBe(true);
  });

  it('comes back beside those it stood with, wherever they are now', () => {
    const screen = hide(on(row('a', col('b', 'c')), 'z'), 'b');
    const moved: Screen = { ...screen, layout: putLeaf(screen.layout, 'c', { page: 1 }, ROOM) };
    const alone: Screen = { ...moved, layout: takeLeaf(moved.layout, 'a', ROOM) };
    const back = show(alone, 'b');
    expect(back.layout.pages).toHaveLength(1);
    const now = places(back.layout.pages[0]);
    expect(now.get('b')?.[1]).toBeLessThan(now.get('c')?.[1] ?? 0);
  });

  it('has its own page again when nothing of it is left', () => {
    const screen = hide(on('a', row('b', 'c'), 'd'), 'b', 'c');
    expect(screen.layout.pages.map((page) => page.tree)).toEqual(['a', 'd']);
    const back = show(screen, 'c', 'b');
    expect(back.layout.pages.map((page) => page.tree)).toEqual(['a', row('b', 'c'), 'd']);
    expect(back.layout.at).toBe(1);
  });

  it('is beside the one with the keys when nobody knows where it stood', () => {
    const screen = own('a', 'b', 'c');
    const keys: Screen = { ...screen, layout: focusLeaf(screen.layout, 'a') };
    expect(allLeaves(show(keys, 'new').layout)).toEqual(['a', 'new', 'b', 'c']);
    expect(show({ layout: NO_LAYOUT, spots: [] }, 'new').layout.pages).toHaveLength(1);
  });

  it('is never one too many on a page', () => {
    const ids = Array.from({ length: 12 }, (_, index) => `t${index}`);
    const full = own(...ids);
    const away = hide(full, 't0');
    const again: Screen = { ...away, layout: putLeaf(away.layout, 'one', { page: 0 }, ROOM) };
    const back = show(again, 't0').layout;
    expect(pageOf(back, 't0')).toBe(1);
    expect(leavesOf(back.pages[0]?.tree as DeskTree)).toHaveLength(12);
  });

  it('is forgotten when it is gone, and keeps its place under another name', () => {
    const { spots } = hide(on(row('a', 'b', 'c')), 'b', 'c');
    const left = cleanSpots(
      spots,
      (leaf) => leaf === 'c',
      (leaf) => leaf !== 'b',
    );
    expect(left).toMatchObject([{ leaf: 'c', tree: row('a', 'c') }]);
    expect(
      cleanSpots(
        spots,
        () => true,
        () => true,
      ),
    ).toBe(spots);
    const named = renameSpots(spots, (leaf) => `${leaf}!`);
    expect(named.map((spot) => spot.leaf)).toEqual(['b!', 'c!']);
    expect(leavesOf(named[1]?.tree as DeskTree)).toEqual(['a!', 'b!', 'c!']);
  });
});

describe('any of them, in any order', () => {
  const dice = (seed: number): ((sides: number) => number) => {
    let state = seed;
    return (sides) => {
      state = (state * 48_271) % 2_147_483_647;
      return state % sides;
    };
  };

  it.each(Array.from({ length: 200 }, (_, seed) => seed + 1))(
    'hidden and shown again, each stands where it stood (%i)',
    (seed) => {
      const roll = dice(seed);
      const count = 2 + roll(7);
      const ids = Array.from({ length: count }, (_, index) => `t${index}`);
      const any = (some: string[]): string => some.splice(roll(some.length), 1)[0] as string;
      let layout = putLeaf(NO_LAYOUT, 't0', {}, ROOM);
      for (let index = 1; index < count; index++) {
        const leaf = `t${roll(index)}`;
        const zone = ZONES[roll(4)] as DeskZone;
        const where = seed % 4 === 0 ? { page: 0 } : { beside: { leaf, zone } };
        layout = putLeaf(layout, `t${index}`, where, ROOM);
      }
      const was = places(layout.pages[0]);
      let screen: Screen = { layout, spots: [] };
      const rest = [...ids];
      const hidden = Array.from({ length: 1 + roll(count) }, () => any(rest));
      screen = hide(screen, ...hidden);
      expect(allLeaves(screen.layout).sort()).toEqual([...rest].sort());
      const order = [...hidden];
      while (order.length > 0) screen = show(screen, any(order));
      expect(screen.spots).toEqual([]);
      expect(screen.layout.pages).toHaveLength(1);
      const now = places(screen.layout.pages[0]);
      for (const [id, box] of was) {
        for (const [index, value] of box.entries()) {
          expect(Math.abs((now.get(id)?.[index] ?? 0) - value), id).toBeLessThanOrEqual(2);
        }
      }
    },
  );
});
