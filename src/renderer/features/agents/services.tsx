/**
 * Where the Agents section meets the app's services: what a turn stopped by a
 * plan limit offers, which agent is on screen (a notification about it stays
 * quiet), and how a clicked notification or a palette entry opens an agent.
 */
import { type ComponentProps, useEffect } from 'react';
import { useSetting } from '../../lib/settings';
import { useLimitActions } from '../limits';
import { registerOpener, setVisibleAgent, setVisibleRoom } from '../notify';
import { useWhileVisible } from '../shell';
import { Timeline } from '../thread';
import { useMediaActions } from '../thread/media/actions';
import { UsageIndicator } from '../usage';
import { chooseThread, selectAgent, useAgents } from './store';

/**
 * The timeline of an agent's conversation, with the choices of a turn that stopped on a plan limit.
 * Opened, in its room or beside its page, it stands at what was said last, as a group's room does.
 */
export function AgentTimeline(props: ComponentProps<typeof Timeline>) {
  const limitActions = useLimitActions(props.threadId, props.items);
  const media = useMediaActions(props.threadId);
  const showReasoning = useSetting('sessions.showReasoning');
  return (
    <Timeline opensAtEnd showReasoning={showReasoning} {...props} {...limitActions} {...media} />
  );
}

/** The plan's use, where Code has it: the tool of the agent on screen, or the most used one with none. */
export function AgentsFoot() {
  const { agents, selectedId } = useAgents();
  const agent =
    agents.find((entry) => entry.id === selectedId) ??
    agents.find((entry) => entry.primary) ??
    agents[0];
  return <UsageIndicator {...(agent === undefined ? {} : { providerId: agent.providerId })} />;
}

/** Says which agent's conversation is on screen while the section and the window show it. */
export function useAgentOnScreen(agentId: string): void {
  useWhileVisible('agents', () => {
    setVisibleAgent(agentId);
    return () => setVisibleAgent(null);
  }, [agentId]);
}

/** Says which room is on screen while the section and the window show it. */
export function useRoomOnScreen(roomId: string): void {
  useWhileVisible('agents', () => {
    setVisibleRoom(roomId);
    return () => setVisibleRoom(null);
  }, [roomId]);
}

/**
 * How a notification or a palette entry opens an agent, for as long as the section
 * is mounted. Registered from the section and not when this file loads: the
 * notifications feature and this one import each other.
 */
export function useAgentOpener(): void {
  useEffect(
    () =>
      registerOpener('agent', ({ agentId, threadId }) => {
        selectAgent(agentId);
        if (threadId !== null) chooseThread(agentId, threadId);
      }),
    [],
  );
}
