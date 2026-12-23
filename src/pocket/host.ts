/**
 * The page's connection to the host: the same client the window's stores are written against, over
 * the way in the phone was paired with. The build puts this module in the place of
 * `renderer/lib/host.ts`.
 */
import { createStore, useStore } from '../renderer/lib/store';
import type { ConnectionStatus } from '../shared/rpc/client';
import { road } from './road/road';

export const host = road.rpc;

const status = createStore<ConnectionStatus>(host.status);
host.onStatus((next) => status.set(next));

export function useHostStatus(): ConnectionStatus {
  return useStore(status);
}

export function connectHost(): void {
  // It connects by itself, and again by itself.
}
