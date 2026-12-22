/** In Code: who started a thread, when an agent did. One press goes back to its plan. */
import { useEffect } from 'react';
import { useStrings } from '../../../lib/i18n';
import { Tooltip } from '../../../ui/Tooltip';
import { registerHeaderItem, type ThreadContext } from '../../code/workbench';
import { openThing } from '../../notify/seams';
import { AgentFace } from '../AgentFace';
import { agentOf, useAgents, wireAgents } from '../store';
import { openAt } from '../team';
import { goalsStore, useStarted, wireGoals } from './store';
import { goalStrings } from './strings';

function StartedBy({ context }: { readonly context: ThreadContext }) {
  const s = useStrings(goalStrings);
  useEffect(() => {
    wireAgents();
    wireGoals();
  }, []);
  const work = useStarted(context.threadId);
  const state = useAgents();
  const agent = work === null ? null : agentOf(state, work.agentId);
  if (work === null || agent === null) return null;
  const words = s.startedBy(agent.name);
  return (
    <Tooltip label={words} side="bottom">
      <button
        type="button"
        className="gl-started"
        aria-label={words}
        data-started-by={agent.id}
        onClick={() => {
          // The section first, then the place in it.
          openThing({ kind: 'agent', agentId: agent.id, threadId: null });
          const goal = work.goalId === null ? null : (goalsStore.get().goals[work.goalId] ?? null);
          openAt(agent.id, goal?.threadId ?? null, goal?.itemId ?? null);
        }}
      >
        <AgentFace agent={agent} size={20} still hint={false} />
        <span className="gl-started-name">{agent.name}</span>
      </button>
    </Tooltip>
  );
}

registerHeaderItem({ id: 'started-by', order: 5, Component: StartedBy });
