import { HOST_PORT_MESSAGE } from '../../shared/bridge';
import type { Contract } from '../../shared/contract';
import { type ConnectionStatus, RpcClient } from '../../shared/rpc/client';
import { bridge } from './bridge';
import { reportError } from './errors';
import { hostStrings } from './host-strings';
import { markLaunch } from './launch';
import { fromDomPort } from './port-transport';
import { getSetting } from './settings';
import { createStore, useStore } from './store';

/**
 * The renderer's connection to the host. Use `host.call('domain.method', params)`
 * and `host.on('domain.event', handler)`. It reconnects on its own when the
 * host restarts: subscriptions are renewed and queued calls are sent.
 */
export const host = new RpcClient<Contract>({
  timeoutMs: 15_000,
  onHandlerError: (error) => reportError('error', error),
  // The name of the call is for the log; the reason a person reads is a sentence.
  onNoAnswer: (code, detail) => {
    reportError('error', detail);
    return hostStrings[getSetting('general.language')][code];
  },
});

const status = createStore<ConnectionStatus>(host.status);
host.onStatus((next) => {
  if (next === 'connected') markLaunch('host');
  status.set(next);
  document.documentElement.dataset.host = next;
});

export function useHostStatus(): ConnectionStatus {
  return useStore(status);
}

/** Listens for host ports from the preload, then asks main for the first one. */
export function connectHost(): void {
  document.documentElement.dataset.host = host.status;
  window.addEventListener('message', (event: MessageEvent<unknown>) => {
    if (event.source !== window || event.origin !== window.location.origin) return;
    const data = event.data as { type?: unknown } | null;
    const port = event.ports[0];
    if (data?.type !== HOST_PORT_MESSAGE || port === undefined) return;
    host.attach(fromDomPort(port));
  });
  bridge.host.onDown(() => host.detach());
  bridge.host.requestPort();
}
