import type { ISearchDecorationOptions, ISearchResultChangeEvent } from '@xterm/addon-search';

/**
 * Find in a terminal: what the search library reports, as the find row shows it.
 *
 * Checked in the installed `@xterm/addon-search` 0.16.0 (its built code): results are
 * reported through `onDidChangeResults` only when a search carries decorations, right after
 * each `findNext` / `findPrevious` and again after the output or the size changes (200 ms
 * after the last change, while a term is searched). It tracks matches up to its
 * `highlightLimit` (1000 by default) and stops there; `resultIndex` is the selected match
 * among the tracked ones, -1 when none is selected or it lies past them. Decoration colors
 * must be `#RRGGBB`.
 */

/** How many matches are counted, as the files viewer counts them. */
export const FIND_CAP = 1000;

/** The library counts one past the cap, so "more" is told apart from exactly the cap. */
export const FIND_HIGHLIGHT_LIMIT = FIND_CAP + 1;

export interface FindCount {
  /** The selected match, from 1; null when none is selected or it lies past the cap. */
  readonly active: number | null;
  readonly total: number;
  /** Counting stopped at `total`: there are more. */
  readonly more?: boolean;
}

/** The library's results as the find row's count; null when nothing matched. */
export function findCount(
  results: Pick<ISearchResultChangeEvent, 'resultIndex' | 'resultCount'>,
): FindCount | null {
  if (results.resultCount <= 0) return null;
  const more = results.resultCount > FIND_CAP;
  const total = Math.min(results.resultCount, FIND_CAP);
  const active =
    results.resultIndex >= 0 && results.resultIndex < FIND_CAP ? results.resultIndex + 1 : null;
  return more ? { active, total, more } : { active, total };
}

/** The colors of the matches, resolved from the design tokens (`theme.ts`). */
export interface FindColors {
  /** Every match. */
  readonly match: string;
  /** The match the keys are on. */
  readonly active: string;
  /** Its outline, and the marks beside the scrollbar. */
  readonly border: string;
}

export function findDecorations(colors: FindColors): ISearchDecorationOptions {
  return {
    matchBackground: colors.match,
    matchOverviewRuler: colors.border,
    activeMatchBackground: colors.active,
    activeMatchBorder: colors.border,
    activeMatchColorOverviewRuler: colors.border,
  };
}

/** `rgb(…)` / `rgba(…)` as `#rrggbb`, its alpha dropped; null when it is not one. */
export function opaqueHex(css: string): string | null {
  const found = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(css.trim());
  if (found === null) return null;
  const hex = found
    .slice(1, 4)
    .map((part) => Math.min(255, Number(part)).toString(16).padStart(2, '0'))
    .join('');
  return `#${hex}`;
}
