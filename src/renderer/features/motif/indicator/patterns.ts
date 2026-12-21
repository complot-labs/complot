/**
 * One sign for everything that works: nine dots and one light. The dots are numbered row by row
 * from the top left; what the work is doing is how the light moves over them, so a glance tells
 * one kind from another by its shape and its path, never by a color or a word:
 *
 *   think   the light walks along the middle row; the other six dots are out
 *   work    it goes round the eight outer dots, a tail behind it
 *   write   the rows fill from left to right, as lines do, and clear together
 *   team    two lights go round, one across from the other
 *
 * The characters of the agents speak the same way (three dots while they think, one in orbit
 * while they work, two when there is more than one thing going on). Every dot of a pattern
 * plays one short waveform, shifted by its place, and its steps are close enough to one another
 * that eight held pictures a second read as light moving and not as lamps switching.
 */
export const INDICATOR_PATTERNS = ['think', 'work', 'write', 'team'] as const;
export type IndicatorPattern = (typeof INDICATOR_PATTERNS)[number];

/** How lit a dot is when nothing passes over it. */
export const REST_LEVEL = 0.22;
/**
 * Eight frames a second while it thinks or writes, on the grid of the window's pace: the light
 * over a word (`Shimmer`) and a second the thread counts fall in the same pictures.
 */
export const INDICATOR_FRAME_MS = 125;
/**
 * A step may run for minutes and a list is not being watched: there every other frame is shown,
 * four a second, the ones where the light stands full on a dot. Each picture costs the window
 * the same however small the change, so this halves what waiting costs.
 */
export const COARSE = { step: 2, from: 1 } as const;

/** Whether a sign shows every other frame. */
export function isCoarse(pattern: IndicatorPattern, size: number): boolean {
  return size === 12 || pattern === 'work' || pattern === 'team';
}

const COLS = [0, 1, 2, 0, 1, 2, 0, 1, 2] as const;
/** The place of each dot on the way round, clockwise from the top left; the center has none. */
const RING = [0, 1, 2, 7, undefined, 3, 6, 5, 4] as const;

interface Pattern {
  /** The length of the loop, in frames. */
  readonly frames: number;
  /** The levels a dot goes through from the frame the light reaches it. */
  readonly wave: readonly number[];
  /** For each dot, the frame the light reaches it; `undefined` for a dot it never reaches. */
  readonly phase: readonly (number | undefined)[];
  /** The level of a dot the light never reaches; a dot at 0 is not part of the shape. */
  readonly unlit: number;
}

/** A light that passes: it comes up in one step, holds for one, and leaves a tail. */
const PASS = [0.62, 1, 0.86, 0.66, 0.5, 0.38, 0.3] as const;
/** The calmest one: up and down in steps of the same size. */
const BREATH = [0.46, 0.74, 1, 1, 0.8, 0.58, 0.4, 0.3] as const;
/** A dot of a line: bright under the pen, then ink that has dried; the block goes out together. */
const written = (at: number): readonly number[] => [
  ...Array.from({ length: 12 - at }, (_, age) => [0.7, 1, 0.8][age] ?? 0.6),
  0.46,
  0.34,
  0.26,
];

const PATTERNS: Readonly<Record<IndicatorPattern, Pattern>> = {
  think: {
    frames: 14,
    wave: BREATH,
    phase: COLS.map((col, dot) => (dot >= 3 && dot <= 5 ? col * 3 : undefined)),
    unlit: 0,
  },
  work: {
    frames: 16,
    wave: PASS,
    phase: RING.map((place) => (place === undefined ? undefined : place * 2)),
    unlit: REST_LEVEL,
  },
  write: {
    frames: 16,
    wave: [],
    phase: COLS.map((_, dot) => dot),
    unlit: REST_LEVEL,
  },
  team: {
    frames: 8,
    wave: [0.62, 1, 0.78, 0.52, 0.34],
    phase: RING.map((place) => (place === undefined ? undefined : (place * 2) % 8)),
    unlit: REST_LEVEL,
  },
};

export function framesOf(pattern: IndicatorPattern): number {
  return PATTERNS[pattern].frames;
}

/** How lit a dot (0 to 8) is at a frame of the loop. Frame 0 is the rest frame. */
export function levelAt(pattern: IndicatorPattern, dot: number, frame: number): number {
  const { frames, wave, phase, unlit } = PATTERNS[pattern];
  const reached = phase[dot];
  if (reached === undefined) return unlit;
  const since = (((frame - reached) % frames) + frames) % frames;
  const levels = pattern === 'write' ? written(reached) : wave;
  return levels[since] ?? REST_LEVEL;
}
