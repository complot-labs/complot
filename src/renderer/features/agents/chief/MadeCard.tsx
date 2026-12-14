/**
 * An agent the chief of staff created, in its conversation: the face, the
 * name and the role, Open, and Remove. Removing is the person's: an agent
 * that did no work goes at once; once it has worked, Remove asks first.
 */
import type { ReactNode } from 'react';
import type { Agent } from '../../../../shared/agents';
import type { Item } from '../../../../shared/sessions';
import { host } from '../../../lib/host';
import { useStrings } from '../../../lib/i18n';
import { Button } from '../../../ui/Button';
import { AgentFace } from '../AgentFace';
import { fail } from '../actions';
import { openAgentDialog } from '../dialogs';
import { type AgentsState, agentOf, selectAgent, useAgents } from '../store';
import { useTeam } from '../team';
import { chiefStrings } from './strings';

type NoticeItem = Extract<Item, { kind: 'notice' }>;

/** The agent has done work: a task handed to it, or a conversation with something in it. */
export function hasWorked(
  agent: Agent,
  state: Pick<AgentsState, 'conversations'>,
  delegations: Readonly<Record<string, { readonly toAgentId: string }>>,
): boolean {
  if (Object.values(delegations).some((entry) => entry.toAgentId === agent.id)) return true;
  return (state.conversations[agent.id] ?? []).some((entry) => entry.thread.preview !== null);
}

export function MadeCard({
  item,
  fallback,
}: {
  readonly item: NoticeItem;
  readonly fallback: ReactNode;
}) {
  const s = useStrings(chiefStrings);
  const state = useAgents();
  const { delegations } = useTeam();
  const id = item.notice.subject?.id ?? '';
  const agent = agentOf(state, id);
  if (state.phase !== 'ready') return <>{fallback}</>;
  if (agent === null) {
    // Gone since: the card says so, with nothing left to press.
    return (
      <div className="ch-card ch-made" data-made={id} data-state="removed">
        <div className="ch-card-head">
          <span className="ch-card-kind">{s.madeKind}</span>
          <span className="ch-card-state">{s.madeRemoved}</span>
        </div>
        <div className="ch-card-body">
          <span className="ch-card-line">{item.notice.text}</span>
        </div>
      </div>
    );
  }
  const remove = (): void => {
    if (hasWorked(agent, state, delegations)) {
      openAgentDialog('delete', agent);
      return;
    }
    void host
      .call('agents.remove', { id: agent.id, workspace: 'keep', clearBrowser: false })
      .catch(fail);
  };
  return (
    <div className="ch-card ch-made" data-made={agent.id}>
      <div className="ch-card-head">
        <span className="ch-card-kind">{s.madeKind}</span>
      </div>
      <div className="ch-made-who">
        <AgentFace agent={agent} size={32} still hint={false} />
        <div className="ch-card-body">
          <span className="ch-card-name">{agent.name}</span>
          {agent.role.trim() !== '' && <span className="ch-card-line">{agent.role}</span>}
        </div>
      </div>
      <div className="ch-card-actions">
        <Button
          size={28}
          iconEnd="arrow-up-right"
          data-action="open-made"
          onClick={() => selectAgent(agent.id)}
        >
          {s.madeOpen}
        </Button>
        <Button size={28} data-action="remove-made" onClick={remove}>
          {s.madeRemove}
        </Button>
      </div>
    </div>
  );
}
