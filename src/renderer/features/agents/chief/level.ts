/**
 * Whether an agent's permission asks nothing: its tool's own mode that asks
 * nothing (every access control of the tool at its unrestricted option), or
 * the app's level set to ask nothing. The chief of staff then creates agents
 * without asking, whatever its "New agents" setting says.
 *
 * One adapter until the shared level lands: then `useLevel(agent) === 'free'`.
 */
import type { Agent } from '../../../../shared/agents';
import { useControls } from '../controls';
import { useAgents } from '../store';
import { liftsEverything } from './team-model';

export function useAsksNothing(agent: Agent): boolean {
  const { providers } = useAgents();
  const provider = providers.find((entry) => entry.id === agent.providerId) ?? null;
  const reading = useControls(provider?.state === 'ready' ? provider.id : null, agent.controls);
  return agent.browserMode === 'free' || liftsEverything(reading.controls ?? [], agent.controls);
}
