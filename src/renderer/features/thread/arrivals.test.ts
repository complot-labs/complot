import { describe, expect, it } from 'vitest';
import type { Item } from '../../../shared/sessions';
import { createArrivals } from './arrivals';

const user = (id: string, seq: number): Item =>
  ({ id, seq, turnId: 't', at: 0, kind: 'user', text: id, attachments: [] }) as Item;

describe('what enters a conversation', () => {
  it('is a message sent into it, for a moment, and never what was there', () => {
    const arrivals = createArrivals([user('old', 4)], 200);
    arrivals.look([user('old', 4)], 0);
    expect(arrivals.entering('old')).toBe(false);
    arrivals.look([user('old', 4), user('new', 9)], 1000);
    expect(arrivals.entering('new')).toBe(true);
    arrivals.look([user('old', 4), user('new', 9)], 1100);
    expect(arrivals.entering('new')).toBe(true);
    arrivals.look([user('old', 4), user('new', 9)], 1300);
    expect(arrivals.entering('new')).toBe(false);
  });

  it('is not the message a new thread already shows, when the host’s own copy takes its place', () => {
    const arrivals = createArrivals([user('first', 0)], 200);
    arrivals.look([user('first', 0)], 0);
    arrivals.look([user('first', 17)], 300);
    expect(arrivals.entering('first')).toBe(false);
  });

  it('is the first message of a conversation that was empty, once', () => {
    const arrivals = createArrivals([], 200);
    arrivals.look([user('first', 0)], 0);
    expect(arrivals.entering('first')).toBe(true);
    arrivals.look([user('first', 0)], 500);
    arrivals.look([user('first', 17)], 600);
    expect(arrivals.entering('first')).toBe(false);
  });
});
