import type { PreviewChange } from '../../../../shared/preview';
import { reportError } from '../../../lib/errors';
import { host } from '../../../lib/host';
import { getSetting } from '../../../lib/settings';
import { onWindowVisibility } from '../../../lib/visibility';
import { frontTab } from '../../dock/actions';
import { keysOf } from '../../dock/keys';
import { getLayout, intentStore } from '../../dock/store';
import { activeThread } from '../workbench';
import { applyChange, mergeChanges, previewTabIn } from './show';
import { loadPreview, previewOf, setMarked } from './store';

const hidden = (): boolean => document.documentElement.dataset.window === 'hidden';

/**
 * Follows what the host says of previews and shows each in its thread's
 * panel. While the window is hidden nothing is shown: the latest word for
 * each thread waits and is shown when the window comes back. Also keeps the
 * preview of the thread on screen known (its footer and its tab read it), and
 * takes the quiet mark off once the person looked at the tab. Returns the undo.
 */
export function followPreview(): () => void {
  const waiting = new Map<string, PreviewChange>();
  const run = (change: PreviewChange): void => {
    void applyChange(change).catch((error: unknown) => reportError('error', error));
  };
  const offChange = host.on('preview.changed', (change) => {
    if (hidden()) {
      waiting.set(change.threadId, mergeChanges(waiting.get(change.threadId), change));
      return;
    }
    run(change);
  });
  const offVisible = onWindowVisibility((visibility) => {
    if (visibility === 'hidden' || waiting.size === 0) return;
    const all = [...waiting.values()];
    waiting.clear();
    for (const change of all) run(change);
  });

  let last: string | null = null;
  const onThread = (): void => {
    const context = activeThread.get();
    const id = context?.threadId ?? null;
    if (id === last) return;
    last = id;
    if (id !== null) void loadPreview(id);
  };
  const offThread = activeThread.subscribe(onThread);
  onThread();

  // A look at the marked tab takes its mark off: the person brought it to the front.
  const offIntent = intentStore.subscribe(() => {
    queueMicrotask(() => {
      const context = activeThread.get();
      if (context === null || previewOf(context.threadId)?.marked !== true) return;
      if (!getSetting(keysOf(context).open)) return;
      const layout = getLayout(context.threadId);
      const tab = layout === undefined ? null : previewTabIn(layout);
      if (tab !== null && frontTab(context)?.id === tab.id) setMarked(context.threadId, false);
    });
  });

  return () => {
    offChange();
    offVisible();
    offThread();
    offIntent();
    waiting.clear();
  };
}
