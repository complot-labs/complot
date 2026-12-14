/** The level an agent works at, as the app decides its asks (`shared/levels.ts`). */
import type { Agent } from '../../../shared/agents';
import type { PolicyMode } from '../../../shared/browser';
import { levelOf } from '../../../shared/levels';
import { useControls } from './controls';
import { useAgents } from './store';

/** `free` under its tool's own mode that asks nothing, else its own level. */
export function useLevel(agent: Agent): PolicyMode {
  const { providers } = useAgents();
  const provider = providers.find((entry) => entry.id === agent.providerId) ?? null;
  const reading = useControls(provider?.state === 'ready' ? provider.id : null, agent.controls);
  return levelOf(reading.controls ?? [], agent.controls, agent.browserMode);
}
