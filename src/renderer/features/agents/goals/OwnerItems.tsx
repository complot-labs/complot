/** Who can do a task: every agent but the chief, then the projects a thread of Code can work in. */
import { useEffect, useState } from 'react';
import type { OwnerChoice, TaskOwner } from '../../../../shared/goals';
import type { Project } from '../../../../shared/projects';
import { host } from '../../../lib/host';
import { useStrings } from '../../../lib/i18n';
import { Icon } from '../../../ui/Icon';
import { MenuItem, MenuSeparator } from '../../../ui/Menu';
import { AgentFace } from '../AgentFace';
import { useAgents } from '../store';
import { goalStrings } from './strings';

/** The projects under git, the last used first; read when a menu first needs them. */
export function useCodeProjects(): readonly Project[] {
  const [projects, setProjects] = useState<readonly Project[]>([]);
  useEffect(() => {
    let live = true;
    void host
      .call('projects.list')
      .then((list) => {
        if (!live) return;
        setProjects(
          list
            .filter((project) => project.exists && project.git.isRepository)
            .sort((a, b) => (b.lastOpenedAt ?? b.createdAt) - (a.lastOpenedAt ?? a.createdAt)),
        );
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  return projects;
}

export function OwnerItems({
  current,
  onPick,
}: {
  readonly current: TaskOwner | null;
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
