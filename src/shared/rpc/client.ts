import { RpcError } from './errors';
import { parseWireMessage } from './protocol';
import type {
  CallArgs,
  ContractSpec,
  EventName,
  MethodName,
  ParamsOf,
  PayloadOf,
  ResultOf,
} from './spec';
import type { Transport } from './transport';

export type ConnectionStatus = 'connecting' | 'connected' | 'disconnected';

export interface RpcClientOptions {
  /** Default per-call timeout. */
  readonly timeoutMs?: number;
  /** Receives errors thrown by event handlers, which are otherwise isolated. */
  readonly onHandlerError?: (error: unknown, topic: string) => void;
}

interface PendingCall {
  readonly id: number;
  readonly method: string;
  readonly params: unknown;
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: RpcError) => void;
  readonly timer: ReturnType<typeof setTimeout>;
  sent: boolean;
}

type EventHandler = (payload: unknown) => void;

/**
 * Typed RPC client. It survives transport changes: `attach()` a new transport
 * after the old one dropped and every subscription is renewed and every queued
 * call is sent. Calls made while detached wait for the next transport (their
 * timeout keeps running). Calls already sent when the transport drops fail with
 * `disconnected`; they are never resent, because a method may not be idempotent.
 */
export class RpcClient<C extends ContractSpec> {
  readonly #timeoutMs: number;
  readonly #onHandlerError: ((error: unknown, topic: string) => void) | undefined;
  readonly #pending = new Map<number, PendingCall>();
  readonly #topics = new Map<string, Set<EventHandler>>();
  readonly #statusListeners = new Set<(status: ConnectionStatus) => void>();
  #transport: Transport | undefined;
  #status: ConnectionStatus = 'connecting';
  #nextId = 1;

  constructor(options: RpcClientOptions = {}) {
    this.#timeoutMs = options.timeoutMs ?? 15_000;
    this.#onHandlerError = options.onHandlerError;
  }

  get status(): ConnectionStatus {
    return this.#status;
  }

  attach(transport: Transport): void {
    this.detach();
    this.#transport = transport;
    transport.receive((raw) => {
      if (this.#transport === transport) this.#receive(raw);
    });
    transport.onClose(() => {
      if (this.#transport === transport) this.detach();
    });
    for (const topic of this.#topics.keys()) transport.send({ kind: 'subscribe', topic });
    for (const call of this.#pending.values()) if (!call.sent) this.#send(transport, call);
    this.#setStatus('connected');
  }

  /** Drops the current transport. In-flight calls fail with `disconnected`. */
  detach(): void {
    const transport = this.#transport;
    if (transport === undefined) {
      if (this.#status === 'connected') this.#setStatus('disconnected');
      return;
    }
    this.#transport = undefined;
    for (const call of [...this.#pending.values()]) {
      if (call.sent)
        this.#settle(call.id, new RpcError('disconnected', `${call.method}: connection lost`));
    }
    transport.close();
    this.#setStatus('disconnected');
  }

  call<N extends MethodName<C>>(
    method: N,
    ...args: CallArgs<ParamsOf<C, N>>
  ): Promise<ResultOf<C, N>> {
    const [params, options] = args;
    const timeoutMs = options?.timeoutMs ?? this.#timeoutMs;
    return new Promise<ResultOf<C, N>>((resolve, reject) => {
      const id = this.#nextId++;
      const call: PendingCall = {
        id,
        method,
        params,
        resolve: (value) => resolve(value as ResultOf<C, N>),
        reject,
        sent: false,
        timer: setTimeout(() => {
          this.#settle(id, new RpcError('timeout', `${method}: no response in ${timeoutMs} ms`));
        }, timeoutMs),
      };
      this.#pending.set(id, call);
      if (this.#transport !== undefined) this.#send(this.#transport, call);
    });
  }

  /** Subscribes to an event topic. Returns the unsubscribe function. */
  on<E extends EventName<C>>(topic: E, handler: (payload: PayloadOf<C, E>) => void): () => void {
    let handlers = this.#topics.get(topic);
    if (handlers === undefined) {
      handlers = new Set();
      this.#topics.set(topic, handlers);
      this.#transport?.send({ kind: 'subscribe', topic });
    }
    const stored = handler as EventHandler;
    handlers.add(stored);
    return () => {
      const current = this.#topics.get(topic);
      if (current === undefined || !current.delete(stored) || current.size > 0) return;
      this.#topics.delete(topic);
      this.#transport?.send({ kind: 'unsubscribe', topic });
    };
  }

  onStatus(listener: (status: ConnectionStatus) => void): () => void {
    this.#statusListeners.add(listener);
    return () => this.#statusListeners.delete(listener);
  }

  /** Fails every call and forgets every subscription. */
  dispose(): void {
    for (const call of [...this.#pending.values()]) {
      this.#settle(call.id, new RpcError('disconnected', `${call.method}: client disposed`));
    }
    this.#topics.clear();
    this.detach();
  }

  #send(transport: Transport, call: PendingCall): void {
    call.sent = true;
    transport.send({ kind: 'request', id: call.id, method: call.method, params: call.params });
  }

  #settle(id: number, outcome: RpcError | { value: unknown }): void {
    const call = this.#pending.get(id);
    if (call === undefined) return;
    this.#pending.delete(id);
    clearTimeout(call.timer);
    if (outcome instanceof RpcError) call.reject(outcome);
    else call.resolve(outcome.value);
  }

  #receive(raw: unknown): void {
    const message = parseWireMessage(raw);
    if (message === undefined) return;
    switch (message.kind) {
      case 'result':
        this.#settle(message.id, { value: message.result });
        return;
      case 'error':
        this.#settle(message.id, RpcError.fromShape(message.error));
        return;
      case 'event': {
        const handlers = this.#topics.get(message.topic);
        if (handlers === undefined) return;
        for (const handler of [...handlers]) {
          try {
            handler(message.payload);
          } catch (error) {
            this.#onHandlerError?.(error, message.topic);
          }
        }
        return;
      }
      default:
        return;
    }
  }

  #setStatus(status: ConnectionStatus): void {
    if (this.#status === status) return;
    this.#status = status;
    for (const listener of [...this.#statusListeners]) listener(status);
  }
}
