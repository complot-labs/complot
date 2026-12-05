/** The connected apps, read once and kept current by the host's event. */
import { useEffect } from 'react';
import type { ConnectedApp } from '../../../shared/agents';
import { host } from '../../lib/host';
import { createStore, useStore } from '../../lib/store';

export interface AppsState {
  readonly phase: 'idle' | 'ready' | 'error';
  readonly error: string | null;
  readonly apps: readonly ConnectedApp[];
}

const store = createStore<AppsState>({ phase: 'idle', error: null, apps: [] });
let wired = false;

function read(): void {
  host.call('agents.apps').then(
    (apps) => store.set({ phase: 'ready', error: null, apps }),
    (error: unknown) =>
      store.set({
        phase: 'error',
        error: error instanceof Error ? error.message : String(error),
        apps: [],
      }),
  );
}

function wire(): void {
  if (wired) return;
  wired = true;
  host.on('agents.appsChanged', (apps) => store.set({ phase: 'ready', error: null, apps }));
  read();
}

export function useApps(): AppsState {
  const state = useStore(store);
  useEffect(wire, []);
  return state;
}

/** The apps known right now, for what cannot wait (the settings search); starts the reading. */
export function appsNow(): readonly ConnectedApp[] {
  wire();
  return store.get().apps;
}
