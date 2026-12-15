/**
 * A short look at an agent without opening a session: start it, initialize,
 * listen to what it announces for a moment, and stop it. Used to probe the
 * installed version and read its capabilities and model lists. It creates
 * nothing in the agent's history.
 */

import { RpcPeer } from './jsonrpc.ts';
import type { ProcessSpec, ProcessStarter } from './process.ts';
import { type InitializeResult, METHODS, PROTOCOL_VERSION } from './protocol.ts';

export interface HandshakeResult {
  readonly result: InitializeResult;
  /** Notifications that arrived while listening, in order. */
  readonly notifications: readonly { readonly method: string; readonly params: unknown }[];
  /** The answer to `ask`, when one was asked. */
  readonly answer?: unknown;
  /** Why `ask` failed, when it was asked with `keep`. */
  readonly askError?: unknown;
}

export interface HandshakeOptions {
  readonly spec: ProcessSpec;
  readonly start: ProcessStarter;
  readonly clientVersion: string;
  readonly timeoutMs: number;
  /** Stop listening early once this returns true. */
  readonly enough?: (notifications: HandshakeResult['notifications']) => boolean;
  /** How long to listen after the reply, at most. */
  readonly listenMs: number;
  /** Stops the agent at once (the driver is being disposed). */
  readonly signal?: AbortSignal;
  /**
   * One request of the agent's own to make once it is initialized, after the
   * listening, named outright or from the agent's reply (its version); its
   * failure is the handshake's, or, with `keep`, given back as `askError`.
   */
  readonly ask?: {
    readonly method: string | ((result: InitializeResult) => string);
    readonly params: unknown;
    readonly timeoutMs: number;
    readonly keep?: boolean;
  };
  readonly log: {
    debug(message: string, fields?: Record<string, unknown>): void;
    warn(message: string, fields?: Record<string, unknown>): void;
  };
}

export async function handshake(options: HandshakeOptions): Promise<HandshakeResult> {
  const process = options.start(options.spec);
  const notifications: { method: string; params: unknown }[] = [];
  let wake: (() => void) | null = null;
  const peer = new RpcPeer(
    process.transport,
    {
      onNotification: (method, params) => {
        notifications.push({ method, params });
        wake?.();
      },
      onRequest: async () => {
        throw new Error('Not available during a probe.');
      },
    },
    options.log,
  );
  const stop = () => {
    void process.kill();
    wake?.();
  };
  if (options.signal?.aborted) stop();
  else options.signal?.addEventListener('abort', stop, { once: true });
  try {
    const result = await peer.request<InitializeResult>(
      METHODS.initialize,
      {
        protocolVersion: PROTOCOL_VERSION,
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
        clientInfo: { name: 'complot', title: 'Complot', version: options.clientVersion },
      },
      options.timeoutMs,
    );
    const until = Date.now() + options.listenMs;
    while (
      Date.now() < until &&
      !(options.enough?.(notifications) ?? false) &&
      !peer.closed &&
      !options.signal?.aborted
    ) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, Math.max(0, until - Date.now()));
        wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      wake = null;
    }
    const ask = options.ask;
    if (ask === undefined) return { result, notifications };
    const method = typeof ask.method === 'string' ? ask.method : ask.method(result);
    try {
      const answer = await peer.request<unknown>(method, ask.params, ask.timeoutMs);
      return { result, notifications, answer };
    } catch (error) {
      if (ask.keep !== true) throw error;
      return { result, notifications, askError: error };
    }
  } finally {
    options.signal?.removeEventListener('abort', stop);
    await process.kill();
  }
}
