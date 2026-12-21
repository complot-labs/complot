/**
 * The text of the items being written, beside the list.
 *
 * A list of items takes a new identity when it changes, and everything that reads the list
 * draws again: the screen, the timeline, every row's place. Text that grows changes one row,
 * so it does not go through the list: it is kept here by item, and only the row that shows the
 * item listens. The list keeps the text an item had when the list last changed; what is here
 * is always that text or more of it.
 */
import { createContext, useCallback, useContext, useSyncExternalStore } from 'react';
import type { Item } from '../../../shared/sessions';

type Written = Extract<Item, { kind: 'text' | 'reasoning' }>;

export interface LiveTexts {
  /** The item's text as it stands now; `undefined` while the list's own is current. */
  read(id: string): string | undefined;
  /** Calls `listener` when the text kept for `id` changes. Returns the way to stop. */
  subscribe(id: string, listener: () => void): () => void;
}

export interface LiveTextStore extends LiveTexts {
  set(id: string, text: string): void;
  /** The list holds this item's text again. */
  drop(id: string): void;
  /** The list holds every text again. */
  clear(): void;
  /** The items that have text here. */
  ids(): readonly string[];
}

export function createLiveTexts(): LiveTextStore {
  const texts = new Map<string, string>();
  const listeners = new Map<string, Set<() => void>>();
  const tell = (id: string): void => {
    const set = listeners.get(id);
    if (set !== undefined) for (const listener of [...set]) listener();
  };
  return {
    read: (id) => texts.get(id),
    subscribe(id, listener) {
      let set = listeners.get(id);
      if (set === undefined) {
        set = new Set();
        listeners.set(id, set);
      }
      set.add(listener);
      return () => {
        const own = listeners.get(id);
        if (own === undefined) return;
        own.delete(listener);
        if (own.size === 0) listeners.delete(id);
      };
    },
    set(id, text) {
      if (texts.get(id) === text) return;
      texts.set(id, text);
      tell(id);
    },
    drop(id) {
      if (texts.delete(id)) tell(id);
    },
    clear() {
      const had = [...texts.keys()];
      texts.clear();
      for (const id of had) tell(id);
    },
    ids: () => [...texts.keys()],
  };
}

/** The same items, each with the text kept for it. The list is the same one when nothing is kept. */
export function withLiveTexts(items: readonly Item[], live: LiveTextStore): readonly Item[] {
  const ids = live.ids();
  if (ids.length === 0) return items;
  let next: Item[] | null = null;
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index] as Item;
    if (item.kind !== 'text' && item.kind !== 'reasoning') continue;
    const text = live.read(item.id);
    if (text === undefined || text === item.text) continue;
    next ??= [...items];
    next[index] = { ...item, text };
  }
  return next ?? items;
}

export const LiveTextContext = createContext<LiveTexts | null>(null);

const NEVER = (): (() => void) => () => undefined;

/** The text of an item as it stands now: what is kept for it, or the list's own. */
export function useItemText(item: Written): string {
  const live = useContext(LiveTextContext);
  const id = item.id;
  const subscribe = useCallback(
    (listener: () => void) => (live === null ? NEVER() : live.subscribe(id, listener)),
    [live, id],
  );
  const kept = useSyncExternalStore(subscribe, () => (live === null ? undefined : live.read(id)));
  // What is kept only ever adds to the list's text; a list that moved on is the newer one.
  return kept !== undefined && kept.length >= item.text.length ? kept : item.text;
}
