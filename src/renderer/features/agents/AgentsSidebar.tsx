import { useStrings } from '../../lib/i18n';
import { agentsStrings } from './strings';

export function AgentsSidebar() {
  const s = useStrings(agentsStrings);
  return (
    <nav aria-label={s.agents} className="flex min-h-0 flex-1 flex-col gap-4 p-8">
      <h2 className="px-8 text-meta text-ink-3">{s.agents}</h2>
    </nav>
  );
}
