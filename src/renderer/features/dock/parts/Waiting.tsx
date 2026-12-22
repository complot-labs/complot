import { useStrings } from '../../../lib/i18n';
import { useLoadingGate } from '../../../ui/Skeleton';
import { useCodeData } from '../../code/state';
import { useActiveThread } from '../../code/workbench';
import { WorkingIndicator } from '../../motif/indicator/WorkingIndicator';
import { dockStrings } from '../strings';

/**
 * The thread's folder is not there (its workspace is being prepared, or its
 * worktree was cleaned up and comes back with the next message): one quiet
 * line where the tab's content will be.
 */
export function PreparingWorkspace() {
  const s = useStrings(dockStrings);
  const threadId = useActiveThread()?.threadId;
  const workspaces = useCodeData().workspaces;
  const workspace = threadId === undefined ? undefined : workspaces.get(threadId);
  if (workspace?.state === 'ready' && workspace.step === null) {
    return <div className="dock-wait">{s.folderAtRest}</div>;
  }
  // It could not be made: the conversation says why and asks what to do, and nothing is on its way.
  if (workspace?.state === 'failed') return <div className="dock-wait" />;
  return (
    <div className="dock-wait" role="status">
      <WorkingIndicator size={14} />
      {s.preparing}
    </div>
  );
}

/** Something that usually arrives at once: nothing for 200 ms, then a quiet indicator. */
export function Loading({ label }: { readonly label: string }) {
  const phase = useLoadingGate(true);
  if (phase !== 'skeleton') return <div className="dock-wait" />;
  return (
    <div className="dock-wait" role="status">
      <WorkingIndicator size={14} />
      {label}
    </div>
  );
}
