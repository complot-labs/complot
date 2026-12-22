/**
 * What every place that undoes a turn's file changes says after it: how many files moved, and
 * the way back. An undo keeps the state it overwrote (`code.putBack`), so the notice of an undo
 * offers Redo, and the notice of a redo offers Undo.
 */
import type { UndoResult } from '../../../shared/code';
import type { RestoreResult } from '../../../shared/git';
import { host } from '../../lib/host';
import { currentStrings } from '../../lib/i18n';
import { toast } from '../../ui/Toast';
import { report } from './actions';
import { codeStrings } from './strings';

/**
 * Git reads the whole folder for each of these. On a busy disk that takes its time, and an undo
 * given up on would go on all the same: a late answer is waited for, never said to have failed.
 */
const LIMIT = { timeoutMs: 5 * 60_000 } as const;

/** A turn whose file changes go back; `since`: and those of every later one. */
export interface UndoAsked {
  readonly threadId: string;
  readonly turnId: string;
  readonly since?: boolean;
}

/** What the undo would put back now, counted as it will do it. */
export function planUndo(asked: UndoAsked): Promise<RestoreResult> {
  return host.call('code.undoPreview', asked, LIMIT);
}

export function undoTurn(asked: UndoAsked): Promise<UndoResult> {
  return host.call('code.undoTurn', asked, LIMIT);
}

const moved = (result: UndoResult): number => result.restored.length + result.removed.length;

/** Says that files went back to how they were before a turn. `text`: the caller's own words. */
export function sayUndone(threadId: string, result: UndoResult, text?: string): void {
  const s = currentStrings(codeStrings);
  const { undoId } = result;
  toast({
    text: text ?? s.filesPutBack(moved(result)),
    tone: 'ok',
    ...(undoId === null
      ? {}
      : { action: { label: s.redo, run: () => void redoChanges(threadId, undoId) } }),
  });
}

/** Brings back what an undo took away, and says so. */
export async function redoChanges(threadId: string, undoId: string): Promise<void> {
  try {
    const result = await host.call('code.putBack', { threadId, undoId }, LIMIT);
    const s = currentStrings(codeStrings);
    const back = result.undoId;
    toast({
      text: s.changesBack(moved(result)),
      tone: 'ok',
      ...(back === null
        ? {}
        : { action: { label: s.undo, run: () => void undoAgain(threadId, back) } }),
    });
  } catch (error) {
    report(error);
  }
}

/** Undoes a redo: the same call, on the state the redo overwrote. */
async function undoAgain(threadId: string, undoId: string): Promise<void> {
  try {
    sayUndone(threadId, await host.call('code.putBack', { threadId, undoId }, LIMIT));
  } catch (error) {
    report(error);
  }
}
