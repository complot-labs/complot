import { describe, expect, it } from 'vitest';
import type { Item, ToolCall } from '../../../shared/sessions';
import {
  liveTurnOf,
  subagentById,
  subagentsOf,
  subagentWork,
  turnSubagents,
} from './subagent-model';

let seq = 0;
const base = (id: string, turnId: string | null) => ({ id, seq: seq++, turnId, at: 1000 + seq });

const user = (id: string, turnId: string): Item => ({
  ...base(id, turnId),
  kind: 'user',
  text: 'agents',
  attachments: [],
});
const tool = (id: string, turnId: string, call: Partial<ToolCall> = {}): Item => ({
  ...base(id, turnId),
  kind: 'tool',
  tool: {
    name: 'Read',
    category: 'read',
    title: 'src/routes.ts',
    status: 'done',
    detail: { type: 'read', path: 'src/routes.ts' },
    startedAt: 1000,
    endedAt: 1400,
    parentItemId: null,
    ...call,
  },
});
const agent = (id: string, turnId: string, call: Partial<ToolCall> = {}): Item =>
  tool(id, turnId, {
    name: 'Agent',
    category: 'agent',
    title: 'Map the routes',
    status: 'running',
    endedAt: null,
    detail: {
      type: 'generic',
      input: JSON.stringify({
        description: 'Map the routes',
        subagent_type: 'Explore',
        prompt: 'List every route.',
      }),
      output: null,
    },
    ...call,
  });
const end = (id: string, turnId: string, status: 'completed' | 'interrupted' = 'completed') =>
  ({
    ...base(id, turnId),
    kind: 'turnEnd',
    summary: {
      status,
      durationMs: 4000,
      model: null,
      filesChanged: 0,
      added: 0,
      removed: 0,
      error: null,
    },
  }) as Item;

describe('sub-agents', () => {
  it('counts the ones at work in the turn under way, and says what each is doing', () => {
    const items: Item[] = [
      user('u1', 't1'),
      agent('a1', 't1'),
      agent('a2', 't1', { title: 'Check the tests' }),
      tool('a1-1', 't1', { parentItemId: 'a1', name: 'Grep', category: 'search', title: 'router' }),
      tool('a1-2', 't1', { parentItemId: 'a1', status: 'running', endedAt: null }),
      agent('a3', 't1', {
        title: 'Read the changelog',
        status: 'done',
        endedAt: 9000,
        detail: { type: 'generic', input: '{"description":"x"}', output: '  Nothing changed. ' },
      }),
    ];
    const { list, working } = turnSubagents(items, true);
    expect(working).toBe(2);
    expect(list.map((one) => [one.id, one.state])).toEqual([
      ['a1', 'running'],
      ['a2', 'running'],
      ['a3', 'done'],
    ]);
    const first = list[0];
    expect(first?.name).toBe('Map the routes');
    expect(first?.kind).toBe('Explore');
    expect(first?.prompt).toBe('List every route.');
    expect(first?.now).toBe('Read src/routes.ts');
    expect(list[1]?.now).toBeNull();
    expect(list[2]?.result).toBe('Nothing changed.');
    expect(list[2]?.now).toBeNull();
  });

  it('shows nothing when the thread is idle or the last turn ended', () => {
    const items: Item[] = [user('u1', 't1'), agent('a1', 't1'), end('e1', 't1')];
    expect(turnSubagents(items, false).working).toBe(0);
    expect(turnSubagents(items, true).working).toBe(0);
    expect(liveTurnOf(items, true)).toBeNull();
    // A call still open when its turn ended was cut short with it.
    expect(subagentById(items, 'a1')?.state).toBe('stopped');
  });

  it('keeps earlier turns out of the count but reachable by id', () => {
    const items: Item[] = [
      user('u1', 't1'),
      agent('a1', 't1', { status: 'failed', endedAt: 2000 }),
      end('e1', 't1'),
      user('u2', 't2'),
      agent('b1', 't2'),
    ];
    expect(turnSubagents(items, true).list.map((one) => one.id)).toEqual(['b1']);
    expect(subagentById(items, 'a1')?.state).toBe('failed');
    expect(subagentsOf(items)).toHaveLength(2);
  });

  it('reads a prompt sent as plain words, and none that only repeats the title', () => {
    const plain = agent('c1', 't1', {
      name: 'spawnAgent',
      title: 'Find the slow query',
      detail: { type: 'generic', input: 'Find the slow query and say why.', output: null },
    });
    const same = agent('c2', 't1', {
      title: 'Find it',
      detail: { type: 'generic', input: 'Find it', output: null },
    });
    const [first, second] = subagentsOf([user('u1', 't1'), plain, same]);
    expect(first?.prompt).toBe('Find the slow query and say why.');
    expect(first?.kind).toBeNull();
    expect(second?.prompt).toBeNull();
  });

  it("draws a sub-agent's own calls, with theirs under them", () => {
    const items: Item[] = [
      user('u1', 't1'),
      agent('a1', 't1'),
      tool('x', 't1'),
      tool('a1-1', 't1', { parentItemId: 'a1' }),
      tool('a1-1-1', 't1', { parentItemId: 'a1-1' }),
      tool('a1-2', 't1', { parentItemId: 'a1' }),
    ];
    const nodes = subagentWork(items, 'a1');
    expect(nodes.map((node) => node.item.id)).toEqual(['a1-1', 'a1-2']);
    expect(nodes[0]?.children.map((node) => node.item.id)).toEqual(['a1-1-1']);
    // A sub-agent started by a sub-agent is drawn among its steps, not counted on its own.
    const nested = [...items, agent('a1-3', 't1', { parentItemId: 'a1' })];
    expect(turnSubagents(nested, true).list.map((one) => one.id)).toEqual(['a1']);
  });
});
