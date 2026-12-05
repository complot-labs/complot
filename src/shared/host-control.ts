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
  | { readonly type: 'stopped' }
  | OsRequest;

/**
 * Operating-system services only main can reach, asked for by host domains:
 * encrypt / decrypt a string with the OS-protected store (base64 ciphertext),
 * move a file to the recycle bin, show a path in Explorer (`reveal`) and open a
 * file with its default app (`open`). Values are never logged. Answers travel
 * on the same port as {@link OsResult}, outside the lifecycle messages.
 */
export interface OsRequest {
  readonly type: 'os';
  readonly id: number;
  readonly op: 'encrypt' | 'decrypt' | 'trash' | 'reveal' | 'open';
  readonly value: string;
}

export interface OsResult {
  readonly type: 'osResult';
  readonly id: number;
  readonly ok: boolean;
  readonly value: string | null;
  readonly error: string | null;
}
