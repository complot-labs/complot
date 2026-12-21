/**
 * A part of the app that is no part of its start, fetched once and then on
 * hand. `load` fetches it (any number of callers share one fetch); `ready`
 * gives it back once it is here, and `null` until then.
 *
 * Why not leave it to a lazy component alone: a lazy component always takes
 * one pass through its Suspense boundary the first time it is drawn, even when
 * its file is already loaded, and React holds what comes after an empty wait
 * back for 300 ms. Drawn from `ready`, a part already fetched is on screen in
 * the same pass as whatever opens it.
 */
export interface FetchedOnce<T> {
  readonly load: () => Promise<{ readonly default: T }>;
  readonly ready: () => T | null;
}

export function fetchOnce<T>(importer: () => Promise<{ readonly default: T }>): FetchedOnce<T> {
  let found: T | null = null;
  let pending: Promise<{ readonly default: T }> | null = null;
  return {
    load() {
      pending ??= importer().then(
        (module) => {
          found = module.default;
          return module;
        },
        (error: unknown) => {
          // A fetch that failed is tried again by the next caller.
          pending = null;
          throw error;
        },
      );
      return pending;
    },
    ready: () => found,
  };
}
