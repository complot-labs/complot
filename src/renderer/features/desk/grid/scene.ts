import type { DeskLayout, DeskPage } from '../../../../shared/desk';
import { type Box, type Gutter, keysOf, leavesOf, pageOf, placesOf, standing } from './model';
import type { DeskRoom } from './room';

/**
 * What is on screen for a layout, and how one screen becomes the next: which leaf travels from
 * where to where, which one comes in with its page, which one is uncovered. Pure; `mover.ts`
 * carries it out.
 */

/** The row the page marks take under the terminals, while there is more than one page. */
export const STRIP = 22;
/** The air between two pages as they pass. */
const BETWEEN_PAGES = 48;

export interface Scene {
  readonly place: string;
  readonly layout: DeskLayout;
  /** The box the grid fills, and the part of it the terminals have. */
  readonly size: DeskRoom;
  readonly room: DeskRoom;
  /** Where every leaf stands on its page, the full size included. */
  readonly boxes: ReadonlyMap<string, Box>;
  /** Where each one of the page on screen stands among the others, in full size too. */
  readonly spots: ReadonlyMap<string, Box>;
  /** The ones on screen. */
  readonly shown: ReadonlySet<string>;
  /** The one with the full size of the page on screen. */
  readonly whole: string | null;
  /** The handles of the page on screen; none in full size. */
  readonly gutters: readonly Gutter[];
}

export const roomOf = (layout: DeskLayout, size: DeskRoom): DeskRoom => ({
  ...size,
  h: Math.max(0, size.h - (layout.pages.length > 1 ? STRIP : 0)),
});

export function sceneOf(
  place: string,
  layout: DeskLayout,
  wholes: ReadonlySet<string>,
  size: DeskRoom,
): Scene {
  const room = roomOf(layout, size);
  const all: Box = { x: 0, y: 0, w: room.w, h: room.h };
  const boxes = new Map<string, Box>();
  const shown = new Set<string>();
  let spots: ReadonlyMap<string, Box> = new Map();
  let gutters: readonly Gutter[] = [];
  let whole: string | null = null;
  layout.pages.forEach((page, index) => {
    const places = placesOf(standing(page, room), all, room.shapes);
    const keys = keysOf(page);
    const full = wholes.has(keys) && places.leaves.size > 1;
    for (const [id, box] of places.leaves) boxes.set(id, full && id === keys ? all : box);
    if (index !== layout.at) return;
    spots = places.leaves;
    if (full) {
      whole = keys;
      shown.add(keys);
    } else {
      gutters = places.gutters;
      for (const id of places.leaves.keys()) shown.add(id);
    }
  });
  return { place, layout, size, room, boxes, spots, shown, whole, gutters };
}

/** What one leaf does in a change of screen. */
export interface Step {
  /** Where it goes. */
  readonly to: Box;
  /** Where it comes from when it was not on screen: beside the screen, with its page. Else where it is now. */
  readonly enter: Box | null;
  /** Where it is left once it is off the screen; null while it stays on it. */
  readonly away: Box | null;
  /** 0 is under the others and uncovered by them; 2 is over them: the one carried, the full size. */
  readonly level: 0 | 1 | 2;
  /** It has just come: its place is there at once, what is in it fades in. */
  readonly born: boolean;
}

const leavesAt = (layout: DeskLayout, at: number): readonly string[] => {
  const page: DeskPage | undefined = layout.pages[at];
  return page === undefined ? [] : leavesOf(page.tree);
};

/**
 * Whether the page on screen became another one, and to which side: 1 when the next one comes in
 * from the right. A page has no name of its own, so it is known by the company its leaves keep:
 * one that was carried to another page is not the page.
 */
export function turned(before: DeskLayout, after: DeskLayout): -1 | 0 | 1 {
  const was = leavesAt(before, before.at);
  const now = leavesAt(after, after.at);
  if (was.length === 0 || now.length === 0) return 0;
  const stay = was.filter((id) => now.includes(id));
  const left = was.filter((id) => !now.includes(id) && pageOf(after, id) >= 0);
  const joined = now.filter((id) => !was.includes(id) && pageOf(before, id) >= 0);
  const carried =
    stay.length === 1 &&
    // Its old company is on a page of its own, or it had none and went to where others were.
    ((left.length > 0 && before.at !== after.at) || (was.length === 1 && joined.length > 0));
  if (stay.length > 0 && !carried) return 0;
  // Where the page that leaves is now, else where it was: that side is the one it goes to.
  const other = left[0];
  const from = other === undefined ? before.at : pageOf(after, other);
  if (from !== after.at) return after.at > from ? 1 : -1;
  // It is gone. The next one took its place from the right, unless it was the last.
  return before.at >= after.pages.length ? -1 : 1;
}

/**
 * The places that stand still while another one goes over them: from where it is to where it
 * goes, anything on the way.
 */
export function passedOver(steps: ReadonlyMap<string, Step>, before: Scene): ReadonlySet<string> {
  const still: (readonly [string, Box])[] = [];
  const ways: Box[] = [];
  for (const [id, { to, enter, away }] of steps) {
    const from = before.shown.has(id) ? before.boxes.get(id) : (enter ?? to);
    if (from === undefined || (away !== null && !before.shown.has(id))) continue;
    if (from.x === to.x && from.y === to.y && from.w === to.w && from.h === to.h) {
      if (away === null) still.push([id, to]);
      continue;
    }
    const x = Math.min(from.x, to.x);
    const y = Math.min(from.y, to.y);
    ways.push({
      x,
      y,
      w: Math.max(from.x + from.w, to.x + to.w) - x,
      h: Math.max(from.y + from.h, to.y + to.h) - y,
    });
  }
  const under = still.filter(([, box]) =>
    ways.some(
      (way) =>
        way.x < box.x + box.w &&
        box.x < way.x + way.w &&
        way.y < box.y + box.h &&
        box.y < way.y + way.h,
    ),
  );
  return new Set(under.map(([id]) => id));
}

const moved = (box: Box, by: number): Box => ({ ...box, x: box.x + by });

/** Every leaf's part in going from one screen to the next. */
export function stepsOf(
  before: Scene,
  after: Scene,
  carried: string | null = null,
): ReadonlyMap<string, Step> {
  const steps = new Map<string, Step>();
  const side = turned(before.layout, after.layout);
  const far = side * (Math.max(before.size.w, after.size.w) + BETWEEN_PAGES);
  for (const [id, box] of after.boxes) {
    const was = before.shown.has(id);
    const is = after.shown.has(id);
    const over = id === carried || id === after.whole || id === before.whole;
    if (is) {
      const known = before.boxes.has(id);
      steps.set(id, {
        to: box,
        enter: side === 0 ? box : moved(box, far),
        away: null,
        // Behind the one that had the full size, or new: the others uncover it as they make room.
        level: was ? (over ? 2 : 1) : side === 0 ? 0 : 1,
        born: !was && !known && side === 0,
      });
      continue;
    }
    const old = before.boxes.get(id);
    steps.set(id, {
      // With its page it leaves as it stood; under one that takes the full size it stands still.
      to: was && old !== undefined ? (side === 0 ? old : moved(old, -far)) : box,
      enter: null,
      away: box,
      level: was && over ? 2 : 1,
      born: false,
    });
  }
  return steps;
}
