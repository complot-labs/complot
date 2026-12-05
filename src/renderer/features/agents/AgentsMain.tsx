import { useStrings } from '../../lib/i18n';
import { EmptyState } from '../../ui/EmptyState';
import { agentsStrings } from './strings';

export function AgentsMain() {
  const s = useStrings(agentsStrings);
  return <EmptyState icon="bot" line={s.noAgents} />;
}
