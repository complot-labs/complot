/** The part of the `ws` package the door uses. It ships without types. */
declare module 'ws' {
  import type { EventEmitter } from 'node:events';
  import type { IncomingMessage } from 'node:http';
  import type { Duplex } from 'node:stream';

  export class WebSocket extends EventEmitter {
    constructor(
      address: string,
      protocols: readonly string[],
      options?: { readonly headers?: Record<string, string> },
    );
    static readonly OPEN: 1;
    readonly readyState: number;
    readonly bufferedAmount: number;
    send(data: string | Uint8Array, done?: (error?: Error) => void): void;
    ping(): void;
    close(code?: number, reason?: string): void;
    terminate(): void;
  }

  export interface ServerOptions {
    readonly noServer: true;
    readonly maxPayload: number;
    readonly clientTracking: boolean;
    readonly perMessageDeflate:
      | false
      | {
          readonly threshold: number;
          readonly concurrencyLimit: number;
          readonly zlibDeflateOptions: { readonly level: number; readonly memLevel: number };
        };
  }

  export class WebSocketServer extends EventEmitter {
    constructor(options: ServerOptions);
    handleUpgrade(
      request: IncomingMessage,
      socket: Duplex,
      head: Buffer,
      done: (socket: WebSocket) => void,
    ): void;
    close(done?: () => void): void;
  }
}
