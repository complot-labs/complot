import { useEffect, useState } from 'react';
import { host } from '../../lib/host';
import { useStrings } from '../../lib/i18n';
import { Button, toast } from '../../ui';
import { shipStrings } from './strings';

export interface ArchiveProps {
  readonly threadId: string;
  /** The default action where it is shown: drawn as the primary button. */
  readonly primary?: boolean;
}

/**
 * Archives the thread whose work is merged. It does not exist for a thread
 * that is already archived (by hand, or by the setting when the merge landed).
 */
export function Archive({ threadId, primary = false }: ArchiveProps) {
  const s = useStrings(shipStrings);
  const [archived, setArchived] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    setArchived(null);
    host
      .call('sessions.thread', { id: threadId })
      .then((thread) => {
        if (live) setArchived(thread === null || thread.archivedAt !== null);
      })
      .catch(() => undefined);
    const off = host.on('sessions.threadChanged', (thread) => {
      if (thread.id === threadId) setArchived(thread.archivedAt !== null);
    });
    return () => {
      live = false;
      off();
    };
  }, [threadId]);

  if (archived !== false) return null;
  return (
    <Button
      variant={primary ? 'primary' : 'outline'}
      size={28}
      icon="archive"
      loading={busy}
      data-ship="archive"
      onClick={() => {
        setBusy(true);
        host
          .call('sessions.updateThread', {
            id: threadId,
            title: null,
            controls: null,
            cwd: null,
            archived: true,
            unread: null,
          })
          .then(() => {
            setArchived(true);
            toast({ text: s.archived, tone: 'ok' });
          })
          .catch(() => toast({ text: s.couldNot, tone: 'error' }))
          .finally(() => setBusy(false));
      }}
    >
      {s.archive}
    </Button>
  );
}
