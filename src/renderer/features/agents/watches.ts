/**
 * Each agent's watches and the last looks of each, kept current by the host's
 * events. A watch looks on its own while the window is in the tray: what
 * arrives then is held and drawn once, when the window shows again.
 *
 * What a screen needs to draw a watch lives here too, for every screen that
 * shows watches (the Details panel's Watches section, the Schedule): every
 * agent's watches at once (`useAllWatches`), the glyph of a watch's kind
 * (`watchGlyph`), its state (`watchState`), and a clock that ticks each
 * second only while its row is on screen and the window is visible
 * (`useSecondsOnScreen`).
 */
import { type RefObject, useEffect, useState } from 'react';
import type { Watch, WatchLook } from '../../../shared/agents';
import { type WatchShape, watchShapeOf } from '../../../shared/watch-kinds';
import { host } from '../../lib/host';
import { watchOnScreen } from '../../lib/on-screen';
import { createStore, type Store, useStore } from '../../lib/store';
import { onWindowVisibility } from '../../lib/visibility';
import type { IconName } from '../../ui/Icon';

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
  applyAll(watch);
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
    if (all.get().phase === 'ready') {
      all.set((before) => ({ ...before, list: before.list.filter((entry) => entry.id !== id) }));
    }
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

// ------------------------------------------------------------ every agent

const all: Store<WatchesState> = createStore(NOTHING);

function applyAll(watch: Watch): void {
  if (all.get().phase !== 'ready') return;
  all.set((before) => {
    const known = before.list.some((entry) => entry.id === watch.id);
    const list = known
      ? before.list.map((entry) => (entry.id === watch.id ? watch : entry))
      : [...before.list, watch].sort(byAge);
    return { ...before, list };
  });
}

/** Every agent's watches, oldest first, kept current (for the Schedule). */
export function useAllWatches(): WatchesState {
  const state = useStore(all);
  useEffect(() => {
    wire();
    all.set((before) => ({ ...before, phase: before.phase === 'ready' ? 'ready' : 'loading' }));
    host.call('agents.watches', { agentId: null }).then(
      (list) => all.set({ phase: 'ready', error: null, list: [...list].sort(byAge) }),
      (error: unknown) =>
        all.set({
          phase: 'error',
          error: error instanceof Error ? error.message : String(error),
          list: [],
        }),
    );
  }, []);
  return state;
}

// ------------------------------------------------------------ how one reads

/** What a watch follows, for its glyph: mail, an app's tool, a page, an address. */
export type { WatchShape };

export function watchShape(watch: Pick<Watch, 'kind' | 'target'>): WatchShape {
  return watchShapeOf(watch);
}

const GLYPHS: Readonly<Record<WatchShape, IconName>> = {
  mail: 'inbox',
  tool: 'plug',
  page: 'globe',
  address: 'link',
};

/** The glyph of a watch's kind. */
export function watchGlyph(watch: Pick<Watch, 'kind' | 'target'>): IconName {
  return GLYPHS[watchShape(watch)];
}

/**
 * The glyph of what a watch follows, by its shape; the eye where no kind is known (a wake or an
 * end written before shapes were kept, a list of watches).
 */
export function shapeGlyph(shape: WatchShape | null | undefined): IconName {
  return shape == null ? 'eye' : GLYPHS[shape];
}

/** Where a watch stands: looking, switched off, stopped on its own after failed looks, or ended. */
export type WatchState = 'on' | 'off' | 'stopped' | 'ended';

export function watchState(watch: Pick<Watch, 'active' | 'stopped' | 'ended'>): WatchState {
  if (watch.ended !== null) return 'ended';
  if (watch.stopped !== null) return 'stopped';
  return watch.active ? 'on' : 'off';
}

/**
 * Now, to the second, while the element is on screen and the window is visible; frozen
 * otherwise (a "looked 8 s ago" does not move where nobody sees it).
 */
export function useSecondsOnScreen(ref: RefObject<Element | null>, on = true): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const element = ref.current;
    if (!on || element === null) return;
    let seen = false;
    let visible = document.documentElement.dataset.window !== 'hidden';
    let timer: ReturnType<typeof setInterval> | undefined;
    const run = (): void => {
      const go = seen && visible;
      if (go && timer === undefined) {
        setNow(Date.now());
        timer = setInterval(() => setNow(Date.now()), 1000);
      } else if (!go && timer !== undefined) {
        clearInterval(timer);
        timer = undefined;
      }
    };
    const offScreen = watchOnScreen(element, (onScreen) => {
      seen = onScreen;
      run();
    });
    const offVisible = onWindowVisibility((visibility) => {
      visible = visibility === 'visible';
      run();
    });
    return () => {
      offScreen();
      offVisible();
      if (timer !== undefined) clearInterval(timer);
    };
  }, [ref, on]);
  return now;
}
