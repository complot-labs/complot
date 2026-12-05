/**
 * The sweep of the shimmer as held pictures. The band (a window two fifths of
 * the label wide) travels from just before the label to just past it, and the
 * lit copy inside travels back by the same amount, so the copy always lies
 * exactly over the label. One sweep is a little over a second and a half.
 */

/** Eight pictures a second, on the grid of the window's pace (every other indicator frame). */
export const SHIMMER_FRAME_MS = 125;
/** Pictures in one sweep: 13 × 125 ms, about the 1.6 s of `--dur-shimmer`. */
export const SHIMMER_STEPS = 13;

/** Where the band starts and ends, in percent of its own width. */
const BAND_FROM = -100;
const BAND_TO = 250;
/** Where the lit copy starts and ends, in percent of its own width. */
const LIGHT_FROM = 40;
const LIGHT_TO = -100;

/** The two offsets at a frame of the loop. Frame 0 is the rest frame: the band waits before the label. */
export function shimmerAt(frame: number): { readonly band: number; readonly light: number } {
  const step = ((frame % SHIMMER_STEPS) + SHIMMER_STEPS) % SHIMMER_STEPS;
  const part = step / SHIMMER_STEPS;
  const round = (value: number): number => Math.round(value * 100) / 100;
  return {
    band: round(BAND_FROM + (BAND_TO - BAND_FROM) * part),
    light: round(LIGHT_FROM + (LIGHT_TO - LIGHT_FROM) * part),
  };
}
