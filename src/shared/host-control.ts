import type { PeerInfo } from './rpc/spec';
import type { StorageAction, StorageFault } from './storage';

/**
 * Lifecycle messages on the host's parent port (main ↔ host). RPC traffic never
 * uses this channel; it travels over the MessagePorts that `connect` hands over.
 */
export type MainToHost =
  | { readonly type: 'connect'; readonly peer: PeerInfo }
  | { readonly type: 'shutdown' }
  /** The window has shown its first picture: what waited for it may start (`kernel/launch.ts`). */
  | { readonly type: 'launched' }
  /** What the person chose about a database that cannot be opened. */
  | { readonly type: 'storage-act'; readonly action: StorageAction };

/** The host leaves with this code to be started again at once: the person asked for it. */
export const HOST_START_AGAIN = 75;

export type HostToMain =
  | { readonly type: 'ready'; readonly pid: number }
  | { readonly type: 'stopped' }
  /** The database cannot be used: the host waits for the person's choice, running nothing. */
  | { readonly type: 'storage-fault'; readonly fault: StorageFault }
  | OsRequest
  | BrowserEngineRequest;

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
  /**
   * `quiet`: whether Windows holds notifications back now (focus assist, full screen); answers `1` or `0`.
   * `pickFolder`: the system's folder dialog; answers the path, or `null` when cancelled.
   * `terminal`: opens a PowerShell window in the given folder (the person's own, to run a command they copied).
   * `pickSave`: the system's save dialog for a copy of a file named as given; answers the path, or `null` when cancelled.
   * `openUrl`: a service's sign-in page in the person's own browser (https, or http on this computer).
   * `small`: a picture or a clip's first frame made small, for a phone; the value is JSON, a path and a
   * width, and the answer a data URL, or `null` when the system cannot.
   */
  readonly op:
    | 'encrypt'
    | 'decrypt'
    | 'trash'
    | 'reveal'
    | 'open'
    | 'quiet'
    | 'pickFolder'
    | 'terminal'
    | 'pickSave'
    | 'openUrl'
    | 'small';
  readonly value: string;
}

/**
 * host → main: the browser domain asks for a port to the browser engine in
 * main. Main answers with a {@link BrowserHostMessage}.
 */
export interface BrowserEngineRequest {
  readonly type: 'browser-engine-request';
}

/**
 * main → host on the parent port: a MessagePort (in `event.ports`) to the
 * browser engine. The host's browser domain calls the engine over it (see
 * `BrowserEngineContract`).
 */
export interface BrowserHostMessage {
  readonly type: 'browser-engine';
}

export interface OsResult {
  readonly type: 'osResult';
  readonly id: number;
  readonly ok: boolean;
  readonly value: string | null;
  readonly error: string | null;
}
