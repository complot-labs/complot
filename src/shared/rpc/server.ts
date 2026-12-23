import { RpcError } from './errors';
import { parseWireMessage } from './protocol';
import type { PeerGate, PeerInfo } from './spec';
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
  readonly gate: PeerGate | undefined;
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

  /** A peer from outside this computer (`phone`) is refused without a gate, whoever forgot it. */
  accept(transport: Transport, peer: PeerInfo, gate?: PeerGate): () => void {
    if (peer.kind === 'phone' && gate === undefined) {
      transport.close();
      throw new Error('A phone needs a gate');
    }
    const connection: Connection = { transport, peer, gate, topics: new Set() };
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
      if (!connection.topics.has(topic)) continue;
      const { gate, transport } = connection;
      if (gate === undefined) transport.send({ kind: 'event', topic, payload });
      else {
        const told = this.#through(gate, topic, payload);
        if (told !== undefined) transport.send({ kind: 'event', topic, payload: told });
      }
    }
  }

  /** A gate that fails lets nothing through, and whoever published never hears of it. */
  #through(gate: PeerGate, topic: string, payload: unknown): unknown {
    try {
      return gate.event(topic, payload);
    } catch {
      return undefined;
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
        if (connection.gate?.topic(message.topic) === false) return;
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
    const { transport, peer, gate } = connection;
    try {
      const run = (name: string, given: unknown): Promise<unknown> => this.call(name, given, peer);
      const result = await (gate === undefined
        ? run(method, params)
        : gate.call(method, params, run));
      if (this.#connections.has(connection)) transport.send({ kind: 'result', id, result });
    } catch (error) {
      if (!(error instanceof RpcError)) this.#options.onInternalError?.(error, method, peer);
      if (this.#connections.has(connection)) {
        // What a handler did not mean to say (a path, a system's own words) stays in this computer.
        const said =
          gate === undefined || error instanceof RpcError
            ? error
            : new RpcError('internal', 'Something went wrong on the computer');
        transport.send({ kind: 'error', id, error: RpcError.toShape(said) });
      }
    }
  }

  /** Runs a method for a peer, as a call of it over the wire would. */
  async call(method: string, params: unknown, peer: PeerInfo): Promise<unknown> {
    const handler = this.#options.resolve(method);
    if (handler === undefined) {
      throw new RpcError('unknown_method', `Unknown method: ${method}`);
    }
    return handler(params, peer);
  }
}
