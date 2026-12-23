/** The largest a picture is made. */
const MOST = 6;

export interface Place {
  readonly scale: number;
  readonly x: number;
  readonly y: number;
}
export interface Point {
  readonly x: number;
  readonly y: number;
}
export const WHOLE: Place = { scale: 1, x: 0, y: 0 };

/** Where a picture stands after two fingers moved: what was between them stays between them. */
export function pinched(from: Place, start: Point, now: Point, by: number): Place {
  const scale = Math.min(MOST, Math.max(1, from.scale * by));
  const k = scale / from.scale;
  return { scale, x: now.x - (start.x - from.x) * k, y: now.y - (start.y - from.y) * k };
}
