import { describe, expect, it } from 'vitest';
import type { Delegation } from '../../../../shared/agents';
import type { Goal, GoalTask } from '../../../../shared/goals';
import type { Item } from '../../../../shared/sessions';
import { markOf, progressOf, waitsOf, withoutReadings } from './model';
import { dayOf } from './today';

const task = (more: Partial<GoalTask>): GoalTask =>
  ({ number: 1, state: 'waiting', hold: null, skipped: false, ...more }) as GoalTask;
const goal = (tasks: readonly GoalTask[], more: Partial<Goal> = {}): Goal =>
  ({ tasks, asks: [], held: null, ...more }) as unknown as Goal;

describe('a plan at a glance', () => {
  it('counts what the chief checked and what was not needed, never what only came back', () => {
    const plan = goal([
      task({ state: 'done' }),
      task({ state: 'answered' }),
      task({ state: 'stopped', skipped: true }),
      task({ state: 'stopped' }),
    ]);
    expect(progressOf(plan)).toEqual({ done: 2, total: 4 });
  });

  it('tells apart what waits its turn, what is held, and what needs the person', () => {
    expect(markOf(task({ hold: { kind: 'after', tasks: [1] } }))).toBe('waiting');
    expect(markOf(task({ hold: { kind: 'limit', name: 'Scout', until: null } }))).toBe('held');
    expect(markOf(task({ state: 'working', hold: { kind: 'checks' } }))).toBe('working');
    const asks = task({
      state: 'working',
      hold: { kind: 'person', verb: 'answer', questionId: null, text: null },
    });
    expect(markOf(asks)).toBe('needsYou');
    expect(waitsOf(goal([asks, task({})], { asks: [{ projectId: 'p', name: 'p' }] }))).toBe(2);
  });
});

describe('the turns in which the chief only checked', () => {
  const user = (turnId: string, step: 'check' | 'end'): Item =>
    ({
      id: `u-${turnId}`,
      kind: 'user',
      turnId,
      origin: { kind: 'goal', goalId: 'g', step },
    }) as unknown as Item;
  const said = (turnId: string): Item =>
    ({ id: `t-${turnId}`, kind: 'text', turnId, text: 'Looks good' }) as unknown as Item;

  it('are not drawn; what they ask is, and the last word is', () => {
    const request = { id: 'r', kind: 'request', turnId: 'one' } as unknown as Item;
    const items = [user('one', 'check'), said('one'), request, user('two', 'end'), said('two')];
    expect(withoutReadings(items).map((item) => item.id)).toEqual(['r', 'u-two', 't-two']);
  });

  it('leaves a conversation with none exactly as it is', () => {
    const items = [user('two', 'end'), said('two')];
    expect(withoutReadings(items)).toBe(items);
  });
});

describe('turns woken by a task’s news', () => {
  const news = (turnId: string): Item =>
    ({
      id: `u-${turnId}`,
      kind: 'user',
      turnId,
      origin: {
        kind: 'agent',
        agentId: 'a',
        name: 'A',
        about: { kind: 'delegation', id: 'd', direction: 'answer' },
      },
    }) as unknown as Item;
  const look = (turnId: string, name = 'complot-agents.team_status'): Item =>
    ({
      id: `l-${turnId}`,
      kind: 'tool',
      turnId,
      tool: { name, status: 'done' },
    }) as unknown as Item;
  const end = (turnId: string): Item =>
    ({
      id: `e-${turnId}`,
      kind: 'turnEnd',
      turnId,
      summary: { status: 'completed' },
    }) as unknown as Item;

  it('leave no row when the chief only looked, and stay when it said or did something', () => {
    const quiet = [news('one'), look('one'), end('one')];
    expect(withoutReadings(quiet)).toEqual([]);
    const spoke = [
      ...quiet,
      { id: 't', kind: 'text', turnId: 'one', text: 'Done.' } as unknown as Item,
    ];
    expect(withoutReadings(spoke)).toBe(spoke);
    const acted = [news('two'), look('two', 'complot-agents.assign'), end('two')];
    expect(withoutReadings(acted)).toBe(acted);
    // The person's own question is answered in sight, looks and all.
    const asked = [{ id: 'p', kind: 'user', turnId: 'three' } as unknown as Item, look('three')];
    expect(withoutReadings(asked)).toBe(asked);
  });
});

describe('the day', () => {
  const single = (id: string, more: Partial<Delegation>): Delegation =>
    ({
      id,
      task: `Task ${id}`,
      toAgentId: 'a',
      toName: 'A',
      fromAgentId: 'v',
      state: 'done',
      endedAt: 10,
      createdAt: 1,
      parentId: null,
      ...more,
    }) as unknown as Delegation;

  it('counts a task once, with its follow-up, and a plan’s once it was checked', () => {
    const delegations = {
      a: single('a', {}),
      b: single('b', { parentId: 'a', endedAt: 20, createdAt: 2 }),
      c: single('c', { state: 'failed', endedAt: 30 }),
      d: single('d', { endedAt: 1 }),
      e: single('e', { plan: true, endedAt: 40 }),
    };
    const plan = goal([
      task({ number: 1, title: 'Checked', state: 'done', endedAt: 50 }),
      task({ number: 2, title: 'Not read', state: 'answered', endedAt: 60 }),
    ]);
    expect(dayOf(delegations, { g: plan }, 5).map((entry) => [entry.title, entry.state])).toEqual([
      ['Checked', 'done'],
      ['Task c', 'failed'],
      ['Task a', 'done'],
    ]);
  });
});
