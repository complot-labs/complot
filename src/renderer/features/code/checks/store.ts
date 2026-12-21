/**
 * The checks of a thread's turns, as the host keeps them. Read when a thread's turn first asks,
 * and again whenever the host says one of them changed.
 */
import type { TurnChecks } from '../../../../shared/checks';
import { reportError } from '../../../lib/errors';
import { host } from '../../../lib/host';
import { createStore, type Store, useStore } from '../../../lib/store';

export type ThreadChecks = ReadonlyMap<string, TurnChecks>;

const NONE: ThreadChecks = new Map();
const NO_THREAD = createStore<ThreadChecks>(NONE);
/** Threads whose checks stay in memory after they leave the screen. */
const KEPT = 8;

interface Entry {
  readonly store: Store<ThreadChecks>;
  /** Counts readings, so a late answer of an earlier one is dropped. */
  reading: number;
}

const entries = new Map<string, Entry>();

function read(threadId: string, entry: Entry): void {
  const reading = ++entry.reading;
  host.call('checks.turns', { threadId }).then(
    (turns) => {
      if (entry.reading !== reading || entries.get(threadId) !== entry) return;
      entry.store.set(new Map(turns.map((turn) => [turn.turnId, turn])));
    },
    (error: unknown) => reportError('error', error),
  );
}

let following = false;

function follow(): void {
  if (following) return;
  following = true;
  host.on('checks.changed', ({ threadId }) => {
    const entry = entries.get(threadId);
    if (entry !== undefined) read(threadId, entry);
  });
  let connected = host.status === 'connected';
  host.onStatus((status) => {
    const now = status === 'connected';
    if (now && !connected) for (const [threadId, entry] of entries) read(threadId, entry);
    connected = now;
  });
}

function storeOf(threadId: string | null): Store<ThreadChecks> {
  if (threadId === null) return NO_THREAD;
  let entry = entries.get(threadId);
  if (entry === undefined) {
    entry = { store: createStore<ThreadChecks>(NONE), reading: 0 };
    entries.set(threadId, entry);
    read(threadId, entry);
    for (const other of [...entries.keys()]) {
      if (entries.size <= KEPT) break;
      if (other !== threadId) entries.delete(other);
    }
  }
  return entry.store;
}

/** The checks of one turn of a thread; null where it has none. */
export function useTurnChecks(threadId: string | null, turnId: string | null): TurnChecks | null {
  follow();
  const checks = useStore(storeOf(threadId));
  return turnId === null ? null : (checks.get(turnId) ?? null);
}
