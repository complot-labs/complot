import { useEffect, useState } from 'react';
import type { DiscardPreview, RunGroup } from '../../../../shared/code-groups';
import { ProviderMark } from '../../../assets/marks/ProviderMark';
import { host } from '../../../lib/host';
import { useStrings } from '../../../lib/i18n';
import { Button } from '../../../ui/Button';
import { Checkbox } from '../../../ui/Checkbox';
import { Dialog } from '../../../ui/Dialog';
import { toast } from '../../../ui/Toast';
import { openThread } from '../actions';
import { compareStrings } from './strings';

export interface KeepDialogProps {
  readonly group: RunGroup;
  /** The run "Keep this one" was pressed on; null when the dialog is closed. */
  readonly runId: string | null;
  /** A run's name as its card writes it: the tool, and the model when it is known. */
  readonly nameOf: (runId: string) => string;
  readonly onClose: () => void;
}

/**
 * The one confirmation of keeping a run: what goes (every other run's thread
 * is archived, its worktree and its branch are deleted), with a way to keep
 * another run too. Nothing is merged into the person's branch.
 */
export function KeepDialog({ group, runId, nameOf, onClose }: KeepDialogProps) {
  const s = useStrings(compareStrings);
  const [preview, setPreview] = useState<readonly DiscardPreview[] | null>(null);
  const [alsoKept, setAlsoKept] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);

  // What would go if only this one were kept: read once, then the boxes only take entries away.
  useEffect(() => {
    setPreview(null);
    setAlsoKept(new Set());
    setBusy(false);
    if (runId === null) return;
    let live = true;
    host.call('code.discardPreview', { groupId: group.id, keep: [runId] }).then(
      (entries) => {
        if (live) setPreview(entries);
      },
      (error: unknown) => {
        if (!live) return;
        onClose();
        toast({
          text: s.keepFailed(error instanceof Error ? error.message : String(error)),
          tone: 'error',
        });
      },
    );
    return () => {
      live = false;
    };
  }, [group.id, runId, onClose, s]);

  if (runId === null) return null;
  const leaving = (preview ?? []).filter((entry) => !alsoKept.has(entry.runId));
  const deleted = leaving.filter((entry) => entry.path !== null).length;
  const keep = (): void => {
    const kept = [runId, ...alsoKept];
    setBusy(true);
    host.call('code.keepRuns', { groupId: group.id, keep: kept }).then(
      () => {
        onClose();
        const thread = group.runs.find((run) => run.id === runId)?.threadId;
        if (thread != null) openThread(thread);
      },
      (error: unknown) => {
        setBusy(false);
        toast({
          text: s.keepFailed(error instanceof Error ? error.message : String(error)),
          tone: 'error',
        });
      },
    );
  };

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next && !busy) onClose();
      }}
      title={s.keepTitle(nameOf(runId))}
      description={s.keepBody}
      size="sm"
    >
      <div className="code-keep">
        {preview === null ? (
          <p className="code-keep-reading">{s.loading}</p>
        ) : (
          <ul className="code-keep-list">
            {preview.map((entry) => {
              const run = group.runs.find((candidate) => candidate.id === entry.runId);
              const kept = alsoKept.has(entry.runId);
              return (
                <li key={entry.runId} className="code-keep-row" data-kept={kept ? '' : undefined}>
                  {run !== undefined && <ProviderMark id={run.providerId} size={14} />}
                  <span className="code-keep-text">
                    <span className="code-keep-name">{nameOf(entry.runId)}</span>
                    <span className="code-keep-what">
                      {entry.path === null || entry.branch === null
                        ? s.worktreeGone
                        : s.worktreeOf(entry.branch, entry.files)}
                    </span>
                  </span>
                  <Checkbox
                    checked={kept}
                    onCheckedChange={(checked) =>
                      setAlsoKept((now) => {
                        const next = new Set(now);
                        if (checked) next.add(entry.runId);
                        else next.delete(entry.runId);
                        return next;
                      })
                    }
                  >
                    {s.alsoKeep}
                  </Checkbox>
                </li>
              );
            })}
          </ul>
        )}
        <div className="code-keep-actions">
          <Button size={36} autoFocus onClick={onClose} disabled={busy}>
            {s.cancel}
          </Button>
          <Button
            variant={deleted > 0 ? 'danger' : 'primary'}
            fill
            size={36}
            loading={busy}
            disabled={preview === null}
            data-action="keep"
            onClick={keep}
          >
            {s.keepAndDelete(deleted)}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
