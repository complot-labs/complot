import type { Item } from '../../../shared/sessions';

export interface Arrivals {
  /** Looks at the conversation as it stands now. */
  look(items: readonly Item[], now: number): void;
  /** Whether this one came a moment ago, and enters. */
  entering(id: string): boolean;
}

const enters = (item: Item): boolean => item.kind === 'user' || item.kind === 'turnEnd';

/**
 * What enters a conversation on screen: a message the person just sent rises into place, one that
 * was already there does not. Once each: the window draws the first message of a new thread before
 * the host has it, under the id it will have, and the host's own copy takes its place without
 * entering again, whatever its number is.
 */
export function createArrivals(items: readonly Item[], life: number): Arrivals {
  let seen = items.at(-1)?.seq ?? -1;
  const came = new Set(items.filter(enters).map((item) => item.id));
  const fresh = new Map<string, number>();
  return {
    look(list, now) {
      for (let index = list.length - 1; index >= 0; index--) {
        const item = list[index] as Item;
        if (item.seq <= seen) break;
        if (enters(item) && !came.has(item.id)) {
          came.add(item.id);
          fresh.set(item.id, now + life);
        }
      }
      seen = Math.max(seen, list.at(-1)?.seq ?? -1);
      for (const [id, until] of fresh) if (until < now) fresh.delete(id);
    },
    entering: (id) => fresh.has(id),
  };
}
