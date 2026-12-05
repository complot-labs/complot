/**
 * The loops of the working indicator: three by three dots, numbered row by
 * row from the top left. Every dot of a pattern plays the same short waveform,
 * shifted by its place in the pattern.
 */
export const INDICATOR_PATTERNS = ['orbit', 'wave', 'pulse', 'scan'] as const;
export type IndicatorPattern = (typeof INDICATOR_PATTERNS)[number];

/** How lit a dot is when nothing passes over it. */
export const REST_LEVEL = 0.3;
/**
 * Four frames a second, on the grid of the window's pace: a second the thread
 * counts falls on every fourth frame, in the same picture. Each picture costs
 * the window the same few milliseconds however small the change, so this is
 * the indicator's whole cost.
 */
export const INDICATOR_FRAME_MS = 250;

const ROWS = [0, 0, 0, 1, 1, 1, 2, 2, 2] as const;
const COLS = [0, 1, 2, 0, 1, 2, 0, 1, 2] as const;

interface Pattern {
  /** The length of the loop, in frames. */
  readonly frames: number;
  /** The levels a dot goes through from the frame the light reaches it. */
  readonly wave: readonly number[];
  /** For each dot, the frame the light reaches it; `undefined` for a dot it never reaches. */
  readonly phase: readonly (number | undefined)[];
}

const TAIL = [1, 0.66, 0.44] as const;

const PATTERNS: Readonly<Record<IndicatorPattern, Pattern>> = {
  // A light with a short tail circles the eight outer dots.
  orbit: { frames: 8, wave: TAIL, phase: [0, 1, 2, 7, undefined, 3, 6, 5, 4] },
  // A diagonal front crosses the grid, then a short rest.
  wave: { frames: 8, wave: TAIL, phase: ROWS.map((row, dot) => row + (COLS[dot] ?? 0)) },
  // The center lights, then the cross, then the corners.
  pulse: { frames: 10, wave: [1, 0.8, 0.55, 0.36], phase: [2, 1, 2, 1, 0, 1, 2, 1, 2] },
  // A column of light sweeps from left to right.
  scan: { frames: 6, wave: [1, 0.6, 0.34], phase: COLS.map((col) => col * 2) },
};

export function framesOf(pattern: IndicatorPattern): number {
  return PATTERNS[pattern].frames;
}

/** How lit a dot (0 to 8) is at a frame of the loop. Frame 0 is the rest frame. */
export function levelAt(pattern: IndicatorPattern, dot: number, frame: number): number {
  const { frames, wave, phase } = PATTERNS[pattern];
  const reached = phase[dot];
  if (reached === undefined) return REST_LEVEL;
  const since = (((frame - reached) % frames) + frames) % frames;
  return wave[since] ?? REST_LEVEL;
}
