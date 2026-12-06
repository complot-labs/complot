import type { DockStrings } from '../strings';

/**
 * Which match is selected and how many there are. `active` is null when no match is selected
 * or the selected one lies past what was counted; `more`: counting stopped at `total`.
 */
export interface FindRowCount {
  readonly active: number | null;
  readonly total: number;
  readonly more?: boolean;
}

/**
 * The words beside the find field: "3 of 30", "1 of 1000+", "12 matches" while no match is
 * selected, "No matches"; null when the tab cannot count and nothing was missed.
 */
export function findCountWords(
  count: FindRowCount | null,
  notFound: boolean,
  s: DockStrings,
): string | null {
  if (count !== null && count.total > 0) {
    const total = count.more === true ? `${count.total}+` : count.total;
    return count.active === null ? s.matchTotal(total) : s.matchCount(count.active, total);
  }
  return count !== null || notFound ? s.noMatches : null;
}
