import { AgentFace } from '../../renderer/features/agents/AgentFace';
import { activityWords } from '../../renderer/features/agents/activity';
import { lastActivity, rosterGroups } from '../../renderer/features/agents/model';
import { useAgents } from '../../renderer/features/agents/store';
import { agentsStrings } from '../../renderer/features/agents/strings';
import { useStrings } from '../../renderer/lib/i18n';
import type { AgentStatus } from '../../shared/agents';
import { useAttention } from '../data';
import { open } from '../nav';
import { Entry, type SignState } from '../parts/bits';
import { pocketStrings } from '../strings';

function signOf(status: AgentStatus | undefined, waits: boolean): SignState {
  if (waits || status?.state === 'waiting') return 'needs';
  if (status?.state === 'working') return 'working';
  return status?.state === 'doneUnread' ? 'unread' : null;
}

export function Agents() {
  const s = useStrings(pocketStrings);
  const a = useStrings(agentsStrings);
  const state = useAgents();
  const waiting = new Set(useAttention().map((item) => item.agentId));
  const { pinned, rest } = rosterGroups(state.agents, '');
  const all = [...pinned, ...rest];
  if (state.phase === 'ready' && all.length === 0) return <p className="pk-none">{s.noAgents}</p>;
  return (
    <div className="pk-list">
      {all.map((agent) => {
        const status = state.statuses[agent.id];
        const sign = signOf(status, waiting.has(agent.id));
        return (
          <Entry
            key={agent.id}
            lead={<AgentFace agent={agent} status={status} size={32} hint={false} />}
            name={agent.name}
            second={
              sign === 'needs'
                ? s.needsYou
                : sign === 'working' && status !== undefined
                  ? activityWords(status, a)
                  : agent.role
            }
            at={lastActivity(agent, state.conversations[agent.id])}
            state={sign}
            onOpen={() => open({ at: 'agent', id: agent.id })}
          />
        );
      })}
    </div>
  );
}
