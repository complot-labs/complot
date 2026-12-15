/**
 * The app's update state as main reports it through the host. Followed from
 * the start (one event subscription, no polling): the title bar shows the
 * download and then Update, and Settings › About shows the state. A build
 * with no feed shows none of it: Settings keeps only the version.
 */
import type { UpdateState } from '../../../shared/updates';
import { host } from '../../lib/host';
import { createStore, useStore } from '../../lib/store';
import { setFact } from '../settings/runtime';

const store = createStore<UpdateState>({ kind: 'none' });

function apply(state: UpdateState): void {
  store.set(state);
  document.documentElement.dataset.update = state.kind;
  // The updates row of Settings › About exists only in a build that has them.
  setFact('updates', state.kind !== 'none');
}

let started = false;

export function startUpdates(): () => void {
  if (started) return () => undefined;
  started = true;
  const load = (): void => {
    host
      .call('updates.state')
      .then(apply)
      .catch(() => undefined);
  };
  const offs = [
    host.on('updates.changed', apply),
    host.onStatus((status) => {
      if (status === 'connected') load();
    }),
  ];
  if (host.status === 'connected') load();
  return () => {
    started = false;
    for (const off of offs) off();
  };
}

export function useUpdateState(): UpdateState {
  return useStore(store);
}

/** For development pages: shows this state without the host. */
export function showUpdateState(state: UpdateState): void {
  apply(state);
}
