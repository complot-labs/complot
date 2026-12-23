/**
 * Type-level building blocks of the RPC contract.
 *
 * A contract is an object type whose keys are domain names and whose values are
 * {@link DomainSpec}s. Nothing here knows about transports or about any concrete
 * domain, so the same machinery serves any contract over any transport.
 *
 * Payloads must survive both structured clone and JSON: plain objects, arrays,
 * strings, finite numbers, booleans and null. No Date, Map, Set, class
 * instances, functions or undefined inside arrays.
 */

/** One request/response method. `undefined` params means the method takes none. */
export interface MethodSpec {
  readonly params: unknown;
  readonly result: unknown;
}

/** What one domain exposes: methods it answers and events it publishes. */
export interface DomainSpec {
  readonly methods: Record<string, MethodSpec>;
  readonly events: Record<string, unknown>;
}

export type ContractSpec = Record<string, DomainSpec>;

type DomainName<C extends ContractSpec> = keyof C & string;

/** Every method of the contract as `domain.method`. */
export type MethodName<C extends ContractSpec> = {
  [D in DomainName<C>]: `${D}.${keyof C[D]['methods'] & string}`;
}[DomainName<C>];

/** Every event topic of the contract as `domain.event`. */
export type EventName<C extends ContractSpec> = {
  [D in DomainName<C>]: `${D}.${keyof C[D]['events'] & string}`;
}[DomainName<C>];

type MethodOf<C extends ContractSpec, N extends string> = N extends `${infer D}.${infer M}`
  ? D extends DomainName<C>
    ? M extends keyof C[D]['methods']
      ? C[D]['methods'][M]
      : never
    : never
  : never;

export type ParamsOf<C extends ContractSpec, N extends MethodName<C>> = MethodOf<C, N>['params'];
export type ResultOf<C extends ContractSpec, N extends MethodName<C>> = MethodOf<C, N>['result'];

export type PayloadOf<
  C extends ContractSpec,
  E extends EventName<C>,
> = E extends `${infer D}.${infer V}`
  ? D extends DomainName<C>
    ? V extends keyof C[D]['events']
      ? C[D]['events'][V]
      : never
    : never
  : never;

export interface CallOptions {
  /** Overrides the client's default timeout for this call. */
  readonly timeoutMs?: number;
}

/** Arguments of `call()`: params are optional when the method takes none. */
export type CallArgs<P> = [P] extends [undefined]
  ? [params?: undefined, options?: CallOptions]
  : [params: P, options?: CallOptions];

/** Who is on the other end of a connection, as told by whoever brokered it. */
export interface PeerInfo {
  readonly id: string;
  /**
   * `phone`: a paired phone, from outside this computer. The server takes no connection of it
   * without a `PeerGate`.
   */
  readonly kind: 'main' | 'window' | 'test' | 'host' | 'phone';
}

/**
 * What stands between one connection and the contract: every call, topic and event of it goes
 * through here. Whatever it does not let through does not exist for that peer.
 */
export interface PeerGate {
  /**
   * Answers a call, with `run` for a method itself (the domain's own handler): the params it is
   * given are the gate's, never the ones that came in. Throws an `RpcError` to refuse.
   */
  call(
    method: string,
    params: unknown,
    run: (method: string, params: unknown) => Promise<unknown>,
  ): Promise<unknown>;
  /** Whether the peer may hear this topic at all. */
  topic(topic: string): boolean;
  /** The payload as it may go out; `undefined`: this one is not for the peer. */
  event(topic: string, payload: unknown): unknown;
}

/** Host-side implementation of one domain's methods. */
export type DomainHandlers<D extends DomainSpec> = {
  readonly [M in keyof D['methods']]: (
    params: D['methods'][M]['params'],
    peer: PeerInfo,
  ) => D['methods'][M]['result'] | Promise<D['methods'][M]['result']>;
};
