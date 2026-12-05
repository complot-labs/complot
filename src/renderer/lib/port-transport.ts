import type { Transport } from '../../shared/rpc/transport';

/** Wraps the renderer's end of the host MessagePort as an RPC transport. */
export function fromDomPort(port: MessagePort): Transport {
  let closed = false;
  const closeHandlers: (() => void)[] = [];
  const fireClose = (): void => {
    if (closed) return;
    closed = true;
    for (const handler of closeHandlers) handler();
  };
  port.addEventListener('close', fireClose);
  return {
    send(message) {
      if (!closed) port.postMessage(message);
    },
    receive(handler) {
      port.onmessage = (event: MessageEvent<unknown>) => handler(event.data);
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
