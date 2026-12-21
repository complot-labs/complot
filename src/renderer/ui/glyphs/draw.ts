/**
 * The pen of the app's icon set (docs/design.md §3).
 *
 * A glyph is drawn around one pixel, not between two: its centre is the middle of the pixel at
 * 7.5, 7.5, so a stem, a plus and the middle row of three fall on whole pixels, and so does every
 * edge. A line runs through the middle of its pixels: what is straight sits on halves (0.5, 1.5,
 * … 14.5), and there it stays at every size.
 *
 * The sizes the app shows, 16, 14 and 12 px, and 20 in an empty state, are pictures of their own
 * and not one stretched. All of them are written in the same coordinates around the same centre,
 * and each is seen through its own window (`FRAME`). From one of the three small sizes to the next
 * nothing moves up to three pixels from the centre, and what is further out steps a whole pixel out
 * or in (`STEPS`): the detail keeps its size, the body around it grows, and no edge ever lands
 * between two pixels. Any other size is the 16 px picture, scaled.
 */

export type Size = 20 | 16 | 14 | 12;

/** The window each size looks through. */
export const FRAME: Readonly<Record<Size, string>> = {
  20: '-2 -2 20 20',
  16: '0 0 16 16',
  14: '1 1 14 14',
  12: '2 2 12 12',
};

/** Where each whole step from the centre lands: far and wide out (20 px), a pixel out, as written, a pixel in. */
const STEPS = {
  far: [0, 1, 3, 4, 6, 8, 9, 10],
  wide: [0, 1, 3, 4, 5, 6, 8, 9],
  out: [0, 1, 2, 3, 5, 6, 7, 8],
  as: [0, 1, 2, 3, 4, 5, 6, 7],
  in: [0, 1, 2, 3, 3, 4, 5, 6],
} as const;
type Step = keyof typeof STEPS;

/**
 * How a glyph takes each size. A body (a circle, a window, a folder) is written as its 14 px
 * picture; a sign (an arrow, a cross) as its 16 px one, since it is drawn smaller than a body to
 * weigh the same; what stands tall (a sheet, a shield) grows in height before it grows in width.
 */
const KINDS = {
  body: { 20: ['far', 'far'], 16: ['out', 'out'], 14: ['as', 'as'], 12: ['in', 'in'] },
  sign: { 20: ['wide', 'wide'], 16: ['as', 'as'], 14: ['in', 'in'], 12: ['in', 'in'] },
  tall: { 20: ['wide', 'far'], 16: ['as', 'out'], 14: ['in', 'as'], 12: ['in', 'in'] },
} as const satisfies Record<string, Record<Size, readonly [Step, Step]>>;
export type Kind = keyof typeof KINDS;

/** One picture being drawn: how it steps across and down. */
type Cut = readonly [x: Step, y: Step];

/** A piece of a drawing: its path data in one of the pictures. */
export type Shape = (cut: Cut) => string;

const CENTRE = 7.5;
/** A corner a pixel in loses some of its radius; a pixel out, it gains it. */
const CORNER: Readonly<Record<Step, number>> = { far: 1.5, wide: 1.4, out: 1.2, as: 1, in: 0.8 };

/** A coordinate, carried to the picture being drawn. */
function at(value: number, step: Step): number {
  const off = Math.abs(value - CENTRE);
  const whole = Math.min(Math.floor(off), 6);
  const from = STEPS[step][whole] ?? 0;
  const to = STEPS[step][whole + 1] ?? from;
  return CENTRE + Math.sign(value - CENTRE) * (from + (to - from) * (off - whole));
}

/** The third number is the radius of the turn there, where it is not the shape's own. */
type Point = readonly [x: number, y: number, radius?: number];

/** Points as they are written: `x y` or `x y radius`, with commas between them. */
const read = (points: string): readonly Point[] =>
  points.split(',').map((one) => {
    const [x = 0, y = 0, radius] = one.trim().split(/\s+/).map(Number);
    return radius === undefined ? [x, y] : [x, y, radius];
  });

const corner = (radius: number, cut: Cut): number => radius * CORNER[cut[1]];

const place = ([x, y, r]: Point, cut: Cut): Point =>
  r === undefined ? [at(x, cut[0]), at(y, cut[1])] : [at(x, cut[0]), at(y, cut[1]), corner(r, cut)];

/** Three decimals say more than a screen can show. */
const n = (value: number): string => String(Math.round(value * 1000) / 1000);
const xy = ([x, y]: Point): string => `${n(x)} ${n(y)}`;

const AS_WRITTEN: Cut = ['as', 'as'];
/** A drawing with one of its own for the smallest picture, drawn as written. */
export function by(usual: Shape, smallest: Shape): Shape {
  return (cut) => (cut[0] === 'in' && cut[1] === 'in' ? smallest(AS_WRITTEN) : usual(cut));
}

/** A cross cut out of a solid shape: two strokes `width` wide, `reach` from the centre. */
export function crossCut(cx: number, cy: number, reach: number, width: number): Shape {
  return (cut) => {
    const x = at(cx, cut[0]);
    const y = at(cy, cut[1]);
    const half = width / 2;
    const long = Math.SQRT2 * (at(cx + reach, cut[0]) - x) + half;
    const arms: Point[] = [
      [half, half],
      [half, long],
      [-half, long],
      [-half, half],
      [-long, half],
      [-long, -half],
      [-half, -half],
      [-half, -long],
      [half, -long],
      [half, -half],
      [long, -half],
      [long, half],
    ];
    const k = Math.SQRT1_2;
    return rounded(
      arms.map(([a, b]): Point => [x + (a - b) * k, y + (a + b) * k]),
      0,
      true,
    );
  };
}

/** Left out of the smallest picture: a detail it has no room for. */
export function roomy(shape: Shape): Shape {
  return by(shape, () => '');
}

function rounded(points: readonly Point[], own: number, closed: boolean): string {
  const count = points.length;
  const out: string[] = [];
  points.forEach((turn, index) => {
    const radius = turn[2] ?? own;
    const before = points[(index - 1 + count) % count] ?? turn;
    const after = points[(index + 1) % count] ?? turn;
    const end = !closed && (index === 0 || index === count - 1);
    const a = Math.hypot(before[0] - turn[0], before[1] - turn[1]);
    const b = Math.hypot(after[0] - turn[0], after[1] - turn[1]);
    if (end || radius === 0 || a === 0 || b === 0) {
      out.push(`${index === 0 ? 'M' : 'L'}${xy(turn)}`);
      return;
    }
    const u: Point = [(before[0] - turn[0]) / a, (before[1] - turn[1]) / a];
    const v: Point = [(after[0] - turn[0]) / b, (after[1] - turn[1]) / b];
    const half = Math.acos(Math.max(-1, Math.min(1, u[0] * v[0] + u[1] * v[1]))) / 2;
    // Two turns share the side between them; a side that ends, or turns sharp, is all this one's.
    const alone = (index_: number): number => {
      const other = (index_ + count) % count;
      const last = !closed && (other === 0 || other === count - 1);
      return last || (points[other]?.[2] ?? own) === 0 ? 1 : 0.5;
    };
    const reach = Math.min(radius / Math.tan(half), a * alone(index - 1), b * alone(index + 1));
    const bend = reach * Math.tan(half);
    const sweep = u[0] * v[1] - u[1] * v[0] < 0 ? 1 : 0;
    const enter: Point = [turn[0] + u[0] * reach, turn[1] + u[1] * reach];
    const leave: Point = [turn[0] + v[0] * reach, turn[1] + v[1] * reach];
    out.push(`${index === 0 ? 'M' : 'L'}${xy(enter)}`);
    out.push(`A${n(bend)} ${n(bend)} 0 0 ${sweep} ${xy(leave)}`);
  });
  return out.join('') + (closed ? 'Z' : '');
}

/** A line through points, its turns rounded by `radius`. */
export function line(points: string, radius = 0): Shape {
  const own = read(points);
  return (cut) =>
    rounded(
      own.map((point) => place(point, cut)),
      corner(radius, cut),
      false,
    );
}

/** A closed shape through points, its corners rounded by `radius`. */
export function shape(points: string, radius = 0): Shape {
  const own = read(points);
  return (cut) =>
    rounded(
      own.map((point) => place(point, cut)),
      corner(radius, cut),
      true,
    );
}

/** An upright box from one corner to the other. */
export function box(x0: number, y0: number, x1: number, y1: number, radius = 0): Shape {
  return shape(`${x0} ${y0}, ${x1} ${y0}, ${x1} ${y1}, ${x0} ${y1}`, radius);
}

/** A circle, or an ellipse. Its edges land on whole pixels, not only its centre. */
export function ring(cx: number, cy: number, rx: number, ry = rx): Shape {
  return (cut) => {
    const x0 = at(cx - rx, cut[0]);
    const x1 = at(cx + rx, cut[0]);
    const y = (at(cy - ry, cut[1]) + at(cy + ry, cut[1])) / 2;
    const h = (at(cy + ry, cut[1]) - at(cy - ry, cut[1])) / 2;
    const w = (x1 - x0) / 2;
    return `M${xy([x0, y])}A${n(w)} ${n(h)} 0 1 1 ${xy([x1, y])}A${n(w)} ${n(h)} 0 1 1 ${xy([x0, y])}Z`;
  };
}

/** Part of a circle, clockwise between two bearings in degrees (0 is up, 90 is right). */
export function arc(cx: number, cy: number, r: number, from: number, to: number): Shape {
  return (cut) => {
    const x = (at(cx - r, cut[0]) + at(cx + r, cut[0])) / 2;
    const y = (at(cy - r, cut[1]) + at(cy + r, cut[1])) / 2;
    const w = (at(cx + r, cut[0]) - at(cx - r, cut[0])) / 2;
    const h = (at(cy + r, cut[1]) - at(cy - r, cut[1])) / 2;
    const on = (bearing: number): Point => {
      const angle = ((bearing - 90) * Math.PI) / 180;
      return [x + w * Math.cos(angle), y + h * Math.sin(angle)];
    };
    const wide = Math.abs(to - from) > 180 ? 1 : 0;
    return `M${xy(on(from))}A${n(w)} ${n(h)} 0 ${wide} ${to > from ? 1 : 0} ${xy(on(to))}`;
  };
}

/** A free line: `M`, `L`, `C`, `Q` and `Z` in absolute coordinates, every point carried. */
export function path(data: string): Shape {
  const parts = data.match(/[A-Z]|-?\d*\.?\d+/g) ?? [];
  return (cut) => {
    let odd = false;
    return parts
      .map((part) => {
        if (/[A-Z]/.test(part)) {
          odd = false;
          return part;
        }
        odd = !odd;
        return `${n(at(Number(part), cut[odd ? 0 : 1]))}${odd ? ' ' : ','}`;
      })
      .join('')
      .replace(/,(?=[A-Z]|$)/g, '');
  };
}

/** The outline of a line `width` wide, to be cut out of a solid shape. Its ends are square. */
export function slit(points: string, width: number): Shape {
  const own = read(points);
  return (cut) => {
    const on = own.map((point) => place(point, cut));
    const half = width / 2;
    const left: Point[] = [];
    const right: Point[] = [];
    on.forEach((point, index) => {
      const back = on[index - 1];
      const next = on[index + 1];
      const unit = (a: Point, b: Point): Point => {
        const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        return [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
      };
      const first = back === undefined ? undefined : unit(back, point);
      const second = next === undefined ? undefined : unit(point, next);
      const run = first ?? second ?? [1, 0];
      const other = second ?? first ?? [1, 0];
      const normal: Point = [-(run[1] + other[1]), run[0] + other[0]];
      const size = Math.hypot(normal[0], normal[1]) || 1;
      const m: Point = [normal[0] / size, normal[1] / size];
      const stretch = half / Math.max(0.3, m[0] * -run[1] + m[1] * run[0]);
      // The ends reach half a width past the point, as the set's round ends do.
      const past = back === undefined ? -half : next === undefined ? half : 0;
      const [x, y]: Point = [point[0] + run[0] * past, point[1] + run[1] * past];
      left.push([x + m[0] * stretch, y + m[1] * stretch]);
      right.unshift([x - m[0] * stretch, y - m[1] * stretch]);
    });
    return rounded([...left, ...right], 0, true);
  };
}

/** A glyph, layer by layer. Every layer takes the current ink. */
export interface Glyph {
  /** How it takes each size; a body where it is not said. */
  readonly kind?: Kind;
  /** The one-pixel line, with round ends and joins. */
  readonly line?: readonly Shape[];
  /** The quiet layer: the same ink at low strength, inside the line. */
  readonly tone?: readonly Shape[];
  /** In full ink: a dot, a head, a settled state's disc. What overlaps is cut out. */
  readonly ink?: readonly Shape[];
  /** The filled form, for what is on: a body in full ink, what is cut out of it, lines that stay. */
  readonly solid?: {
    readonly body: readonly Shape[];
    readonly cut?: readonly Shape[];
    readonly line?: readonly Shape[];
  };
}

/** The path data of a glyph's layers, ready to be drawn. */
export interface Picture {
  readonly line: string;
  readonly tone: string;
  readonly ink: string;
}

const join = (shapes: readonly Shape[] | undefined, cut: Cut): string =>
  (shapes ?? []).map((one) => one(cut)).join('');

export function picture(glyph: Glyph, size: Size, filled: boolean): Picture {
  const { solid } = glyph;
  const cut = KINDS[glyph.kind ?? 'body'][size];
  if (filled && solid !== undefined) {
    const body = join(solid.body, cut);
    return { line: body + join(solid.line, cut), tone: '', ink: body + join(solid.cut, cut) };
  }
  return {
    line: join(glyph.line, cut),
    tone: join(glyph.tone, cut),
    ink: join(glyph.ink, cut),
  };
}
