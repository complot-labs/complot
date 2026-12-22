import { createStore, useStore } from '../../lib/store';

/**
 * Whether a thread's Changes tab is in front in the side panel. While it is, the panel draws
 * the counts itself, under the scope it shows ("This turn", "Uncommitted", "Commits"); the
 * header's own counts, which are always the uncommitted ones, step aside, so two numbers
 * written the same way never mean different things side by side.
 */
const front = createStore<readonly string[]>([]);

/** Marks the tab as in front until the returned function runs. */
export function showChangesInFront(threadId: string): () => void {
  front.set((list) => [...list, threadId]);
  return () =>
    front.set((list) => {
      const at = list.indexOf(threadId);
      return at < 0 ? list : [...list.slice(0, at), ...list.slice(at + 1)];
    });
}

export function useChangesInFront(threadId: string): boolean {
  return useStore(front).includes(threadId);
}

/**
 * The same for a thread's Pull request tab: while it is in front its card holds the next step,
 * and the header's git control is only the way to its menu. One view, one filled button.
 */
const pullFront = createStore<readonly string[]>([]);

export function showPullInFront(threadId: string): () => void {
  pullFront.set((list) => [...list, threadId]);
  return () =>
    pullFront.set((list) => {
      const at = list.indexOf(threadId);
      return at < 0 ? list : [...list.slice(0, at), ...list.slice(at + 1)];
    });
}

export function usePullInFront(threadId: string): boolean {
  return useStore(pullFront).includes(threadId);
}
