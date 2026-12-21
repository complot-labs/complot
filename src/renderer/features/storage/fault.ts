import type { StorageAction, StorageFault } from '../../../shared/storage';
import { bridge } from '../../lib/bridge';
import { createStore, useStore } from '../../lib/store';

/** Why the host cannot run, while it cannot (its database does not open), and what was chosen. */
interface State {
  readonly fault: StorageFault | null;
  /** The choice being carried out: the screen answers the press until the host says how it went. */
  readonly doing: StorageAction | null;
}

const store = createStore<State>({ fault: null, doing: null });

/** Hears main about it. Call before the window asks for its port: main then says it at once. */
export function followStorage(): void {
  bridge.storage.onFault((fault) => store.set({ fault, doing: null }));
}

export function useStorageFault(): State {
  return useStore(store);
}

export function actOnStorage(action: StorageAction): void {
  if (store.get().doing !== null) return;
  // The folder opens beside the app: nothing changes here.
  if (action.type !== 'folder') store.set((state) => ({ ...state, doing: action }));
  bridge.storage.act(action);
}
