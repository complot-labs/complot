import { describe, expect, it } from 'vitest';
import type { Item, PlanStep } from '../../../shared/sessions';
import { countDone, sameProgress, taskProgress } from './tasks';

let seq = 0;
const base = (id: string, turnId: string | null) => ({ id, seq: seq++, turnId, at: 1000 + seq });

const user = (id: string, turnId: string): Item => ({
  ...base(id, turnId),
  kind: 'user',
  text: 'do it',
  attachments: [],
});
const text = (id: string, turnId: string): Item => ({
  ...base(id, turnId),
  kind: 'text',
  text: 'On it.',
  streaming: false,
});
const plan = (id: string, turnId: string, statuses: readonly PlanStep['status'][]): Item => ({
  ...base(id, turnId),
  kind: 'plan',
  steps: statuses.map((status, index) => ({ text: `Step ${index + 1}`, status })),
});
const turnEnd = (id: string, turnId: string): Item => ({
  ...base(id, turnId),
  kind: 'turnEnd',
  summary: {
    status: 'completed',
    durationMs: 4000,
    model: 'Demo Swift',
    filesChanged: 0,
    added: 0,
    removed: 0,
    error: null,
  },
});

describe('countDone', () => {
  it('counts only the steps that are done', () => {
    expect(countDone([])).toBe(0);
    expect(
      countDone([
        { text: 'a', status: 'done' },
        { text: 'b', status: 'active' },
        { text: 'c', status: 'pending' },
        { text: 'd', status: 'done' },
      ]),
    ).toBe(2);
  });
});

describe('taskProgress', () => {
  it('is the plan of the running turn, with how many steps are done', () => {
    const items = [user('u1', 't1'), plan('p1', 't1', ['done', 'active', 'pending'])];
    const progress = taskProgress(items, true);
    expect(progress).not.toBeNull();
    expect(progress?.done).toBe(1);
    expect(progress?.total).toBe(3);
    expect(progress?.steps.map((step) => step.status)).toEqual(['done', 'active', 'pending']);
  });

  it('is nothing while no turn runs', () => {
    const items = [user('u1', 't1'), plan('p1', 't1', ['done', 'active', 'pending'])];
    expect(taskProgress(items, false)).toBeNull();
  });

  it('is nothing once the turn has ended, whatever the session still says', () => {
    const items = [
      user('u1', 't1'),
      plan('p1', 't1', ['done', 'active', 'pending']),
      turnEnd('e1', 't1'),
    ];
    expect(taskProgress(items, true)).toBeNull();
  });

  it('leaves when every step is done', () => {
    const items = [user('u1', 't1'), plan('p1', 't1', ['done', 'done'])];
    expect(taskProgress(items, true)).toBeNull();
  });

  it('is nothing for a plan without steps', () => {
    expect(taskProgress([user('u1', 't1'), plan('p1', 't1', [])], true)).toBeNull();
  });

  it('reads the last plan of the turn: a plan is replaced whole', () => {
    const items = [
      user('u1', 't1'),
      plan('p1', 't1', ['active', 'pending']),
      text('a1', 't1'),
      plan('p2', 't1', ['done', 'active', 'pending', 'pending']),
      text('a2', 't1'),
    ];
    const progress = taskProgress(items, true);
    expect(progress?.done).toBe(1);
    expect(progress?.total).toBe(4);
  });

  it('never shows the plan of an earlier turn', () => {
    const items = [
      user('u1', 't1'),
      plan('p1', 't1', ['done', 'active']),
      turnEnd('e1', 't1'),
      user('u2', 't2'),
      text('a2', 't2'),
    ];
    expect(taskProgress(items, true)).toBeNull();
  });

  it('is nothing for an empty thread', () => {
    expect(taskProgress([], true)).toBeNull();
  });
});

describe('sameProgress', () => {
  const a = taskProgress([user('u1', 't1'), plan('p1', 't1', ['done', 'active'])], true);
  it('holds for two readings of the same plan', () => {
    const b = taskProgress([user('u1', 't1'), plan('p1', 't1', ['done', 'active'])], true);
    expect(sameProgress(a, b)).toBe(true);
    expect(sameProgress(null, null)).toBe(true);
  });
  it('fails when a step moved, or one side has no plan', () => {
    const moved = taskProgress(
      [user('u1', 't1'), plan('p1', 't1', ['done', 'done', 'active'])],
      true,
    );
    const other = taskProgress([user('u1', 't1'), plan('p1', 't1', ['active', 'done'])], true);
    expect(sameProgress(a, moved)).toBe(false);
    expect(sameProgress(a, other)).toBe(false);
    expect(sameProgress(a, null)).toBe(false);
  });
});
