import type { ReactNode } from 'react';
import type { Agent } from '../../../shared/agents';
import { useStrings } from '../../lib/i18n';
import { MenuItem, MenuSeparator } from '../../ui/Menu';
import { duplicateAgent, setPaused, updateAgent } from './actions';
import { openAgentDialog } from './dialogs';
import { agentsStrings } from './strings';

/**
 * What can be done to an agent as a whole, the same list on its row and in the header of its
 * conversation. The chief of staff is neither pinned nor copied: it has its own place.
 */
export function AgentMenuItems({
  agent,
  children,
}: {
  readonly agent: Agent;
  /** What only this place offers, after the pin: moving the row. */
  readonly children?: ReactNode;
}) {
  const s = useStrings(agentsStrings);
  return (
    <>
      <MenuItem icon="pencil" onSelect={() => openAgentDialog('rename', agent)}>
        {s.rename}
      </MenuItem>
      {!agent.primary && (
        <MenuItem
          icon={agent.pinned ? 'pin-off' : 'pin'}
          onSelect={() => void updateAgent(agent.id, { pinned: !agent.pinned })}
        >
          {agent.pinned ? s.unpin : s.pin}
        </MenuItem>
      )}
      {children}
      <MenuItem
        icon={agent.paused ? 'play' : 'pause'}
        onSelect={() => void setPaused(agent, !agent.paused)}
      >
        {agent.paused ? s.resume : s.pause}
      </MenuItem>
      {!agent.primary && (
        <MenuItem icon="copy" onSelect={() => void duplicateAgent(agent)}>
          {s.duplicate}
        </MenuItem>
      )}
      <MenuItem icon="upload" onSelect={() => openAgentDialog('export', agent)}>
        {s.exportAgent}
      </MenuItem>
      <MenuSeparator />
      <MenuItem icon="trash" tone="danger" onSelect={() => openAgentDialog('delete', agent)}>
        {s.deleteAgent}
      </MenuItem>
    </>
  );
}
