/** One more task for a plan, from the person: what, and who. */
import { useState } from 'react';
import type { Goal, OwnerChoice } from '../../../../shared/goals';
import { useStrings } from '../../../lib/i18n';
import { ChevronControl } from '../../../ui/ChevronControl';
import { Icon } from '../../../ui/Icon';
import { Menu } from '../../../ui/Menu';
import { AgentFace } from '../AgentFace';
import { agentOf, useAgents } from '../store';
import { OwnerItems } from './OwnerItems';
import { useCodeProjects } from './store';
import { goalStrings } from './strings';
import { WordField } from './WordField';

export function AddTask({
  goal,
  onAdd,
  onCancel,
}: {
  readonly goal: Goal;
  readonly onAdd: (text: string, to: OwnerChoice) => Promise<unknown>;
  readonly onCancel: () => void;
}) {
  const s = useStrings(goalStrings);
  const state = useAgents();
  const projects = useCodeProjects();
  const first = goal.tasks.at(-1)?.owner ?? null;
  const [to, setTo] = useState<OwnerChoice>(
    first === null
      ? { kind: 'agent', agentId: '' }
      : first.kind === 'agent'
        ? { kind: 'agent', agentId: first.agentId }
        : { kind: 'code', projectId: first.projectId },
  );
  const agent = to.kind === 'agent' ? agentOf(state, to.agentId) : null;
  const project =
    to.kind === 'code' ? projects.find((entry) => entry.id === to.projectId) : undefined;
  return (
    <WordField
      label={s.addTask}
      placeholder={s.addPlaceholder}
      action={s.add}
      onCancel={onCancel}
      onSend={(text) => onAdd(text, to)}
    >
      <Menu
        trigger={
          <ChevronControl
            aria-label={s.owner}
            data-control="owner"
            mark={
              agent !== null ? (
                <AgentFace agent={agent} size={16} still hint={false} />
              ) : (
                <Icon name="git-branch" size={16} />
              )
            }
            label={agent?.name ?? project?.name ?? s.owner}
          />
        }
      >
        <OwnerItems current={to} onPick={setTo} />
      </Menu>
    </WordField>
  );
}
