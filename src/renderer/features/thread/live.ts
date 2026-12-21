/**
 * The text of the items being written, beside the list.
 *
 * A list of items takes a new identity when it changes, and everything that reads the list
 * draws again: the screen, the timeline, every row's place. Text that grows changes one row,
 * so it does not go through the list: it is kept here by item, and only the row that shows the
 * item listens. The list keeps the text an item had when the list last changed; what is here
 * is always that text or more of it.
 */
import { createContext, useCallback, useContext, useMemo, useSyncExternalStore } from 'react';
import type { Item } from '../../../shared/sessions';

type Written = Extract<Item, { kind: 'text' | 'reasoning' }>;

export interface LiveTexts {
  /** The item's text as it stands now; `undefined` while the list's own is current. */
  read(id: string): string | undefined;
  /** Calls `listener` when the text kept for `id` changes. Returns the way to stop. */
  subscribe(id: string, listener: () => void): () => void;
  /** The items that have text here. */
  ids(): readonly string[];
  /**
   * Calls `listener` when any text kept here changes: for what reads every text at once (the
   * viewer's order, a summary of the conversation), never for a row. Returns the way to stop.
   */
  subscribeAll(listener: () => void): () => void;
  /** Counts the changes, so a reader of every text can tell it has a new one. */
  version(): number;
}

export interface LiveTextStore extends LiveTexts {
  set(id: string, text: string): void;
  /** The list holds this item's text again. */
  drop(id: string): void;
  /** The list holds every text again. */
  clear(): void;
}

export function createLiveTexts(): LiveTextStore {
  const texts = new Map<string, string>();
  const listeners = new Map<string, Set<() => void>>();
  const everyone = new Set<() => void>();
  let changes = 0;
  const tell = (id: string): void => {
    changes++;
    const set = listeners.get(id);
    if (set !== undefined) for (const listener of [...set]) listener();
    for (const listener of [...everyone]) listener();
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
    subscribeAll(listener) {
      everyone.add(listener);
      return () => {
        everyone.delete(listener);
      };
    },
    version: () => changes,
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
export function withLiveTexts(items: readonly Item[], live: LiveTexts): readonly Item[] {
  const ids = live.ids();
  if (ids.length === 0) return items;
  let next: Item[] | null = null;
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index] as Item;
    if (item.kind !== 'text' && item.kind !== 'reasoning') continue;
    const text = live.read(item.id);
    // What is kept only ever adds to the list's text; a list that moved on is the newer one.
    if (text === undefined || text === item.text || text.length < item.text.length) continue;
    next ??= [...items];
    next[index] = { ...item, text };
  }
  return next ?? items;
}

export const LiveTextContext = createContext<LiveTexts | null>(null);

const NEVER = (): (() => void) => () => undefined;
const NO_CHANGE = (): number => 0;

/** The text of an item as it stands now: what is kept for it, or the list's own. */
export function useItemText(item: Written): string {
  return useTextOf(item) ?? item.text;
}

/**
 * The text of any item as it stands now, for a part that draws items of every kind and cannot
 * call `useItemText` for one kind alone; `null` for an item that has no text that grows.
 */
export function useTextOf(item: Item | null): string | null {
  const live = useContext(LiveTextContext);
  const written = item !== null && (item.kind === 'text' || item.kind === 'reasoning');
  const id = written ? item.id : null;
  const subscribe = useCallback(
    (listener: () => void) =>
      live === null || id === null ? NEVER() : live.subscribe(id, listener),
    [live, id],
  );
  const kept = useSyncExternalStore(subscribe, () =>
    live === null || id === null ? undefined : live.read(id),
  );
  if (!written) return null;
  // What is kept only ever adds to the list's text; a list that moved on is the newer one.
  return kept !== undefined && kept.length >= item.text.length ? kept : item.text;
}

/**
 * The items with every text as it stands now, drawn again as any of them grows: for what reads
 * the whole conversation's words at once (a summary, a list over a page), never for a timeline,
 * whose rows listen one by one. `live` left out: the one given around the caller.
 */
export function useWholeTexts(items: readonly Item[], given?: LiveTexts | null): readonly Item[] {
  const around = useContext(LiveTextContext);
  const live = given === undefined ? around : given;
  const subscribe = useCallback(
    (listener: () => void) => (live === null ? NEVER() : live.subscribeAll(listener)),
    [live],
  );
  const version = useSyncExternalStore(subscribe, live === null ? NO_CHANGE : live.version);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `version` is what says the texts moved
  return useMemo(
    () => (live === null ? items : withLiveTexts(items, live)),
    [items, live, version],
  );
}
