import { describe, expect, it } from 'vitest';
import type { Item } from '../../../shared/sessions';
import { applyItemOps, withMeasuredChanges } from './item-ops';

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

const turnEnd = (id: string, turnId: string, filesChanged: number): Item => ({
  id,
  seq: 9,
  turnId,
  at: 9,
  kind: 'turnEnd',
  summary: {
    status: 'completed',
    durationMs: 1200,
    model: 'Demo Swift',
    filesChanged,
    added: filesChanged,
    removed: 0,
    error: null,
  },
});

describe('what a turn changed, measured between its snapshots', () => {
  it('replaces the count the tool reported with what changed on disk', () => {
    const items = [user('u1', 1, 'Hello'), turnEnd('e1', 'turn-1', 0), turnEnd('e2', 'turn-2', 3)];
    const next = withMeasuredChanges(
      items,
      new Map([
        ['turn-1', { files: 2, added: 5, removed: 1 }],
        ['turn-2', { files: 0, added: 0, removed: 0 }],
      ]),
    );
    expect(next[0]).toBe(items[0]);
    expect(next[1]).toMatchObject({ summary: { filesChanged: 2, added: 5, removed: 1 } });
    // The tool said it edited three files; none is different after the turn.
    expect(next[2]).toMatchObject({ summary: { filesChanged: 0, added: 0, removed: 0 } });
    // The rest of the line stays as the tool reported it.
    expect(next[1]).toMatchObject({ summary: { model: 'Demo Swift', durationMs: 1200 } });
  });

  it('keeps the tool’s count where nothing was measured, and the list when nothing differs', () => {
    const items = [turnEnd('e1', 'turn-1', 2)];
    expect(withMeasuredChanges(items, new Map())).toBe(items);
    expect(
      withMeasuredChanges(items, new Map([['other', { files: 9, added: 9, removed: 9 }]])),
    ).toBe(items);
    expect(
      withMeasuredChanges(items, new Map([['turn-1', { files: 2, added: 2, removed: 0 }]])),
    ).toBe(items);
  });

  it('hands out the same item for the same measure, so its row does not draw again', () => {
    const items = [turnEnd('e1', 'turn-1', 0)];
    const first = withMeasuredChanges(
      items,
      new Map([['turn-1', { files: 1, added: 4, removed: 0 }]]),
    );
    const again = withMeasuredChanges(
      items,
      new Map([['turn-1', { files: 1, added: 4, removed: 0 }]]),
    );
    expect(again[0]).toBe(first[0]);
    const later = withMeasuredChanges(
      items,
      new Map([['turn-1', { files: 2, added: 6, removed: 0 }]]),
    );
    expect(later[0]).not.toBe(first[0]);
  });
});
