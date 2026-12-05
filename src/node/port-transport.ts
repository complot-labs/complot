import type { WireMessage } from '../shared/rpc/protocol';
import type { Transport } from '../shared/rpc/transport';

/** The part of Electron's `MessagePortMain` a transport needs. */
export interface MainPortLike {
  postMessage(message: unknown): void;
  on(event: 'message', listener: (event: { data: unknown }) => void): unknown;
  on(event: 'close', listener: () => void): unknown;
  start(): void;
  close(): void;
}

/** Wraps a `MessagePortMain` (main or host side) as an RPC transport. */
export function fromMainPort(port: MainPortLike): Transport {
  let closed = false;
  const closeHandlers: (() => void)[] = [];
  const fireClose = (): void => {
    if (closed) return;
    closed = true;
    for (const handler of closeHandlers) handler();
  };
  port.on('close', fireClose);
  return {
    send(message: WireMessage) {
      if (!closed) port.postMessage(message);
    },
    receive(handler) {
      port.on('message', (event) => handler(event.data));
      port.start();
    },
    onClose(handler) {
      closeHandlers.push(handler);
    },
    close() {
      if (closed) return;
      port.close();
      fireClose();
    },
  };
}
