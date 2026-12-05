import { describe, expect, it } from 'vitest';
import type { Item } from '../../../shared/sessions';
import { applyItemOps } from './item-ops';

const text = (id: string, seq: number, value: string): Item => ({
  id,
  seq,
  turnId: 'turn-1',
  at: seq,
  kind: 'text',
  text: value,
  streaming: true,
});

const user = (id: string, seq: number, value: string): Item => ({
  id,
  seq,
  turnId: 'turn-1',
  at: seq,
  kind: 'user',
  text: value,
  attachments: [],
});

describe('item changes applied to a loaded list', () => {
  it('returns the same list when nothing changed', () => {
    const items = [user('u1', 1, 'Hello')];
    expect(applyItemOps(items, [])).toBe(items);
  });

  it('adds new items and grows a streaming one, in one new list', () => {
    const items = [user('u1', 1, 'Hello')];
    const next = applyItemOps(items, [
      { op: 'add', item: text('t1', 2, 'Hi') },
      { op: 'append', id: 't1', text: ' there' },
      { op: 'append', id: 't1', text: '!' },
    ]);
    expect(next).not.toBe(items);
    expect(items).toHaveLength(1);
    expect(next.map((item) => item.id)).toEqual(['u1', 't1']);
    expect(next[1]).toMatchObject({ kind: 'text', text: 'Hi there!' });
    // What did not change keeps its identity, so its row does not draw again.
    expect(next[0]).toBe(items[0]);
  });

  it('replaces an item in place', () => {
    const items = [user('u1', 1, 'Hello'), text('t1', 2, 'Hi')];
    const done: Item = {
      id: 't1',
      seq: 2,
      turnId: 'turn-1',
      at: 2,
      kind: 'text',
      text: 'Hi there',
      streaming: false,
    };
    const next = applyItemOps(items, [{ op: 'replace', item: done }]);
    expect(next).toEqual([items[0], done]);
  });

  it('ignores text for an item it does not hold and never grows a message of the person', () => {
    const items = [user('u1', 5, 'Hello')];
    const next = applyItemOps(items, [
      { op: 'append', id: 'unknown', text: 'lost' },
      { op: 'append', id: 'u1', text: ' again' },
    ]);
    expect(next).toEqual(items);
  });

  it('leaves out a replacement of an item older than what is loaded', () => {
    const items = [user('u9', 9, 'Latest page')];
    const next = applyItemOps(items, [
      { op: 'replace', item: text('t3', 3, 'An older page') },
      { op: 'replace', item: text('t10', 10, 'A newer one') },
    ]);
    expect(next.map((item) => item.id)).toEqual(['u9', 't10']);
  });
});
