/**
 * A briefing that could not be written: why, in words, and the one thing to do about it.
 * The mark of the briefing is the team's (`chief/Notices.tsx`); this is its failed line.
 */
import { useState } from 'react';
import type { Briefing } from '../../../../shared/agents';
import { host } from '../../../lib/host';
import { useStrings } from '../../../lib/i18n';
import { Button } from '../../../ui/Button';
import { fail } from '../actions';
import { useTeam } from '../team';
import { briefingReason } from './briefing-reason';
import { readingStrings } from './strings';

export function BriefingRetry({
  briefing,
  failed,
}: {
  readonly briefing: Briefing;
  /** "The briefing could not be written", as the team's strings say it. */
  readonly failed: string;
}) {
  const r = useStrings(readingStrings);
  const team = useTeam();
  const [busy, setBusy] = useState(false);
  const reason = briefingReason(briefing.error, r);
  // Only the newest briefing offers to try again: a later one was written since.
  const newest = Object.values(team.briefings).every(
    (other) => other.id === briefing.id || other.createdAt <= briefing.createdAt,
  );
  const retry = (): void => {
    setBusy(true);
    host
      .call('agents.briefNow')
      .catch(fail)
      .finally(() => setBusy(false));
  };
  return (
    <span className="ab-brief-failed" data-failed="">
      <span className="ch-deleg-problem" data-tone="bad">
        {reason === null ? failed : `${failed} · ${reason}`}
      </span>
      {newest && (
        <Button size={24} icon="rotate-ccw" loading={busy} disabled={busy} onClick={retry}>
          {r.retry}
        </Button>
      )}
    </span>
  );
}
