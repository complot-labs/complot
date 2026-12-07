import { describe, expect, it, vi } from 'vitest';
import type { Agent, AgentStatus } from '../../../shared/agents';

/** A host that answers at once, except the coding tools: their first look takes a moment. */
const fake = vi.hoisted(() => {
  const listeners = new Map<string, (payload: unknown) => void>();
  let tools: (value: unknown) => void = () => undefined;
  let answers: Record<string, unknown> = {};
  return {
    listeners,
    set answers(value: Record<string, unknown>) {
      answers = value;
    },
    toolsFound: (value: unknown) => tools(value),
    host: {
      status: 'connected',
      on: (event: string, listener: (payload: unknown) => void) => {
        listeners.set(event, listener);
        return () => undefined;
      },
      onStatus: () => () => undefined,
      call: (method: string) =>
        method === 'sessions.providers'
          ? new Promise((resolve) => {
              tools = resolve;
            })
          : Promise.resolve(answers[method]),
    },
  };
});
vi.mock('../../lib/host', () => ({ host: fake.host }));

import { agentsStore, wireAgents } from './store';

const agent = { id: 'a-1', name: 'Research' } as Agent;
const status = (available: boolean) =>
  ({
    agentId: agent.id,
    state: 'idle',
    abilities: [
      { id: 'browser', available, reason: available ? null : 'The tool is not available' },
    ],
  }) as unknown as AgentStatus;
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('agents store', () => {
  it('keeps a state the host announced while its first read was still out', async () => {
    fake.answers = {
      'agents.list': [agent],
      'agents.statuses': [status(false)],
      'agents.questions': [],
      'agents.conversations': [],
    };
    wireAgents();
    await tick();
    // The tools are found: the host says so, with the agent's new state, before the read ends.
    fake.listeners.get('agents.statusChanged')?.(status(true));
    fake.toolsFound([]);
    await tick();
    await tick();
    expect(agentsStore.get().phase).toBe('ready');
    expect(agentsStore.get().statuses[agent.id]?.abilities[0]?.available).toBe(true);
  });
});
