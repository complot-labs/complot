/**
 * What every place that undoes a turn's file changes says after it: how many files moved, and
 * the way back. An undo keeps the state it overwrote (`code.putBack`), so the notice of an undo
 * offers Redo, and the notice of a redo offers Undo.
 */
import type { UndoResult } from '../../../shared/code';
import { host } from '../../lib/host';
import { currentStrings } from '../../lib/i18n';
import { toast } from '../../ui/Toast';
import { report } from './actions';
import { codeStrings } from './strings';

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
    const result = await host.call('code.putBack', { threadId, undoId });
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
    sayUndone(threadId, await host.call('code.putBack', { threadId, undoId }));
  } catch (error) {
    report(error);
  }
}
