/** What each agent remembers, read once per agent and kept current by the host's events. */
import { useEffect } from 'react';
import type { Memory } from '../../../shared/agents';
import { host } from '../../lib/host';
import { createStore, type Store, useStore } from '../../lib/store';

/** How many are read at once; more load on demand in the details. */
export const MEMORY_PAGE = 200;

export interface MemoryState {
  readonly phase: 'idle' | 'loading' | 'ready' | 'error';
  readonly error: string | null;
  /** Newest first. */
  readonly list: readonly Memory[];
  readonly total: number;
}

const NOTHING: MemoryState = { phase: 'idle', error: null, list: [], total: 0 };
const stores = new Map<string, Store<MemoryState>>();
let wired = false;

function storeOf(agentId: string): Store<MemoryState> {
  let store = stores.get(agentId);
  if (store === undefined) {
    store = createStore(NOTHING);
    stores.set(agentId, store);
  }
  return store;
}

function wire(): void {
  if (wired) return;
  wired = true;
  host.on('agents.memoryChanged', ({ agentId, id, memory }) => {
    const store = stores.get(agentId);
    if (store === undefined || store.get().phase !== 'ready') return;
    store.set((before) => {
      const known = before.list.some((entry) => entry.id === id);
      if (memory === null) {
        if (!known) return before;
        return {
          ...before,
          list: before.list.filter((entry) => entry.id !== id),
          total: Math.max(0, before.total - 1),
        };
      }
      return known
        ? { ...before, list: before.list.map((entry) => (entry.id === id ? memory : entry)) }
        : { ...before, list: [memory, ...before.list], total: before.total + 1 };
    });
  });
  host.on('agents.removed', ({ id }) => stores.delete(id));
}

export function loadMemories(agentId: string, offset = 0): Promise<void> {
  wire();
  const store = storeOf(agentId);
  if (offset === 0) store.set((before) => ({ ...before, phase: 'loading', error: null }));
  return host.call('agents.memories', { agentId, query: null, limit: MEMORY_PAGE, offset }).then(
    (page) => {
      store.set((before) => {
        const known = new Set(offset === 0 ? [] : before.list.map((entry) => entry.id));
        const more = page.memories.filter((entry) => !known.has(entry.id));
        return {
          phase: 'ready',
          error: null,
          list: offset === 0 ? page.memories : [...before.list, ...more],
          total: page.total,
        };
      });
    },
    (error: unknown) => {
      store.set((before) => ({
        ...before,
        phase: 'error',
        error: error instanceof Error ? error.message : String(error),
      }));
    },
  );
}

/** An agent's memories; read on first use. */
export function useMemories(agentId: string): MemoryState {
  const store = storeOf(agentId);
  const state = useStore(store);
  useEffect(() => {
    if (store.get().phase === 'idle') void loadMemories(agentId);
  }, [agentId, store]);
  return state;
}
