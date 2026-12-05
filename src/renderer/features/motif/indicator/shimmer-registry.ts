/**
 * At most one shimmer runs on screen. Every mounted shimmer claims a place;
 * the newest claim is the one that runs, and when it leaves the one before it
 * takes over.
 */
export interface ShimmerRegistry {
  /** Registers a shimmer and returns its release. */
  claim(id: symbol): () => void;
  isActive(id: symbol): boolean;
  subscribe(listener: () => void): () => void;
}

export function createShimmerRegistry(): ShimmerRegistry {
  const claims: symbol[] = [];
  const listeners = new Set<() => void>();
  const notify = (): void => {
    for (const listener of [...listeners]) listener();
  };
  return {
    claim(id) {
      claims.push(id);
      notify();
      return () => {
        const at = claims.indexOf(id);
        if (at < 0) return;
        claims.splice(at, 1);
        notify();
      };
    },
    isActive: (id) => claims.at(-1) === id,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export const shimmerRegistry = createShimmerRegistry();
