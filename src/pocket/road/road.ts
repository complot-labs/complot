/**
 * The way to the computer. `t25-door` writes the real one (`connection/`); this file is the only
 * place that chooses it, so nothing else of the page knows how it is made.
 */
import type { Contract } from '../../shared/contract';
import type { RpcClient } from '../../shared/rpc/client';

/**
 * `pairing`: this phone is not known to the computer yet · `connecting` · `open` · `away`: the
 * computer does not answer · `refused`: the code was wrong, used or too old · `removed`: the
 * person took this phone off the computer's list.
 */
export type RoadStatus = 'pairing' | 'connecting' | 'open' | 'away' | 'refused' | 'removed';

/** `off`: not asked yet · `on` · `blocked`: the phone's own settings refuse them · `none`: it cannot. */
export type PushState = 'off' | 'on' | 'blocked' | 'none';

export interface Road {
  /** One client for the life of the page: what is asked before the way is open waits for it. */
  readonly rpc: RpcClient<Contract>;
  readonly status: RoadStatus;
  onStatus(listener: () => void): () => void;
  /** The number both sides show while they pair; null when there is none to compare. */
  readonly number: string | null;
  pair(code: string): Promise<void>;
  retry(): void;
  /** This phone is no longer let in, here and on the computer. */
  forget(): Promise<void>;
  readonly push: {
    readonly state: PushState;
    ask(): Promise<void>;
    stop(): Promise<void>;
  };
  readonly computer: { readonly name: string };
  /** When it last answered. */
  readonly lastSeen: number | null;
  /** A picture or a file of a thread, by the way in's own route; `width` null: whole. */
  fileUrl(threadId: string, path: string, width: number | null): string;
  /** What is open on the phone: only these send what is written in them. */
  watch(open: { readonly threadIds: readonly string[]; readonly terminalIds: readonly string[] }): void;
}

export const road: Road = await (async () => {
  const { standInRoad } = await import('../dev/road');
  return standInRoad();
})();
