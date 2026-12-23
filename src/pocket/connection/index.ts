import type { Contract } from '../../shared/contract';
import type { NotifyTarget } from '../../shared/notify';
import { RpcClient } from '../../shared/rpc/client';
import { openConnection } from './connection';

/**
 * The phone's end of the road to the computer: pairing, the one connection, and what comes back
 * by itself after it is lost. No look of its own: the page draws every state.
 *
 * ```ts
 * const connection = connect();
 * connection.onStatus((status) => …);
 * const threads = await connection.rpc.call('sessions.threads', { scope: null, archived: false });
 * ```
 *
 * `rpc` is one object for the life of the page. A call made while the road is down waits for it;
 * one that was already sent when it broke fails with `disconnected` and is never sent twice.
 * What the page may call is `src/host/pocket/gate.ts`; anything else answers `pocket.closed`.
 */

/**
 * `pairing`: no computer yet (`number` null: it needs the QR; a number: the person compares it
 * and lets the phone in on the computer) · `connecting` · `open` · `away`: the computer cannot be
 * reached, and is tried again by itself · `refused`: the code was old, used or turned down ·
 * `removed`: this phone was paired and no longer is.
 */
export type ConnectionStatus = 'pairing' | 'connecting' | 'open' | 'away' | 'refused' | 'removed';

/**
 * `unsupported`: this page cannot (on an iPhone: it is not opened from the Home Screen) ·
 * `ask`: only a press may ask · `blocked`: the person said no; only the phone's own settings
 * change that · `on` · `off`: allowed, and not on for this page.
 */
export type PushState = 'unsupported' | 'ask' | 'blocked' | 'on' | 'off';

export interface Push {
  readonly state: PushState;
  /** From a press alone: phones refuse the question otherwise. */
  ask(): Promise<PushState>;
  stop(): Promise<void>;
}

/** A picture of the browser the page looks at (`pocket.screenLook`). */
export interface ScreenFrame {
  readonly tabId: string;
  /** What it shows of the page, in the page's own pixels: `screenTap` and the pointer are in them. */
  readonly width: number;
  readonly height: number;
  /** A JPEG. */
  readonly picture: Blob;
}

export interface Connection {
  readonly status: ConnectionStatus;
  /** While pairing: the two digits both sides show. */
  readonly number: string | null;
  /** When the computer last answered; null: never from this page. Kept over a restart of it. */
  readonly lastSeen: number | null;
  readonly computer: { readonly name: string | null };
  readonly rpc: RpcClient<Contract>;
  readonly push: Push;
  /** Called with each change of anything above. Returns the remover. */
  onStatus(listener: (status: ConnectionStatus) => void): () => void;
  /** A notification was tapped: what it is about. One that opened the page is told at once. */
  onTarget(listener: (target: NotifyTarget) => void): () => void;
  /**
   * Hears each picture. The computer sends the next one when the listener is done with this one
   * (its promise settled): one is never drawn late, and a slow phone gets fewer. One listener at a
   * time. Returns the remover.
   */
  onFrame(listener: (frame: ScreenFrame) => void | Promise<void>): () => void;
  /** Tries now instead of at the next turn. */
  retry(): void;
  /** Asks to be let in with the code of a QR. The page's own address does it by itself. */
  pair(code: string): void;
  /** This phone and the computer forget each other. */
  forget(): Promise<void>;
  /**
   * The address of a picture or a file of a thread, for `src` and `href`. `width`: a small one,
   * no wider than that. The same address for the same file while the page lives. It says nothing
   * of what it names.
   */
  fileUrl(threadId: string, path: string, width: number | null): string;
  /** Sends a picture of the phone's; answers what a message attaches. */
  sendPicture(
    picture: Blob,
    name: string,
  ): Promise<{ readonly path: string; readonly name: string }>;
}

let made: Connection | undefined;

/** The page's one connection. Reads and clears the code in the page's address, if there is one. */
export function connect(): Connection {
  made ??= openConnection(new RpcClient<Contract>({ timeoutMs: 20_000 }));
  return made;
}
