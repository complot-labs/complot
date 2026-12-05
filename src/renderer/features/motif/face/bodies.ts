/**
 * The twelve bodies an agent can have. Each is one closed outline on a
 * 100 × 100 box, built here from a handful of numbers: corners cut by arcs,
 * a curve led through points, or round lobes joined by small bridges. Nothing is
 * traced or imported; to change a body, change its numbers and look at
 * `#/dev/motif`.
 *
 * A body is told from the others by its silhouette alone, at 20 pixels.
 */

export type Point = readonly [x: number, y: number];

export const BODY_IDS = [
  'stone',
  'tile',
  'drop',
  'comb',
  'cloud',
  'pill',
  'fin',
  'bean',
  'kite',
  'clover',
  'star',
  'arch',
] as const;
export type BodyId = (typeof BODY_IDS)[number];

export interface Body {
  readonly id: BodyId;
  /** The outline, on a 100 × 100 box. */
  readonly path: string;
  /** Where the pair of eyes rests: a little high, in the widest part. */
  readonly face: Point;
  /** How far the eyes may travel from there and stay well inside the body. */
  readonly reach: Point;
  /** How far the body may lean either way, in degrees. */
  readonly lean: number;
}

const short = (value: number): string => String(Math.round(value * 10) / 10);

type Corner = readonly [x: number, y: number, r: number];

/** A closed polygon whose corners are each cut by an arc of that corner's radius. */
export function cornered(corners: readonly Corner[]): string {
  const count = corners.length;
  const parts: string[] = [];
  for (let index = 0; index < count; index++) {
    const [px, py] = corners[(index + count - 1) % count] as Corner;
    const [cx, cy, radius] = corners[index] as Corner;
    const [qx, qy] = corners[(index + 1) % count] as Corner;
    const before = Math.hypot(px - cx, py - cy);
    const after = Math.hypot(qx - cx, qy - cy);
    const ux = (px - cx) / before;
    const uy = (py - cy) / before;
    const vx = (qx - cx) / after;
    const vy = (qy - cy) / after;
    const half = Math.acos(Math.max(-1, Math.min(1, ux * vx + uy * vy))) / 2;
    // Never more than half of either side, so two corners cannot overlap.
    const reach = Math.min(radius / Math.tan(half), before / 2, after / 2);
    const arc = reach * Math.tan(half);
    const turn = (cx - px) * (qy - cy) - (cy - py) * (qx - cx) > 0 ? 1 : 0;
    parts.push(
      `${index === 0 ? 'M' : 'L'}${short(cx + ux * reach)} ${short(cy + uy * reach)}`,
      `A${short(arc)} ${short(arc)} 0 0 ${turn} ${short(cx + vx * reach)} ${short(cy + vy * reach)}`,
    );
  }
  return `${parts.join('')}Z`;
}

/** A closed curve led through every point in turn. */
export function through(points: readonly Point[]): string {
  const count = points.length;
  const at = (index: number): Point => points[((index % count) + count) % count] as Point;
  const parts = [`M${short(at(0)[0])} ${short(at(0)[1])}`];
  for (let index = 0; index < count; index++) {
    const [ax, ay] = at(index - 1);
    const [bx, by] = at(index);
    const [cx, cy] = at(index + 1);
    const [dx, dy] = at(index + 2);
    parts.push(
      `C${short(bx + (cx - ax) / 6)} ${short(by + (cy - ay) / 6)} ${short(cx - (dx - bx) / 6)} ${short(cy - (dy - by) / 6)} ${short(cx)} ${short(cy)}`,
    );
  }
  return `${parts.join('')}Z`;
}

/** The corners of a star: `tips` far points, and the notches between them. */
function starCorners(
  cx: number,
  cy: number,
  tips: number,
  outer: number,
  inner: number,
  tipRadius: number,
  notchRadius: number,
): Corner[] {
  const corners: Corner[] = [];
  for (let index = 0; index < tips * 2; index++) {
    const angle = (-90 + (index * 180) / tips) * (Math.PI / 180);
    const far = index % 2 === 0;
    const reach = far ? outer : inner;
    corners.push([
      cx + reach * Math.cos(angle),
      cy + reach * Math.sin(angle),
      far ? tipRadius : notchRadius,
    ]);
  }
  return corners;
}

/** A circle of a chain: its center and its radius. */
type Lobe = readonly [cx: number, cy: number, r: number];

/** Where two overlapping circles cross, on the side away from the middle of the shape. */
function crossing(a: Lobe, b: Lobe, middle: Point): Point {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const apart = Math.hypot(dx, dy);
  const toChord = (a[2] ** 2 - b[2] ** 2 + apart ** 2) / (2 * apart);
  const halfChord = Math.sqrt(Math.max(0, a[2] ** 2 - toChord ** 2));
  const px = a[0] + (dx / apart) * toChord;
  const py = a[1] + (dy / apart) * toChord;
  const one: Point = [px - (dy / apart) * halfChord, py + (dx / apart) * halfChord];
  const two: Point = [px + (dy / apart) * halfChord, py - (dx / apart) * halfChord];
  const far = (point: Point): number => Math.hypot(point[0] - middle[0], point[1] - middle[1]);
  return far(one) > far(two) ? one : two;
}

const degrees = (lobe: Lobe, point: Point): number =>
  (Math.atan2(point[1] - lobe[1], point[0] - lobe[0]) * 180) / Math.PI;

const onLobe = (lobe: Lobe, angle: number): Point => [
  lobe[0] + lobe[2] * Math.cos((angle * Math.PI) / 180),
  lobe[1] + lobe[2] * Math.sin((angle * Math.PI) / 180),
];

/**
 * The outline of overlapping circles, clockwise: an arc of each, and a small
 * arc of radius `hollow` bridging every hollow where two meet, so no corner
 * is sharp. A closed chain goes all the way round; an open one starts at
 * `from` degrees on its first circle, ends at `to` degrees on its last, and
 * closes with a straight side.
 */
function lobed(
  lobes: readonly Lobe[],
  middle: Point,
  hollow: number,
  open?: readonly [from: number, to: number],
): string {
  const count = lobes.length;
  // Each meeting: where the bridge leaves one circle and where it lands on the next.
  const bridges: { readonly leave: Point; readonly land: Point }[] = [];
  for (let index = 0; index < (open === undefined ? count : count - 1); index++) {
    const one = lobes[index] as Lobe;
    const two = lobes[(index + 1) % count] as Lobe;
    const [fx, fy] = crossing(
      [one[0], one[1], one[2] + hollow],
      [two[0], two[1], two[2] + hollow],
      middle,
    );
    const toward = (lobe: Lobe): Point => {
      const far = Math.hypot(fx - lobe[0], fy - lobe[1]);
      return [
        lobe[0] + ((fx - lobe[0]) / far) * lobe[2],
        lobe[1] + ((fy - lobe[1]) / far) * lobe[2],
      ];
    };
    bridges.push({ leave: toward(one), land: toward(two) });
  }
  const first = lobes[0] as Lobe;
  const last = lobes[count - 1] as Lobe;
  const start = open === undefined ? (bridges[count - 1]?.land as Point) : onLobe(first, open[0]);
  const parts = [`M${short(start[0])} ${short(start[1])}`];
  let from = start;
  for (let index = 0; index < count; index++) {
    const lobe = lobes[index] as Lobe;
    const bridge = bridges[index];
    const to =
      bridge === undefined ? onLobe(last, (open as readonly [number, number])[1]) : bridge.leave;
    const span = (((degrees(lobe, to) - degrees(lobe, from)) % 360) + 360) % 360;
    parts.push(
      `A${short(lobe[2])} ${short(lobe[2])} 0 ${span > 180 ? 1 : 0} 1 ${short(to[0])} ${short(to[1])}`,
    );
    if (bridge === undefined) break;
    parts.push(
      `A${short(hollow)} ${short(hollow)} 0 0 0 ${short(bridge.land[0])} ${short(bridge.land[1])}`,
    );
    from = bridge.land;
  }
  return `${parts.join('')}Z`;
}

/** Four round leaves around a filled middle. */
const LEAVES = lobed(
  [
    [30, 30, 22.5],
    [70, 30, 22.5],
    [70, 70, 22.5],
    [30, 70, 22.5],
  ],
  [50, 50],
  5,
);

/** Three bumps on a flat base. */
const BILLOWS = lobed(
  [
    [24, 63, 21],
    [48, 43, 27],
    [75, 61, 23],
  ],
  [50, 66],
  5,
  [90, 90],
);

export const BODIES: Readonly<Record<BodyId, Body>> = {
  stone: {
    id: 'stone',
    path: through([
      [34, 14],
      [62, 10],
      [86, 24],
      [95, 50],
      [86, 76],
      [58, 88],
      [28, 86],
      [8, 68],
      [6, 40],
    ]),
    face: [52, 43],
    reach: [10, 6],
    lean: 9,
  },
  tile: {
    id: 'tile',
    path: cornered([
      [7, 7, 24],
      [93, 7, 24],
      [93, 93, 24],
      [7, 93, 24],
    ]),
    face: [50, 43],
    reach: [11, 7],
    lean: 5,
  },
  drop: {
    id: 'drop',
    path: through([
      [53, 3],
      [61, 18],
      [75, 40],
      [85, 61],
      [80, 81],
      [64, 94],
      [50, 97],
      [36, 94],
      [20, 81],
      [15, 61],
      [26, 40],
      [43, 18],
    ]),
    face: [50, 62],
    reach: [9, 6],
    lean: 6,
  },
  comb: {
    id: 'comb',
    path: cornered([
      [50, 3, 12],
      [90.7, 26.5, 12],
      [90.7, 73.5, 12],
      [50, 97, 12],
      [9.3, 73.5, 12],
      [9.3, 26.5, 12],
    ]),
    face: [50, 44],
    reach: [10, 7],
    lean: 5,
  },
  cloud: {
    id: 'cloud',
    path: BILLOWS,
    face: [50, 56],
    reach: [10, 5],
    lean: 3,
  },
  pill: {
    id: 'pill',
    path: cornered([
      [2, 21, 29],
      [98, 21, 29],
      [98, 79, 29],
      [2, 79, 29],
    ]),
    face: [50, 46],
    reach: [14, 4],
    lean: 6,
  },
  fin: {
    id: 'fin',
    path: cornered([
      [38, 5, 12],
      [98, 92, 14],
      [4, 92, 16],
    ]),
    face: [45, 64],
    reach: [8, 5],
    lean: 4,
  },
  bean: {
    id: 'bean',
    path: through([
      [47, 4],
      [65, 7],
      [78, 18],
      [81, 33],
      [77, 47],
      [79, 61],
      [86, 75],
      [80, 90],
      [60, 97],
      [38, 95],
      [20, 84],
      [11, 64],
      [12, 40],
      [22, 19],
    ]),
    face: [44, 37],
    reach: [8, 6],
    lean: 7,
  },
  kite: {
    id: 'kite',
    path: cornered([
      [50, 2, 14],
      [95, 44, 14],
      [50, 98, 14],
      [5, 44, 14],
    ]),
    face: [50, 43],
    reach: [9, 6],
    lean: 5,
  },
  clover: {
    id: 'clover',
    path: LEAVES,
    face: [50, 45],
    reach: [10, 6],
    lean: 8,
  },
  star: {
    id: 'star',
    path: cornered(starCorners(50, 54, 5, 51, 29, 9, 10)),
    face: [50, 51],
    reach: [7, 5],
    lean: 6,
  },
  arch: {
    id: 'arch',
    path: cornered([
      [12, 4, 38],
      [88, 4, 38],
      [88, 96, 11],
      [12, 96, 11],
    ]),
    face: [50, 40],
    reach: [9, 7],
    lean: 3,
  },
};

export const BODY_LIST: readonly Body[] = BODY_IDS.map((id) => BODIES[id]);
