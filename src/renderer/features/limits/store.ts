/**
 * The continuations the person scheduled, read when the first piece that
 * shows one mounts and kept current by `limits.changed`. Nothing is polled.
 */
import { useEffect } from 'react';
import type { Continuation } from '../../../shared/limits';
import { host } from '../../lib/host';
import { createStore, useStore } from '../../lib/store';

const store = createStore<readonly Continuation[]>([]);
let users = 0;
let frozen = false;
let offs: (() => void)[] = [];

function load(): void {
  host
    .call('limits.continuations')
    .then((list) => store.set(list))
    .catch(() => undefined);
}

function retain(): () => void {
  users++;
  if (users === 1) {
    offs = [
      host.on('limits.changed', (list) => store.set(list)),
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

export function useContinuations(): readonly Continuation[] {
  useEffect(() => (frozen ? undefined : retain()), []);
  return useStore(store);
}

/** The continuations as the store holds them now (outside a component). */
export const continuationsNow = (): readonly Continuation[] => store.get();

export function useContinuation(threadId: string): Continuation | null {
  return useContinuations().find((entry) => entry.threadId === threadId) ?? null;
}

/** The thread's continuation as the store holds it now (outside a component). */
export function continuationOf(threadId: string): Continuation | null {
  return store.get().find((entry) => entry.threadId === threadId) ?? null;
}

/** For development pages: holds these and stops reading the host. */
export function freezeContinuations(list: readonly Continuation[]): void {
  frozen = true;
  store.set(list);
}

/** After a call the host answers with the change; this shows it at once. */
export function putContinuation(continuation: Continuation): void {
  store.set((list) => [
    ...list.filter((entry) => entry.threadId !== continuation.threadId),
    continuation,
  ]);
}

export function dropContinuation(threadId: string): void {
  store.set((list) => list.filter((entry) => entry.threadId !== threadId));
}
