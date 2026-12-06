/**
 * Each agent's watches and the last looks of each, kept current by the host's
 * events. A watch looks every minute while the window is in the tray: what
 * arrives then is held and drawn once, when the window shows again.
 */
import { useEffect } from 'react';
import type { Watch, WatchLook } from '../../../shared/agents';
import { host } from '../../lib/host';
import { createStore, type Store, useStore } from '../../lib/store';
import { onWindowVisibility } from '../../lib/visibility';

export interface WatchesState {
  readonly phase: 'idle' | 'loading' | 'ready' | 'error';
  readonly error: string | null;
  /** Oldest first. */
  readonly list: readonly Watch[];
}

export interface LooksState {
  readonly phase: 'idle' | 'loading' | 'ready' | 'error';
  /** Newest first. */
  readonly list: readonly WatchLook[];
}

/** How many entries of a watch's log are shown. */
export const LOOKS_SHOWN = 5;

const NOTHING: WatchesState = { phase: 'idle', error: null, list: [] };
const NO_LOOKS: LooksState = { phase: 'idle', list: [] };
const stores = new Map<string, Store<WatchesState>>();
const looks = new Map<string, Store<LooksState>>();
let wired = false;

/** What arrived while the window was hidden, latest of each, applied when it shows. */
const heldWatches = new Map<string, Watch>();
const heldLooks = new Map<number, WatchLook>();

const byAge = (a: Watch, b: Watch): number => a.createdAt - b.createdAt;
const hidden = (): boolean => document.documentElement.dataset.window === 'hidden';

function storeOf(agentId: string): Store<WatchesState> {
  let store = stores.get(agentId);
  if (store === undefined) {
    store = createStore(NOTHING);
    stores.set(agentId, store);
  }
  return store;
}

function looksOf(watchId: string): Store<LooksState> {
  let store = looks.get(watchId);
  if (store === undefined) {
    store = createStore(NO_LOOKS);
    looks.set(watchId, store);
  }
  return store;
}

function applyWatch(watch: Watch): void {
  const store = stores.get(watch.agentId);
  if (store === undefined || store.get().phase !== 'ready') return;
  store.set((before) => {
    const known = before.list.some((entry) => entry.id === watch.id);
    const list = known
      ? before.list.map((entry) => (entry.id === watch.id ? watch : entry))
      : [...before.list, watch].sort(byAge);
    return { ...before, list };
  });
}

function applyLook(look: WatchLook): void {
  const store = looks.get(look.watchId);
  if (store === undefined || store.get().phase !== 'ready') return;
  store.set((before) => {
    // A look that ended like the one before is folded into it: same entry, new end.
    const rest = before.list.filter((entry) => entry.id !== look.id);
    return { ...before, list: [look, ...rest].sort((a, b) => b.id - a.id).slice(0, LOOKS_SHOWN) };
  });
}

function wire(): void {
  if (wired) return;
  wired = true;
  host.on('agents.watchChanged', (watch) => {
    if (hidden()) heldWatches.set(watch.id, watch);
    else applyWatch(watch);
  });
  host.on('agents.watchLook', (look) => {
    if (hidden()) heldLooks.set(look.id, look);
    else applyLook(look);
  });
  host.on('agents.watchRemoved', ({ id, agentId }) => {
    heldWatches.delete(id);
    looks.delete(id);
    stores.get(agentId)?.set((before) => ({
      ...before,
      list: before.list.filter((entry) => entry.id !== id),
    }));
  });
  host.on('agents.removed', ({ id }) => stores.delete(id));
  onWindowVisibility((visibility) => {
    if (visibility !== 'visible') return;
    for (const watch of heldWatches.values()) applyWatch(watch);
    for (const look of [...heldLooks.values()].sort((a, b) => a.id - b.id)) applyLook(look);
    heldWatches.clear();
    heldLooks.clear();
  });
}

function read(agentId: string): void {
  const store = storeOf(agentId);
  store.set((before) => ({ ...before, phase: before.phase === 'ready' ? 'ready' : 'loading' }));
  host.call('agents.watches', { agentId }).then(
    (list) => store.set({ phase: 'ready', error: null, list: [...list].sort(byAge) }),
    (error: unknown) =>
      store.set({
        phase: 'error',
        error: error instanceof Error ? error.message : String(error),
        list: [],
      }),
  );
}

function readLooks(watchId: string): void {
  const store = looksOf(watchId);
  store.set((before) => ({ ...before, phase: before.phase === 'ready' ? 'ready' : 'loading' }));
  host.call('agents.watchLooks', { watchId, limit: LOOKS_SHOWN }).then(
    (list) => store.set({ phase: 'ready', list: [...list].sort((a, b) => b.id - a.id) }),
    () => store.set({ phase: 'error', list: [] }),
  );
}

export function useWatches(agentId: string): WatchesState {
  const store = storeOf(agentId);
  const state = useStore(store);
  useEffect(() => {
    wire();
    read(agentId);
  }, [agentId]);
  return state;
}

export function useWatchLooks(watchId: string): LooksState {
  const store = looksOf(watchId);
  const state = useStore(store);
  useEffect(() => {
    wire();
    readLooks(watchId);
  }, [watchId]);
  return state;
}
