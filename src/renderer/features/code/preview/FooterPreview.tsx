import { useStrings } from '../../../lib/i18n';
import { useSetting } from '../../../lib/settings';
import { useLayout } from '../../dock/store';
import { useActiveThread } from '../workbench';
import { previewTabIn, revealPreview } from './show';
import { type ThreadPreview, usePreviewOf } from './store';
import { previewStrings } from './strings';

export interface FooterPreviewProps {
  /** The turn the footer closes. */
  readonly turnId: string | null;
  /** Only the newest turn's footer offers it. */
  readonly latest: boolean;
}

/**
 * A quiet "Preview" in the newest turn's footer of a Code thread with web
 * work: it shows the preview again, also once the person closed it (it does
 * not come back by itself after that). Not drawn while the preview is the tab
 * in front of an open panel, nor in a thread without one.
 */
export function FooterPreview({ turnId, latest }: FooterPreviewProps) {
  const context = useActiveThread();
  const threadId = context?.threadId ?? null;
  const preview = usePreviewOf(threadId);
  if (!latest || threadId === null || turnId === null || preview?.target == null) return null;
  // The footer belongs to this thread's turns: a footer of another conversation never offers it.
  if (!preview.turns.includes(turnId)) return null;
  return <Offer threadId={threadId} preview={preview} />;
}

function Offer({
  threadId,
  preview,
}: {
  readonly threadId: string;
  readonly preview: ThreadPreview;
}) {
  const s = useStrings(previewStrings);
  const layout = useLayout(threadId);
  const panelOpen = useSetting('workspace.panelOpen');
  const tab = layout === undefined ? null : previewTabIn(layout);
  const front = layout?.activeId ?? layout?.tabs[0]?.id ?? null;
  if (!preview.closed && panelOpen && tab !== null && front === tab.id) return null;
  return (
    <span className="th-footer-part">
      <i aria-hidden="true">·</i>
      <button type="button" onClick={() => void revealPreview(threadId)}>
        {s.preview}
      </button>
    </span>
  );
}
