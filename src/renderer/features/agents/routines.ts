/** Each agent's routines and the scheduler's state, kept current by the host's events. */
import { useEffect } from 'react';
import type { Routine, SchedulerStatus } from '../../../shared/agents';
import { host } from '../../lib/host';
import { createStore, type Store, useStore } from '../../lib/store';

export interface RoutinesState {
  readonly phase: 'idle' | 'loading' | 'ready' | 'error';
  readonly error: string | null;
  /** Oldest first. */
  readonly list: readonly Routine[];
}

const NOTHING: RoutinesState = { phase: 'idle', error: null, list: [] };
const stores = new Map<string, Store<RoutinesState>>();
const scheduler = createStore<SchedulerStatus | null>(null);
let wired = false;

const byAge = (a: Routine, b: Routine): number => a.createdAt - b.createdAt;

function storeOf(agentId: string): Store<RoutinesState> {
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
  host.on('agents.routineChanged', (routine) => {
    const store = stores.get(routine.agentId);
    if (store === undefined || store.get().phase !== 'ready') return;
    store.set((before) => {
      const known = before.list.some((entry) => entry.id === routine.id);
      const list = known
        ? before.list.map((entry) => (entry.id === routine.id ? routine : entry))
        : [...before.list, routine].sort(byAge);
      return { ...before, list };
    });
  });
  host.on('agents.routineRemoved', ({ id, agentId }) => {
    stores.get(agentId)?.set((before) => ({
      ...before,
      list: before.list.filter((entry) => entry.id !== id),
    }));
  });
  host.on('agents.schedulerChanged', (status) => scheduler.set(status));
  host.on('agents.removed', ({ id }) => stores.delete(id));
  void host
    .call('agents.scheduler')
    .then((status) => scheduler.set(status))
    .catch(() => undefined);
}

function read(agentId: string): void {
  const store = storeOf(agentId);
  store.set((before) => ({ ...before, phase: before.phase === 'ready' ? 'ready' : 'loading' }));
  host.call('agents.routines', { agentId }).then(
    (list) => store.set({ phase: 'ready', error: null, list: [...list].sort(byAge) }),
    (error: unknown) =>
      store.set({
        phase: 'error',
        error: error instanceof Error ? error.message : String(error),
        list: [],
      }),
  );
}

export function useRoutines(agentId: string): RoutinesState {
  const store = storeOf(agentId);
  const state = useStore(store);
  useEffect(() => {
    wire();
    read(agentId);
  }, [agentId]);
  return state;
}

export function useScheduler(): SchedulerStatus | null {
  return useStore(scheduler);
}
