/**
 * How the makers' colors read on the app's surfaces. A mark is not text: what it needs is
 * the 3:1 of a shape a person must tell apart, on every surface a mark can be drawn over (the
 * four layers, a hovered and a selected row on each, every weight of glass over every layer and
 * over the harshest thing behind it), in both modes, at every step of Appearance → Contrast.
 * Read by `src/shared/marks-contrast.test.ts` and printed by `node scripts/mark-contrast.ts`.
 */
import {
  baseSurfaces,
  GLASS_WEIGHTS,
  glassSurfaces,
  harshestBackdrop,
  type Measurement,
  measure,
  type Surface,
  surfaces,
  type ThemeName,
  tokensFor,
  worst,
} from '../../styles/token-contrast.ts';
import { MARKS, type MarkNode, type ProviderMarkId } from './marks.ts';

/** The floor of a mark's color on every surface it is drawn over. */
export const MARK_FLOOR = 3;

/** The tokens a mark is drawn in: `--mark-<id>` for a one-color mark, the file's own colors otherwise. */
export function markInks(id: ProviderMarkId): readonly string[] {
  const shape = MARKS[id];
  if (shape.colors === 'one') return [`--mark-${id}`];
  const found = new Set<string>();
  const walk = (nodes: readonly MarkNode[], masked: boolean): void => {
    for (const node of nodes) {
      // A mask is not drawn: its fill only says where the colors show.
      const inMask = masked || node.tag === 'mask';
      const fill = node.attrs.fill;
      const token = fill === undefined ? undefined : /^var\((--[\w-]+)\)$/.exec(fill)?.[1];
      if (!inMask && token !== undefined) found.add(token);
      walk(node.children ?? [], inMask);
    }
  };
  walk(shape.nodes, false);
  return [...found];
}

/** Every surface of the app a mark can sit on in a mode: the layers, their rows, glass over each. */
export function markSurfaces(tokens: ReadonlyMap<string, string>): Surface[] {
  const list = [...surfaces(tokens)];
  for (const weight of GLASS_WEIGHTS) {
    for (const layer of baseSurfaces(tokens)) {
      for (const surface of glassSurfaces(tokens, weight, layer.color)) {
        list.push({ ...surface, name: `${surface.name} over ${layer.name}` });
      }
    }
  }
  return list;
}

/**
 * Glass over the harshest thing that can be behind it (a white page behind dark glass, black
 * behind light): the bound of a picture or a page under the pill. Reported, not held to the
 * floor: no color but the ink keeps 3:1 on the mid grey the clamp leaves there.
 */
export function harshSurfaces(tokens: ReadonlyMap<string, string>, theme: ThemeName): Surface[] {
  return GLASS_WEIGHTS.flatMap((weight) =>
    glassSurfaces(tokens, weight, harshestBackdrop(theme)).map((surface) => ({
      ...surface,
      name: `${surface.name} over the harshest backdrop`,
    })),
  );
}

export interface MarkReading {
  readonly id: ProviderMarkId;
  readonly ink: string;
  /** The lowest ratio of this ink on the app's own surfaces, at every contrast step. */
  readonly lowest: Measurement;
  /** Every surface of the app under the floor, at its lowest step. */
  readonly under: readonly Measurement[];
  /** The lowest ratio on glass over the harshest backdrop. */
  readonly overAnything: Measurement;
}

export const CONTRAST_STEPS_OF_MARKS = [-2, -1, 0, 1, 2] as const;

/** Each ink of each mark in a mode: its lowest reading, and where it falls under the floor. */
export function markReadings(css: string, theme: ThemeName): MarkReading[] {
  const readings: MarkReading[] = [];
  for (const id of Object.keys(MARKS) as ProviderMarkId[]) {
    for (const ink of markInks(id)) {
      const all: Measurement[] = [];
      const harsh: Measurement[] = [];
      for (const step of CONTRAST_STEPS_OF_MARKS) {
        const tokens = tokensFor(css, theme, 'mono', step);
        all.push(...measure(tokens, ink, markSurfaces(tokens)));
        harsh.push(...measure(tokens, ink, harshSurfaces(tokens, theme)));
      }
      const under = new Map<string, Measurement>();
      for (const reading of all) {
        if (reading.ratio >= MARK_FLOOR) continue;
        const known = under.get(reading.surface);
        if (known === undefined || reading.ratio < known.ratio) under.set(reading.surface, reading);
      }
      readings.push({
        id,
        ink,
        lowest: worst(all),
        under: [...under.values()],
        overAnything: worst(harsh),
      });
    }
  }
  return readings;
}
