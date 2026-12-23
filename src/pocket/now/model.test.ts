import { describe, expect, it } from 'vitest';
import type { AgentsState } from '../../renderer/features/agents/store';
import type { CodeData } from '../../renderer/features/code/state';
import type { DeskData } from '../../renderer/features/desk/state';
import type { AttentionItem } from '../../shared/agents';
import type { DeskTerminal } from '../../shared/desk';
import type { Item, Thread } from '../../shared/sessions';
import { nowLists, type Since, stepNow } from './model';

const thread = (id: string, change: Partial<Thread>): Thread =>
  ({
    id,
    scope: { kind: 'scratch' },
    state: 'idle',
    unread: false,
    archivedAt: null,
    lapsed: null,
    updatedAt: 0,
    ...change,
  }) as Thread;
const terminal = (id: string, change: Partial<DeskTerminal>): DeskTerminal =>
  ({ id, tool: 'claude', state: 'idle', unread: false, activeAt: 0, ...change }) as DeskTerminal;

const code = (...threads: Thread[]): CodeData => ({
  ready: true,
  projects: [],
  threads: new Map(threads.map((one) => [one.id, one])),
  workspaces: new Map(),
  providers: [],
  pullRequests: new Map(),
});
const desk = (...terminals: DeskTerminal[]): DeskData =>
  ({
    ready: true,
    terminals: new Map(terminals.map((one) => [one.id, one])),
  }) as unknown as DeskData;
const agents = (states: Readonly<Record<string, string>> = {}): AgentsState =>
  ({
    agents: Object.keys(states).map((id) => ({ id })),
    statuses: Object.fromEntries(
      Object.entries(states).map(([id, state]) => [id, { agentId: id, state }]),
    ),
    conversations: {},
  }) as unknown as AgentsState;
const keys = (entries: readonly { readonly key: string }[]): string[] =>
  entries.map((entry) => entry.key);

describe('the first screen', () => {
  it('has what waits, what works and what was not seen, each in one place', () => {
    const lists = nowLists(
      code(
        thread('asks', { state: 'waiting', updatedAt: 5 }),
        thread('left', { lapsed: { at: 1 } as Thread['lapsed'], updatedAt: 9 }),
        thread('works', { state: 'running', unread: true }),
        thread('done', { unread: true }),
        thread('seen', {}),
        thread('old', { unread: true, archivedAt: 1 }),
      ),
      desk(
        terminal('t-asks', { state: 'needs', activeAt: 3 }),
        terminal('t-works', { state: 'working' }),
        terminal('server', { state: 'working', tool: null }),
      ),
      agents({ otto: 'working', vera: 'idle' }),
      [],
      new Map(),
    );
    expect(keys(lists.needs)).toEqual(['thread left', 'terminal t-asks', 'thread asks']);
    expect(keys(lists.working).sort()).toEqual(['agent otto', 'terminal t-works', 'thread works']);
    expect(keys(lists.done)).toEqual(['thread done']);
  });

  it('keeps the place of what waits, however it changes meanwhile', () => {
    const since: Since = new Map();
    const first = thread('a', { state: 'waiting', updatedAt: 10 });
    const second = thread('b', { state: 'waiting', updatedAt: 20 });
    nowLists(code(first, second), desk(), agents(), [], since);
    const later = nowLists(code({ ...first, updatedAt: 30 }, second), desk(), agents(), [], since);
    expect(keys(later.needs)).toEqual(['thread a', 'thread b']);
    // Answered, and asking again: it waits since now.
    nowLists(code(thread('a', {}), second), desk(), agents(), [], since);
    const again = nowLists(
      code(thread('a', { state: 'waiting', updatedAt: 40 }), second),
      desk(),
      agents(),
      [],
      since,
    );
    expect(keys(again.needs)).toEqual(['thread b', 'thread a']);
  });

  it('has each thing an agent waits for, by the agents’ own list', () => {
    const item = (key: string, since: number): AttentionItem =>
      ({ key, agentId: 'nora', since }) as AttentionItem;
    const lists = nowLists(
      code(),
      desk(),
      agents({ nora: 'waiting' }),
      [item('question:1', 2), item('approval:2', 1), { ...item('x', 0), agentId: 'gone' }],
      new Map(),
    );
    expect(keys(lists.needs)).toEqual(['agent approval:2', 'agent question:1']);
  });
});

describe('the step under way', () => {
  const item = (change: object): Item => change as Item;
  it('is the call that runs, else what is being written, and nothing after the end', () => {
    const run = item({ kind: 'tool', tool: { status: 'running' } });
    const done = item({ kind: 'tool', tool: { status: 'done' } });
    const words = item({ kind: 'text' });
    expect(stepNow([words, run])).toBe(run);
    expect(stepNow([run, done])).toBe(run);
    expect(stepNow([done, words])).toBe(words);
    expect(stepNow([run, item({ kind: 'turnEnd' })])).toBeNull();
    expect(stepNow([])).toBeNull();
  });
});
