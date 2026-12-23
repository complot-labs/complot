import {
  DESK_LIMITS,
  type DeskLayout,
  type DeskPage,
  type DeskSplit,
  type DeskTree,
  isPhoneLeaf,
} from '../../../../shared/desk';
import {
  huddle,
  isLying,
  LEAST,
  lengthsOf,
  onlyPhones,
  partOf,
  READABLE,
  scaleIn,
  shareOut,
} from './fit';
import type { DeskLanding, DeskZone } from './props';
import { type DeskRoom, GAP, gridRoom, HEAD, type PhoneShapes } from './room';

export { GAP, LEAST, shareOut };

/**
 * Where the terminals of a screen stand: a tree of rows and columns for each page. Everything
 * here is pure, takes and returns whole layouts, and gives back the same object when nothing
 * changes. After any of it every leaf stands in one place, no page is empty, and the places of a
 * page cover it (`model.test.ts` holds that over long random sequences). How long each part of a
 * row or a column is, the phones' own shapes included, is `fit.ts`'s.
 */

export interface Box {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** The handle between two neighbours of a row or a column. */
export interface Gutter extends Box {
  readonly dir: 'row' | 'col';
  /** Where its split is in the tree, and which gap of it this is. */
  readonly path: readonly number[];
  readonly at: number;
  /** The lengths of every kid of its split, and the least each can have, in pixels. */
  readonly lengths: readonly number[];
  readonly leasts: readonly number[];
  /** The most each can have before only its margins grow: a phone's own shape. */
  readonly mosts: readonly number[];
  /** Which of its two neighbours are phones, and nothing else. */
  readonly phones: 'none' | 'one' | 'both';
}

export interface Places {
  readonly leaves: ReadonlyMap<string, Box>;
  readonly gutters: readonly Gutter[];
}

/** A page takes one more terminal by itself while each has about this much. */
const EASY: DeskRoom = { w: 500, h: 400 };
/** …and up to this many. */
const BY_ITSELF = 6;
/** The least width of one in a row that the app arranges. */
const ACROSS = 440;

export const NO_LAYOUT: DeskLayout = { pages: [], at: 0 };

// ------------------------------------------------------------------ trees

export function leavesOf(tree: DeskTree): string[] {
  return typeof tree === 'string' ? [tree] : tree.kids.flatMap(leavesOf);
}

const even = (count: number): number[] => Array.from({ length: count }, () => 1);
export const sum = (values: readonly number[]): number => values.reduce((all, one) => all + one, 0);

/** A split in its plainest form: no split of one, no row straight inside a row. Null: nothing left. */
export function splitOf(
  dir: DeskSplit['dir'],
  kids: readonly DeskTree[],
  sizes: readonly number[],
): DeskTree | null {
  const flat: DeskTree[] = [];
  const shares: number[] = [];
  kids.forEach((kid, index) => {
    const share = sizes[index] ?? 1;
    if (typeof kid === 'string' || kid.dir !== dir) {
      flat.push(kid);
      shares.push(share);
      return;
    }
    // Its phones have no part in its share: the others keep all of it between them.
    const phones = kid.kids.map(onlyPhones);
    const whole = sum(kid.sizes.filter((_, at) => !phones[at]));
    const all = whole === 0;
    kid.kids.forEach((inner, at) => {
      const size = kid.sizes[at] ?? 1;
      flat.push(inner);
      shares.push(phones[at] ? partOf(size) * (all ? partOf(share) : 1) : (share * size) / whole);
    });
  });
  if (flat.length === 0) return null;
  if (flat.length === 1) return flat[0] as DeskTree;
  return { dir, kids: flat, sizes: shares };
}

/**
 * A split again with other kids in the places of its own; null, one that is gone. Each keeps its
 * share. One that is phones alone now has all of its own shape, and one that is not any more takes
 * as much as the others have.
 */
export function remade(tree: DeskSplit, next: readonly (DeskTree | null)[]): DeskTree | null {
  const kids: DeskTree[] = [];
  const sizes: (number | null)[] = [];
  const known: number[] = [];
  next.forEach((kid, index) => {
    if (kid === null) return;
    const size = tree.sizes[index] ?? 1;
    const phones = onlyPhones(kid);
    const same = phones === onlyPhones(tree.kids[index] as DeskTree);
    kids.push(kid);
    sizes.push(same ? size : phones ? 1 : null);
    if (same && !phones) known.push(size);
  });
  const usual = known.length === 0 ? 1 : sum(known) / known.length;
  return splitOf(
    tree.dir,
    kids,
    sizes.map((size) => size ?? usual),
  );
}

/** As many in a row as the width holds: rows of up to three (four from seven on), two by two for four. */
export function arrange(ids: readonly string[], across: number): DeskTree {
  if (ids.length === 0) throw new Error('nothing to arrange');
  const count = ids.length;
  const wished = count <= 3 ? 3 : count === 4 ? 2 : count <= 6 ? 3 : 4;
  const most = Math.max(1, Math.min(across, wished));
  const rows = Math.ceil(count / most);
  const kids: DeskTree[] = [];
  for (let row = 0, from = 0; row < rows; row++) {
    const take = Math.ceil((count - from) / (rows - row));
    kids.push(splitOf('row', ids.slice(from, from + take), even(take)) as DeskTree);
    from += take;
  }
  return splitOf('col', kids, even(kids.length)) as DeskTree;
}

/** Without one of its leaves; the others of its split share its room. */
function without(tree: DeskTree, id: string): DeskTree | null {
  if (typeof tree === 'string') return tree === id ? null : tree;
  return remade(
    tree,
    tree.kids.map((kid) => without(kid, id)),
  );
}

/** One more beside `target`, which gives it half of its room. */
function beside(tree: DeskTree, target: string, id: string, zone: DeskZone): DeskTree {
  const dir = zone === 'left' || zone === 'right' ? 'row' : 'col';
  const pair = zone === 'left' || zone === 'top' ? [id, target] : [target, id];
  if (typeof tree === 'string') return tree === target ? { dir, kids: pair, sizes: [1, 1] } : tree;
  return remade(
    tree,
    tree.kids.map((kid) => beside(kid, target, id, zone)),
  ) as DeskTree;
}

function renamed(tree: DeskTree, name: (id: string) => string): DeskTree {
  if (typeof tree === 'string') return name(tree);
  return remade(
    tree,
    tree.kids.map((kid) => renamed(kid, name)),
  ) as DeskTree;
}

/** One split of a tree with other sizes, worked out from it and the room it stands in. */
function resized(
  tree: DeskTree,
  path: readonly number[],
  how: (split: DeskSplit, area: Box) => readonly number[],
  area: Box,
  shapes: PhoneShapes | undefined,
  beside: boolean,
): DeskTree {
  if (typeof tree === 'string') return tree;
  const [step, ...rest] = path;
  if (step === undefined) return { ...tree, sizes: how(tree, area) };
  const row = tree.dir === 'row';
  const long = lengthsOf(tree, area, shapes, beside).lengths[step] ?? 0;
  const part = row ? { ...area, w: long } : { ...area, h: long };
  return {
    ...tree,
    kids: tree.kids.map((kid, index) =>
      index === step ? resized(kid, rest, how, part, shapes, beside) : kid,
    ),
  };
}

/** Who takes the keys when `id` goes: the one beside it, which grows into its room. */
function heirOf(tree: DeskTree, id: string): string | null {
  if (typeof tree === 'string') return null;
  const at = tree.kids.indexOf(id);
  if (at < 0) {
    for (const kid of tree.kids) {
      const heir = heirOf(kid, id);
      if (heir !== null) return heir;
    }
    return null;
  }
  const before = tree.kids[at - 1];
  if (before !== undefined) return leavesOf(before).at(-1) ?? null;
  const after = tree.kids[at + 1];
  return after === undefined ? null : (leavesOf(after)[0] ?? null);
}

// ----------------------------------------------------------------- places

/**
 * Where each leaf of a tree stands in a box, and the handles between them. A page of nothing but
 * phones fills only what they ask for, in the middle of it.
 */
export function placesOf(
  tree: DeskTree,
  box: Box,
  shapes: PhoneShapes | undefined = gridRoom.get().shapes,
): Places {
  const leaves = new Map<string, Box>();
  const gutters: Gutter[] = [];
  const beside = !onlyPhones(tree);
  const walk = (node: DeskTree, area: Box, path: readonly number[]): void => {
    if (typeof node === 'string') {
      leaves.set(node, area);
      return;
    }
    const row = node.dir === 'row';
    const { lengths, leasts, mosts, owns, spare } = lengthsOf(node, area, shapes, beside);
    let at = row ? area.x : area.y;
    node.kids.forEach((kid, index) => {
      const long = lengths[index] ?? 0;
      const part = row ? { ...area, x: at, w: long } : { ...area, y: at, h: long };
      walk(kid, part, [...path, index]);
      at += long;
      if (index === node.kids.length - 1) return;
      const gap = row ? { ...area, x: at, w: GAP } : { ...area, y: at, h: GAP };
      const two = [index, index + 1];
      const phones = two.filter((one) => owns[one] != null).length;
      gutters.push({
        ...gap,
        dir: node.dir,
        path,
        at: index,
        lengths,
        // Beside a phone a terminal is not squeezed under what it is read in.
        leasts:
          phones !== 1
            ? leasts
            : leasts.map((one, kidAt) =>
                two.includes(kidAt) && owns[kidAt] == null
                  ? Math.max(one, (lengths[kidAt] ?? 0) - spare)
                  : one,
              ),
        mosts,
        phones: phones === 2 ? 'both' : phones === 1 ? 'one' : 'none',
      });
      at += GAP;
    });
  };
  walk(tree, beside ? box : huddle(tree, box, shapes), []);
  return { leaves, gutters };
}

/**
 * The lengths of a split once its handle is moved by so many pixels: its two neighbours share it.
 * A phone takes no more than its own shape; between two of them the one the hand goes into gets
 * smaller, and the other one stays as it is.
 */
export function pulled(gutter: Gutter, by: number): number[] {
  const { at, lengths, leasts, mosts, phones } = gutter;
  let [one = 0, two = 0] = [lengths[at], lengths[at + 1]];
  if (phones === 'both') {
    // Past its own shape there is only margin, and a hand does not go through it first.
    one = Math.min(one, Math.floor(mosts[at] ?? one));
    two = Math.min(two, Math.floor(mosts[at + 1] ?? two));
  }
  // Where the two have less than their least between them, neither is squeezed further.
  const low = Math.min(leasts[at] ?? 0, one);
  const lowNext = Math.min(leasts[at + 1] ?? 0, two);
  const put = (first: number, second: number): number[] =>
    lengths.map((length, index) => (index === at ? first : index === at + 1 ? second : length));
  if (phones === 'both') {
    return put(
      Math.round(Math.max(low, Math.min(one, one + by))),
      Math.round(Math.max(lowNext, Math.min(two, two - by))),
    );
  }
  const pair = one + two;
  const most = Math.max(one, Math.floor(mosts[at] ?? Number.POSITIVE_INFINITY));
  const mostNext = Math.max(two, Math.floor(mosts[at + 1] ?? Number.POSITIVE_INFINITY));
  const first = Math.round(
    Math.min(Math.max(one + by, low, pair - mostNext), pair - lowNext, most),
  );
  return put(first, pair - first);
}

// ------------------------------------------------------------------- room

const acrossOf = (room: DeskRoom): number => Math.max(1, Math.floor(room.w / ACROSS));

/** How many terminals a page of this size takes by itself: two at least, six at most. */
export const comfort = (room: DeskRoom): number =>
  Math.max(2, Math.min(BY_ITSELF, Math.floor(room.w / EASY.w) * Math.floor(room.h / EASY.h)));

const boxOf = ({ w, h }: DeskRoom): Box => ({ x: 0, y: 0, w, h });

/** Parts one after another; the ones that are not there count for nothing. */
const joined = (dir: DeskSplit['dir'], parts: readonly (DeskTree | null)[]): DeskTree | null => {
  const there = parts.filter((part) => part !== null);
  return splitOf(dir, there, even(there.length));
};

/** How the app arranges these: terminals by the width there is, and phones after them. */
export function arranged(ids: readonly string[], room: DeskRoom = gridRoom.get()): DeskTree {
  const phones = ids.filter(isPhoneLeaf);
  if (phones.length === 0) return arrange(ids, acrossOf(room));
  const terminals = ids.filter((id) => !isPhoneLeaf(id));
  const lying = phones.filter((id) => isLying(id, room.shapes));
  const upright = phones.filter((id) => !lying.includes(id));
  const block = (some: readonly string[], across: number): DeskTree | null =>
    some.length === 0 ? null : arrange(some, across);
  // Beside the terminals first: a phone is as tall as the page. Those on their side stand under
  // terminals, as far as there are, where the terminals are: a phone that is turned leaves the
  // others where they were.
  const tries: (DeskTree | null)[] = [];
  for (let across = 1; across <= Math.max(1, Math.min(4, terminals.length)); across++) {
    const over = lying.length === 0 ? 0 : terminals.length;
    for (let above = 0; above <= over; above++) {
      const rest = terminals.slice(0, terminals.length - above);
      if (across > Math.max(1, rest.length, above)) continue;
      const head = block(terminals.slice(terminals.length - above), across);
      tries.push(joined('row', [block(rest, across), joined('col', [head, ...lying]), ...upright]));
    }
  }
  const all = block(terminals, acrossOf(room));
  tries.push(joined('col', [all, joined('row', phones)]), joined('col', [all, ...phones]));
  let best: { tree: DeskTree; worth: number } | null = null;
  for (const tree of tries) {
    if (tree === null) continue;
    // The ones that are not beside each other have to be worth it.
    const worth = worthOf(tree, room) - (tries.indexOf(tree) >= tries.length - 2 ? 0.1 : 0);
    if (best === null || worth > best.worth + 1e-6) best = { tree, worth };
  }
  return (best as { tree: DeskTree }).tree;
}

/** What an arrangement gives: the room of its terminals, the size of its phones, little left empty. */
function worthOf(tree: DeskTree, room: DeskRoom): number {
  let terminals = 1;
  let phones = 1;
  let empty = 0;
  for (const [id, box] of placesOf(tree, boxOf(room), room.shapes).leaves) {
    if (!isPhoneLeaf(id)) {
      const read = box.w < READABLE.w ? 0.5 : 1;
      terminals = Math.min(terminals, (box.w / EASY.w) * read, (box.h / EASY.h) * read);
      continue;
    }
    const shape = room.shapes?.get(id);
    if (shape === undefined) continue;
    const scale = scaleIn(shape, box);
    // As tall as the page, or at its true size: nothing larger is missed.
    phones = Math.min(phones, scale / Math.min(1, (room.h - HEAD) / Math.max(shape.w, shape.h)));
    empty += box.w * (box.h - HEAD) - shape.w * scale * shape.h * scale;
  }
  return terminals + phones - empty / Math.max(1, room.w * room.h);
}

/** A phone drawn smaller than this is not read any more. */
const READ_PHONE = 0.4;

/** Whether a page takes these phones too, with all that is on it still read. */
export function holds(
  page: DeskPage | undefined,
  phones: readonly string[],
  room: DeskRoom = gridRoom.get(),
): boolean {
  if (page === undefined) return true;
  const ids = [...leavesOf(page.tree), ...phones];
  if (ids.length > DESK_LIMITS.leaves) return false;
  const tree = page.auto ? arranged(ids, room) : joined('row', [page.tree, ...phones]);
  const was = placesOf(standing(page, room), boxOf(room), room.shapes).leaves;
  const now = placesOf(tree as DeskTree, boxOf(room), room.shapes).leaves;
  return [...now].every(([id, box]) => {
    const shape = room.shapes?.get(id);
    if (shape !== undefined) return scaleIn(shape, box) >= READ_PHONE;
    const had = was.get(id) ?? READABLE;
    return box.w >= Math.min(READABLE.w, had.w) && box.h >= Math.min(READABLE.h, had.h);
  });
}

/** The tree of a page as it stands on screen: the app's own arrangement follows the room there is. */
export function standing(page: DeskPage, room: DeskRoom = gridRoom.get()): DeskTree {
  return page.auto ? arranged(leavesOf(page.tree), room) : page.tree;
}

// ---------------------------------------------------------------- layouts

export const allLeaves = (layout: DeskLayout): string[] =>
  layout.pages.flatMap((page) => leavesOf(page.tree));

/** The page a leaf is on; -1 when it is on none. */
export const pageOf = (layout: DeskLayout, id: string): number =>
  layout.pages.findIndex((page) => leavesOf(page.tree).includes(id));

/** The leaf of a page that has the keys: the one that had them, else its first. */
export function keysOf(page: DeskPage): string {
  const leaves = leavesOf(page.tree);
  return page.focus !== null && leaves.includes(page.focus) ? page.focus : (leaves[0] as string);
}

/** The leaf with the keys on the page on screen; null with nothing open. */
export function focusOf(layout: DeskLayout): string | null {
  const page = layout.pages[layout.at];
  return page === undefined ? null : keysOf(page);
}

function sameTree(a: DeskTree, b: DeskTree): boolean {
  if (a === b) return true;
  if (typeof a === 'string' || typeof b === 'string') return false;
  return (
    a.dir === b.dir &&
    a.kids.length === b.kids.length &&
    a.sizes.length === b.sizes.length &&
    a.kids.every((kid, index) => sameTree(kid, b.kids[index] as DeskTree)) &&
    a.sizes.every((size, index) => size === b.sizes[index])
  );
}

/** `next`, or `old` itself when they say the same. */
function kept(old: DeskLayout, next: DeskLayout): DeskLayout {
  const same =
    old.at === next.at &&
    old.pages.length === next.pages.length &&
    old.pages.every((page, index) => {
      const other = next.pages[index] as DeskPage;
      return (
        page === other ||
        (page.auto === other.auto && page.focus === other.focus && sameTree(page.tree, other.tree))
      );
    });
  return same ? old : next;
}

const withPage = (layout: DeskLayout, at: number, page: DeskPage): DeskLayout => ({
  ...layout,
  pages: layout.pages.map((one, index) => (index === at ? page : one)),
});

/** A page without one of its leaves; null when it was the only one. */
function pageWithout(page: DeskPage, id: string, room: DeskRoom): DeskPage | null {
  const left = without(page.tree, id);
  if (left === null) return null;
  const focus = keysOf(page);
  return {
    tree: left,
    // One alone is arranged by the app again: there is nothing of the person's in its place.
    auto: page.auto || typeof left === 'string',
    focus: focus === id ? heirOf(standing(page, room), id) : focus,
  };
}

/**
 * Where a new one goes in an arrangement of the person's: beside the one in use while half of it
 * is enough. Null where there are only phones, which give none of their room.
 */
function roomiest(page: DeskPage, room: DeskRoom): { leaf: string; zone: DeskZone } | null {
  const places = placesOf(page.tree, boxOf(room), room.shapes);
  const leaves = new Map([...places.leaves].filter(([id]) => !isPhoneLeaf(id)));
  if (leaves.size === 0) return null;
  const halved = (leaf: string): DeskZone | null => {
    const box = leaves.get(leaf) as Box;
    if (box.w >= ACROSS * 1.5) return 'right';
    return box.h >= LEAST.h * 4 ? 'bottom' : null;
  };
  const focus = keysOf(page);
  const zone = leaves.has(focus) ? halved(focus) : null;
  if (zone !== null) return { leaf: focus, zone };
  const [leaf, box] = [...leaves].reduce((big, one) =>
    one[1].w * one[1].h > big[1].w * big[1].h ? one : big,
  );
  return { leaf, zone: box.w >= box.h ? 'right' : 'bottom' };
}

export interface PutWhere {
  /** On this side of another one, which gives it half of its room. */
  readonly beside?: { readonly leaf: string; readonly zone: DeskZone };
  /** On this page; one past the last is a new one. */
  readonly page?: number;
  /** The page on screen stays the one it is. */
  readonly stay?: boolean;
}

/** A landing of the grid as a place to put something. */
export const whereOf = (landing: DeskLanding): PutWhere =>
  'page' in landing ? { page: landing.page } : { beside: landing };

const crowded = (page: DeskPage): boolean => leavesOf(page.tree).length >= DESK_LIMITS.leaves;

/** The page a leaf goes to: the one asked for, else one with room, else a new one. */
function targetPage(layout: DeskLayout, id: string, where: PutWhere, room: DeskRoom): number {
  const { pages, at } = layout;
  const from = pageOf(layout, id);
  const count = (index: number): number => {
    const page = pages[index];
    return page === undefined ? Number.POSITIVE_INFINITY : leavesOf(page.tree).length;
  };
  const asked = where.beside === undefined ? where.page : pageOf(layout, where.beside.leaf);
  if (asked !== undefined && asked >= 0) {
    const to = Math.min(Math.floor(asked), pages.length);
    if (to === from || (to < pages.length && count(to) < DESK_LIMITS.leaves)) return to;
  } else if (from >= 0) {
    return from;
  } else {
    const most = comfort(room);
    if (count(at) < most) return at;
    if (count(pages.length - 1) < most) return pages.length - 1;
  }
  if (pages.length < DESK_LIMITS.pages) return pages.length;
  // There are as many pages as there can be: the one with the fewest takes it.
  return pages.reduce((least, _, index) => (count(index) < count(least) ? index : least), 0);
}

/**
 * Puts a leaf in a layout: beside another one, on a page, or, asked nothing, where there is room.
 * It gets the keys and its page comes on screen, unless the screen is to `stay`. One that is there
 * already is moved; asked nothing, it is only brought to the front.
 */
export function putLeaf(
  layout: DeskLayout,
  id: string,
  where: PutWhere = {},
  room: DeskRoom = gridRoom.get(),
): DeskLayout {
  if (where.beside?.leaf === id) return layout;
  const from = pageOf(layout, id);
  const to = targetPage(layout, id, where, room);
  const near = where.beside !== undefined && pageOf(layout, where.beside.leaf) === to;
  if (to === from && !near) return where.stay === true ? layout : focusLeaf(layout, id);
  // Alone on its page and off to a page of its own: that is where it is.
  if (to === layout.pages.length && from >= 0) {
    const source = layout.pages[from] as DeskPage;
    if (typeof source.tree === 'string' && from === layout.pages.length - 1) {
      return where.stay === true ? layout : focusLeaf(layout, id);
    }
  }
  const pages: (DeskPage | null)[] = [...layout.pages];
  if (from >= 0) pages[from] = pageWithout(layout.pages[from] as DeskPage, id, room);
  const target = pages[to] ?? null;
  if (target === null) {
    pages[to] = { tree: id, auto: true, focus: id };
  } else if (near && where.beside !== undefined) {
    const stood =
      to === from
        ? (without(standing(layout.pages[to] as DeskPage, room), id) as DeskTree)
        : standing(target, room);
    const { leaf, zone } = where.beside;
    pages[to] = { tree: beside(stood, leaf, id, zone), auto: false, focus: id };
  } else if (target.auto) {
    pages[to] = { tree: arranged([...leavesOf(target.tree), id], room), auto: true, focus: id };
  } else {
    // A phone stands at the end, as tall as the page; the others keep the shape they have.
    const place = isPhoneLeaf(id) ? null : roomiest(target, room);
    const tree =
      place !== null
        ? beside(target.tree, place.leaf, id, place.zone)
        : (joined('row', isPhoneLeaf(id) ? [target.tree, id] : [id, target.tree]) as DeskTree);
    pages[to] = { tree, auto: false, focus: id };
  }
  return compact(pages, where.stay === true ? layout.at : to);
}

/** The pages that hold something, and the one on screen: the one meant, else the one that took its place. */
function compact(pages: readonly (DeskPage | null)[], at: number): DeskLayout {
  const left = pages.filter((page): page is DeskPage => page !== null);
  const before = pages.slice(0, at).filter((page) => page !== null).length;
  return { pages: left, at: Math.max(0, Math.min(before, left.length - 1)) };
}

/** Out of the layout; the one beside it takes the keys, and a page left empty goes. */
export function takeLeaf(
  layout: DeskLayout,
  id: string,
  room: DeskRoom = gridRoom.get(),
): DeskLayout {
  const from = pageOf(layout, id);
  if (from < 0) return layout;
  const pages: (DeskPage | null)[] = [...layout.pages];
  pages[from] = pageWithout(layout.pages[from] as DeskPage, id, room);
  return compact(pages, layout.at);
}

/**
 * Two of one page change places. The app's own arrangement stays its own, in their new order,
 * unless that is not how the app would put them (a phone in the place of a terminal).
 */
export function swapLeaves(
  layout: DeskLayout,
  a: string,
  b: string,
  room: DeskRoom = gridRoom.get(),
): DeskLayout {
  const at = pageOf(layout, a);
  const page = layout.pages[at];
  if (page === undefined || a === b || pageOf(layout, b) !== at) return layout;
  const tree = renamed(standing(page, room), (id) => (id === a ? b : id === b ? a : id));
  const auto = page.auto && sameTree(arranged(leavesOf(tree), room), tree);
  return { ...withPage(layout, at, { tree, auto, focus: a }), at };
}

/** One leaf stands for another, in its place (an empty one that became a terminal of its own id). */
export function replaceLeaf(layout: DeskLayout, from: string, to: string): DeskLayout {
  const at = pageOf(layout, from);
  const page = layout.pages[at];
  if (page === undefined || pageOf(layout, to) >= 0) return layout;
  const name = (id: string): string => (id === from ? to : id);
  return withPage(layout, at, {
    ...page,
    tree: renamed(page.tree, name),
    focus: page.focus === null ? null : name(page.focus),
  });
}

/** Gives a leaf the keys and brings its page on screen. */
export function focusLeaf(layout: DeskLayout, id: string): DeskLayout {
  const at = pageOf(layout, id);
  const page = layout.pages[at];
  if (page === undefined) return layout;
  if (at === layout.at && page.focus === id) return layout;
  return { ...withPage(layout, at, { ...page, focus: id }), at };
}

export function turnTo(layout: DeskLayout, at: number): DeskLayout {
  if (at === layout.at || layout.pages[at] === undefined) return layout;
  return { ...layout, at };
}

/** One split of the page on screen with other sizes: its page is the person's from then on. */
function withSizes(
  layout: DeskLayout,
  path: readonly number[],
  how: (split: DeskSplit, area: Box, beside: boolean) => readonly number[],
  room: DeskRoom,
): DeskLayout {
  const page = layout.pages[layout.at];
  if (page === undefined) return layout;
  const stood = standing(page, room);
  const beside = !onlyPhones(stood);
  const area = beside ? boxOf(room) : huddle(stood, boxOf(room), room.shapes);
  const sized = resized(
    stood,
    path,
    (split, its) => how(split, its, beside),
    area,
    room.shapes,
    beside,
  );
  return kept(layout, withPage(layout, layout.at, { ...page, tree: sized, auto: false }));
}

/** The lengths of one split of the page on screen, as the person sized them. */
export function sizeSplit(
  layout: DeskLayout,
  path: readonly number[],
  lengths: readonly number[],
  room: DeskRoom = gridRoom.get(),
): DeskLayout {
  if (lengths.some((length) => !(length > 0))) return layout;
  return withSizes(
    layout,
    path,
    (split, area, beside) => {
      if (lengths.length !== split.kids.length) return split.sizes;
      const now = lengthsOf(split, area, room.shapes, beside);
      const phones = now.owns.some((own, at) => own !== null && lengths[at] !== now.lengths[at]);
      return lengths.map((length, at) => {
        const own = now.owns[at];
        if (own == null) return length;
        // A phone sized by hand: the others stay as they are, however there came to be room for them.
        if (!phones) return split.sizes[at] ?? 1;
        return length >= own - 1 ? 1 : length / own;
      });
    },
    room,
  );
}

/** The phones of one split of the page on screen have their own shape again. */
export const ownShapes = (
  layout: DeskLayout,
  path: readonly number[],
  room: DeskRoom = gridRoom.get(),
): DeskLayout =>
  layout.pages[layout.at]?.auto === true
    ? layout
    : withSizes(
        layout,
        path,
        (split) =>
          split.sizes.map((size, at) => (onlyPhones(split.kids[at] as DeskTree) ? 1 : size)),
        room,
      );

/** Whether a page stands as the person left it, so evening it out would change something. */
export function canEvenOut(layout: DeskLayout, at: number = layout.at): boolean {
  const page = layout.pages[at];
  return page !== undefined && !page.auto && typeof page.tree !== 'string';
}

/** Gives a page back to the app, which arranges it by the room there is. */
export function evenOut(layout: DeskLayout, at: number = layout.at): DeskLayout {
  const page = layout.pages[at];
  return page === undefined || page.auto ? layout : withPage(layout, at, { ...page, auto: true });
}

/**
 * A layout with nothing wrong in it: only leaves that are `known`, each once, sizes that are
 * sizes, no empty page, the page on screen one of them. For one read from storage, and for a leaf
 * that is gone.
 */
export function cleanLayout(layout: DeskLayout, known: (id: string) => boolean): DeskLayout {
  const seen = new Set<string>();
  const clean = (tree: DeskTree): DeskTree | null => {
    if (typeof tree === 'string') {
      if (seen.has(tree) || !known(tree)) return null;
      seen.add(tree);
      return tree;
    }
    const sound =
      tree.sizes.length === tree.kids.length &&
      tree.sizes.every((size) => Number.isFinite(size) && size > 0);
    return remade(sound ? tree : { ...tree, sizes: even(tree.kids.length) }, tree.kids.map(clean));
  };
  const pages = layout.pages.map((page): DeskPage | null => {
    const tree = clean(page.tree);
    if (tree === null) return null;
    const leaves = leavesOf(tree);
    const focus =
      page.focus === null || leaves.includes(page.focus)
        ? page.focus
        : (heirAmong(page.tree, page.focus, leaves) ?? null);
    return { tree, auto: page.auto || typeof tree === 'string', focus };
  });
  const at = Number.isInteger(layout.at) ? Math.max(0, layout.at) : 0;
  return kept(layout, compact(pages, at));
}

/** The one beside `id` in a tree, when it is still among `leaves`. */
function heirAmong(tree: DeskTree, id: string, leaves: readonly string[]): string | undefined {
  const heir = heirOf(tree, id);
  return heir !== null && leaves.includes(heir) ? heir : undefined;
}

// -------------------------------------------------------- full size, neighbours

/**
 * Which leaves have the full size of their page after a change of layout. One keeps it while it
 * has the keys; another one of its page that gets the keys takes the full size over; one that has
 * just come to the page brings all of them back.
 */
export function wholesAfter(
  wholes: ReadonlySet<string>,
  before: DeskLayout,
  after: DeskLayout,
): ReadonlySet<string> {
  if (wholes.size === 0) return wholes;
  const next = new Set<string>();
  for (const id of wholes) {
    const old = before.pages[pageOf(before, id)];
    const was = old === undefined ? [] : leavesOf(old.tree);
    // It may be gone itself: its page is then the one with those it stood with.
    const page =
      after.pages[pageOf(after, id)] ??
      after.pages.find((one) => leavesOf(one.tree).some((leaf) => was.includes(leaf)));
    if (page === undefined) continue;
    const leaves = leavesOf(page.tree);
    const keys = keysOf(page);
    // Closed, or moved to another page, or with company it did not have: all are back.
    if (!leaves.includes(id) || leaves.some((leaf) => !was.includes(leaf))) continue;
    if (leaves.length > 1) next.add(keys);
  }
  const same = next.size === wholes.size && [...next].every((id) => wholes.has(id));
  return same ? wholes : next;
}

/** The place beside another one on a side: the nearest, and of those the one with most in common. */
export function neighbour(
  leaves: ReadonlyMap<string, Box>,
  from: string,
  zone: DeskZone,
): string | null {
  const here = leaves.get(from);
  if (here === undefined) return null;
  let best: { id: string; far: number; shared: number } | null = null;
  for (const [id, box] of leaves) {
    if (id === from) continue;
    const far =
      zone === 'right'
        ? box.x - (here.x + here.w)
        : zone === 'left'
          ? here.x - (box.x + box.w)
          : zone === 'bottom'
            ? box.y - (here.y + here.h)
            : here.y - (box.y + box.h);
    const shared =
      zone === 'left' || zone === 'right'
        ? Math.min(here.y + here.h, box.y + box.h) - Math.max(here.y, box.y)
        : Math.min(here.x + here.w, box.x + box.w) - Math.max(here.x, box.x);
    if (far < 0 || shared <= 0) continue;
    if (best === null || far < best.far || (far === best.far && shared > best.shared)) {
      best = { id, far, shared };
    }
  }
  return best?.id ?? null;
}

// ------------------------------------------------------------------ landing

/** Over the middle of another one the two change places; nearer an edge it goes on that side. */
const EDGE = 0.27;

/** The leaf under a point, the gaps between them given to the nearest. */
export function leafAt(leaves: ReadonlyMap<string, Box>, x: number, y: number): string | null {
  for (const [id, box] of leaves) {
    const reach = GAP / 2;
    if (
      x >= box.x - reach &&
      x < box.x + box.w + reach &&
      y >= box.y - reach &&
      y < box.y + box.h + reach
    ) {
      return id;
    }
  }
  return null;
}

/** The leaf nearest to a point that is over none: beside the phones of a page that has only them. */
export function nearestLeaf(leaves: ReadonlyMap<string, Box>, x: number, y: number): string | null {
  let best: { id: string; far: number } | null = null;
  for (const [id, box] of leaves) {
    const far = Math.hypot(
      Math.max(box.x - x, 0, x - box.x - box.w),
      Math.max(box.y - y, 0, y - box.y - box.h),
    );
    if (best === null || far < best.far) best = { id, far };
  }
  return best?.id ?? null;
}

/** Which part of a place a point is over. */
export function zoneAt(box: Box, x: number, y: number): DeskZone | 'center' {
  const zone = sideAt(box, x, y);
  const share =
    zone === 'left'
      ? (x - box.x) / box.w
      : zone === 'right'
        ? (box.x + box.w - x) / box.w
        : zone === 'top'
          ? (y - box.y) / box.h
          : (box.y + box.h - y) / box.h;
  return share < EDGE ? zone : 'center';
}

/** The side of a place a point is nearest to, by its share of the place. */
export function sideAt(box: Box, x: number, y: number): DeskZone {
  const across = (x - box.x) / box.w;
  const down = (y - box.y) / box.h;
  const sides: readonly (readonly [DeskZone, number])[] = [
    ['left', across],
    ['right', 1 - across],
    ['top', down],
    ['bottom', 1 - down],
  ];
  return sides.reduce((near, one) => (one[1] < near[1] ? one : near))[0];
}

/** What is drawn where something would land: half of the place, or what a phone will take of it. */
export function landingBox(
  box: Box,
  zone: DeskZone | 'center',
  carried: string | null = null,
  shapes: PhoneShapes | undefined = gridRoom.get().shapes,
): Box {
  const part = (dir: DeskSplit['dir'], half: number): number => {
    if (carried === null || !isPhoneLeaf(carried)) return half;
    const tree: DeskSplit = { dir, kids: ['', carried], sizes: [1, 1] };
    return lengthsOf(tree, box, shapes).lengths[1] ?? half;
  };
  const w = part('row', Math.round(box.w / 2));
  const h = part('col', Math.round(box.h / 2));
  switch (zone) {
    case 'left':
      return { ...box, w };
    case 'right':
      return { ...box, x: box.x + box.w - w, w };
    case 'top':
      return { ...box, h };
    case 'bottom':
      return { ...box, y: box.y + box.h - h, h };
    default:
      return box;
  }
}

/** Whether a page can take one more from outside it. */
export const takesMore = (page: DeskPage | undefined): boolean =>
  page === undefined || !crowded(page);
