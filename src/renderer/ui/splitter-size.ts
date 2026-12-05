export interface SizeRules {
  readonly min: number;
  readonly max: number;
  /** Sizes the handle is drawn to, e.g. the default. */
  readonly snap?: readonly number[];
  /** How close a size must be to a snap point to take it. */
  readonly snapDistance?: number;
}

/** The size a pane gets for a raw dragged value: clamped, then pulled to the nearest snap point in reach. */
export function resolveSize(raw: number, rules: SizeRules): number {
  const clamped = Math.min(rules.max, Math.max(rules.min, Math.round(raw)));
  const reach = rules.snapDistance ?? 8;
  let best = clamped;
  let bestGap = reach + 1;
  for (const point of rules.snap ?? []) {
    if (point < rules.min || point > rules.max) continue;
    const gap = Math.abs(clamped - point);
    if (gap <= reach && gap < bestGap) {
      best = point;
      bestGap = gap;
    }
  }
  return best;
}
