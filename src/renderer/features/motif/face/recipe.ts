/**
 * From an agent's stored seed to the character it draws.
 *
 * The seed is one string, `<body>:<variation>`: the body the person chose and
 * a few characters that vary the eyes and the lean within tight limits, so two
 * agents with the same body and color still differ and none looks odd. A seed
 * without that form (agents created before there were bodies) gets a body
 * from its hash, and is its own variation: it always maps to the same
 * character.
 */
import { BODIES, BODY_IDS, type Body, type BodyId, type Point } from './bodies';
import { createRandom, hashSeed } from './random';

export interface Recipe {
  readonly body: Body;
  readonly variation: string;
  /** How far the body leans, in degrees. */
  readonly lean: number;
  /** The size of the eyes against the standard. */
  readonly eyeScale: number;
  /** The distance between the eyes against the standard. */
  readonly eyeGap: number;
  /** How far the eyes sit from the body's own face point, in box units (negative is up). */
  readonly eyeLift: number;
  /** Where the eyes rest when nothing draws them, each axis from −1 to 1 of their reach. */
  readonly rest: Point;
  /** From 0 to 1: keeps this character's gestures apart from its neighbors'. */
  readonly phase: number;
}

const FORM = /^([a-z]+):([A-Za-z0-9_-]{1,48})$/;

const isBody = (name: string): name is BodyId => (BODY_IDS as readonly string[]).includes(name);

/** The body and the variation a seed names; any other text maps to a body by its hash. */
export function parseSeed(seed: string): { readonly body: BodyId; readonly variation: string } {
  const match = FORM.exec(seed);
  if (match !== null) {
    const [, name = '', variation = ''] = match;
    if (isBody(name)) return { body: name, variation };
  }
  return { body: BODY_IDS[hashSeed(seed) % BODY_IDS.length] as BodyId, variation: seed };
}

export function formatSeed(body: BodyId, variation: string): string {
  return `${body}:${variation}`;
}

/** A fresh variation: eight characters. */
export function newVariation(): string {
  const words = crypto.getRandomValues(new Uint32Array(2));
  return Array.from(words, (word) => word.toString(36).padStart(7, '0').slice(-4)).join('');
}

/** Where a character's eyes may rest: somewhere, never straight ahead like a drawn smile. */
const RESTS: readonly Point[] = [
  [-0.7, -0.45],
  [0.7, -0.45],
  [0.85, 0.1],
  [-0.85, 0.1],
  [0.35, -0.8],
  [-0.35, -0.8],
];

const between = (low: number, high: number, at: number): number => low + (high - low) * at;

export function recipeOf(seed: string): Recipe {
  const { body: id, variation } = parseSeed(seed);
  const body = BODIES[id];
  const random = createRandom(`character:${variation}`);
  return {
    body,
    variation,
    lean: Math.round(between(-body.lean, body.lean, random.next())),
    eyeScale: between(0.9, 1.12, random.next()),
    eyeGap: between(0.9, 1.16, random.next()),
    eyeLift: between(-3, 2, random.next()),
    rest: random.pick(RESTS),
    phase: random.next(),
  };
}

// ---------------------------------------------------------------- geometry

/** Below this the eyes are two crisp dots and only the blink moves. */
export const DOT_BELOW = 20;
/** Below this every measure of the eyes is a whole pixel. */
export const WHOLE_BELOW = 44;

/** The standard eye on the 100 × 100 box: a short thick stroke. */
const EYE_WIDE = 9;
const EYE_TALL = 19;
const EYE_APART = 21;

export type Tier = 'dot' | 'small' | 'large';

export interface Geometry {
  readonly tier: Tier;
  /** One eye at rest, in pixels. */
  readonly eyeWide: number;
  readonly eyeTall: number;
  /** The left edge of each eye and their common top, with the gaze at zero. */
  readonly leftAt: number;
  readonly rightAt: number;
  readonly topAt: number;
  /** How far the gaze travels each way, in pixels. */
  readonly reachX: number;
  readonly reachY: number;
  /** Where the eyes rest, in pixels from zero. */
  readonly restX: number;
  readonly restY: number;
}

/** The pixels of a character's eyes at one size. Small characters sit on whole pixels. */
export function geometryOf(recipe: Recipe, size: number): Geometry {
  const unit = size / 100;
  const tier: Tier = size < DOT_BELOW ? 'dot' : size < WHOLE_BELOW ? 'small' : 'large';
  const whole = tier !== 'large';
  const snap = (value: number): number => (whole ? Math.round(value) : Math.round(value * 2) / 2);

  // The face point leans with the body.
  const turn = (recipe.lean * Math.PI) / 180;
  const [fx, fy] = recipe.body.face;
  const faceX = 50 + (fx - 50) * Math.cos(turn) - (fy - 50) * Math.sin(turn);
  const faceY = 50 + (fx - 50) * Math.sin(turn) + (fy - 50) * Math.cos(turn) + recipe.eyeLift;

  let eyeWide: number;
  let eyeTall: number;
  let apart: number;
  if (tier === 'dot') {
    eyeWide = 2;
    eyeTall = 2;
    apart = 4;
  } else {
    eyeWide = Math.max(2, snap(EYE_WIDE * recipe.eyeScale * unit));
    eyeTall = Math.max(eyeWide + 2, snap(EYE_TALL * recipe.eyeScale * unit));
    apart = Math.max(eyeWide + 2, snap(EYE_APART * recipe.eyeGap * unit));
  }
  const leftAt = snap(faceX * unit - apart / 2 - eyeWide / 2);
  const topAt = snap(faceY * unit - eyeTall / 2);
  const reachX = tier === 'dot' ? 0 : Math.max(1, snap(recipe.body.reach[0] * unit));
  const reachY = tier === 'dot' ? 0 : Math.max(1, snap(recipe.body.reach[1] * unit));
  return {
    tier,
    eyeWide,
    eyeTall,
    leftAt,
    rightAt: leftAt + apart,
    topAt,
    reachX,
    reachY,
    // `|| 0`: never a negative zero.
    restX: snap(recipe.rest[0] * reachX) || 0,
    restY: snap(recipe.rest[1] * reachY) || 0,
  };
}
