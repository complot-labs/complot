import { describe, expect, it, vi } from 'vitest';
import type { Item, MessageOrigin } from '../../../shared/sessions';

vi.mock('./actions', () => ({ greetAgent: vi.fn(), sendToAgent: vi.fn() }));
vi.mock('./team', () => ({ teamStore: { get: () => ({ delegations: {} }) } }));
vi.mock('../../lib/host', () => ({ host: { call: vi.fn() } }));

const { againOf } = await import('./again');

const user = (origin: MessageOrigin | null, text = 'Send the reminders'): Item =>
  ({ id: 'u', seq: 1, turnId: 't1', at: 0, kind: 'user', text, attachments: [], origin }) as Item;
const end = (status: string): Item =>
  ({
    id: 'e',
    seq: 9,
    turnId: 't1',
    at: 1,
    kind: 'turnEnd',
    summary: { status },
  }) as unknown as Item;
const task = (id: string, direction = 'task'): MessageOrigin =>
  ({
    kind: 'agent',
    agentId: 'a',
    name: 'Vera',
    about: { kind: 'delegation', id, direction },
  }) as MessageOrigin;
const never = (): boolean => false;

describe('trying a turn again', () => {
  it('sends the person’s message as it was', () => {
    expect(againOf([user(null), end('failed')], never)).toEqual({
      kind: 'say',
      turnId: 't1',
      text: 'Send the reminders',
      attachments: [],
    });
  });

  it('gives a task of the chief’s to the same agent again, but never one of a plan', () => {
    expect(againOf([user(task('d1')), end('failed')], never)).toEqual({
      kind: 'task',
      turnId: 't1',
      id: 'd1',
    });
    expect(againOf([user(task('d1')), end('failed')], (id) => id === 'd1')).toBeNull();
    expect(againOf([user(task('d1', 'answer')), end('failed')], never)).toBeNull();
  });

  it('runs a routine again and asks for a hello again', () => {
    const routine = { kind: 'routine', routineId: 'r1', name: 'Mail' } as MessageOrigin;
    expect(againOf([user(routine), end('failed')], never)).toMatchObject({
      kind: 'routine',
      routineId: 'r1',
    });
    expect(againOf([user({ kind: 'greeting' }), end('failed')], never)).toEqual({
      kind: 'greeting',
      turnId: 't1',
    });
  });

  it('offers nothing after a turn that went well, or once something else was said', () => {
    expect(againOf([user(task('d1')), end('completed')], never)).toBeNull();
    expect(againOf([user(task('d1')), end('failed'), user(null, 'Wait')], never)).toBeNull();
    expect(againOf([], never)).toBeNull();
  });
});
