import { describe, expect, it } from 'vitest';
import type { Goal, GoalTask } from '../../../../shared/goals';
import type { Item } from '../../../../shared/sessions';
import { markOf, progressOf, waitsOf, withoutReadings } from './model';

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
