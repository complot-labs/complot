import type { Logger } from '../../node/log';
import type { Contract, DomainName } from '../../shared/contract';
import type {
  DomainHandlers,
  EventName,
  PayloadOf,
  PeerGate,
  PeerInfo,
} from '../../shared/rpc/spec';
import type { Transport } from '../../shared/rpc/transport';
import type { HostServices, ServiceName } from '../services';
import type { SettingsStore } from '../settings/store';
import type { BusyTracker } from './busy';
import type { Database } from './database';
import type { Migration } from './migrations';

type EventsOf<D extends DomainName> = Contract[D]['events'];

/** Everything the kernel hands a domain at startup. */
export interface HostContext<D extends DomainName> {
  readonly domain: D;
  readonly dataDir: string;
  readonly db: Database;
  readonly log: Logger;
  readonly settings: SettingsStore;
  readonly busy: BusyTracker;
  /** Publishes `domain.event` to every subscribed peer. */
  emit<E extends keyof EventsOf<D> & string>(event: E, payload: EventsOf<D>[E]): void;
  /** Runs when the host stops, in reverse registration order. */
  onShutdown(task: () => void | Promise<void>): void;
  /**
   * Work the start of the app does not need: it runs `afterMs` after the window has shown its
   * first picture (from now, when it already shows), and never once the host is stopping.
   * Anything that starts a program, reads a repository or clears leftovers belongs here.
   */
  afterLaunch(task: () => void, afterMs?: number): void;
  /** Offers an in-process API to other domains (declare it in `src/host/services.ts`). */
  provide<K extends ServiceName>(name: K, api: HostServices[K]): void;
  /**
   * Another domain's in-process API. Resolves lazily: it may be taken during
   * setup and used later; using it throws a clear error if nobody provided it.
   */
  service<K extends ServiceName>(name: K): HostServices[K];
  /**
   * Hears an event another domain publishes, in this process, as the peers
   * hear it: `ctx.listen('agents.statusChanged', (status) => …)`. A listener
   * that throws is logged and does not stop the others. Returns the remover.
   */
  listen<N extends EventName<Contract>>(
    name: N,
    listener: (payload: PayloadOf<Contract, N>) => void,
  ): () => void;
}

/** A domain's host-side implementation. */
export interface HostDomain<D extends DomainName> {
  /** Append-only list of this domain's schema steps. */
  readonly migrations?: readonly Migration[];
  /** Called once, after every migration ran. Returns the RPC handlers. */
  setup(ctx: HostContext<D>): DomainHandlers<Contract[D]> | Promise<DomainHandlers<Contract[D]>>;
}

/** Types a domain module against its contract. `name` only drives inference. */
export function defineDomain<D extends DomainName>(_name: D, domain: HostDomain<D>): HostDomain<D> {
  return domain;
}

/**
 * What the pocket domain needs of the kernel: to put a phone's connection on the server, behind a
 * gate, and to ask any domain what its own handlers answer.
 */
export interface KernelDoor {
  accept(transport: Transport, peer: PeerInfo, gate: PeerGate): () => void;
  call(method: string, params: unknown, peer: PeerInfo): Promise<unknown>;
  /** Every method there is, `domain.method`. */
  methods(): readonly string[];
}
