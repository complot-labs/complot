import { describe, expect, it } from 'vitest';
import { CodexAgents } from './agents.ts';
import type { ThreadItem } from './protocol.ts';
import { toolsFromItem } from './tools.ts';

type Collab = Extract<ThreadItem, { type: 'collabAgentToolCall' }>;

const collab = (patch: Partial<Collab>): Collab => ({
  type: 'collabAgentToolCall',
  id: 'spawn-1',
  tool: 'spawnAgent',
  status: 'completed',
  prompt: 'Find the slow query',
  receiverThreadIds: ['thread-a'],
  agentsStates: { 'thread-a': { status: 'pendingInit', message: null } },
  ...patch,
});

function play(agents: CodexAgents, item: Collab, now: number) {
  const own = toolsFromItem(
    item,
    { startedAt: 1000, endedAt: item.status === 'inProgress' ? null : 1100 },
    null,
  );
  return agents.events(item, own, now);
}

describe('Codex sub-agents', () => {
  it('holds the start open while its agent works, and closes it with its last message', () => {
    const agents = new CodexAgents();
    const [spawned] = play(agents, collab({}), 1100);
    expect(spawned?.tool).toMatchObject({ category: 'agent', status: 'running', endedAt: null });

    const waited = play(
      agents,
      collab({
        id: 'wait-1',
        tool: 'wait',
        prompt: null,
        agentsStates: { 'thread-a': { status: 'running', message: null } },
      }),
      2000,
    );
    // Still at work: only the wait itself, which is not a sub-agent.
    expect(waited.map((event) => [event.id, event.tool.category])).toEqual([['wait-1', 'other']]);

    const done = play(
      agents,
      collab({
        id: 'wait-2',
        tool: 'wait',
        prompt: null,
        agentsStates: { 'thread-a': { status: 'completed', message: 'The index was missing.' } },
      }),
      3000,
    );
    const start = done.find((event) => event.id === 'spawn-1');
    expect(start?.tool).toMatchObject({ status: 'done', endedAt: 3000 });
    expect(start?.tool.detail).toMatchObject({ type: 'generic', output: 'The index was missing.' });
  });

  it('closes an agent that erred as failed, and leaves calls without states as they are', () => {
    const agents = new CodexAgents();
    play(agents, collab({}), 1100);
    const erred = play(
      agents,
      collab({
        id: 'close-1',
        tool: 'closeAgent',
        agentsStates: { 'thread-a': { status: 'errored', message: null } },
      }),
      2000,
    );
    expect(erred.find((event) => event.id === 'spawn-1')?.tool.status).toBe('failed');

    const bare: Collab = {
      type: 'collabAgentToolCall',
      id: 's',
      tool: 'spawnAgent',
      status: 'completed',
      prompt: null,
    };
    expect(play(new CodexAgents(), bare, 1100)[0]?.tool.status).toBe('done');
  });
});
