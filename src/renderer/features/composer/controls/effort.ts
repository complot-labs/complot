/**
 * The arithmetic of the effort slider: where each of the tool's levels stands
 * on the track, which level a place on it lands on, and how alive the filled
 * part is at each level. The tool's own values, in the tool's own order: they
 * are never renamed, merged or reordered here.
 */
import type { ControlOption, SessionControl } from '../../../../shared/sessions';

/**
 * The control's levels, in the tool's order: every option but its mode (`ControlOption.mode`),
 * which is switched beside the track and is not a stop on it.
 */
export function levelsOf(control: SessionControl): readonly ControlOption[] {
  return control.options.filter((option) => option.mode !== true);
}

/**
 * The level the knob stands on. While the tool's mode is on no level is in force; the knob
 * rests on the one the control goes back to when the mode is turned off: the level last set
 * with the model, else the control's own.
 */
export function restingLevel(control: SessionControl, last: string | undefined): string {
  const levels = levelsOf(control);
  const level = (id: string | undefined): id is string =>
    id !== undefined && levels.some((option) => option.id === id && option.unavailable === null);
  if (levels.some((option) => option.id === control.value)) return control.value;
  if (level(last)) return last;
  if (level(control.defaultValue)) return control.defaultValue;
  return levels.find((option) => option.unavailable === null)?.id ?? control.value;
}

/** Where a level stands on the track: 0 at the first stop, 1 at the last. One level fills it. */
export function stopAt(index: number, count: number): number {
  if (count < 2) return 1;
  return Math.min(1, Math.max(0, index / (count - 1)));
}

const pickable = (option: ControlOption | undefined): boolean =>
  option !== undefined && option.unavailable === null;

/** The level a place on the track (0 – 1) lands on: the nearest one that can be picked; -1 when none can. */
export function nearestStop(options: readonly ControlOption[], at: number): number {
  let best = -1;
  let distance = Number.POSITIVE_INFINITY;
  options.forEach((option, index) => {
    if (!pickable(option)) return;
    const away = Math.abs(stopAt(index, options.length) - at);
    if (away < distance) {
      best = index;
      distance = away;
    }
  });
  return best;
}

/**
 * The next level a key reaches from `from`, walking by `step`, skipping the
 * ones that cannot be picked. A slider has ends: past the last level it stays.
 */
export function stepStop(options: readonly ControlOption[], from: number, step: 1 | -1): number {
  for (let index = from + step; index >= 0 && index < options.length; index += step) {
    if (pickable(options[index])) return index;
  }
  return from;
}

/** The first (`1`) or last (`-1`) level that can be picked: Home and End. */
export function endStop(options: readonly ControlOption[], from: 1 | -1): number {
  const start = from === 1 ? -1 : options.length;
  const found = stepStop(options, start, from);
  return found === start ? -1 : found;
}

/**
 * How alive the filled part is. 0: a calm fill, every level below the top two.
 * 1: the second-highest level. 2: the highest, the strongest. A control of two
 * levels has no second-highest: only its top one moves.
 */
export type EffortLife = 0 | 1 | 2;

export function lifeOf(index: number, count: number): EffortLife {
  if (count < 2 || index < 0 || index >= count) return 0;
  if (index === count - 1) return 2;
  if (count >= 3 && index === count - 2) return 1;
  return 0;
}

/** Pixels the streaks travel per picture of the pace, by life. */
export const DRIFT_PER_FRAME: Readonly<Record<EffortLife, number>> = { 0: 0, 1: 1.2, 2: 2.6 };
