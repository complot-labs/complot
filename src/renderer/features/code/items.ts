/**
 * The items of each thread that is, or lately was, on screen. A store is
 * filled from the newest page, follows the host's item changes, and reads
 * older pages when the person scrolls up. Changes are applied once per frame:
 * a streaming answer becomes one new list per frame, never one per token.
 */
import type { Item, ItemOp } from '../../../shared/sessions';
import { reportError } from '../../lib/errors';
import { host } from '../../lib/host';
import { createStore, type Store, useStore } from '../../lib/store';

export interface ThreadItems {
  readonly items: readonly Item[];
  /** The newest page arrived. */
  readonly loaded: boolean;
  readonly hasOlder: boolean;
  readonly loadingOlder: boolean;
}

const PAGE = 200;
/** Threads whose items stay in memory after they leave the screen. */
const KEPT = 8;
/** While the window is hidden no frame comes: changes are applied this often instead. */
const HIDDEN_FLUSH_MS = 250;

const EMPTY: ThreadItems = { items: [], loaded: false, hasOlder: false, loadingOlder: false };

interface Entry {
  readonly store: Store<ThreadItems>;
  /** Changes that arrived since the last frame. */
  queue: ItemOp[];
  scheduled: boolean;
  /** Counts readings, so a late answer of an earlier one is dropped. */
  reading: number;
}

const entries = new Map<string, Entry>();

function apply(items: readonly Item[], ops: readonly ItemOp[]): readonly Item[] {
  if (ops.length === 0) return items;
  const next = [...items];
  const index = new Map<string, number>();
  next.forEach((item, at) => {
    index.set(item.id, at);
  });
  for (const op of ops) {
    if (op.op === 'append') {
      const at = index.get(op.id);
      const item = at === undefined ? undefined : next[at];
      if (at === undefined || item === undefined) continue;
      if (item.kind === 'text' || item.kind === 'reasoning') {
        next[at] = { ...item, text: item.text + op.text };
      }
      continue;
    }
    const at = index.get(op.item.id);
    if (at !== undefined) {
      next[at] = op.item;
      continue;
    }
    // A replacement of an item older than what is loaded is not ours to show.
    const first = next[0];
    if (op.op === 'replace' && first !== undefined && op.item.seq < first.seq) continue;
    index.set(op.item.id, next.length);
    next.push(op.item);
  }
  return next;
}

function flush(threadId: string): void {
  const entry = entries.get(threadId);
  if (entry === undefined) return;
  entry.scheduled = false;
  const ops = entry.queue;
  if (ops.length === 0) return;
  entry.queue = [];
  entry.store.set((state) => ({ ...state, items: apply(state.items, ops) }));
}

function schedule(threadId: string, entry: Entry): void {
  if (entry.scheduled) return;
  entry.scheduled = true;
  if (document.visibilityState === 'visible') requestAnimationFrame(() => flush(threadId));
  else setTimeout(() => flush(threadId), HIDDEN_FLUSH_MS);
}

function read(threadId: string, entry: Entry): void {
  const reading = ++entry.reading;
  // What arrives before the page is already in it; what arrives after is applied on top.
  entry.queue = [];
  host.call('sessions.items', { threadId, beforeSeq: null, limit: PAGE }).then(
    (page) => {
      if (entry.reading !== reading || entries.get(threadId) !== entry) return;
      entry.queue = [];
      entry.store.set({
        items: page.items,
        loaded: true,
        hasOlder: page.hasMore,
        loadingOlder: false,
      });
    },
    (error: unknown) => {
      if (entry.reading !== reading) return;
      reportError('error', error);
      entry.store.set((state) => ({ ...state, loaded: true }));
    },
  );
}

function entryOf(threadId: string): Entry {
  let entry = entries.get(threadId);
  if (entry === undefined) {
    entry = { store: createStore(EMPTY), queue: [], scheduled: false, reading: 0 };
    entries.set(threadId, entry);
    read(threadId, entry);
  } else {
    // Most recently used last.
    entries.delete(threadId);
    entries.set(threadId, entry);
  }
  return entry;
}

/** Drops the stores of threads that left the screen longest ago. `keep` is the one on screen. */
function trim(keep: string): void {
  for (const threadId of [...entries.keys()]) {
    if (entries.size <= KEPT) return;
    if (threadId !== keep) entries.delete(threadId);
  }
}

let following = false;

function follow(): void {
  if (following) return;
  following = true;
  host.on('sessions.itemsChanged', ({ threadId, ops }) => {
    const entry = entries.get(threadId);
    if (entry === undefined) return;
    entry.queue.push(...ops);
    if (entry.store.get().loaded) schedule(threadId, entry);
  });
  host.on('sessions.threadRemoved', ({ id }) => {
    entries.delete(id);
  });
  // A host that came back may have lost or gained items while we could not hear it.
  let connected = host.status === 'connected';
  host.onStatus((status) => {
    const now = status === 'connected';
    if (now && !connected) for (const [threadId, entry] of entries) read(threadId, entry);
    connected = now;
  });
}

/** The items of a thread, read on first use. */
export function useThreadItems(threadId: string | null): ThreadItems {
  follow();
  const store = threadId === null ? NO_THREAD : entryOf(threadId).store;
  if (threadId !== null) trim(threadId);
  return useStore(store);
}

const NO_THREAD = createStore<ThreadItems>({ ...EMPTY, loaded: true });

/** The items as they are now, without waiting for the next frame. Empty when the thread is not loaded. */
export function currentItems(threadId: string): readonly Item[] {
  const entry = entries.get(threadId);
  if (entry === undefined) return [];
  return apply(entry.store.get().items, entry.queue);
}

/** Reads the page before the first loaded item. */
export function loadOlder(threadId: string): void {
  const entry = entries.get(threadId);
  if (entry === undefined) return;
  const state = entry.store.get();
  const first = state.items[0];
  if (!state.loaded || !state.hasOlder || state.loadingOlder || first === undefined) return;
  entry.store.set({ ...state, loadingOlder: true });
  const reading = entry.reading;
  host.call('sessions.items', { threadId, beforeSeq: first.seq, limit: PAGE }).then(
    (page) => {
      if (entry.reading !== reading) return;
      entry.store.set((current) => {
        const known = new Set(current.items.map((item) => item.id));
        const older = page.items.filter((item) => !known.has(item.id));
        return {
          ...current,
          items: [...older, ...current.items],
          hasOlder: page.hasMore,
          loadingOlder: false,
        };
      });
    },
    (error: unknown) => {
      reportError('error', error);
      entry.store.set((current) => ({ ...current, loadingOlder: false }));
    },
  );
}

/** For tests. */
export const itemsInternals = { apply };
