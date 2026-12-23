import type { Box } from './model';

/** The shapes the places of the grid are cut to while something moves. */

let corner: number | null = null;

/** The radius of a place's corner as a plain arc, read once. The squircle at rest was made to match it. */
export function cornerOf(): number {
  corner ??=
    Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--r-xl')) || 0;
  return corner;
}

/**
 * Shows this much of a box, from its corner at the top left. The browser animates it on its own
 * thread, so what is inside is neither laid out nor stretched on the way.
 */
export const cutTo = (
  most: Pick<Box, 'w' | 'h'>,
  shown: Pick<Box, 'w' | 'h'>,
  radius: number,
): string => `inset(0px ${most.w - shown.w}px ${most.h - shown.h}px 0px round ${radius}px)`;

/** How far a corner's curve pulls toward the corner: a squircle, or an arc where there is none. */
const SQUIRCLE = 0.91;
const ARC = 0.5523;

const smooth = (): boolean =>
  typeof CSS !== 'undefined' && CSS.supports('corner-shape', 'squircle');
let pull: number | null = null;

const n = (value: number): string => String(Math.round(value * 100) / 100);

/** One rounded box as a path. The same commands for every size, so two of them blend. */
function rounded({ x, y, w, h }: Box, radius: number): string {
  pull ??= smooth() ? SQUIRCLE : ARC;
  const r = Math.max(0, Math.min(radius, w / 2, h / 2));
  const k = r * (1 - pull);
  const right = x + w;
  const bottom = y + h;
  return [
    `M${n(x)} ${n(y + r)}`,
    `C${n(x)} ${n(y + k)} ${n(x + k)} ${n(y)} ${n(x + r)} ${n(y)}`,
    `L${n(right - r)} ${n(y)}`,
    `C${n(right - k)} ${n(y)} ${n(right)} ${n(y + k)} ${n(right)} ${n(y + r)}`,
    `L${n(right)} ${n(bottom - r)}`,
    `C${n(right)} ${n(bottom - k)} ${n(right - k)} ${n(bottom)} ${n(right - r)} ${n(bottom)}`,
    `L${n(x + r)} ${n(bottom)}`,
    `C${n(x + k)} ${n(bottom)} ${n(x)} ${n(bottom - k)} ${n(x)} ${n(bottom - r)}`,
    'Z',
  ].join('');
}

/** A box somewhere on the grid and nothing else. */
export const solid = (box: Box, radius: number): string => `path("${rounded(box, radius)}")`;

/** The line around it: the box without what is inside. */
export const edge = (box: Box, radius: number, line: number): string =>
  `path(evenodd, "${rounded(box, radius)}${rounded(inside(box, line), radius - line)}")`;

const inside = ({ x, y, w, h }: Box, by: number): Box => ({
  x: x + by,
  y: y + by,
  w: Math.max(0, w - 2 * by),
  h: Math.max(0, h - 2 * by),
});
