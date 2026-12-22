/**
 * WebGL contexts are few (the engine gives a page sixteen, then takes the oldest away),
 * so terminals borrow them: a visible terminal asks for one, a hidden one
 * gives it back after a short grace period, and when every context is taken
 * the one hidden longest is asked to give its back. A terminal without a
 * context draws with the DOM renderer. A page of the Terminals view holds twelve at most, so
 * everything on screen has one, and two stay free for whatever else draws this way.
 */

export const MAX_CONTEXTS = 14;

interface Holder {
  /** Called when the pool needs this holder's context back. */
  readonly release: () => void;
  hiddenSince: number | null;
}

const holders = new Map<object, Holder>();

/** Asks for a context. Returns false when none can be had. */
export function acquireContext(owner: object, release: () => void): boolean {
  const current = holders.get(owner);
  if (current !== undefined) {
    current.hiddenSince = null;
    return true;
  }
  if (holders.size >= MAX_CONTEXTS) {
    let oldest: [object, Holder] | undefined;
    for (const entry of holders) {
      const since = entry[1].hiddenSince;
      if (since !== null && (oldest === undefined || since < (oldest[1].hiddenSince ?? 0))) {
        oldest = entry;
      }
    }
    if (oldest === undefined) return false;
    holders.delete(oldest[0]);
    oldest[1].release();
  }
  holders.set(owner, { release, hiddenSince: null });
  return true;
}

/** Marks the holder's terminal hidden (its context may be taken back). */
export function markHidden(owner: object): void {
  const holder = holders.get(owner);
  if (holder !== undefined && holder.hiddenSince === null) holder.hiddenSince = performance.now();
}

/** Gives the context back (the terminal released or lost it). */
export function releaseContext(owner: object): void {
  holders.delete(owner);
}

export function contextsInUse(): number {
  return holders.size;
}
