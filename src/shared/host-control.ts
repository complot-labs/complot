import type { PeerInfo } from './rpc/spec';

/**
 * Lifecycle messages on the host's parent port (main ↔ host). RPC traffic never
 * uses this channel; it travels over the MessagePorts that `connect` hands over.
 */
export type MainToHost =
  | { readonly type: 'connect'; readonly peer: PeerInfo }
  | { readonly type: 'shutdown' };

export type HostToMain =
  | { readonly type: 'ready'; readonly pid: number }
  | { readonly type: 'stopped' };
