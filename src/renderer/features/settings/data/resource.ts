import { createStore, type Store, useStore } from '../../../lib/store';

/**
 * A value that comes from the host and may be late. A page shows the last
 * value it knows and refreshes it in place: nothing blocks the dialog, an
 * unknown value stays unknown (never a zero), and a failure is one line with
 * its reason and a way to try again.
 */
export interface ResourceState<T> {
  /** The last known value; `undefined` until the first answer. */
  readonly value: T | undefined;
  /** Why the last attempt failed; `null` when it did not. */
  readonly error: string | null;
  readonly loading: boolean;
  /** When `value` was last read. */
  readonly updatedAt: number | null;
}

export interface Resource<T> {
  readonly store: Store<ResourceState<T>>;
  /** Reads it again. Calls made while one is running share it. */
  refresh(): Promise<void>;
  /** Puts in a value that arrived by itself (an event from the host). */
  set(value: T): void;
  /** Reads it if nobody has yet. */
  ensure(): void;
  /** For development pages: holds a value and stops reading the host. */
  freeze(value: T | undefined, error?: string | null): void;
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function createResource<T>(load: () => Promise<T>): Resource<T> {
  const store = createStore<ResourceState<T>>({
    value: undefined,
    error: null,
    loading: false,
    updatedAt: null,
  });
  let running: Promise<void> | null = null;
  let frozen = false;
  let asked = false;
  const refresh = (): Promise<void> => {
    if (frozen) return Promise.resolve();
    if (running !== null) return running;
    asked = true;
    store.set((previous) => ({ ...previous, loading: true }));
    running = load()
      .then((value) => {
        if (frozen) return;
        store.set({ value, error: null, loading: false, updatedAt: Date.now() });
      })
      .catch((error: unknown) => {
        if (frozen) return;
        store.set((previous) => ({ ...previous, error: errorText(error), loading: false }));
      })
      .finally(() => {
        running = null;
      });
    return running;
  };
  return {
    store,
    refresh,
    set: (value) => {
      if (frozen) return;
      store.set({ value, error: null, loading: false, updatedAt: Date.now() });
    },
    ensure: () => {
      if (!asked) void refresh();
    },
    freeze: (value, error = null) => {
      frozen = true;
      asked = true;
      store.set({
        value,
        error,
        loading: false,
        updatedAt: value === undefined ? null : Date.now(),
      });
    },
  };
}

export function useResource<T>(resource: Resource<T>): ResourceState<T> {
  return useStore(resource.store);
}
