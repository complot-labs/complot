/**
 * Generates an agent's face from a seed: a little being of round dots, a
 * sibling of the app's mark. Every face is mirrored left to right and has one
 * pair of eyes inside a body. The seed mixes a head, a base, a height, what
 * grows above, beside and below the body, the eyes and a few softer dots. The
 * same seed gives the same being on the three grids (5 × 5, 7 × 7, 9 × 9),
 * drawn with as much detail as each allows.
 */
import { createRandom } from './random.ts';

/** The level of a softer dot of the body, against 1 for a plain one. */
export const SOFT_LEVEL = 0.5;

export type FaceGrid = 5 | 7 | 9;

export interface FaceCells {
  readonly grid: FaceGrid;
  /** Row by row: 0 for no dot, `SOFT_LEVEL` for a softer dot, 1 for a plain one. */
  readonly levels: readonly number[];
  /** The cells of the eyes. Their level is 0: they are drawn apart from the body. */
  readonly eyes: readonly number[];
}

/** 5 × 5 under 24 px, 7 × 7 up to 72 px, 9 × 9 above. */
export function gridFor(size: number): FaceGrid {
  if (size < 24) return 5;
  return size <= 72 ? 7 : 9;
}

/**
 * How each grid holds a being: the half-width of its body, how many rows and
 * columns around the body are kept for what grows out of it, and how far from
 * the center a dot may sit before it would touch the edge of the disc.
 */
const GEOMETRY = {
  5: { half: 2, ring: 0, reach: 2.25 },
  7: { half: 2, ring: 1, reach: 3.2 },
  9: { half: 3, ring: 1, reach: 4.2 },
} as const;

type Head = 'flat' | 'soft' | 'round' | 'point';
type Base = 'flat' | 'soft' | 'round' | 'legs';
type Taper = 'even' | 'pear' | 'egg' | 'waist';
type Above = 'none' | 'tuft' | 'antenna' | 'horns' | 'ears';
type EyeStyle = 'dot' | 'tall' | 'wide';
type Marking = 'none' | 'cap' | 'hem' | 'belly' | 'nose' | 'chest' | 'core' | 'rim';

/** Everything the seed decides, before any grid is drawn. */
interface Plan {
  readonly head: Head;
  readonly base: Base;
  /** Free rows above and below the body. The largest grid can spare a second one. */
  readonly gapAbove: 0 | 1 | 2;
  readonly gapBelow: 0 | 1 | 2;
  readonly above: Above;
  readonly arms: boolean;
  readonly armsLow: boolean;
  readonly armsLong: boolean;
  readonly feet: boolean;
  readonly feetApart: boolean;
  /** On the largest grid, a body one dot narrower on each side. */
  readonly slim: boolean;
  /** On the largest grid, a body narrower in its upper part, in its lower part, or at the waist. */
  readonly taper: Taper;
  readonly eyes: EyeStyle;
  readonly eyesApart: boolean;
  readonly eyesLow: boolean;
  readonly marking: Marking;
  /** A second marking, kept only where it goes with the first. */
  readonly second: Marking;
  /** Dim instead of lit: what grows above, the arms, what grows below. */
  readonly softAbove: boolean;
  readonly softArms: boolean;
  readonly softBelow: boolean;
  /** Places for up to three softer dots on the outline, as fractions resolved on each grid. */
  readonly spots: readonly number[];
}

function planFor(seed: string): Plan {
  const random = createRandom(seed);
  const head = random.weighted<Head>([
    ['soft', 38],
    ['round', 30],
    ['flat', 22],
    ['point', 10],
  ]);
  const base = random.weighted<Base>([
    ['flat', 40],
    ['soft', 26],
    ['round', 14],
    ['legs', 20],
  ]);
  const [gapAbove, gapBelow] = random.weighted<readonly [0 | 1 | 2, 0 | 1 | 2]>([
    [[0, 0], 24],
    [[1, 0], 24],
    [[0, 1], 16],
    [[1, 1], 16],
    [[2, 0], 12],
    [[0, 2], 8],
  ]);
  let above = random.weighted<Above>([
    ['none', 36],
    ['ears', 22],
    ['horns', 14],
    ['tuft', 16],
    ['antenna', 12],
  ]);
  // A pointed head already ends in a tip.
  if (head === 'point') above = 'none';
  let arms = random.chance(0.34);
  const armsLow = random.chance(0.6);
  const armsLong = random.chance(0.3);
  let feet = base !== 'legs' && random.chance(0.45);
  // Arms under a single dot above would draw a cross, not a being.
  if (arms && (above === 'tuft' || above === 'antenna')) {
    if (random.chance(0.5)) arms = false;
    else above = 'ears';
  }
  // At most two kinds of growth, so the being stays calm.
  if (above !== 'none' && arms && feet) {
    const drop = random.int(3);
    if (drop === 0) above = 'none';
    else if (drop === 1) arms = false;
    else feet = false;
  }
  const feetApart = random.chance(0.5);
  const slim = random.chance(0.16);
  const taper = random.weighted<Taper>([
    ['even', 40],
    ['pear', 22],
    ['egg', 22],
    ['waist', 16],
  ]);
  const eyes = random.weighted<EyeStyle>([
    ['dot', 48],
    ['tall', 38],
    ['wide', 14],
  ]);
  const eyesApart = random.chance(0.55);
  const eyesLow = random.chance(0.4);
  const marking = random.weighted<Marking>([
    ['none', 24],
    ['cap', 12],
    ['hem', 11],
    ['belly', 10],
    ['nose', 12],
    ['chest', 8],
    ['core', 13],
    ['rim', 10],
  ]);
  const second = random.chance(0.4) ? random.pick<Marking>(['cap', 'hem', 'nose']) : 'none';
  const softAbove = random.chance(0.35);
  const softArms = random.chance(0.35);
  const softBelow = random.chance(0.35);
  const spotCount = random.weighted<number>([
    [0, 22],
    [1, 36],
    [2, 28],
    [3, 14],
  ]);
  const spots = [random.next(), random.next(), random.next()].slice(0, spotCount);
  return {
    head,
    base,
    gapAbove,
    gapBelow,
    above,
    arms,
    armsLow,
    armsLong,
    feet,
    feetApart,
    slim,
    taper,
    eyes,
    eyesApart,
    eyesLow,
    marking,
    second,
    softAbove,
    softArms,
    softBelow,
    spots,
  };
}

/** A square of cells being drawn. Writes are mirrored: one call sets both sides. */
class Canvas {
  readonly grid: FaceGrid;
  readonly levels: number[];
  readonly center: number;
  private readonly reach: number;

  constructor(grid: FaceGrid) {
    this.grid = grid;
    this.levels = new Array<number>(grid * grid).fill(0);
    this.center = (grid - 1) / 2;
    this.reach = GEOMETRY[grid].reach;
  }

  /** True when the cell exists and sits clear of the edge of the disc. */
  inside(row: number, offset: number): boolean {
    if (row < 0 || row >= this.grid || Math.abs(offset) > this.center) return false;
    return Math.hypot(offset, row - this.center) <= this.reach;
  }

  /** The widest offset from the center that a row can hold, or -1 for none. */
  widest(row: number): number {
    let offset = this.center;
    while (offset >= 0 && !this.inside(row, offset)) offset--;
    return offset;
  }

  /** The level at `offset` columns from the center. */
  get(row: number, offset: number): number {
    if (row < 0 || row >= this.grid || Math.abs(offset) > this.center) return 0;
    return this.levels[row * this.grid + this.center + offset] ?? 0;
  }

  /** Sets the cell at `offset` columns from the center, and its mirror. */
  set(row: number, offset: number, level: number): void {
    if (!this.inside(row, offset)) return;
    this.levels[row * this.grid + this.center + offset] = level;
    this.levels[row * this.grid + this.center - offset] = level;
  }

  index(row: number, offset: number): number {
    return row * this.grid + this.center + offset;
  }
}

/** How many dots each row loses on both sides, from the end of the body inward. */
function cuts(profile: Head | Base, half: number): readonly number[] {
  switch (profile) {
    case 'point':
      return Array.from({ length: half }, (_, step) => half - step);
    case 'round':
      return half >= 3 ? [2, 1] : [1];
    case 'soft':
      return [1];
    default:
      return [];
  }
}

interface Eyes {
  /** Top row, innermost offset, and size of one eye. */
  readonly row: number;
  readonly offset: number;
  readonly wide: number;
  readonly tall: number;
}

/** The eye sizes to try on a grid, most wanted first, as dots across and down. */
function eyeSizes(style: EyeStyle, grid: FaceGrid): readonly (readonly [number, number])[] {
  if (grid === 5 || style === 'dot') return [[1, 1]];
  // Only the largest grid has room for an eye two dots across.
  if (style === 'wide') {
    return grid === 9
      ? [
          [2, 1],
          [1, 1],
        ]
      : [[1, 1]];
  }
  return [
    [1, 2],
    [1, 1],
  ];
}

function draw(plan: Plan, grid: FaceGrid): FaceCells | undefined {
  const { ring } = GEOMETRY[grid];
  const half = GEOMETRY[grid].half - (grid === 9 && plan.slim ? 1 : 0);
  const canvas = new Canvas(grid);
  // Only the largest grid can leave two rows free on one side.
  let gapAbove: number = grid === 9 ? plan.gapAbove : Math.min(1, plan.gapAbove);
  let gapBelow: number = grid === 9 ? plan.gapBelow : Math.min(1, plan.gapBelow);
  if (grid !== 9 && gapAbove === 1 && gapBelow === 1) {
    // On the small grids a row is given up only to what grows there.
    if (!plan.feet) gapBelow = 0;
    else if (plan.above === 'none') gapAbove = 0;
  }
  const first = ring + gapAbove;
  const last = grid - 1 - ring - gapBelow;
  // A pointed head needs height under it, or the being turns into a hill.
  const head: Head =
    plan.head === 'point' && last - first < (grid === 9 ? 5 : 4) ? 'round' : plan.head;

  // The body, row by row, as half-widths.
  const shape = new Array<number>(grid).fill(-1);
  for (let row = first; row <= last; row++) shape[row] = half;
  if (grid === 9 && !plan.slim && plan.taper !== 'even' && last - first >= 4) {
    if (plan.taper === 'waist') {
      // One narrower row under the middle: a head over a body.
      shape[Math.round((first + last) / 2) + 1] = half - 1;
    } else {
      const narrow = Math.round((last - first + 1) * 0.4);
      for (let step = 0; step < narrow; step++) {
        shape[plan.taper === 'pear' ? first + step : last - step] = half - 1;
      }
    }
  }
  cuts(head, half).forEach((cut, step) => {
    const row = first + step;
    if (row < last) shape[row] = Math.min(shape[row] ?? half, half - cut);
  });
  cuts(plan.base, half).forEach((cut, step) => {
    const row = last - step;
    if (row > first + 1) shape[row] = Math.min(shape[row] ?? half, half - cut);
  });
  for (let row = first; row <= last; row++) {
    shape[row] = Math.min(shape[row] ?? -1, canvas.widest(row));
  }
  const width = (row: number): number => shape[row] ?? -1;

  // What grows above may have to be cut out of the first row instead.
  let eyeFrom = first + 1;
  const growth: [number, number, boolean][] = [];
  const carve = (keep: (offset: number) => boolean): void => {
    for (let offset = 0; offset <= width(first); offset++) {
      if (!keep(offset)) canvas.set(first, offset, 0);
    }
    eyeFrom = first + 2;
  };
  const carved: ((offset: number) => boolean)[] = [];
  const above = first - 1;
  switch (plan.above) {
    case 'tuft':
      if (above >= 0) growth.push([above, 0, plan.softAbove]);
      break;
    case 'antenna':
      if (above >= 0) growth.push([above, 0, false]);
      if (above >= 1) growth.push([above - 1, 0, plan.softAbove]);
      break;
    case 'horns':
      if (above >= 0 && width(first) >= 1) growth.push([above, 1, plan.softAbove]);
      else if (width(first) >= 1) carved.push((offset) => offset === 1);
      break;
    case 'ears': {
      const outer = above >= 0 ? Math.min(width(first), canvas.widest(above)) : -1;
      if (outer >= 2) growth.push([above, outer, plan.softAbove]);
      else if (width(first) >= 1) carved.push((offset) => offset === width(first));
      break;
    }
    case 'none':
      break;
  }
  const under = last + 1;
  if (plan.feet && under < grid) {
    const most = Math.min(canvas.widest(under), width(last));
    if (most >= 1) growth.push([under, plan.feetApart ? most : 1, plan.softBelow]);
  }

  shape.forEach((rowWidth, row) => {
    for (let offset = 0; offset <= rowWidth; offset++) canvas.set(row, offset, 1);
  });
  for (const keep of carved) carve(keep);
  let eyeUntil = last - 1;
  if (plan.base === 'legs' && last - first >= 3 && width(last) >= 1) {
    canvas.set(last, 0, 0);
    eyeUntil = last - 2;
  }

  // The eyes: holes with a lit dot on every side.
  const lit = (row: number, offset: number): boolean => canvas.get(row, offset) === 1;
  const fits = (row: number, offset: number, wide: number, tall: number): boolean => {
    if (row < eyeFrom || row + tall - 1 > eyeUntil) return false;
    for (let r = row; r < row + tall; r++) {
      if (!lit(r, offset - 1) || !lit(r, offset + wide)) return false;
      for (let o = offset; o < offset + wide; o++) if (!lit(r, o)) return false;
    }
    for (let o = offset; o < offset + wide; o++) {
      if (!lit(row - 1, o) || !lit(row + tall, o)) return false;
    }
    return true;
  };
  let eyes: Eyes | undefined;
  for (const [wide, tall] of eyeSizes(plan.eyes, grid)) {
    const offsets = plan.eyesApart && wide === 1 ? [2, 1] : [1];
    for (const offset of offsets) {
      const rows: number[] = [];
      for (let row = eyeFrom; row <= eyeUntil; row++) {
        if (fits(row, offset, wide, tall)) rows.push(row);
      }
      // Eyes sit in the upper part of the being: never below its middle row.
      const upper = rows.filter((row) => row + (tall - 1) / 2 <= (first + last) / 2 + 0.5);
      const choices = upper.length > 0 ? upper : rows.slice(0, 1);
      const row = choices[Math.min(choices.length - 1, plan.eyesLow ? 1 : 0)];
      if (row !== undefined) {
        eyes = { row, offset, wide, tall };
        break;
      }
    }
    if (eyes !== undefined) break;
  }
  if (eyes === undefined) return undefined;
  const eyeCells: [number, number][] = [];
  for (let row = eyes.row; row < eyes.row + eyes.tall; row++) {
    for (let offset = eyes.offset; offset < eyes.offset + eyes.wide; offset++) {
      eyeCells.push([row, offset]);
      canvas.set(row, offset, 0);
    }
  }
  const eyeBottom = eyes.row + eyes.tall - 1;

  // Arms: one dot on each side, level with the eyes or just under them.
  if (plan.arms && ring > 0) {
    const wanted = plan.armsLow ? eyeBottom + 1 : eyeBottom;
    const row = Math.max(canvas.center - 1, Math.min(canvas.center + 1, wanted));
    if (width(row) === half && canvas.inside(row, half + 1)) {
      growth.push([row, half + 1, plan.softArms]);
      const second = row + 1;
      if (plan.armsLong && width(second) === half && canvas.inside(second, half + 1)) {
        growth.push([second, half + 1, plan.softArms]);
      }
    }
  }
  for (const [row, offset, soft] of growth) canvas.set(row, offset, soft ? SOFT_LEVEL : 1);

  const isEye = (row: number, offset: number): boolean =>
    eyeCells.some(([eyeRow, eyeOffset]) => eyeRow === row && eyeOffset === Math.abs(offset));
  /** True for a lit dot that does not touch an eye: free to carry a marking. */
  const free = (row: number, offset: number): boolean =>
    lit(row, offset) &&
    !isEye(row, offset - 1) &&
    !isEye(row, offset + 1) &&
    !isEye(row - 1, offset) &&
    !isEye(row + 1, offset);
  const dim = (row: number, offset: number): void => {
    if (free(row, offset)) canvas.set(row, offset, SOFT_LEVEL);
  };
  const dimRow = (row: number): void => {
    for (let offset = 0; offset <= canvas.center; offset++) dim(row, offset);
  };
  const mark = (marking: Marking): void => {
    switch (marking) {
      case 'cap':
        for (let row = 0; row <= eyes.row - 2; row++) dimRow(row);
        break;
      case 'hem':
        if (last >= eyeBottom + 2) for (let row = last; row < grid; row++) dimRow(row);
        break;
      case 'belly':
        for (let row = eyeBottom + 2; row <= last; row++) {
          for (let offset = 0; offset <= Math.min(half - 2, width(row) - 1); offset++) {
            dim(row, offset);
          }
        }
        break;
      case 'nose':
        dim(eyeBottom + 1, 0);
        break;
      case 'chest':
        for (let row = eyeBottom + 1; row <= last; row++) dim(row, 0);
        break;
      case 'core':
      case 'rim': {
        // The outline of the body softer than its inside, or the inside softer.
        const outline: [number, number][] = [];
        const inside: [number, number][] = [];
        for (let row = first; row <= last; row++) {
          for (let offset = 0; offset <= width(row); offset++) {
            if (!free(row, offset)) continue;
            const open = (r: number, o: number): boolean => canvas.get(r, o) === 0 && !isEye(r, o);
            const edge = open(row - 1, offset) || open(row + 1, offset) || open(row, offset + 1);
            (edge ? outline : inside).push([row, offset]);
          }
        }
        for (const [row, offset] of marking === 'core' ? outline : inside) dim(row, offset);
        break;
      }
      case 'none':
        break;
    }
  };
  mark(plan.marking);
  // A cap, a hem or a nose goes with any other plain marking.
  const shaded = plan.marking === 'core' || plan.marking === 'rim';
  if (!shaded && plan.second !== plan.marking) mark(plan.second);

  // Up to three softer dots on the outline of the body: a corner or an edge
  // that fades. Twenty-five dots have none to spare.
  for (const spot of grid === 5 || plan.marking === 'core' ? [] : plan.spots) {
    const candidates: [number, number][] = [];
    for (let row = first; row <= last; row++) {
      for (let offset = 0; offset <= width(row); offset++) {
        const open = (r: number, o: number): boolean => canvas.get(r, o) === 0 && !isEye(r, o);
        const outline = open(row - 1, offset) || open(row + 1, offset) || open(row, offset + 1);
        if (outline && free(row, offset)) candidates.push([row, offset]);
      }
    }
    const chosen = candidates[Math.floor(spot * candidates.length)];
    if (chosen !== undefined) canvas.set(chosen[0], chosen[1], SOFT_LEVEL);
  }

  const cells = eyeCells.flatMap(([row, offset]) => [
    canvas.index(row, -offset),
    canvas.index(row, offset),
  ]);
  return { grid, levels: canvas.levels, eyes: cells.sort((a, b) => a - b) };
}

/** The app's own being: what a seed falls back to if its plan cannot be drawn. */
const FALLBACK: Plan = {
  head: 'soft',
  base: 'flat',
  gapAbove: 0,
  gapBelow: 0,
  above: 'none',
  arms: false,
  armsLow: false,
  armsLong: false,
  feet: false,
  feetApart: false,
  slim: false,
  taper: 'even',
  eyes: 'dot',
  eyesApart: false,
  eyesLow: false,
  marking: 'none',
  second: 'none',
  softAbove: false,
  softArms: false,
  softBelow: false,
  spots: [],
};

export function generateFace(seed: string, grid: FaceGrid): FaceCells {
  const plan = planFor(seed);
  const face =
    draw(plan, grid) ??
    draw({ ...plan, above: 'none', base: 'flat', head: 'soft' }, grid) ??
    draw({ ...FALLBACK, spots: plan.spots }, grid);
  if (face === undefined) throw new Error('the fallback face must always draw');
  return face;
}

/** The face as text, one character per cell: for tests and for comparing faces. */
export function faceText(face: FaceCells): string {
  const eyes = new Set(face.eyes);
  let text = '';
  face.levels.forEach((level, index) => {
    text += eyes.has(index) ? 'o' : level === 1 ? '#' : level > 0 ? '+' : '.';
    if ((index + 1) % face.grid === 0 && index + 1 < face.levels.length) text += '\n';
  });
  return text;
}
