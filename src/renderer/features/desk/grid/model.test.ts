import { describe, expect, it } from 'vitest';
import {
  DESK_LIMITS,
  type DeskLayout,
  type DeskSpot,
  type DeskTree,
  isPhoneLeaf,
  phoneLeaf,
} from '../../../../shared/desk';
import { AIR, onlyPhones, READABLE } from './fit';
import { hideLeaf, showLeaf } from './hidden';
import {
  allLeaves,
  arrange,
  type Box,
  canEvenOut,
  cleanLayout,
  comfort,
  evenOut,
  focusLeaf,
  focusOf,
  GAP,
  keysOf,
  LEAST,
  landingBox,
  leafAt,
  leavesOf,
  NO_LAYOUT,
  nearestLeaf,
  neighbour,
  ownShapes,
  pageOf,
  placesOf,
  pulled,
  putLeaf,
  replaceLeaf,
  shareOut,
  sideAt,
  sizeSplit,
  standing,
  swapLeaves,
  takeLeaf,
  turnTo,
  whereOf,
  wholesAfter,
  zoneAt,
} from './model';
import type { DeskZone } from './props';
import { type DeskRoom, HEAD, type PhoneShape } from './room';
import { sceneOf, stepsOf, turned } from './scene';

const ROOM: DeskRoom = { w: 1650, h: 985 };
const ZONES: readonly DeskZone[] = ['left', 'right', 'top', 'bottom'];

/** The same numbers every time: a sequence that fails is found again. */
function dice(seed: number): (sides: number) => number {
  let state = seed;
  return (sides) => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) % sides;
  };
}

const page = (tree: DeskTree, auto = false, focus: string | null = null) => ({ tree, auto, focus });
const row = (...kids: DeskTree[]): DeskTree => ({ dir: 'row', kids, sizes: kids.map(() => 1) });
const col = (...kids: DeskTree[]): DeskTree => ({ dir: 'col', kids, sizes: kids.map(() => 1) });
const one = (tree: DeskTree, focus: string | null = null): DeskLayout => ({
  pages: [page(tree, false, focus)],
  at: 0,
});
const all = ({ w, h }: DeskRoom): Box => ({ x: 0, y: 0, w, h });

/** An iPhone and an Android phone, border included, upright and on their side. */
const IPHONE: PhoneShape = { w: 422, h: 894, most: 1.5 };
const PIXEL: PhoneShape = { w: 430, h: 942, most: 1.5 };
const turnedOver = ({ w, h, most }: PhoneShape): PhoneShape => ({ w: h, h: w, most });

/** Said of thousands of screens, so it costs nothing while it holds. */
function must(holds: boolean, otherwise: string): void {
  if (!holds) throw new Error(otherwise);
}

/**
 * The places of a page and the gaps between them are its room, all of it, and none is over
 * another. Of a page of nothing but phones, the part of it in the middle that they stand in.
 */
function expectCovered(tree: DeskTree, room: DeskRoom): void {
  const { leaves, gutters } = placesOf(tree, all(room), room.shapes);
  const boxes = [...leaves.values(), ...gutters];
  const area = boxes.reduce((sum, box) => sum + box.w * box.h, 0);
  const left = Math.min(...boxes.map((box) => box.x));
  const top = Math.min(...boxes.map((box) => box.y));
  const w = Math.max(...boxes.map((box) => box.x + box.w)) - left;
  const h = Math.max(...boxes.map((box) => box.y + box.h)) - top;
  if (onlyPhones(tree)) {
    must(Math.abs(room.w - w - 2 * left) <= 1, 'the phones are not in the middle');
    must(Math.abs(room.h - h - 2 * top) <= 1, 'the phones are not in the middle, up and down');
  } else must(w === room.w && h === room.h, 'a page that is not full');
  must(area === w * h, `covers ${area} of ${w * h}`);
  const inside = boxes.every(
    ({ x, y, w, h }) =>
      [x, y, w, h].every(Number.isInteger) &&
      x >= 0 &&
      y >= 0 &&
      x + w <= room.w &&
      y + h <= room.h,
  );
  const apart = (a: Box, b: Box): boolean =>
    a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
  const over = boxes.some((a, index) => boxes.slice(index + 1).some((b) => !apart(a, b)));
  must(inside, 'a place is outside of its page');
  must(!over, 'a place is over another');
}

/** What is always so. */
function expectSound(layout: DeskLayout, there: ReadonlySet<string>, room: DeskRoom): void {
  const leaves = allLeaves(layout);
  must(new Set(leaves).size === leaves.length, 'a leaf is in two places');
  must(leaves.length === there.size && leaves.every((id) => there.has(id)), 'a leaf is missing');
  must(layout.at >= 0 && layout.at < Math.max(1, layout.pages.length), 'no such page');
  must(layout.pages.length <= DESK_LIMITS.pages, 'too many pages');
  for (const one of layout.pages) {
    const own = leavesOf(one.tree);
    must(own.length > 0 && own.length <= DESK_LIMITS.leaves, `a page of ${own.length}`);
    must(own.includes(keysOf(one)), 'the keys are nowhere');
    must(one.focus === null || own.includes(one.focus), 'the keys are on another page');
    expectPlain(one.tree);
    expectCovered(standing(one, room), room);
  }
}

/** No split of one, none straight inside one of its own direction, a size for each. */
function expectPlain(tree: DeskTree): void {
  if (typeof tree === 'string') return;
  const plain =
    tree.kids.length > 1 &&
    tree.sizes.length === tree.kids.length &&
    tree.sizes.every((size) => size > 0) &&
    tree.kids.every((kid) => typeof kid === 'string' || kid.dir !== tree.dir);
  must(plain, 'a split that is not plain');
  tree.kids.forEach(expectPlain);
}

describe('any sequence of changes', () => {
  it.each(Array.from({ length: 24 }, (_, seed) => seed + 1))(
    'leaves every terminal in one place and every page covered (%i)',
    (seed) => {
      const roll = dice(seed);
      const there = new Set<string>();
      let layout: DeskLayout = NO_LAYOUT;
      let wholes: ReadonlySet<string> = new Set();
      let made = 0;
      let spots: readonly DeskSpot[] = [];
      const shapes = new Map<string, PhoneShape>();
      let room: DeskRoom = { ...ROOM, shapes };
      const any = (): string => [...there][roll(there.size)] as string;
      /** One more: every third a phone, upright or on its side, in the other half of the runs. */
      const fresh = (): string => {
        const phone = seed % 2 === 0 && roll(3) === 0;
        const id = phone ? phoneLeaf('p', `phone:${++made}`) : `t${++made}`;
        if (phone) shapes.set(id, [IPHONE, PIXEL, turnedOver(IPHONE)][roll(3)] as PhoneShape);
        return id;
      };
      const leaf = (): string => (there.size === 0 || roll(3) === 0 ? fresh() : any());
      for (let turn = 0; turn < 150; turn++) {
        const before = layout;
        const was = sceneOf('here', before, wholes, room);
        switch (roll(14)) {
          case 0:
          case 1: {
            const id = fresh();
            layout = putLeaf(layout, id, {}, room);
            there.add(id);
            break;
          }
          case 2:
          case 3: {
            const id = leaf();
            const beside = there.size === 0 ? undefined : any();
            const zone = ZONES[roll(4)] as DeskZone;
            layout = putLeaf(
              layout,
              id,
              beside === undefined ? {} : { beside: { leaf: beside, zone } },
              room,
            );
            there.add(id);
            break;
          }
          case 4: {
            const id = leaf();
            const stay = roll(3) === 0;
            layout = putLeaf(layout, id, { page: roll(layout.pages.length + 2), stay }, room);
            there.add(id);
            break;
          }
          case 5:
          case 6: {
            if (there.size === 0) break;
            const id = any();
            layout = takeLeaf(layout, id, room);
            there.delete(id);
            break;
          }
          case 7:
            if (there.size > 1) layout = swapLeaves(layout, any(), any(), room);
            break;
          case 8: {
            const shown = layout.pages[layout.at];
            if (shown === undefined) break;
            const { gutters } = placesOf(standing(shown, room), all(room), shapes);
            const gutter = gutters[roll(Math.max(1, gutters.length))];
            if (gutter === undefined) break;
            layout =
              roll(5) === 0
                ? ownShapes(layout, gutter.path, room)
                : sizeSplit(layout, gutter.path, pulled(gutter, roll(3000) - 1500), room);
            break;
          }
          case 9:
            layout =
              roll(2) === 0
                ? turnTo(layout, roll(layout.pages.length + 1))
                : evenOut(layout, roll(Math.max(1, layout.pages.length)));
            break;
          case 10:
            if (there.size > 0) layout = focusLeaf(layout, any());
            break;
          case 11: {
            if (there.size === 0) break;
            const id = any();
            ({ layout, spots } = hideLeaf({ layout, spots }, id, room));
            must(spots.at(-1)?.leaf === id, 'nobody knows where it stood');
            there.delete(id);
            break;
          }
          case 12: {
            const id = spots[roll(Math.max(1, spots.length))]?.leaf;
            if (id === undefined) break;
            ({ layout, spots } = showLeaf({ layout, spots }, id, room));
            must(focusOf(layout) === id, 'it is back without the keys');
            there.add(id);
            break;
          }
          default:
            room = { w: 420 + roll(2200), h: 240 + roll(1200), shapes };
            // One of them is turned, or is another phone.
            for (const [id, shape] of shapes) if (roll(4) === 0) shapes.set(id, turnedOver(shape));
            if (there.size > 0 && roll(2) === 0) wholes = new Set([...wholes, any()]);
        }
        wholes = wholesAfter(wholes, before, layout);
        expectSound(layout, there, room);
        // And the screen gets there: each has a step, and the ones on screen end where they stand.
        const now = sceneOf('here', layout, wholes, room);
        const steps = stepsOf(was, now, roll(2) === 0 && there.size > 0 ? any() : null);
        must(steps.size === there.size, 'a leaf has no step');
        for (const [id, step] of steps) {
          const ends = now.shown.has(id) ? step.away === null && step.to : step.away;
          must(ends === now.boxes.get(id), `${id} does not get to its place`);
        }
        must(cleanLayout(layout, (id) => there.has(id)) === layout, 'something to mend');
      }
    },
  );
});

describe('a phone among the terminals', () => {
  const phone = (name: string): string => phoneLeaf('p', `phone:${name}`);
  const [a, b, c] = [phone('a'), phone('b'), phone('c')];
  const upright = new Map([
    [a, IPHONE],
    [b, PIXEL],
    [c, IPHONE],
  ]);
  const roomOf = (w: number, shapes = upright): DeskRoom => ({ w, h: 984, shapes });
  const places = (layout: DeskLayout, room: DeskRoom) =>
    placesOf(standing(layout.pages[layout.at] as never, room), all(room), room.shapes).leaves;
  /** What is empty around a phone in its place, left and right, over and under it. */
  const margins = (box: Box, { w, h, most }: PhoneShape) => {
    const scale = Math.min(most, (box.w - 2 * AIR) / w, (box.h - HEAD - 2 * AIR) / h);
    return { across: box.w - w * scale, down: box.h - HEAD - h * scale };
  };
  const opened = (terminals: number, phones: readonly string[], room: DeskRoom): DeskLayout => {
    let layout = NO_LAYOUT;
    for (let at = 0; at < terminals; at++) layout = putLeaf(layout, `t${at}`, {}, room);
    for (const one of phones) layout = putLeaf(layout, one, { page: 0 }, room);
    return layout;
  };

  it.each([1648, 1286])('takes the width of its phone and leaves the rest (%i)', (w) => {
    const room = roomOf(w);
    for (const terminals of [1, 2, 4]) {
      for (const phones of [[a], [a, b], [a, b, c]]) {
        const layout = opened(terminals, phones, room);
        const said = `${terminals} terminals, ${phones.length} phones`;
        expect(layout.pages, said).toHaveLength(1);
        const boxes = places(layout, room);
        const roomy = w - phones.length * 466 >= READABLE.w;
        for (const [id, box] of boxes) {
          if (!isPhoneLeaf(id)) {
            expect(box.w, said).toBeGreaterThanOrEqual(READABLE.w);
            continue;
          }
          const { across, down } = margins(box, upright.get(id) as PhoneShape);
          // As tall as the page, and nothing empty around it.
          expect(box.h, said).toBe(984);
          expect(across, said).toBeLessThanOrEqual(2 * AIR + 1);
          if (roomy) expect(down, said).toBeLessThanOrEqual(2 * AIR + 4);
          else expect(box.w, said).toBeGreaterThan(290);
        }
      }
    }
  });

  it('are together in the middle of a page of their own, as large as they fit', () => {
    const room = roomOf(1648);
    const boxes = [...places(opened(0, [a, b, c], room), room).values()];
    expect(boxes.map((box) => box.h)).toEqual([984, 984, 984]);
    expect(boxes[0]?.x).toBeGreaterThan(100);
    expect(boxes.reduce((sum, box) => sum + box.w, 0)).toBeLessThan(1400);
    const small = roomOf(900);
    for (const [id, box] of places(opened(0, [a, b, c], small), small)) {
      const { across, down } = margins(box, upright.get(id) as PhoneShape);
      expect(across).toBeLessThanOrEqual(2 * AIR + 2);
      expect(down).toBeLessThan(2 * AIR + 40);
    }
  });

  it('gives a column the width it is seen whole in, under a terminal that can be read', () => {
    const room = roomOf(1648);
    const boxes = places(one(row('t1', col('t2', a))), room);
    const box = boxes.get(a) as Box;
    expect(boxes.get('t2')?.h).toBeGreaterThanOrEqual(READABLE.h);
    expect(boxes.get('t2')?.w).toBeGreaterThanOrEqual(READABLE.w);
    expect(margins(box, IPHONE).across).toBeLessThanOrEqual(2 * AIR + 6);
    expect(margins(box, IPHONE).down).toBeLessThanOrEqual(2 * AIR + 6);
    // Across the whole page there is more width than it takes: the margin is the same at both sides.
    const wide = places(one(col('t1', a)), room);
    expect(wide.get('t1')?.h).toBeGreaterThanOrEqual(READABLE.h);
    expect(margins(wide.get(a) as Box, IPHONE).down).toBeLessThanOrEqual(2 * AIR + 1);
  });

  it('turned on its side it stands with a terminal over or under it', () => {
    const room = roomOf(1648, new Map([[a, turnedOver(IPHONE)]]));
    const boxes = places(opened(2, [a], room), room);
    const { across, down } = margins(boxes.get(a) as Box, turnedOver(IPHONE));
    expect(across).toBeLessThanOrEqual(2 * AIR + 2);
    expect(down).toBeLessThanOrEqual(2 * AIR + 2);
    expect(boxes.get('t1')?.x).toBe(boxes.get(a)?.x);
  });

  it('is sized by its handle, never past its own shape, and gets it back', () => {
    const room = roomOf(1648);
    const start = opened(1, [a, b], room);
    const gutters = (layout: DeskLayout) =>
      placesOf(standing(layout.pages[0] as never, room), all(room), upright).gutters;
    const [first, second] = gutters(start);
    if (first === undefined || second === undefined) throw new Error('no handle');
    const was = places(start, room);
    // There is no more of it to see: the hand stops there.
    expect(pulled(first, -300)).toEqual(first.lengths);
    const smaller = sizeSplit(start, first.path, pulled(first, 120), room);
    expect(places(smaller, room).get(a)?.w).toBe((was.get(a)?.w ?? 0) - 120);
    expect(places(smaller, room).get(b)?.w).toBe(was.get(b)?.w);
    expect(places(smaller, room).get('t0')?.w).toBe((was.get('t0')?.w ?? 0) + 120);
    // Between two phones, the one the hand goes into; what it leaves is the terminal's.
    const other = sizeSplit(start, second.path, pulled(second, 90), room);
    expect(places(other, room).get(b)?.w).toBe((was.get(b)?.w ?? 0) - 90);
    expect(places(other, room).get(a)?.w).toBe(was.get(a)?.w);
    expect(places(ownShapes(smaller, first.path, room), room).get(a)).toEqual(was.get(a));
    // Sized, it is as much of itself in another window.
    const low = { ...room, h: 700 };
    expect(places(smaller, low).get(a)?.w).toBeLessThan(places(start, low).get(a)?.w ?? 0);
  });

  it('leaves the shares of the terminals as they are, as it comes and as it goes', () => {
    const room = roomOf(1648);
    const start = one({ dir: 'row', kids: ['t1', 't2'], sizes: [700, 300] });
    const beside = putLeaf(start, a, { beside: { leaf: 't2', zone: 'right' } }, room);
    const boxes = places(beside, room);
    expect((boxes.get('t1')?.w ?? 0) / (boxes.get('t2')?.w ?? 1)).toBeCloseTo(7 / 3, 1);
    expect(places(takeLeaf(beside, a, room), room)).toEqual(places(start, room));
    // In the place of a terminal it has its own shape, and the terminal the share of the others.
    const swapped = places(swapLeaves(beside, a, 't1', room), room);
    expect(swapped.get(a)?.w).toBe(boxes.get(a)?.w);
    expect(swapped.get(a)?.x).toBe(0);
    // One that is alone with what it stood with, once the terminal of its column is closed.
    const alone = takeLeaf(
      one({ ...(row('t1', col('t2', a)) as object), sizes: [900, 700] } as never),
      't2',
      room,
    );
    expect(places(alone, room).get(a)?.w).toBe(boxes.get(a)?.w);
  });

  it('changes places with a terminal in the app’s own arrangement too', () => {
    const room = roomOf(1648);
    const start = opened(2, [a], room);
    expect(start.pages[0]?.auto).toBe(true);
    const next = swapLeaves(start, a, 't0', room);
    expect(places(next, room).get(a)?.x).toBe(0);
    expect(places(next, room).get('t0')).not.toEqual(places(start, room).get('t0'));
    const pair = opened(1, [a, b], room);
    const other = swapLeaves(pair, a, b, room);
    expect(other.pages[0]?.auto).toBe(true);
    expect(places(other, room).get(b)?.x).toBeLessThan(places(other, room).get(a)?.x ?? 0);
  });

  it('gives none of its place to a new terminal', () => {
    const room = roomOf(1648);
    const sized = one(row('t1', a), a);
    const next = putLeaf(sized, 't2', {}, room);
    expect(places(next, room).get(a)?.w).toBe(places(sized, room).get(a)?.w);
    const phones = putLeaf({ ...one(row(a, b)) }, 't1', {}, room);
    expect(allLeaves(phones)).toEqual(['t1', a, b]);
  });

  it('lands beside its page of phones where the pointer is nearest', () => {
    const room = roomOf(1648);
    const boxes = places(opened(0, [a, b], room), room);
    expect(leafAt(boxes, 5, 400)).toBeNull();
    expect(nearestLeaf(boxes, 5, 400)).toBe(a);
    expect(nearestLeaf(boxes, 1640, 400)).toBe(b);
    // What it would take of a terminal is as wide as it is.
    expect(landingBox({ x: 0, y: 0, w: 1100, h: 984 }, 'right', a, upright).w).toBe(
      boxes.get(a)?.w,
    );
  });
});

describe('the app’s own arrangement', () => {
  it('puts up to three across, four from seven on, two by two for four', () => {
    const rows = (count: number, across = 9): number[] => {
      const tree = arrange(
        Array.from({ length: count }, (_, at) => `t${at}`),
        across,
      );
      if (typeof tree === 'string') return [1];
      return tree.dir === 'row' ? [tree.kids.length] : tree.kids.map((kid) => leavesOf(kid).length);
    };
    expect([1, 2, 3, 4, 5, 6, 7, 12].map((count) => rows(count))).toEqual([
      [1],
      [2],
      [3],
      [2, 2],
      [3, 2],
      [3, 3],
      [4, 3],
      [4, 4, 4],
    ]);
    expect(rows(3, 1)).toEqual([1, 1, 1]);
    expect(rows(6, 2)).toEqual([2, 2, 2]);
  });

  it('follows the width there is, until the person arranges it', () => {
    let layout = NO_LAYOUT;
    for (const id of ['a', 'b', 'c']) layout = putLeaf(layout, id, {}, ROOM);
    const [own] = layout.pages;
    expect(own?.auto).toBe(true);
    const wide = placesOf(standing(own as never, ROOM), all(ROOM)).leaves;
    expect(new Set([...wide.values()].map((box) => box.y))).toEqual(new Set([0]));
    const thin = { w: 600, h: 985 };
    const narrow = placesOf(standing(own as never, thin), all(thin)).leaves;
    expect(new Set([...narrow.values()].map((box) => box.x))).toEqual(new Set([0]));

    const sized = sizeSplit(layout, [], [3, 1, 1], ROOM);
    expect(sized.pages[0]?.auto).toBe(false);
    expect(canEvenOut(sized)).toBe(true);
    expect(evenOut(sized).pages[0]?.auto).toBe(true);
    expect(canEvenOut(evenOut(sized))).toBe(false);
  });

  it('takes up to six on a page, by the room, then opens another one', () => {
    expect([ROOM, { w: 1000, h: 800 }, { w: 500, h: 400 }].map(comfort)).toEqual([6, 4, 2]);
    let layout = NO_LAYOUT;
    for (let at = 0; at < 7; at++) layout = putLeaf(layout, `t${at}`, {}, ROOM);
    expect(layout.pages.map((one) => leavesOf(one.tree).length)).toEqual([6, 1]);
    expect(layout.at).toBe(1);
    // From the first page, which is full, the next one still goes to the one with room.
    layout = putLeaf(turnTo(layout, 0), 't7', {}, ROOM);
    expect(layout.pages.map((one) => leavesOf(one.tree).length)).toEqual([6, 2]);
    expect(focusOf(layout)).toBe('t7');
  });

  it('keeps the order two were swapped into, and stays the app’s', () => {
    let layout = NO_LAYOUT;
    for (const id of ['a', 'b', 'c']) layout = putLeaf(layout, id, {}, ROOM);
    const swapped = swapLeaves(layout, 'a', 'c', ROOM);
    expect(allLeaves(swapped)).toEqual(['c', 'b', 'a']);
    expect(swapped.pages[0]?.auto).toBe(true);
    expect(focusOf(swapped)).toBe('a');
  });
});

describe('opening and closing', () => {
  it('splits each side, inside a row of the same direction or across it', () => {
    const start = one(row('a', 'b'));
    const beside = (leaf: string, zone: DeskZone) =>
      putLeaf(start, 'n', { beside: { leaf, zone } }, ROOM).pages[0]?.tree;
    expect(beside('a', 'right')).toEqual({
      dir: 'row',
      kids: ['a', 'n', 'b'],
      sizes: [0.5, 0.5, 1],
    });
    expect(beside('a', 'left')).toEqual({
      dir: 'row',
      kids: ['n', 'a', 'b'],
      sizes: [0.5, 0.5, 1],
    });
    expect(beside('b', 'bottom')).toEqual({ ...(row('a', col('b', 'n')) as object) });
    expect(beside('b', 'top')).toEqual({ ...(row('a', col('n', 'b')) as object) });
  });

  it('gives the keys to the one beside it, which takes its room', () => {
    const start = one(col(row('a', 'b'), row('c', 'd')), 'c');
    expect(focusOf(takeLeaf(start, 'c', ROOM))).toBe('d');
    expect(focusOf(takeLeaf(focusLeaf(start, 'd'), 'd', ROOM))).toBe('c');
    // Another one closed takes the keys from nobody.
    expect(focusOf(takeLeaf(start, 'a', ROOM))).toBe('c');
  });

  it('takes an empty page away and shows the one that is in its place', () => {
    const start: DeskLayout = { pages: [page('a'), page(row('b', 'c')), page('d')], at: 1 };
    expect(takeLeaf(start, 'a', ROOM).at).toBe(0);
    expect(allLeaves(takeLeaf(start, 'a', ROOM))).toEqual(['b', 'c', 'd']);
    expect(takeLeaf({ ...start, at: 2 }, 'd', ROOM).at).toBe(1);
    const last = takeLeaf(one('a'), 'a', ROOM);
    expect(last).toEqual(NO_LAYOUT);
    expect(focusOf(last)).toBeNull();
  });

  it('opens on another screen without turning its page', () => {
    const start: DeskLayout = { pages: [page(row('a', 'b')), page('c', true)], at: 0 };
    const next = putLeaf(start, 'n', { page: 1, stay: true }, ROOM);
    expect(next.at).toBe(0);
    expect(pageOf(next, 'n')).toBe(1);
  });

  it('moves one to a page, to a new one, and is not fooled by its own', () => {
    const start: DeskLayout = { pages: [page(row('a', 'b')), page('c')], at: 0 };
    const over = putLeaf(start, 'a', whereOf({ page: 1 }), ROOM);
    expect(over.at).toBe(1);
    expect(over.pages.map((one) => leavesOf(one.tree))).toEqual([['b'], ['c', 'a']]);
    const fresh = putLeaf(start, 'a', { page: 2 }, ROOM);
    expect(fresh.pages.map((one) => leavesOf(one.tree))).toEqual([['b'], ['c'], ['a']]);
    expect(fresh.at).toBe(2);
    // Alone on the last page, a page of its own is the one it has.
    expect(putLeaf({ ...start, at: 1 }, 'c', { page: 2 }, ROOM).pages).toHaveLength(2);
    // The only one of a page before the last leaves it empty: that page goes.
    const first: DeskLayout = { pages: [page('a'), page('b')], at: 0 };
    const joined = putLeaf(first, 'a', { page: 1 }, ROOM);
    expect(joined.pages.map((one) => leavesOf(one.tree))).toEqual([['b', 'a']]);
    expect(joined.at).toBe(0);
    expect(putLeaf(start, 'a', { page: 0 }, ROOM).pages).toEqual(focusLeaf(start, 'a').pages);
    expect(putLeaf(start, 'a', { beside: { leaf: 'a', zone: 'left' } }, ROOM)).toBe(start);
  });

  it('never puts more on a page than it takes', () => {
    const full = arrange(
      Array.from({ length: DESK_LIMITS.leaves }, (_, at) => `f${at}`),
      4,
    );
    const start: DeskLayout = { pages: [page(full), page('a')], at: 0 };
    const beside = putLeaf(start, 'n', { beside: { leaf: 'f0', zone: 'left' } }, ROOM);
    expect(leavesOf(beside.pages[0]?.tree as DeskTree)).toHaveLength(DESK_LIMITS.leaves);
    expect(pageOf(beside, 'n')).toBe(2);
    // Its own can still change places in it.
    const inside = putLeaf(start, 'f1', { beside: { leaf: 'f0', zone: 'left' } }, ROOM);
    expect(allLeaves(inside).slice(0, 2)).toEqual(['f1', 'f0']);
  });

  it('puts one in the place of another', () => {
    const start = one(row('a', 'b'), 'a');
    const next = replaceLeaf(start, 'a', 'n');
    expect(allLeaves(next)).toEqual(['n', 'b']);
    expect(focusOf(next)).toBe('n');
    expect(replaceLeaf(start, 'a', 'b')).toBe(start);
  });
});

describe('sizes', () => {
  it('adds up to the length, none under its least while there is room', () => {
    expect(shareOut(1000, [1, 1, 1], [100, 100, 100])).toEqual([333, 334, 333]);
    expect(shareOut(1000, [1, 20, 1], [100, 100, 100])).toEqual([100, 800, 100]);
    expect(shareOut(200, [1, 5, 1], [100, 100, 100])).toEqual([67, 66, 67]);
    expect(shareOut(0, [1, 1], [100, 100])).toEqual([0, 0]);
  });

  it('goes with the hand to its limits and stands where it was let go', () => {
    const layout = one(row('a', 'b', 'c'));
    const places = () => placesOf(standing(layout.pages[0] as never, ROOM), all(ROOM));
    const [first] = places().gutters;
    if (first === undefined) throw new Error('no handle');
    const far = pulled(first, -5000);
    expect(far[0]).toBe(LEAST.w);
    expect(far[2]).toBe(first.lengths[2]);
    expect(pulled(first, 5000)[1]).toBe(LEAST.w);
    const sized = sizeSplit(layout, first.path, pulled(first, 37), ROOM);
    const after = placesOf(standing(sized.pages[0] as never, ROOM), all(ROOM));
    expect(after.gutters[0]?.x).toBe(first.x + 37);
    expect(after.leaves.get('c')).toEqual(places().leaves.get('c'));
  });

  it('counts what is inside a column when its edge is pulled', () => {
    const tree = row('a', col(row('b', 'c'), 'd'));
    const [edge] = placesOf(tree, all(ROOM)).gutters;
    if (edge === undefined) throw new Error('no handle');
    expect(pulled(edge, 5000)[1]).toBe(2 * LEAST.w + GAP);
  });
});

describe('a layout from storage', () => {
  it('is mended: gone and doubled leaves, bad sizes, empty pages', () => {
    const broken = {
      at: 3,
      pages: [
        page('gone'),
        page(
          {
            dir: 'row',
            kids: ['a', 'a', { dir: 'row', kids: ['b', 'gone'], sizes: [1, 1] }],
            sizes: [1, Number.NaN],
          },
          false,
          'gone',
        ),
        page(col('c', 'b'), true, 'c'),
      ],
    } as DeskLayout;
    const clean = cleanLayout(broken, (id) => id !== 'gone');
    expect(clean).toEqual({
      at: 1,
      pages: [page(row('a', 'b'), false, 'b'), page('c', true, 'c')],
    });
    expect(cleanLayout(clean, () => true)).toBe(clean);
    expect(cleanLayout({ pages: [], at: -4 }, () => true)).toEqual(NO_LAYOUT);
  });

  it('gives the keys of one that is gone to the one beside it', () => {
    const start = one(row('a', 'b', 'c'), 'b');
    expect(focusOf(cleanLayout(start, (id) => id !== 'b'))).toBe('a');
  });
});

describe('the full size', () => {
  const start = one(row('a', 'b', 'c'), 'a');
  const whole = new Set(['a']);

  it('goes to the one that gets the keys, and stays when another closes', () => {
    expect(wholesAfter(whole, start, focusLeaf(start, 'b'))).toEqual(new Set(['b']));
    expect(wholesAfter(whole, start, takeLeaf(start, 'c', ROOM))).toBe(whole);
  });

  it('ends when it closes, when one opens there, and when it is alone', () => {
    expect(wholesAfter(whole, start, takeLeaf(start, 'a', ROOM)).size).toBe(0);
    expect(wholesAfter(whole, start, putLeaf(start, 'n', {}, ROOM)).size).toBe(0);
    const pair = one(row('a', 'b'), 'a');
    expect(wholesAfter(whole, pair, takeLeaf(pair, 'b', ROOM)).size).toBe(0);
  });

  it('is its page’s: another page comes and goes without it', () => {
    const two: DeskLayout = { pages: [page(row('a', 'b'), false, 'a'), page('c')], at: 0 };
    const away = turnTo(two, 1);
    expect(wholesAfter(whole, two, away)).toBe(whole);
    expect(wholesAfter(whole, away, turnTo(away, 0))).toBe(whole);
    const moved = putLeaf(two, 'a', { page: 1 }, ROOM);
    expect(wholesAfter(whole, two, moved).size).toBe(0);
  });
});

describe('from one to the next', () => {
  const { leaves } = placesOf(col(row('a', 'b', 'c'), row('d', 'e')), all(ROOM));

  it('goes to the place with most in common on that side', () => {
    expect(neighbour(leaves, 'a', 'right')).toBe('b');
    expect(neighbour(leaves, 'a', 'bottom')).toBe('d');
    expect(neighbour(leaves, 'c', 'bottom')).toBe('e');
    expect(neighbour(leaves, 'e', 'top')).toBe('c');
    expect(neighbour(leaves, 'd', 'top')).toBe('a');
    expect(neighbour(leaves, 'a', 'left')).toBeNull();
    expect(neighbour(leaves, 'a', 'top')).toBeNull();
  });
});

describe('where something lands', () => {
  const box: Box = { x: 100, y: 50, w: 400, h: 200 };

  it('is a side near an edge and the middle elsewhere', () => {
    expect(zoneAt(box, 120, 150)).toBe('left');
    expect(zoneAt(box, 480, 150)).toBe('right');
    expect(zoneAt(box, 300, 60)).toBe('top');
    expect(zoneAt(box, 300, 240)).toBe('bottom');
    expect(zoneAt(box, 300, 150)).toBe('center');
    expect(sideAt(box, 310, 150)).not.toBe('center');
  });

  it('is drawn as half of the place, or all of it', () => {
    expect(landingBox(box, 'right')).toEqual({ x: 300, y: 50, w: 200, h: 200 });
    expect(landingBox(box, 'bottom')).toEqual({ x: 100, y: 150, w: 400, h: 100 });
    expect(landingBox(box, 'center')).toBe(box);
  });

  it('has no hole between two places', () => {
    const { leaves, gutters } = placesOf(row('a', col('b', 'c')), all(ROOM));
    for (const gap of gutters) {
      expect(leafAt(leaves, gap.x + gap.w / 2, gap.y + gap.h / 2)).not.toBeNull();
    }
    expect(leafAt(leaves, -10, 10)).toBeNull();
  });
});

describe('the pages passing', () => {
  const three: DeskLayout = { pages: [page(row('a', 'b')), page('c'), page(row('d', 'e'))], at: 0 };

  it('go to the side they stand on', () => {
    expect(turned(three, turnTo(three, 2))).toBe(1);
    expect(turned(turnTo(three, 2), turnTo(three, 1))).toBe(-1);
    expect(turned(three, focusLeaf(three, 'b'))).toBe(0);
  });

  it('do not pass for an opening, a closing or a move within one', () => {
    expect(turned(three, putLeaf(three, 'n', {}, ROOM))).toBe(0);
    expect(turned(three, takeLeaf(three, 'a', ROOM))).toBe(0);
    expect(turned(three, swapLeaves(three, 'a', 'b', ROOM))).toBe(0);
    // One sent away while the screen stays.
    expect(turned(three, putLeaf(three, 'b', { page: 1, stay: true }, ROOM))).toBe(0);
  });

  it('pass when one is carried to another page, and it goes straight to its place', () => {
    const next = putLeaf(three, 'a', { page: 2 }, ROOM);
    expect(turned(three, next)).toBe(1);
    const alone: DeskLayout = { ...three, at: 1 };
    expect(turned(alone, putLeaf(alone, 'c', { page: 0 }, ROOM))).toBe(-1);
    const from = sceneOf('here', three, new Set(), ROOM);
    const to = sceneOf('here', next, new Set(), ROOM);
    const steps = stepsOf(from, to, 'a');
    expect(steps.get('a')).toMatchObject({ to: to.boxes.get('a'), away: null, level: 2 });
    expect(steps.get('d')?.enter?.x).toBeGreaterThan(ROOM.w);
    expect(steps.get('b')?.to.x).toBeLessThan(-ROOM.w / 2);
  });

  it('come from the right when the one on screen is gone, from the left when it was the last', () => {
    const alone: DeskLayout = { ...three, at: 1 };
    expect(turned(alone, takeLeaf(alone, 'c', ROOM))).toBe(1);
    const last: DeskLayout = { pages: [page('a'), page('b')], at: 1 };
    expect(turned(last, takeLeaf(last, 'b', ROOM))).toBe(-1);
  });

  it('leave a new one under the others, which uncover it', () => {
    const from = sceneOf('here', three, new Set(), ROOM);
    const to = sceneOf('here', putLeaf(three, 'n', {}, ROOM), new Set(), ROOM);
    expect(stepsOf(from, to).get('n')).toMatchObject({ level: 0, born: true });
  });

  it('keep the ones behind a full size where they stand until it has covered them', () => {
    const from = sceneOf('here', three, new Set(), ROOM);
    const to = sceneOf('here', three, new Set(['a']), ROOM);
    const steps = stepsOf(from, to);
    expect(steps.get('a')).toMatchObject({ level: 2, away: null });
    expect(steps.get('b')).toMatchObject({ to: from.boxes.get('b'), away: to.boxes.get('b') });
    expect(stepsOf(to, from).get('b')).toMatchObject({ level: 0, born: false, away: null });
  });
});
