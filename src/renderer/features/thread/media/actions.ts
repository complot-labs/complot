import { useMemo } from 'react';
import { mediaUrl, nameOf } from '../../../../shared/media';
import { host } from '../../../lib/host';
import { useStrings } from '../../../lib/i18n';
import { toast } from '../../../ui/Toast';
import type { ThreadActions } from '../context';
import { mediaStrings } from './strings';

/**
 * The thread's media callbacks for a screen that shows a thread: addresses on
 * the media scheme, and open, show in folder and save a copy through the
 * media domain, which checks every path against the thread. The kit's parts
 * never import this file; the screens that host a timeline do.
 */
export type MediaActions = Pick<
  ThreadActions,
  'mediaSrc' | 'onOpenMedia' | 'onRevealMedia' | 'onSaveMedia'
>;

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function useMediaActions(threadId: string | null): MediaActions {
  const s = useStrings(mediaStrings);
  return useMemo(() => {
    if (threadId === null) return {};
    const failed =
      (say: (why: string) => string) =>
      (error: unknown): void => {
        toast({ text: say(reason(error)), tone: 'error' });
      };
    return {
      mediaSrc: (path, width) => mediaUrl(threadId, path, width),
      onOpenMedia: (path) => {
        host.call('media.open', { threadId, path }).catch(failed(s.openFailed));
      },
      onRevealMedia: (path) => {
        host.call('media.reveal', { threadId, path }).catch(failed(s.revealFailed));
      },
      onSaveMedia: (path) => {
        host
          .call('media.saveCopy', { threadId, path })
          .then((saved) => {
            if (saved !== null) toast({ text: s.saved(nameOf(saved.path)), tone: 'ok' });
          })
          .catch(failed(s.saveFailed));
      },
    };
  }, [threadId, s]);
}
