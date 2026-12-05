/**
 * What each turn of a thread changed in its folder, as the host measured it
 * between the turn's two snapshots. Read when a thread comes on screen and
 * again whenever the host says the thread's turns changed.
 */
import { reportError } from '../../lib/errors';
import { host } from '../../lib/host';
import { createStore, type Store, useStore } from '../../lib/store';
import type { MeasuredChanges } from './item-ops';

export type TurnTotals = ReadonlyMap<string, MeasuredChanges>;

const NONE: TurnTotals = new Map();
const NO_THREAD = createStore<TurnTotals>(NONE);
/** Threads whose turns stay in memory after they leave the screen. */
const KEPT = 8;

interface Entry {
  readonly store: Store<TurnTotals>;
  /** Counts readings, so a late answer of an earlier one is dropped. */
  reading: number;
}

const entries = new Map<string, Entry>();

function same(a: TurnTotals, b: TurnTotals): boolean {
  if (a.size !== b.size) return false;
  for (const [turnId, totals] of a) {
    const other = b.get(turnId);
    if (
      other === undefined ||
      other.files !== totals.files ||
      other.added !== totals.added ||
      other.removed !== totals.removed
    ) {
      return false;
    }
  }
  return true;
}

function read(threadId: string, entry: Entry): void {
  const reading = ++entry.reading;
  host.call('code.turns', { threadId }).then(
    (turns) => {
      if (entry.reading !== reading || entries.get(threadId) !== entry) return;
      const next = new Map<string, MeasuredChanges>();
      for (const turn of turns) if (turn.changes !== null) next.set(turn.turnId, turn.changes);
      if (!same(entry.store.get(), next)) entry.store.set(next);
    },
    (error: unknown) => reportError('error', error),
  );
}

let following = false;

function follow(): void {
  if (following) return;
  following = true;
  host.on('code.turnsChanged', ({ threadId }) => {
    const entry = entries.get(threadId);
    if (entry !== undefined) read(threadId, entry);
  });
  host.on('code.workspaceRemoved', ({ threadId }) => {
    entries.delete(threadId);
  });
  let connected = host.status === 'connected';
  host.onStatus((status) => {
    const now = status === 'connected';
    if (now && !connected) for (const [threadId, entry] of entries) read(threadId, entry);
    connected = now;
  });
}

/** The measured changes of a thread's turns, by turn id. Empty until they are read, and where nothing is measured. */
export function useTurnTotals(threadId: string | null): TurnTotals {
  follow();
  let store = NO_THREAD;
  if (threadId !== null) {
    let entry = entries.get(threadId);
    if (entry === undefined) {
      entry = { store: createStore<TurnTotals>(NONE), reading: 0 };
      entries.set(threadId, entry);
      read(threadId, entry);
      for (const other of [...entries.keys()]) {
        if (entries.size <= KEPT) break;
        if (other !== threadId) entries.delete(other);
      }
    }
    store = entry.store;
  }
  return useStore(store);
}
