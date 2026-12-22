import { createStore, useStore } from '../../../lib/store';
import { type OpenWork, workIds } from './next';

/**
 * What was handed to the agent from a pull request, and the commit its head
 * stood at then: until the head moves the same work is not offered as new, and
 * once it moved it counts as done. Kept while the app runs.
 */
export interface Sent {
  readonly head: string;
  readonly ids: ReadonlySet<string>;
}

const sent = createStore<ReadonlyMap<string, Sent>>(new Map());

export function noteSent(key: string, head: string, work: OpenWork): void {
  sent.set((map) => {
    // What was handed over for an earlier commit stays handed over.
    const ids = new Set([...(map.get(key)?.ids ?? []), ...workIds(work)]);
    return new Map(map).set(key, { head, ids });
  });
}

export const sentOf = (key: string): Sent | null => sent.get().get(key) ?? null;

export function useSent(key: string): Sent | null {
  return useStore(sent).get(key) ?? null;
}
