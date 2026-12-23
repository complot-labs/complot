import { type DeskSplit, type DeskTree, isPhoneLeaf } from '../../../../shared/desk';
import type { Box } from './model';
import { GAP, HEAD, type PhoneShape, type PhoneShapes } from './room';

/**
 * How long each part of a row or a column is. Terminals share the room there is; a phone takes
 * the room its own shape asks for, so nothing is empty around it: in a row its width follows from
 * the height, in a column its height from the width. What the terminals need to be read comes
 * first: with less room than both ask for the phones get smaller, and only then does a margin
 * show, the same at both sides of the phone. Pure, like the model that uses it.
 */

interface Size {
  readonly w: number;
  readonly h: number;
}

/** The air around a phone in its place. */
export const AIR = 10;
/** The least a terminal is sized to by hand, or squeezed to while there is room for it. */
export const LEAST: Size = { w: 220, h: 110 };
/** A phone takes nothing from the terminals under this. */
export const READABLE: Size = { w: 360, h: 200 };
/** The least a phone is sized to. */
const LEAST_PHONE: Size = { w: 150, h: 240 };
/** Under this a place is no place, whatever a shape says. */
const NOTHING = 40;

/** Said of a phone nobody has told the shape of yet: an upright one. */
const SOME_PHONE: PhoneShape = { w: 422, h: 894, most: 1.5 };
const NO_SHAPES: PhoneShapes = new Map();

const shapeOf = (leaf: string, shapes: PhoneShapes): PhoneShape => shapes.get(leaf) ?? SOME_PHONE;
export const isLying = (leaf: string, shapes: PhoneShapes = NO_SHAPES): boolean => {
  const { w, h } = shapeOf(leaf, shapes);
  return w > h;
};

/** How large a phone is drawn in a place of this size, its head included. */
export const scaleIn = ({ w, h, most }: PhoneShape, place: Size): number =>
  Math.max(0.05, Math.min(most, (place.w - 2 * AIR) / w, (place.h - HEAD - 2 * AIR) / h));

export const onlyPhones = (tree: DeskTree): boolean =>
  typeof tree === 'string' ? isPhoneLeaf(tree) : tree.kids.every(onlyPhones);

/** How much of the room its shape asks for a kid of phones has: never more than all of it. */
export const partOf = (size: number | undefined): number =>
  size === undefined || !(size > 0) ? 1 : Math.max(0.05, Math.min(1, size));

const sum = (values: readonly number[]): number => values.reduce((all, one) => all + one, 0);

/** The least a tree can have with each of its places at its own least. */
function least(tree: DeskTree, terminal: Size): Size {
  if (typeof tree === 'string') return isPhoneLeaf(tree) ? LEAST_PHONE : terminal;
  const kids = tree.kids.map((kid) => least(kid, terminal));
  const gaps = GAP * (kids.length - 1);
  const row = tree.dir === 'row';
  return {
    w: row ? sum(kids.map((kid) => kid.w)) + gaps : Math.max(...kids.map((kid) => kid.w)),
    h: row ? Math.max(...kids.map((kid) => kid.h)) : sum(kids.map((kid) => kid.h)) + gaps,
  };
}

/** The width a tree with phones in it asks for in a height, as a line: `w = a * h + b`. */
interface Ask {
  readonly a: number;
  readonly b: number;
}

/**
 * Null without a phone in it: it takes any room. Terminals count for what they need to be read,
 * so past what a tree with both asks for, more room only shows around its phones.
 */
function askOf(tree: DeskTree, shapes: PhoneShapes): Ask | null {
  if (typeof tree === 'string') {
    if (!isPhoneLeaf(tree)) return null;
    const { w, h } = shapeOf(tree, shapes);
    return { a: w / h, b: 2 * AIR - (w / h) * (HEAD + 2 * AIR) };
  }
  const row = tree.dir === 'row';
  const asks = tree.kids.map((kid) => askOf(kid, shapes));
  if (asks.every((ask) => ask === null)) return null;
  // Its length along itself, for its length across: `along = by * across + plus`.
  let by = 0;
  let plus = GAP * (asks.length - 1);
  asks.forEach((ask, index) => {
    const kid = tree.kids[index] as DeskTree;
    if (ask === null) {
      const need = least(kid, READABLE);
      plus += row ? need.w : need.h;
      return;
    }
    const part = onlyPhones(kid) ? partOf(tree.sizes[index]) : 1;
    by += part * (row ? ask.a : 1 / ask.a);
    plus += part * (row ? ask.b : -ask.b / ask.a);
  });
  return row ? { a: by, b: plus } : { a: 1 / by, b: -plus / by };
}

/** How large a tree gets with each of its phones as large as it is drawn. */
function capOf(tree: DeskTree, shapes: PhoneShapes, beside: boolean): Size {
  if (typeof tree === 'string') {
    if (!isPhoneLeaf(tree)) return { w: Number.POSITIVE_INFINITY, h: Number.POSITIVE_INFINITY };
    const { w, h, most } = shapeOf(tree, shapes);
    // On its side beside terminals it stays at its true size: the width it could take is theirs.
    const scale = beside && w > h ? Math.min(1, most) : most;
    return { w: w * scale + 2 * AIR, h: h * scale + HEAD + 2 * AIR };
  }
  const row = tree.dir === 'row';
  const gaps = GAP * (tree.kids.length - 1);
  const kids = tree.kids.map((kid) => capOf(kid, shapes, beside));
  const across = kids
    .map((kid) => (row ? kid.h : kid.w))
    .filter((length) => Number.isFinite(length));
  const along = sum(kids.map((kid) => (row ? kid.w : kid.h))) + gaps;
  const most = across.length === 0 ? Number.POSITIVE_INFINITY : Math.max(...across);
  return row ? { w: along, h: most } : { w: most, h: along };
}

/** The part of a page its phones stand in, when there is nothing but phones: together in the middle. */
export function huddle(tree: DeskTree, box: Box, shapes: PhoneShapes = NO_SHAPES): Box {
  const ask = askOf(tree, shapes);
  if (ask === null) return box;
  const cap = capOf(tree, shapes, false);
  let h = Math.min(box.h, cap.h);
  let w = Math.min(ask.a * h + ask.b, cap.w);
  if (w > box.w) {
    w = box.w;
    h = Math.min(h, (w - ask.b) / ask.a);
  }
  const { w: leastW, h: leastH } = least(tree, LEAST);
  w = Math.min(box.w, Math.ceil(Math.max(w, Math.min(leastW, box.w))));
  h = Math.min(box.h, Math.ceil(Math.max(h, Math.min(leastH, box.h))));
  return {
    x: box.x + Math.floor((box.w - w) / 2),
    y: box.y + Math.floor((box.h - h) / 2),
    w,
    h,
  };
}

/** Whole pixels that add up to `whole`, each as near to its length as the ones before it leave. */
function rounded(lengths: readonly number[], whole: number): number[] {
  let passed = 0;
  let edge = 0;
  return lengths.map((length, index) => {
    passed += length;
    const next = index === lengths.length - 1 ? whole : Math.min(whole, Math.round(passed));
    const own = next - edge;
    edge = next;
    return own;
  });
}

/** Shares, none under its least nor over its most while the others can take what that leaves. */
function shared(
  whole: number,
  sizes: readonly number[],
  leasts: readonly number[],
  mosts: readonly number[],
): number[] {
  if (sum(leasts) >= whole) return leasts.map((one) => (whole * one) / Math.max(1, sum(leasts)));
  const over = whole - sum(mosts);
  if (over >= 0) return mosts.map((most, at) => most + (over * (sizes[at] ?? 1)) / sum(sizes));
  const held = new Map<number, number>();
  for (;;) {
    const free = whole - sum([...held.values()]);
    const weight = sum(sizes.filter((_, at) => !held.has(at)));
    const lengths = sizes.map((size, at) => held.get(at) ?? (free * size) / weight);
    const kept = lengths.map((length, at) =>
      Math.max(leasts[at] ?? 0, Math.min(mosts[at] ?? Number.POSITIVE_INFINITY, length)),
    );
    const off = sum(kept) - whole;
    let found = false;
    lengths.forEach((length, at) => {
      const own = kept[at] as number;
      // Those under their least first, or those over their most, whichever weigh more.
      if (
        held.has(at) ||
        own === length ||
        (off > 1e-6 ? own < length : off < -1e-6 && own > length)
      )
        return;
      held.set(at, own);
      found = true;
    });
    if (!found || held.size === sizes.length) return kept;
  }
}

/**
 * Shares out a length in whole pixels that add up to it: each its share, none under its least
 * while there is room for all of them.
 */
export const shareOut = (
  whole: number,
  sizes: readonly number[],
  leasts: readonly number[],
): number[] =>
  rounded(
    shared(
      whole,
      sizes,
      leasts,
      sizes.map(() => Number.POSITIVE_INFINITY),
    ),
    whole,
  );

/** Phones that ask for more than there is, all smaller by as much. */
function squeezed(wants: readonly number[], whole: number, air: number): number[] {
  const airs = air * wants.length;
  const by = (whole - airs) / (sum(wants) - airs);
  if (!(by > 0)) return wants.map((want) => (whole * want) / sum(wants));
  return wants.map((want) => air + (want - air) * by);
}

/** The parts of one split in the room it has. */
export interface Lengths {
  readonly lengths: readonly number[];
  readonly leasts: readonly number[];
  readonly mosts: readonly number[];
  /** The length its shape asks for, of a kid of phones; null for one with a terminal in it. */
  readonly owns: readonly (number | null)[];
  /** What the kids with a terminal have over what they need beside a phone. */
  readonly spare: number;
}

export function lengthsOf(
  split: DeskSplit,
  area: Size,
  shapes: PhoneShapes = NO_SHAPES,
  beside = true,
): Lengths {
  const { kids, sizes } = split;
  const row = split.dir === 'row';
  const along = (size: Size): number => (row ? size.w : size.h);
  const across = row ? area.h : area.w;
  const whole = Math.max(0, along(area) - GAP * (kids.length - 1));
  const phones = kids.map(onlyPhones);
  const asks = kids.map((kid) => askOf(kid, shapes));
  const leasts = kids.map((kid) => along(least(kid, LEAST)));
  if (asks.every((ask) => ask === null)) {
    return {
      lengths: shareOut(whole, sizes, leasts),
      leasts,
      mosts: kids.map(() => Number.POSITIVE_INFINITY),
      owns: kids.map(() => null),
      spare: Number.POSITIVE_INFINITY,
    };
  }
  const needs = kids.map((kid) => along(least(kid, READABLE)));
  const mosts = kids.map((kid, at) => {
    const ask = asks[at];
    if (ask == null) return Number.POSITIVE_INFINITY;
    const own = row ? ask.a * across + ask.b : (across - ask.b) / ask.a;
    const most = Math.min(own, along(capOf(kid, shapes, beside)));
    // In whole pixels, so a phone is as long wherever it stands.
    return phones[at] ? Math.round(Math.max(NOTHING, most)) : Math.max(needs[at] as number, most);
  });
  const owns = mosts.map((most, at) => (phones[at] ? most : null));
  const of = <T>(all: readonly T[], phone: boolean): T[] =>
    all.filter((_, at) => phones[at] === phone);

  const wants = mosts.map((most, at) => (phones[at] ? Math.round(most * partOf(sizes[at])) : 0));
  const want = sum(wants);
  const small = leasts.map((one, at) => (phones[at] ? Math.min(one, wants[at] as number) : one));
  const air = row ? 2 * AIR : HEAD + 2 * AIR;
  let lengths: number[];
  let spare = 0;
  if (sum(small) >= whole) lengths = small.map((one) => (whole * one) / Math.max(1, sum(small)));
  else if (phones.every((phone) => phone)) {
    lengths =
      want > whole
        ? squeezed(wants, whole, air)
        : wants.map((one) => one + (whole - want) / wants.length);
  } else {
    // What the terminals have: what the phones leave, and at least what they are read in.
    const need = sum(of(needs, false));
    const most = whole - sum(of(small, true));
    const give = Math.max(whole - want, Math.min(need, most));
    spare = Math.max(0, give - need);
    const theirs = shared(give, of(sizes, false), of(leasts, false), of(mosts, false));
    const rest = whole - give;
    const its = want > rest + 1e-6 ? squeezed(of(wants, true), rest, air) : of(wants, true);
    lengths = phones.map((phone) => (phone ? its.shift() : theirs.shift()) as number);
  }
  return { lengths: rounded(lengths, whole), leasts, mosts, owns, spare };
}
