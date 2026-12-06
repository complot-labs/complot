import { useEffect, useState } from 'react';
import type { TurnChanges } from '../../../shared/code';
import { host } from '../../lib/host';
import { useStrings } from '../../lib/i18n';
import { createStore, useStore } from '../../lib/store';
import { Button } from '../../ui/Button';
import { confirm } from '../../ui/ConfirmDialog';
import { Dialog } from '../../ui/Dialog';
import { MiddleTruncate } from '../../ui/Row';
import { Spinner } from '../../ui/Spinner';
import { toast } from '../../ui/Toast';
import { report } from './actions';
import { codeStrings } from './strings';

interface Target {
  readonly threadId: string;
  readonly turnId: string;
}

const target = createStore<Target | null>(null);

/**
 * Shows the files one turn changed. This is what "changes of this turn" opens
 * when no side panel answers; with a Changes panel mounted the panel shows them.
 */
export function showTurnChanges(threadId: string, turnId: string): void {
  target.set({ threadId, turnId });
}

const MINUS = '\u2212';

export function TurnChangesDialog() {
  const s = useStrings(codeStrings);
  const shown = useStore(target);
  const [changes, setChanges] = useState<TurnChanges | null | undefined>(undefined);

  useEffect(() => {
    setChanges(undefined);
    if (shown === null) return;
    let live = true;
    host.call('code.turnChanges', shown).then(
      (found) => {
        if (live) setChanges(found);
      },
      (error: unknown) => {
        if (!live) return;
        report(error);
        target.set(null);
      },
    );
    return () => {
      live = false;
    };
  }, [shown]);

  const files = changes?.files ?? [];
  const undo = async (): Promise<void> => {
    if (shown === null) return;
    target.set(null);
    try {
      // Counted as the undo will do it now: a file discarded since the turn is not counted.
      const planned = await host.call('code.undoPreview', shown);
      const count = planned.restored.length + planned.removed.length;
      if (count === 0) {
        toast(s.nothingToUndo);
        return;
      }
      const confirmed = await confirm({
        title: s.undoTurnTitle,
        body: s.undoTurnBody(count),
        confirmLabel: s.undoChanges,
        danger: true,
      });
      if (!confirmed) return;
      const result = await host.call('code.undoTurn', shown);
      toast(s.filesPutBack(result.restored.length + result.removed.length));
    } catch (error) {
      report(error);
    }
  };

  return (
    <Dialog
      open={shown !== null}
      onOpenChange={(open) => {
        if (!open) target.set(null);
      }}
      title={s.turnChanges}
      size="md"
      actions={
        <>
          <Button size={32} onClick={() => target.set(null)}>
            {s.close}
          </Button>
          {files.length > 0 && (
            <Button size={32} variant="outline" icon="undo" onClick={() => void undo()}>
              {s.undoChanges}
            </Button>
          )}
        </>
      }
    >
      {changes === undefined ? (
        <div className="code-changes-wait">
          <Spinner size={16} />
        </div>
      ) : files.length === 0 ? (
        <p className="code-changes-none">{s.noTurnChanges}</p>
      ) : (
        <ul className="code-changes">
          {files.map((file) => (
            <li key={file.path}>
              <MiddleTruncate text={file.path} keep={24} />
              <span className="code-counts">
                {file.added !== null && file.added > 0 && (
                  <span className="code-add">+{file.added}</span>
                )}
                {file.removed !== null && file.removed > 0 && (
                  <span className="code-del">
                    {MINUS}
                    {file.removed}
                  </span>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
