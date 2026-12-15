import { useMemo } from 'react';
import { isPlainFile, mediaUrl, nameOf } from '../../../../shared/media';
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
  'mediaSrc' | 'onOpenMedia' | 'onRevealMedia' | 'onSaveMedia' | 'onCopyMediaFile'
>;

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * `showFile` shows a file inside the app (Code's side panel) and answers
 * false when nothing there can; a table in plain text goes there first, every
 * other file opens in its own app.
 */
export function useMediaActions(
  threadId: string | null,
  showFile?: (path: string) => boolean,
): MediaActions {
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
        if (isPlainFile(path) && showFile?.(path) === true) return;
        host.call('media.open', { threadId, path }).catch(failed(s.openFailed));
      },
      onRevealMedia: (path) => {
        host.call('media.reveal', { threadId, path }).catch(failed(s.revealFailed));
      },
      onCopyMediaFile: (path) => host.call('media.copyFile', { threadId, path }),
      onSaveMedia: (path, name) => {
        host
          .call(
            'media.saveCopy',
            name === undefined ? { threadId, path } : { threadId, path, name },
          )
          .then((saved) => {
            if (saved !== null) toast({ text: s.saved(nameOf(saved.path)), tone: 'ok' });
          })
          .catch(failed(s.saveFailed));
      },
    };
  }, [threadId, s, showFile]);
}
