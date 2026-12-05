import { fromMainPort, type MainPortLike } from '../../node/port-transport';
import type { BrowserEngineContract } from '../../shared/browser';
import type { BrowserEngineRequest, BrowserHostMessage } from '../../shared/host-control';
import { RpcClient } from '../../shared/rpc/client';

export type EngineClient = RpcClient<BrowserEngineContract>;

interface ParentPortLike {
  postMessage(message: unknown): void;
  on(
    event: 'message',
    listener: (event: { data: unknown; ports?: readonly MainPortLike[] }) => void,
  ): unknown;
}

/**
 * The host's connection to the browser engine in main: asks main for a port
 * over the parent port and attaches an RPC client to it. `null` when the host
 * runs without Electron (unit tests, scripts): there is no browser then.
 */
export function connectEngine(): EngineClient | null {
  const parent = (process as unknown as { parentPort?: ParentPortLike }).parentPort;
  if (parent === undefined) return null;
  const client: EngineClient = new RpcClient<BrowserEngineContract>({ timeoutMs: 30_000 });
  parent.on('message', (event) => {
    const data = event.data as Partial<BrowserHostMessage> | null;
    const port = event.ports?.[0];
    if (data?.type === 'browser-engine' && port !== undefined) client.attach(fromMainPort(port));
  });
  parent.postMessage({ type: 'browser-engine-request' } satisfies BrowserEngineRequest);
  return client;
}
