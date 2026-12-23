import type { DeskLayout, DeskPage, DeskSpot, DeskTree } from '../../../../shared/desk';
import { DESK_LIMITS } from '../../../../shared/desk';
import { onlyPhones } from './fit';
import {
  arranged,
  focusLeaf,
  focusOf,
  leavesOf,
  pageOf,
  putLeaf,
  remade,
  splitOf,
  standing,
  sum,
  takeLeaf,
} from './model';
import { type DeskRoom, gridRoom } from './room';

/**
 * Hiding a leaf and showing it again. A hidden one is out of the layout, as if it were closed;
 * where it stood is kept apart from it: its page as it was, with the ones hidden from it before
 * still in their places. Shown, it goes back there as far as that still is: between the same
 * neighbours, with the share it had, whatever was moved, sized or closed meanwhile.
 *
 * Pure, as `model.ts`.
 */

export interface Screen {
  readonly layout: DeskLayout;
  readonly spots: readonly DeskSpot[];
}

/** A tree with only these leaves in it, the others gone from it at once; null when none is left. */
function pruned(tree: DeskTree, among: ReadonlySet<string>): DeskTree | null {
  if (typeof tree === 'string') return among.has(tree) ? tree : null;
  return remade(
    tree,
    tree.kids.map((kid) => pruned(kid, among)),
  );
}

interface Beside {
  readonly dir: 'row' | 'col';
  /** What it stood next to, and on which side of that it stood. */
  readonly block: readonly string[];
  readonly before: boolean;
  /** Its size, that of the block, and of all its split without it. */
  readonly own: number;
  readonly near: number;
  readonly rest: number;
}

/** What a leaf stood next to in a tree: first the one before it, then the one after. */
function neighbours(tree: DeskTree, id: string): Beside[] {
  if (typeof tree === 'string') return [];
  const at = tree.kids.indexOf(id);
  if (at < 0) return tree.kids.flatMap((kid) => neighbours(kid, id));
  const { dir, kids, sizes } = tree;
  const own = sizes[at] ?? 1;
  // A phone has no share of its split: what it takes is its own shape.
  const shares = kids.map((kid, index) =>
    index === at || onlyPhones(kid) ? 0 : (sizes[index] ?? 1),
  );
  const found: Beside[] = [];
  for (const index of [at - 1, at + 1]) {
    const kid = kids[index];
    if (kid === undefined) continue;
    const near = shares[index] || 1;
    const rest = sum(shares) || 1;
    found.push({ dir, block: leavesOf(kid), before: index > at, own, near, rest });
  }
  return found;
}

/** A tree with the leaf next to that block again; null when the block is not together in it. */
function rejoined(tree: DeskTree, id: string, side: Beside): DeskTree | null {
  const { dir, block, before, own, near, rest } = side;
  const wanted = new Set(block);
  const leaves = leavesOf(tree);
  if (!block.every((leaf) => leaves.includes(leaf))) return null;
  const phone = onlyPhones(id);
  const joined = (kid: DeskTree): DeskTree => {
    const share = onlyPhones(kid) ? 1 : near;
    const mine = phone ? own : onlyPhones(kid) ? 1 : own;
    return splitOf(
      dir,
      before ? [id, kid] : [kid, id],
      before ? [mine, share] : [share, mine],
    ) as DeskTree;
  };
  if (typeof tree === 'string') return joined(tree);
  const { kids, sizes } = tree;
  const run = kids.flatMap((kid, index) =>
    leavesOf(kid).every((leaf) => wanted.has(leaf)) ? [index] : [],
  );
  const from = run[0] ?? 0;
  const to = from + run.length;
  const together =
    run.length > 0 &&
    run.at(-1) === to - 1 &&
    run.flatMap((index) => leavesOf(kids[index] as DeskTree)).length === block.length;
  if (together && tree.dir === dir) {
    const all = sum(kids.map((kid, index) => (onlyPhones(kid) ? 0 : (sizes[index] ?? 1))));
    const mine = phone ? own : all === 0 ? 1 : (all * own) / rest;
    const put = before ? from : to;
    return splitOf(dir, kids.toSpliced(put, 0, id), sizes.toSpliced(put, 0, mine));
  }
  if (together && run.length === kids.length) return joined(tree);
  if (together) {
    const some = splitOf(tree.dir, kids.slice(from, to), sizes.slice(from, to)) as DeskTree;
    const share = onlyPhones(some) ? 1 : sum(sizes.slice(from, to));
    return splitOf(
      tree.dir,
      kids.toSpliced(from, run.length, joined(some)),
      sizes.toSpliced(from, run.length, share),
    );
  }
  for (const [index, kid] of kids.entries()) {
    const next = rejoined(kid, id, side);
    if (next !== null) return splitOf(tree.dir, kids.with(index, next), sizes);
  }
  return null;
}

/** An order with one more in it: after the nearest that stood before it, else before the next. */
function ordered(now: readonly string[], was: readonly string[], id: string): string[] {
  const at = was.indexOf(id);
  const ahead = was.slice(0, at).findLast((leaf) => now.includes(leaf));
  if (ahead !== undefined) return now.toSpliced(now.indexOf(ahead) + 1, 0, id);
  const next = was.slice(at + 1).find((leaf) => now.includes(leaf));
  return next === undefined ? [...now, id] : now.toSpliced(now.indexOf(next), 0, id);
}

/** The page with a hidden leaf where it stood on it; null when nothing there says where. */
function pageWith(page: DeskPage, spot: DeskSpot, room: DeskRoom): DeskPage | null {
  const { leaf } = spot;
  const now = leavesOf(page.tree);
  // The app arranges it, or the person asked it to since.
  if (page.auto && (spot.auto || now.length > 1)) {
    const tree = arranged(ordered(now, leavesOf(spot.tree), leaf), room);
    return { tree, auto: true, focus: leaf };
  }
  const was = pruned(spot.tree, new Set([...now, leaf]));
  if (was === null) return null;
  // Nothing was moved nor sized since: it is as it was, without those still hidden.
  const tree = isLeft(spot, page) ? was : backIn(page.tree, was, leaf);
  return tree === null ? null : { tree, auto: false, focus: leaf };
}

/** The same rows and columns with the same shares. */
function alike(a: DeskTree, b: DeskTree): boolean {
  if (typeof a === 'string' || typeof b === 'string') return a === b;
  if (a.dir !== b.dir || a.kids.length !== b.kids.length) return false;
  const shares = ({ kids, sizes }: typeof a): number[] => {
    const all = sum(kids.map((kid, at) => (onlyPhones(kid) ? 0 : (sizes[at] ?? 1)))) || 1;
    return kids.map((kid, at) => (sizes[at] ?? 1) / (onlyPhones(kid) ? 1 : all));
  };
  const [one, two] = [shares(a), shares(b)];
  return a.kids.every(
    (kid, at) =>
      alike(kid, b.kids[at] as DeskTree) && Math.abs((one[at] ?? 0) - (two[at] ?? 0)) < 1e-6,
  );
}

/** Whether a page is as it was left when that one was hidden, or since another was hidden or shown. */
const isLeft = ({ left }: DeskSpot, page: DeskPage | undefined): boolean =>
  page === undefined ? left === null : left !== null && alike(left, page.tree);

/** Those that stood on a page that has just changed by hiding or showing one know what is left there. */
const told = (
  spots: readonly DeskSpot[],
  leaf: string,
  before: DeskPage | undefined,
  after: DeskPage | undefined,
): readonly DeskSpot[] =>
  spots.map((spot) =>
    isLeft(spot, before) && leavesOf(spot.tree).includes(leaf)
      ? { ...spot, left: after?.tree ?? null }
      : spot,
  );

function backIn(tree: DeskTree, was: DeskTree, id: string): DeskTree | null {
  const sides = neighbours(was, id);
  for (const side of sides) {
    const found = rejoined(tree, id, side);
    if (found !== null) return found;
  }
  // Those it stood next to are apart now: beside the nearest one of them.
  for (const side of sides) {
    const near = side.before ? side.block[0] : side.block.at(-1);
    if (near === undefined) continue;
    const found = rejoined(tree, id, { ...side, block: [near], near: 1, own: 1 });
    if (found !== null) return found;
  }
  return null;
}

/** The page most of those it stood with are on; -1 when none of them is anywhere. */
function pageFor(layout: DeskLayout, spot: DeskSpot): number {
  const company = new Set(leavesOf(spot.tree));
  let best = { at: -1, count: 0 };
  layout.pages.forEach((page, at) => {
    const count = leavesOf(page.tree).filter((leaf) => company.has(leaf)).length;
    if (count > best.count) best = { at, count };
  });
  return best.at;
}

/** A layout with a hidden leaf where it stood, with the keys; null when that is not possible. */
function putBack(layout: DeskLayout, spot: DeskSpot, room: DeskRoom): DeskLayout | null {
  const { pages } = layout;
  const at = pageFor(layout, spot);
  if (at < 0) {
    // Its page went with it, or with the ones it stood with: it has one of its own there.
    if (pages.length >= DESK_LIMITS.pages) return null;
    const to = Math.min(spot.at, pages.length);
    const own: DeskPage = { tree: spot.leaf, auto: true, focus: spot.leaf };
    return { ...layout, pages: pages.toSpliced(to, 0, own), at: to };
  }
  const page = pages[at] as DeskPage;
  if (leavesOf(page.tree).length >= DESK_LIMITS.leaves) return null;
  const next = pageWith(page, spot, room);
  return next === null ? null : { ...layout, pages: pages.with(at, next), at };
}

/** Its place on the screen goes to the others, and where it stood is remembered. */
export function hideLeaf(
  { layout, spots }: Screen,
  leaf: string,
  room: DeskRoom = gridRoom.get(),
): Screen {
  const at = pageOf(layout, leaf);
  if (at < 0) return { layout, spots };
  const page = layout.pages[at] as DeskPage;
  // The ones hidden from this page before stand on it here, so each knows of the others.
  const last = spots.findLast((one) => isLeft(one, page) && leavesOf(one.tree).includes(leaf));
  let whole = page;
  if (last !== undefined && last.auto === page.auto) whole = { ...page, tree: last.tree };
  else {
    for (const spot of spots) {
      const alone: DeskLayout = { pages: [whole], at: 0 };
      if (pageFor(alone, spot) === 0) whole = pageWith(whole, spot, room) ?? whole;
    }
  }
  const next = takeLeaf(layout, leaf, room);
  const company = leavesOf(page.tree).find((one) => one !== leaf);
  const after = company === undefined ? undefined : next.pages[pageOf(next, company)];
  const spot: DeskSpot = {
    leaf,
    tree: whole.auto ? standing(whole, room) : whole.tree,
    left: after?.tree ?? null,
    auto: whole.auto,
    at,
  };
  return {
    layout: next,
    spots: [
      ...told(
        spots.filter((one) => one.leaf !== leaf),
        leaf,
        page,
        after,
      ),
      spot,
    ],
  };
}

/** One leaf back on the screen, where it stood if that can be, with the keys and its page shown. */
export function showLeaf(
  { layout, spots }: Screen,
  leaf: string,
  room: DeskRoom = gridRoom.get(),
): Screen {
  const spot = spots.find((one) => one.leaf === leaf);
  const left = spot === undefined ? spots : spots.filter((one) => one !== spot);
  if (pageOf(layout, leaf) >= 0) return { layout: focusLeaf(layout, leaf), spots: left };
  const back = spot === undefined ? null : putBack(layout, spot, room);
  if (spot === undefined || back === null) {
    return { layout: besideKeys(layout, leaf, room), spots: left };
  }
  const before = layout.pages[pageFor(layout, spot)];
  return { layout: back, spots: told(left, leaf, before, back.pages[back.at]) };
}

/** Beside the one with the keys while its page has room; else where a new one would go. */
function besideKeys(layout: DeskLayout, leaf: string, room: DeskRoom): DeskLayout {
  const page = layout.pages[layout.at];
  const keys = focusOf(layout);
  if (page === undefined || keys === null) return putLeaf(layout, leaf, {}, room);
  const now = leavesOf(page.tree);
  if (!page.auto || now.length >= DESK_LIMITS.leaves) return putLeaf(layout, leaf, {}, room);
  const tree = arranged(now.toSpliced(now.indexOf(keys) + 1, 0, leaf), room);
  const own: DeskPage = { tree, auto: true, focus: leaf };
  return { ...layout, pages: layout.pages.with(layout.at, own) };
}

/** Only the places of those still hidden, and nothing in them of what is gone for good. */
export function cleanSpots(
  spots: readonly DeskSpot[],
  hidden: (leaf: string) => boolean,
  known: (leaf: string) => boolean,
): readonly DeskSpot[] {
  const seen = new Set<string>();
  let same = true;
  const next = spots.flatMap((spot): DeskSpot[] => {
    if (seen.has(spot.leaf) || !hidden(spot.leaf)) {
      same = false;
      return [];
    }
    seen.add(spot.leaf);
    const leaves = leavesOf(spot.tree);
    if (leaves.every(known)) return [spot];
    same = false;
    const there = new Set([...leaves.filter(known), spot.leaf]);
    const tree = pruned(spot.tree, there) ?? spot.leaf;
    return [{ ...spot, tree, left: spot.left === null ? null : pruned(spot.left, there) }];
  });
  return same ? spots : next;
}

/** The same places under other names (an empty place is saved as the terminal it became). */
export function renameSpots(
  spots: readonly DeskSpot[],
  name: (leaf: string) => string,
): readonly DeskSpot[] {
  const named = (tree: DeskTree): DeskTree =>
    typeof tree === 'string' ? name(tree) : { ...tree, kids: tree.kids.map(named) };
  return spots.map((spot) => ({
    ...spot,
    leaf: name(spot.leaf),
    tree: named(spot.tree),
    left: spot.left === null ? null : named(spot.left),
  }));
}
