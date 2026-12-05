import type { EditorState } from './doc';

/**
 * Undo and redo. The editor applies every change itself, so the browser has
 * nothing to undo: this is the only history. A run of typing (or of deleting)
 * is one step; anything else is a step of its own.
 */

export type EditKind = 'type' | 'delete' | 'other';

export interface History {
  readonly past: readonly EditorState[];
  readonly future: readonly EditorState[];
  readonly lastKind: EditKind | null;
  readonly lastAt: number;
}

export const EMPTY_HISTORY: History = { past: [], future: [], lastKind: null, lastAt: 0 };

/** Steps kept. A step holds the whole text, so the number bounds the memory of a long draft. */
export const HISTORY_LIMIT = 100;
/** Edits of the same kind closer together than this join one step. */
export const GROUP_MS = 1000;

/** Call with the state an edit is about to replace. */
export function remember(
  history: History,
  before: EditorState,
  kind: EditKind,
  now: number,
): History {
  const joins =
    kind !== 'other' &&
    history.lastKind === kind &&
    history.past.length > 0 &&
    now - history.lastAt < GROUP_MS;
  if (joins) {
    return history.future.length === 0 && history.lastAt === now
      ? history
      : { ...history, future: [], lastAt: now };
  }
  return {
    past: [...history.past, before].slice(-HISTORY_LIMIT),
    future: [],
    lastKind: kind,
    lastAt: now,
  };
}

export interface HistoryStep {
  readonly history: History;
  readonly state: EditorState;
}

export function undo(history: History, current: EditorState): HistoryStep | null {
  const state = history.past.at(-1);
  if (state === undefined) return null;
  return {
    state,
    history: {
      past: history.past.slice(0, -1),
      future: [...history.future, current],
      lastKind: null,
      lastAt: 0,
    },
  };
}

export function redo(history: History, current: EditorState): HistoryStep | null {
  const state = history.future.at(-1);
  if (state === undefined) return null;
  return {
    state,
    history: {
      past: [...history.past, current].slice(-HISTORY_LIMIT),
      future: history.future.slice(0, -1),
      lastKind: null,
      lastAt: 0,
    },
  };
}
