import { describe, expect, it } from 'vitest';
import type { Item, ItemOp } from '../../../shared/sessions';
import { createLiveTexts, type LiveTextStore, withLiveTexts } from '../thread/live';
import { applyItemOps, mergeItemOps, withMeasuredChanges } from './item-ops';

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

describe('item changes where text that only grows stays out of the list', () => {
  /** What the thread would show: the list with every kept text put in. */
  const shown = (items: readonly Item[], live: LiveTextStore): readonly Item[] =>
    withLiveTexts(items, live);

  it('keeps the list itself while an answer grows, and the text beside it', () => {
    const items = [user('u1', 1, 'Hello'), text('t1', 2, 'Hi')];
    const live = createLiveTexts();
    let told = 0;
    live.subscribe('t1', () => told++);
    const next = mergeItemOps(items, [{ op: 'append', id: 't1', text: ' there' }], live);
    expect(next).toBe(items);
    expect(live.read('t1')).toBe('Hi there');
    expect(told).toBe(1);
    const again = mergeItemOps(next, [{ op: 'append', id: 't1', text: '!' }], live);
    expect(again).toBe(items);
    expect(live.read('t1')).toBe('Hi there!');
    expect(told).toBe(2);
  });

  it('changes the list when an item gets its first words: they give it a row', () => {
    const items = [user('u1', 1, 'Hello'), text('t1', 2, '')];
    const live = createLiveTexts();
    const blank = mergeItemOps(items, [{ op: 'append', id: 't1', text: '\n' }], live);
    expect(blank).toBe(items);
    const next = mergeItemOps(blank, [{ op: 'append', id: 't1', text: 'Sure' }], live);
    expect(next).not.toBe(items);
    expect(next[1]).toMatchObject({ kind: 'text', text: '\nSure' });
    expect(next[0]).toBe(items[0]);
    expect(live.read('t1')).toBeUndefined();
  });

  it('gives a list that changes every text in full, and keeps nothing beside it', () => {
    const items = [user('u1', 1, 'Hello'), text('t1', 2, 'One')];
    const live = createLiveTexts();
    const growing = mergeItemOps(items, [{ op: 'append', id: 't1', text: ' two' }], live);
    const next = mergeItemOps(
      growing,
      [
        { op: 'append', id: 't1', text: ' three' },
        { op: 'add', item: user('u2', 3, 'More') },
      ],
      live,
    );
    expect(next.map((item) => item.id)).toEqual(['u1', 't1', 'u2']);
    expect(next[1]).toMatchObject({ text: 'One two three' });
    expect(live.ids()).toEqual([]);
    // What comes after grows from the full text.
    mergeItemOps(next, [{ op: 'append', id: 't1', text: ' four' }], live);
    expect(live.read('t1')).toBe('One two three four');
  });

  it('takes a replaced item as it comes: its own text, nothing kept from before', () => {
    const items = [text('t1', 2, 'Draft')];
    const live = createLiveTexts();
    mergeItemOps(items, [{ op: 'append', id: 't1', text: ' of it' }], live);
    const done: Item = {
      ...(items[0] as Item),
      text: 'Draft of it, done',
      streaming: false,
    } as Item;
    const next = mergeItemOps(items, [{ op: 'replace', item: done }], live);
    expect(next).toEqual([done]);
    expect(live.read('t1')).toBeUndefined();
  });

  it('shows what applying every change to the list would show, whatever the order', () => {
    const start = [user('u1', 1, 'Hello')];
    const batches: ItemOp[][] = [
      [{ op: 'add', item: text('t1', 2, '') }],
      [{ op: 'append', id: 't1', text: 'A' }],
      [
        { op: 'append', id: 't1', text: 'B' },
        { op: 'append', id: 'unknown', text: 'lost' },
        { op: 'append', id: 'u1', text: ' never' },
      ],
      [
        { op: 'add', item: text('t2', 3, 'x') },
        { op: 'append', id: 't2', text: 'y' },
        { op: 'append', id: 't1', text: 'C' },
      ],
      [{ op: 'append', id: 't2', text: 'z' }],
      [{ op: 'replace', item: { ...text('t1', 2, 'ABC!'), streaming: false } as Item }],
      [{ op: 'append', id: 't2', text: '!' }],
    ];
    const live = createLiveTexts();
    let plain: readonly Item[] = start;
    let kept: readonly Item[] = start;
    for (const ops of batches) {
      plain = applyItemOps(plain, ops);
      kept = mergeItemOps(kept, ops, live);
      expect(shown(kept, live)).toEqual(plain);
    }
    expect(plain[1]).toMatchObject({ text: 'ABC!' });
    expect(plain[2]).toMatchObject({ text: 'xyz!' });
  });

  it('finds an item being written without walking a long list', () => {
    const items: Item[] = Array.from({ length: 400 }, (_, index) => user(`u${index}`, index, 'Hi'));
    items.push(text('t1', 400, 'Start'));
    const live = createLiveTexts();
    const next = mergeItemOps(items, [{ op: 'append', id: 't1', text: ' on' }], live);
    expect(next).toBe(items);
    expect(live.read('t1')).toBe('Start on');
    // An item far from the end is still found.
    const far = mergeItemOps(items, [{ op: 'replace', item: user('u3', 3, 'Edited') }], live);
    expect(far[3]).toMatchObject({ text: 'Edited' });
    expect(far[400]).toMatchObject({ text: 'Start on' });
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
