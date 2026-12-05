import { useStrings } from '../../../lib/i18n';
import { useLoadingGate } from '../../../ui/Skeleton';
import { WorkingIndicator } from '../../motif/indicator/WorkingIndicator';
import { dockStrings } from '../strings';

/**
 * The thread's folder is not there yet (its workspace is being prepared):
 * one quiet line where the tab's content will be.
 */
export function PreparingWorkspace() {
  const s = useStrings(dockStrings);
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
