import type { WireMessage } from './protocol';

/**
 * A bidirectional message pipe. The RPC client and server only ever see this
 * interface, so the contract can run over a MessagePort today and over a
 * WebSocket or anything else later.
 */
export interface Transport {
  send(message: WireMessage): void;
  /** Sets the single receiver of incoming frames. Frames are untrusted. */
  receive(handler: (message: unknown) => void): void;
  /** Called once when the other side goes away, if the transport can tell. */
  onClose(handler: () => void): void;
  close(): void;
}

/** Two connected in-memory transports. Used by tests. Delivery is asynchronous. */
export function createMemoryTransportPair(): [Transport, Transport] {
  type End = {
    handler: ((message: unknown) => void) | undefined;
    closeHandlers: (() => void)[];
    closed: boolean;
  };
  const ends: [End, End] = [
    { handler: undefined, closeHandlers: [], closed: false },
    { handler: undefined, closeHandlers: [], closed: false },
  ];
  const make = (self: End, other: End): Transport => ({
    send(message) {
      if (self.closed || other.closed) return;
      const copy = structuredClone(message);
      queueMicrotask(() => {
        if (!other.closed) other.handler?.(copy);
      });
    },
    receive(handler) {
      self.handler = handler;
    },
    onClose(handler) {
      self.closeHandlers.push(handler);
    },
    close() {
      if (self.closed) return;
      self.closed = true;
      other.closed = true;
      for (const end of [self, other]) for (const h of end.closeHandlers) h();
    },
  });
  return [make(ends[0], ends[1]), make(ends[1], ends[0])];
}
