import { RpcError } from './errors';
import { parseWireMessage } from './protocol';
import type { PeerInfo } from './spec';
import type { Transport } from './transport';

export type MethodHandler = (params: unknown, peer: PeerInfo) => unknown;

export interface RpcServerOptions {
  /** Finds the handler of a `domain.method` name. */
  readonly resolve: (method: string) => MethodHandler | undefined;
  /** Receives unexpected handler failures (not RpcErrors). */
  readonly onInternalError?: (error: unknown, method: string, peer: PeerInfo) => void;
}

interface Connection {
  readonly transport: Transport;
  readonly peer: PeerInfo;
  readonly topics: Set<string>;
}

/**
 * Transport-agnostic RPC server. Each accepted transport is one connection
 * with its own set of subscribed topics; `publish` reaches only subscribers.
 */
export class RpcServer {
  readonly #options: RpcServerOptions;
  readonly #connections = new Set<Connection>();

  constructor(options: RpcServerOptions) {
    this.#options = options;
  }

  get connectionCount(): number {
    return this.#connections.size;
  }

  accept(transport: Transport, peer: PeerInfo): () => void {
    const connection: Connection = { transport, peer, topics: new Set() };
    this.#connections.add(connection);
    const drop = (): void => {
      this.#connections.delete(connection);
    };
    transport.onClose(drop);
    transport.receive((raw) => this.#receive(connection, raw));
    // The client holds its calls, and their time limits, until it hears this.
    transport.send({ kind: 'ready' });
    return () => {
      drop();
      transport.close();
    };
  }

  publish(topic: string, payload: unknown): void {
    for (const connection of this.#connections) {
      if (connection.topics.has(topic)) {
        connection.transport.send({ kind: 'event', topic, payload });
      }
    }
  }

  closeAll(): void {
    for (const connection of [...this.#connections]) {
      this.#connections.delete(connection);
      connection.transport.close();
    }
  }

  #receive(connection: Connection, raw: unknown): void {
    const message = parseWireMessage(raw);
    if (message === undefined) return;
    switch (message.kind) {
      case 'request':
        void this.#handle(connection, message.id, message.method, message.params);
        return;
      case 'subscribe':
        connection.topics.add(message.topic);
        return;
      case 'unsubscribe':
        connection.topics.delete(message.topic);
        return;
      default:
        return;
    }
  }

  async #handle(
    connection: Connection,
    id: number,
    method: string,
    params: unknown,
  ): Promise<void> {
    const { transport, peer } = connection;
    const handler = this.#options.resolve(method);
    if (handler === undefined) {
      const error = new RpcError('unknown_method', `Unknown method: ${method}`);
      transport.send({ kind: 'error', id, error: error.toShape() });
      return;
    }
    try {
      const result = await handler(params, peer);
      if (this.#connections.has(connection)) transport.send({ kind: 'result', id, result });
    } catch (error) {
      if (!(error instanceof RpcError)) this.#options.onInternalError?.(error, method, peer);
      if (this.#connections.has(connection)) {
        transport.send({ kind: 'error', id, error: RpcError.toShape(error) });
      }
    }
  }
}
