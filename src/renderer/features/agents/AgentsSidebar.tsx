import { useStrings } from '../../lib/i18n';
import { EmptyState } from '../../ui/EmptyState';
import { GroupLabel } from '../../ui/GroupLabel';
import { agentsStrings } from './strings';

export function AgentsSidebar() {
  const s = useStrings(agentsStrings);
  return (
    <nav aria-label={s.agents} className="flex min-h-0 flex-1 flex-col p-8">
      <GroupLabel>{s.agents}</GroupLabel>
      <EmptyState size="sm" line={s.noAgents} />
    </nav>
  );
}
