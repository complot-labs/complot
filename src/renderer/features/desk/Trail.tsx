import type { DeskTerminal } from '../../../shared/desk';
import { useStrings } from '../../lib/i18n';
import { RelativeTime } from '../../ui/RelativeTime';
import { StateMark } from '../../ui/StateMark';
import { WorkingIndicator } from '../motif/indicator/WorkingIndicator';
import { deskStrings } from './strings';

/** What a terminal does, at the end of its row: it works, it waits for the person, or since when it rests. */
export function Trail({ terminal }: { readonly terminal: DeskTerminal }) {
  const s = useStrings(deskStrings);
  if (terminal.state === 'working' || terminal.state === 'starting') {
    return <WorkingIndicator size={12} pattern="work" label={s.working} />;
  }
  if (terminal.state === 'needs') return <StateMark state="needs" label={s.needsYou} size={14} />;
  return <RelativeTime date={terminal.activeAt} />;
}
