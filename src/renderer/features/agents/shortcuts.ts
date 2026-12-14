import type { ShortcutDefinition } from '../../lib/shortcuts';
import { toggleSchedule } from './schedule/store';
import { scheduleStrings } from './schedule/strings';
import { agentsStore, openCreate, selectAgent } from './store';
import { agentsStrings } from './strings';

/** Moves the selection through the agents in the person's order, around the ends. */
export function stepAgent(by: 1 | -1): void {
  const { agents, selectedId } = agentsStore.get();
  if (agents.length === 0) return;
  const at = agents.findIndex((agent) => agent.id === selectedId);
  const next = agents[(at + by + agents.length) % agents.length];
  if (next !== undefined) selectAgent(next.id);
}

export const agentsShortcuts = {
  'agents.new': {
    binding: 'Ctrl+N',
    scope: 'agents',
    label: (language) => agentsStrings[language].newAgent,
    run: () => openCreate(),
  },
  'agents.schedule': {
    binding: 'Ctrl+Shift+S',
    scope: 'agents',
    label: (language) => scheduleStrings[language].schedule,
    run: () => toggleSchedule(),
  },
  'agents.next': {
    binding: 'Alt+ArrowDown',
    scope: 'agents',
    label: (language) => agentsStrings[language].cmdNextAgent,
    run: () => stepAgent(1),
  },
  'agents.previous': {
    binding: 'Alt+ArrowUp',
    scope: 'agents',
    label: (language) => agentsStrings[language].cmdPreviousAgent,
    run: () => stepAgent(-1),
  },
} satisfies Record<string, ShortcutDefinition>;
