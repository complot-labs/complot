/**
 * What the tools report about their plans, and their names, read once when
 * the first piece that shows usage mounts and then kept current by the host's
 * own events (`sessions.limitsChanged`, `sessions.providersChanged`). Nothing
 * is polled; with nothing mounted, nothing listens.
 */
import { useEffect } from 'react';
import type { ProviderLimits, ProviderStatus } from '../../../shared/sessions';
import { host } from '../../lib/host';
import { createStore, useStore } from '../../lib/store';

export interface UsageState {
  /** `undefined` until the first answer. */
  readonly limits: readonly ProviderLimits[] | undefined;
  readonly providers: readonly ProviderStatus[] | undefined;
  /** When the limits were last received. */
  readonly receivedAt: number | null;
}

export const usageStore = createStore<UsageState>({
  limits: undefined,
  providers: undefined,
  receivedAt: null,
});

let users = 0;
let frozen = false;
let offs: (() => void)[] = [];

function setLimits(limits: readonly ProviderLimits[]): void {
  usageStore.set((previous) => ({ ...previous, limits, receivedAt: Date.now() }));
}

function setProviders(providers: readonly ProviderStatus[]): void {
  usageStore.set((previous) => ({ ...previous, providers }));
}

function load(): void {
  host
    .call('sessions.limits')
    .then(setLimits)
    .catch(() => undefined);
  host
    .call('sessions.providers')
    .then(setProviders)
    .catch(() => undefined);
}

/** Starts following the host while at least one piece that shows usage is mounted. */
function retain(): () => void {
  users++;
  if (users === 1) {
    offs = [
      host.on('sessions.limitsChanged', setLimits),
      host.on('sessions.providersChanged', setProviders),
      host.onStatus((status) => {
        if (status === 'connected') load();
      }),
    ];
    if (host.status === 'connected') load();
  }
  return () => {
    users--;
    if (users > 0) return;
    for (const off of offs) off();
    offs = [];
  };
}

/**
 * For development pages: holds these and stops reading the host (pieces
 * mounted afterwards). `null` reads the host again.
 */
export function freezeUsage(state: Omit<UsageState, 'receivedAt'> | null): void {
  frozen = state !== null;
  if (state !== null) {
    usageStore.set({ ...state, receivedAt: Date.now() });
    return;
  }
  usageStore.set({ limits: undefined, providers: undefined, receivedAt: null });
  load();
}

export function useUsage(): UsageState {
  useEffect(() => (frozen ? undefined : retain()), []);
  return useStore(usageStore);
}

/** Asks the tools again when the last reading is old (the host decides). */
export function refreshUsage(): void {
  if (frozen) return;
  host.call('sessions.windowFocused').catch(() => undefined);
}
