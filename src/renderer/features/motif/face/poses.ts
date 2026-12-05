/**
 * What each state does to the dots of a face. Pure arithmetic: positions are
 * in grid cells, so the same pose serves every size.
 *
 * A pose has a still part (where every dot settles) and, for some states, a
 * loop laid over it (a wave, a blink). The engine eases from one still pose to
 * the next with the soft spring and samples the loops at twelve frames a second.
 */
import type { FaceCells } from './generate.ts';
import { hashSeed } from './random.ts';

export const FACE_STATES = ['idle', 'working', 'waiting', 'done', 'failed', 'asleep'] as const;
export type FaceState = (typeof FACE_STATES)[number];

/** Which color a dot takes: the agent's, or a state color. */
export type DotTone = 'own' | 'warn' | 'bad';

export interface FaceDot {
  readonly col: number;
  readonly row: number;
  /** 1 for a plain dot of the body, less for a softer one. */
  readonly level: number;
  /** The eyes are lit fully: they are what one sees first. */
  readonly eye: boolean;
}

export interface DotPose {
  /** Position in grid cells. */
  x: number;
  y: number;
  /** Opacity, already including the dot's level. */
  alpha: number;
  /** Multiplier of the dot's radius. */
  scale: number;
  /** How much of the state color the dot takes, 0 to 1. */
  tint: number;
}

export interface FaceModel {
  readonly grid: number;
  readonly dots: readonly FaceDot[];
  /** The dot that falls when the agent fails. */
  readonly loose: number;
  /** For every dot, whether it is the one of its column that stays lit asleep. */
  readonly keeper: readonly boolean[];
  /** A number from the seed, to stagger blinks and waves between faces. */
  readonly phase: number;
}

export function modelOf(face: FaceCells, seed: string): FaceModel {
  const eyes = new Set(face.eyes);
  const dots: FaceDot[] = [];
  face.levels.forEach((level, index) => {
    const eye = eyes.has(index);
    if (level <= 0 && !eye) return;
    dots.push({ col: index % face.grid, row: Math.floor(index / face.grid), level, eye });
  });
  const body = dots.map((dot, index) => ({ dot, index })).filter(({ dot }) => !dot.eye);
  const hash = hashSeed(seed);
  const middle = (face.grid - 1) / 2;
  // The loose dot: the lowest dot of a column near the middle that has room to
  // fall under it, on the side the seed picks.
  const side = hash % 2 === 0 ? 1 : -1;
  // Without such room, the lowest dot nearest the middle gives way where it is.
  const lowest = Math.max(...body.map(({ dot }) => dot.row));
  let loose =
    body
      .filter(({ dot }) => dot.row === lowest)
      .sort((a, b) => Math.abs(a.dot.col - middle) - Math.abs(b.dot.col - middle))[0]?.index ?? 0;
  let best = Number.POSITIVE_INFINITY;
  for (const { dot, index } of body) {
    const under = body.some(({ dot: other }) => other.col === dot.col && other.row > dot.row);
    const room = floorOf(face.grid, dot.col) - dot.row;
    if (under || room < 1.2) continue;
    const away = Math.abs(dot.col - middle) + ((dot.col - middle) * side < 0 ? 0.5 : 0);
    if (away < best) {
      best = away;
      loose = index;
    }
  }
  // Asleep, one dot per column stays: the one closest to the middle row.
  const nearest = new Map<number, number>();
  for (const { dot, index } of body) {
    const current = nearest.get(dot.col);
    if (
      current === undefined ||
      Math.abs(dot.row - middle) < Math.abs((dots[current]?.row ?? 0) - middle)
    ) {
      nearest.set(dot.col, index);
    }
  }
  const keepers = new Set(nearest.values());
  return {
    grid: face.grid,
    dots,
    loose,
    keeper: dots.map((_, index) => keepers.has(index)),
    phase: (hash >>> 8) / 0x1000000,
  };
}

/** The lowest a dot of a column can lie and still be clear of the edge of the disc, in cells. */
export function floorOf(grid: number, col: number): number {
  const middle = (grid - 1) / 2;
  const reach = middle + 0.4;
  return middle + Math.sqrt(Math.max(0, reach * reach - (col - middle) ** 2));
}

/** The body is lit low so the eyes, fully lit, are what one sees first. */
export const BODY_ALPHA = 0.5;
/** How dim a face turns when it failed, sleeps, or between the blinks of waiting. */
export const QUIET_ALPHA = 0.36;
/** How far the dots close in on the center while the agent waits for the person. */
export const GATHER = 0.7;

/** Where every dot settles in a state. */
export function stillPose(
  model: FaceModel,
  state: FaceState,
  index: number,
  out: DotPose,
): DotPose {
  const dot = model.dots[index];
  if (dot === undefined) return out;
  const middle = (model.grid - 1) / 2;
  out.x = dot.col;
  out.y = dot.row;
  out.alpha = dot.eye ? 1 : dot.level * BODY_ALPHA;
  out.scale = 1;
  out.tint = 0;
  switch (state) {
    case 'waiting':
      out.x = middle + (dot.col - middle) * GATHER;
      out.y = middle + (dot.row - middle) * GATHER;
      out.tint = 1;
      break;
    case 'failed':
      out.alpha = dot.eye ? 0 : out.alpha * 0.5;
      if (index === model.loose) {
        // It lies where it fell: on the floor of the disc, lit in the failure color.
        out.y = floorOf(model.grid, dot.col);
        out.alpha = 1;
        out.tint = 1;
      }
      break;
    case 'asleep':
      out.y = middle;
      out.alpha = model.keeper[index] === true ? BODY_ALPHA * 0.6 : 0;
      break;
    default:
      break;
  }
  return out;
}

/** The state color a state uses for its tinted dots. */
export function toneOf(state: FaceState): DotTone {
  if (state === 'waiting') return 'warn';
  if (state === 'failed') return 'bad';
  return 'own';
}

export const FRAME_MS = 1000 / 12;
const WAVE_MS = 1500;
const WAVE_REST = 0.62;
const WAVE_PEAK = 0.96;
const WAITING_BLINK_MS = 1000;

/** True while a state keeps moving after its dots settled. */
export function loops(state: FaceState): boolean {
  return state === 'working' || state === 'waiting';
}

/**
 * Lays the state's loop over a settled pose. `time` is in milliseconds and is
 * expected to advance in steps of a frame; `weight` fades the loop in while
 * the pose is still easing.
 */
export function applyLoop(
  model: FaceModel,
  state: FaceState,
  index: number,
  time: number,
  weight: number,
  pose: DotPose,
): void {
  const dot = model.dots[index];
  if (dot === undefined) return;
  if (state === 'working') {
    if (dot.eye) return;
    // A front of light crosses the body on a diagonal and fades behind itself;
    // the rest of the body waits a little lower than at rest.
    const span = model.grid * 1.6;
    const turn = time / WAVE_MS + model.phase;
    const at = (dot.col + dot.row * 0.6) / span;
    const distance = (((turn - at) % 1) + 1) % 1;
    const glow = Math.max(0, 1 - distance * 2.4) ** 2;
    const low = pose.alpha * WAVE_REST;
    pose.alpha += (low + glow * (WAVE_PEAK - low) - pose.alpha) * weight;
    pose.scale *= 1 + 0.1 * glow * weight;
  } else if (state === 'waiting') {
    const on = (time + model.phase * WAITING_BLINK_MS) % WAITING_BLINK_MS < WAITING_BLINK_MS / 2;
    if (!on) pose.alpha *= 1 + (QUIET_ALPHA - 1) * weight;
  }
}

/** The soft spring of the design language (stiffness 195, damping 23.7, mass 1). */
const STIFFNESS = 195;
const DAMPING = 23.7;
export const SPRING_MS = 578;

/** Progress of the soft spring `ms` after it was released: 0 at rest, 1 on target, a little past it on the way. */
export function softSpring(ms: number): number {
  if (ms <= 0) return 0;
  if (ms >= SPRING_MS) return 1;
  const t = ms / 1000;
  const natural = Math.sqrt(STIFFNESS);
  const ratio = DAMPING / (2 * natural);
  const damped = natural * Math.sqrt(1 - ratio * ratio);
  const decay = Math.exp(-ratio * natural * t);
  return 1 - decay * (Math.cos(damped * t) + ((ratio * natural) / damped) * Math.sin(damped * t));
}

export const BLOOM_MS = 520;

/** The bloom of `done`: how far the face opens, 0 to 1 and back, `ms` after the state began. */
export function bloom(ms: number): number {
  if (ms <= 0 || ms >= BLOOM_MS) return 0;
  return Math.sin((ms / BLOOM_MS) * Math.PI) ** 1.4;
}

export const FALL_MS = 460;

/** How far the loose dot has fallen, 0 to 1, with a small bounce at the end. */
export function fall(ms: number): number {
  if (ms <= 0) return 0;
  if (ms >= FALL_MS) return 1;
  const t = ms / FALL_MS;
  if (t < 0.72) return (t / 0.72) ** 2;
  const bounce = (t - 0.72) / 0.28;
  return 1 - 0.08 * Math.sin(bounce * Math.PI);
}

/** A blink takes three frames: the eyes fill, hold, and open again. */
export const BLINK_FRAMES = [0.65, 1, 0.5] as const;

/** Milliseconds until the next idle blink: every few seconds, never in step with other faces. */
export function nextBlink(model: FaceModel, count: number): number {
  const turn = (hashSeed(`${model.phase}:${count}`) >>> 8) / 0x1000000;
  return 3200 + turn * 3600;
}
