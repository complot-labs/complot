/** Who can do a task: every agent but the chief, then the projects a thread of Code can work in. */
import type { OwnerChoice } from '../../../../shared/goals';
import { useStrings } from '../../../lib/i18n';
import { Icon } from '../../../ui/Icon';
import { MenuItem, MenuSeparator } from '../../../ui/Menu';
import { AgentFace } from '../AgentFace';
import { useAgents } from '../store';
import { useCodeProjects } from './store';
import { goalStrings } from './strings';

export function OwnerItems({
  current,
  onPick,
}: {
  readonly current: OwnerChoice | null;
  readonly onPick: (to: OwnerChoice) => void;
}) {
  const s = useStrings(goalStrings);
  const { agents } = useAgents();
  const projects = useCodeProjects();
  const others = agents.filter((agent) => !agent.primary);
  return (
    <>
      {others.map((agent) => (
        <MenuItem
          key={agent.id}
          leading={<AgentFace agent={agent} size={16} still hint={false} />}
          current={current?.kind === 'agent' && current.agentId === agent.id}
          onSelect={() => onPick({ kind: 'agent', agentId: agent.id })}
        >
          {agent.name}
        </MenuItem>
      ))}
      {others.length > 0 && projects.length > 0 && <MenuSeparator />}
      {projects.slice(0, 8).map((project) => (
        <MenuItem
          key={project.id}
          leading={<Icon name="git-branch" size={16} />}
          current={current?.kind === 'code' && current.projectId === project.id}
          onSelect={() => onPick({ kind: 'code', projectId: project.id })}
        >
          {s.inCode(project.name)}
        </MenuItem>
      ))}
    </>
  );
}
