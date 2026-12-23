import {
  DESK_LIMITS,
  type DeskLayout,
  type DeskPage,
  type DeskSpot,
  type DeskTree,
} from '../../shared/desk';
import { RpcError } from '../../shared/rpc/errors';
import * as v from '../files/validate';

/**
 * A screen of terminals as the window hands it over and as it is given back: checked at the door,
 * and cleaned of the leaves whose terminal is gone. What a leaf leaves goes to its neighbours; a
 * page with nothing left goes.
 */

const MAX_LEAF = 300;
/** Splits inside splits: with twelve leaves there is no deeper tree that says anything. */
const MAX_DEPTH = 16;
/** A page with every one that was ever hidden from it. */
const MAX_SPOT = DESK_LIMITS.terminals + DESK_LIMITS.leaves;

const bad = (message: string): never => {
  throw new RpcError('invalid_params', message);
};

function parseTree(
  value: unknown,
  depth: number,
  leaves: { count: number; readonly most: number },
): DeskTree {
  if (typeof value === 'string') {
    leaves.count++;
    if (leaves.count > leaves.most) bad('a page holds too many terminals');
    return v.nonEmpty(value, 'leaf', MAX_LEAF);
  }
  if (depth > MAX_DEPTH) return bad('the page is split too many times');
  const split = v.record(value, 'tree');
  const dir = v.oneOf(split.dir, 'dir', ['row', 'col'] as const);
  const { kids, sizes } = split;
  if (!Array.isArray(kids) || kids.length === 0 || kids.length > leaves.most) {
    return bad('kids must be a list of parts');
  }
  if (!Array.isArray(sizes) || sizes.length !== kids.length) {
    return bad('sizes must name the share of each kid');
  }
  for (const size of sizes) {
    if (typeof size !== 'number' || !Number.isFinite(size) || size <= 0) bad('a share is a number');
  }
  return {
    dir,
    kids: kids.map((kid) => parseTree(kid, depth + 1, leaves)),
    sizes: sizes as number[],
  };
}

/** A layout from the window. A screen with no page is one whose last terminal was closed. */
export function parseLayout(value: unknown): DeskLayout {
  const layout = v.record(value, 'layout');
  const { pages } = layout;
  if (!Array.isArray(pages) || pages.length > DESK_LIMITS.pages) {
    return bad(`pages must list at most ${DESK_LIMITS.pages}`);
  }
  return {
    pages: pages.map((raw): DeskPage => {
      const page = v.record(raw, 'page');
      const focus = page.focus ?? null;
      return {
        tree: parseTree(page.tree, 0, { count: 0, most: DESK_LIMITS.leaves }),
        auto: v.bool(page.auto, 'auto'),
        focus: focus === null ? null : v.str(focus, 'focus', MAX_LEAF),
      };
    }),
    at: v.int(layout.at, 'at', 0, DESK_LIMITS.pages),
    ...parseHidden(layout.hidden),
  };
}

function parseHidden(value: unknown): Pick<DeskLayout, 'hidden'> {
  if (value === undefined) return {};
  if (!Array.isArray(value) || value.length > DESK_LIMITS.terminals) {
    return bad(`hidden must list at most ${DESK_LIMITS.terminals}`);
  }
  return {
    hidden: value.map((raw): DeskSpot => {
      const spot = v.record(raw, 'hidden');
      return {
        leaf: v.nonEmpty(spot.leaf, 'leaf', MAX_LEAF),
        tree: parseTree(spot.tree, 0, { count: 0, most: MAX_SPOT }),
        left: spot.left === null ? null : parseTree(spot.left, 0, { count: 0, most: MAX_SPOT }),
        auto: v.bool(spot.auto, 'auto'),
        at: v.int(spot.at, 'at', 0, DESK_LIMITS.pages),
      };
    }),
  };
}

export function leavesOf(tree: DeskTree): string[] {
  return typeof tree === 'string' ? [tree] : tree.kids.flatMap(leavesOf);
}

/** The tree without the leaves that are gone, each split left with one kid being that kid. */
export function pruneTree(tree: DeskTree, there: (leaf: string) => boolean): DeskTree | null {
  if (typeof tree === 'string') return there(tree) ? tree : null;
  const kids: DeskTree[] = [];
  const sizes: number[] = [];
  tree.kids.forEach((kid, index) => {
    const left = pruneTree(kid, there);
    if (left === null) return;
    kids.push(left);
    sizes.push(tree.sizes[index] ?? 1);
  });
  const [only] = kids;
  if (only === undefined) return null;
  if (kids.length === 1) return only;
  return kids.length === tree.kids.length && kids.every((kid, index) => kid === tree.kids[index])
    ? tree
    : { dir: tree.dir, kids, sizes };
}

/**
 * A layout without the leaves that are gone, and without a leaf twice (the first one stays). Of
 * where the hidden ones stood, what has gone from their pages goes as they are shown.
 */
export function cleanLayout(layout: DeskLayout, there: (leaf: string) => boolean): DeskLayout {
  const hidden = (layout.hidden ?? []).filter((spot) => there(spot.leaf));
  const seen = new Set<string>();
  const once = (leaf: string): boolean => {
    if (seen.has(leaf) || !there(leaf)) return false;
    seen.add(leaf);
    return true;
  };
  const pages: DeskPage[] = [];
  let at = 0;
  layout.pages.forEach((page, index) => {
    const tree = pruneTree(page.tree, once);
    if (tree === null) return;
    if (index <= layout.at) at = pages.length;
    const leaves = leavesOf(tree);
    const focus = page.focus !== null && leaves.includes(page.focus) ? page.focus : null;
    pages.push({ tree, auto: page.auto, focus: focus ?? leaves[0] ?? null });
  });
  return {
    pages,
    at: Math.min(at, Math.max(0, pages.length - 1)),
    ...(hidden.length === 0 ? {} : { hidden }),
  };
}
