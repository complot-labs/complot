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
  /** Default per-call timeout, counted from the moment the server can answer. */
  readonly timeoutMs?: number;
  /**
   * How long a call waits for a server that is still starting before it fails.
   * Only the error path: a starting server is normally ready in seconds.
   */
  readonly startLimitMs?: number;
  /** Receives errors thrown by event handlers, which are otherwise isolated. */
  readonly onHandlerError?: (error: unknown, topic: string) => void;
  /**
   * A call got no answer: `detail` says which one and why, for a log. What it returns is the
   * error's message, which an interface shows as the reason of a failure; without it the message
   * is the detail.
   */
  readonly onNoAnswer?: (code: 'timeout' | 'disconnected', detail: string) => string;
}

interface PendingCall {
  readonly id: number;
  readonly method: string;
  readonly params: unknown;
  readonly timeoutMs: number;
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: RpcError) => void;
  timer: ReturnType<typeof setTimeout> | undefined;
  /** The call's own time limit is running (it was sent, or made while the server was gone). */
  bounded: boolean;
  sent: boolean;
}

type EventHandler = (payload: unknown) => void;

const START_LIMIT_MS = 120_000;

/**
 * Typed RPC client. It survives transport changes: `attach()` a new transport
 * after the old one dropped and every subscription is renewed and every queued
 * call is sent once the server says it is ready (`connected`). A call's time
 * limit counts from then: a call made while the server is still starting waits
 * for it instead of running out against a server that cannot answer yet. Calls
 * made after a connection was lost wait for the next one with their limit
 * running. Calls already sent when the transport drops fail with
 * `disconnected`; they are never resent, because a method may not be idempotent.
 */
export class RpcClient<C extends ContractSpec> {
  readonly #timeoutMs: number;
  readonly #startLimitMs: number;
  readonly #onHandlerError: ((error: unknown, topic: string) => void) | undefined;
  readonly #onNoAnswer: RpcClientOptions['onNoAnswer'];
  readonly #pending = new Map<number, PendingCall>();
  readonly #topics = new Map<string, Set<EventHandler>>();
  readonly #statusListeners = new Set<(status: ConnectionStatus) => void>();
  #transport: Transport | undefined;
  /** The server behind `#transport` said it is ready. */
  #ready = false;
  #status: ConnectionStatus = 'connecting';
  #nextId = 1;

  constructor(options: RpcClientOptions = {}) {
    this.#timeoutMs = options.timeoutMs ?? 15_000;
    this.#startLimitMs = options.startLimitMs ?? START_LIMIT_MS;
    this.#onHandlerError = options.onHandlerError;
    this.#onNoAnswer = options.onNoAnswer;
  }

  get status(): ConnectionStatus {
    return this.#status;
  }

  /** Takes a new transport; calls and subscriptions go out once its server says it is ready. */
  attach(transport: Transport): void {
    this.detach();
    this.#transport = transport;
    this.#ready = false;
    transport.receive((raw) => {
      if (this.#transport === transport) this.#receive(raw);
    });
    transport.onClose(() => {
      if (this.#transport === transport) this.detach();
    });
    this.#setStatus('connecting');
  }

  /** Drops the current transport. In-flight calls fail with `disconnected`. */
  detach(): void {
    const transport = this.#transport;
    if (transport === undefined) {
      if (this.#status === 'connected') this.#setStatus('disconnected');
      return;
    }
    this.#transport = undefined;
    this.#ready = false;
    for (const call of [...this.#pending.values()]) {
      if (call.sent)
        this.#settle(call.id, this.#noAnswer('disconnected', `${call.method}: connection lost`));
      // A call that waited for a server that went away waits for the next one, bounded.
      else this.#bound(call);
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
        timeoutMs,
        resolve: (value) => resolve(value as ResultOf<C, N>),
        reject,
        timer: undefined,
        bounded: false,
        sent: false,
      };
      this.#pending.set(id, call);
      if (this.#transport !== undefined && this.#ready) this.#send(this.#transport, call);
      else if (this.#status === 'disconnected') this.#bound(call);
      else {
        // The server is starting: the call waits for it, with only the error-path limit.
        call.timer = setTimeout(() => {
          this.#settle(
            id,
            this.#noAnswer(
              'timeout',
              `${method}: the host did not start in ${this.#startLimitMs} ms`,
            ),
          );
        }, this.#startLimitMs);
      }
    });
  }

  /** Subscribes to an event topic. Returns the unsubscribe function. */
  on<E extends EventName<C>>(topic: E, handler: (payload: PayloadOf<C, E>) => void): () => void {
    let handlers = this.#topics.get(topic);
    if (handlers === undefined) {
      handlers = new Set();
      this.#topics.set(topic, handlers);
      if (this.#ready) this.#transport?.send({ kind: 'subscribe', topic });
    }
    const stored = handler as EventHandler;
    handlers.add(stored);
    return () => {
      const current = this.#topics.get(topic);
      if (current === undefined || !current.delete(stored) || current.size > 0) return;
      this.#topics.delete(topic);
      if (this.#ready) this.#transport?.send({ kind: 'unsubscribe', topic });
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
    this.#bound(call);
    transport.send({ kind: 'request', id: call.id, method: call.method, params: call.params });
  }

  #noAnswer(code: 'timeout' | 'disconnected', detail: string): RpcError {
    return new RpcError(code, this.#onNoAnswer?.(code, detail) ?? detail);
  }

  /** Starts the call's own time limit, once. */
  #bound(call: PendingCall): void {
    if (call.bounded) return;
    call.bounded = true;
    clearTimeout(call.timer);
    call.timer = setTimeout(() => {
      this.#settle(
        call.id,
        this.#noAnswer('timeout', `${call.method}: no response in ${call.timeoutMs} ms`),
      );
    }, call.timeoutMs);
  }

  /** The server can answer: subscriptions are renewed and waiting calls go out. */
  #serverReady(transport: Transport): void {
    if (this.#ready) return;
    this.#ready = true;
    for (const topic of this.#topics.keys()) transport.send({ kind: 'subscribe', topic });
    for (const call of [...this.#pending.values()]) if (!call.sent) this.#send(transport, call);
    this.#setStatus('connected');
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
      case 'ready':
        if (this.#transport !== undefined) this.#serverReady(this.#transport);
        return;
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
