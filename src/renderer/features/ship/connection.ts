import { useEffect } from 'react';
import type { HostingConnection } from '../../../shared/hosting';
import { host } from '../../lib/host';
import { createStore, useStore } from '../../lib/store';

/** Who is connected to GitHub, read once and kept current by the host's event. */

const connection = createStore<HostingConnection | null>(null);
let started = false;

export function loadConnection(): void {
  if (!started) {
    started = true;
    host.on('hosting.connectionChanged', (next) => connection.set(next));
  }
  void host
    .call('hosting.connection')
    .then((next) => connection.set(next))
    .catch(() => undefined);
}

/** Null until the host answered. */
export function useConnection(): HostingConnection | null {
  useEffect(() => {
    if (connection.get() === null) loadConnection();
  }, []);
  return useStore(connection);
}

export function setConnection(next: HostingConnection): void {
  connection.set(next);
}
