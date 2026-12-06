/**
 * "Continuing at 3:45 pm · Cancel": the scheduled state of a thread that
 * continues when its tool's limit resets. The thread screen mounts it above
 * the composer:
 *
 *   <ContinuingLine threadId={threadId} />
 *
 * Nothing is drawn while nothing is scheduled.
 */
import './limits.css';
import { CONTINUE_GRACE_MS } from '../../../shared/limits';
import { useLanguage, useStrings } from '../../lib/i18n';
import { Button, Icon } from '../../ui';
import { clockText } from '../settings/data/usage-model';
import { useContinuation } from './store';
import { limitStrings } from './strings';
import { cancelContinuation } from './useLimitActions';

export function ContinuingLine({ threadId }: { readonly threadId: string }) {
  const s = useStrings(limitStrings);
  const language = useLanguage();
  const continuation = useContinuation(threadId);
  if (continuation === null) return null;
  return (
    <p className="limits-continuing" role="status">
      <Icon name="alarm-clock" size={14} />
      {/* The reset, as the notice writes it: the minute of grace is not a second time to read. */}
      <span data-numeric="">
        {s.continuing(clockText(continuation.at - CONTINUE_GRACE_MS, Date.now(), language))}
      </span>
      <Button size={24} variant="quiet" onClick={() => void cancelContinuation(threadId)}>
        {s.cancel}
      </Button>
    </p>
  );
}
