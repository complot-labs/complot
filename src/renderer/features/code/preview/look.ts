import type { DockTab } from '../../../../shared/dock';
import { useStrings } from '../../../lib/i18n';
import type { TabLook } from '../../dock/kinds';
import type { ThreadContext } from '../workbench';
import { usePreviewOf } from './store';
import { previewStrings } from './strings';
import { readPreviewTab, showsStart } from './tab-state';

/**
 * How the preview's page tab reads in the strip: the page's own name once it
 * has one, "Preview" while it offers its one press, and a quiet mark while
 * something new waits in it unseen. Any other page tab is left as it is.
 */
export function usePreviewLook(tab: DockTab, context: ThreadContext, look: TabLook): TabLook {
  const s = useStrings(previewStrings);
  const preview = usePreviewOf(context.threadId);
  if (!readPreviewTab(tab.state).preview) return look;
  const named = showsStart(tab.state) ? { ...look, title: s.preview, tip: s.preview } : look;
  return preview?.marked === true && look.mark == null
    ? { ...named, mark: 'new', tip: s.newPreview }
    : named;
}
