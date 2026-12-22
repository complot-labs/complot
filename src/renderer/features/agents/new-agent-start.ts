/**
 * What an agent the person makes starts with (Settings › Agents › New agents): the tool, that
 * tool's own controls, and how much it does without asking. The form of a new agent starts from
 * it and the page writes it, so both read it here.
 */
import type { Agent } from '../../../shared/agents';
import type { ProviderStatus, SessionControl } from '../../../shared/sessions';

type Values = Readonly<Record<string, string>>;

/**
 * The tool: the one chosen for new agents, else the one of the last agent made, else the first
 * that is ready. A chosen tool that is not ready now gives its place, and takes it back later.
 */
export function startTool(
  tools: readonly ProviderStatus[],
  agents: readonly Pick<Agent, 'providerId' | 'createdAt'>[],
  chosen: string,
): ProviderStatus | null {
  const ready = tools.filter((tool) => tool.state === 'ready');
  const newest = [...agents].sort((a, b) => b.createdAt - a.createdAt)[0];
  return (
    ready.find((tool) => tool.id === chosen) ??
    ready.find((tool) => tool.id === newest?.providerId) ??
    ready[0] ??
    tools[0] ??
    null
  );
}

/**
 * The kept values that may start an agent. A mode that asks nothing never does, wherever it was
 * written: it is given to one agent, by hand. Nor does a mode the tool no longer has. The model
 * and its effort pass as they are: the tool itself answers for a value it does not know.
 */
export function startValues(kept: Values | undefined, controls: readonly SessionControl[]): Values {
  if (kept === undefined) return {};
  return Object.fromEntries(
    Object.entries(kept).filter(([id, value]) => {
      const control = controls.find((entry) => entry.id === id);
      if (control === undefined) return false;
      if (control.role !== 'access') return true;
      const option = control.options.find((entry) => entry.id === value);
      return option !== undefined && option.risk !== 'unrestricted' && option.unavailable === null;
    }),
  );
}
