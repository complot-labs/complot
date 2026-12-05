import { useStrings } from '../../lib/i18n';
import { agentsStrings } from './strings';

export function AgentsMain() {
  const s = useStrings(agentsStrings);
  return (
    <div className="flex flex-1 items-center justify-center p-24">
      <p className="text-ui text-ink-3">{s.noAgents}</p>
    </div>
  );
}
