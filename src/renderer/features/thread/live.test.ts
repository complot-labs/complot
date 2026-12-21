import { describe, expect, it } from 'vitest';
import type { Item } from '../../../shared/sessions';
import { createLiveTexts, withLiveTexts } from './live';

const text = (id: string, value: string): Item => ({
  id,
  seq: 1,
  turnId: 'turn-1',
  at: 1,
  kind: 'text',
  text: value,
  streaming: true,
});

const user = (id: string, value: string): Item => ({
  id,
  seq: 1,
  turnId: 'turn-1',
  at: 1,
  kind: 'user',
  text: value,
  attachments: [],
});

describe('the text of the items being written', () => {
  it('tells only who listens to the item that changed', () => {
    const live = createLiveTexts();
    const told: string[] = [];
    live.subscribe('a', () => told.push('a'));
    const stop = live.subscribe('b', () => told.push('b'));
    live.set('a', 'One');
    live.set('b', 'Two');
    stop();
    live.set('b', 'Two more');
    expect(told).toEqual(['a', 'b']);
    expect(live.read('a')).toBe('One');
    expect(live.read('b')).toBe('Two more');
  });

  it('says nothing when the text is the one it has', () => {
    const live = createLiveTexts();
    let told = 0;
    live.subscribe('a', () => told++);
    live.set('a', 'One');
    live.set('a', 'One');
    live.drop('missing');
    expect(told).toBe(1);
  });

  it('tells when a text goes back to the list, one item or all of them', () => {
    const live = createLiveTexts();
    const told: string[] = [];
    live.subscribe('a', () => told.push('a'));
    live.subscribe('b', () => told.push('b'));
    live.set('a', 'One');
    live.set('b', 'Two');
    told.length = 0;
    live.drop('a');
    expect(live.read('a')).toBeUndefined();
    expect(told).toEqual(['a']);
    live.clear();
    expect(live.ids()).toEqual([]);
    expect(told).toEqual(['a', 'b']);
  });
});

describe('a list with the texts kept beside it', () => {
  it('is the list itself when nothing is kept, or nothing differs', () => {
    const items = [user('u', 'Hello'), text('a', 'One')];
    const live = createLiveTexts();
    expect(withLiveTexts(items, live)).toBe(items);
    live.set('a', 'One');
    expect(withLiveTexts(items, live)).toBe(items);
    live.set('gone', 'Text of an item the list does not hold');
    expect(withLiveTexts(items, live)).toBe(items);
  });

  it('puts each kept text in its item and leaves the others as they are', () => {
    const items = [user('u', 'Hello'), text('a', 'One'), text('b', 'Two')];
    const live = createLiveTexts();
    live.set('b', 'Two and more');
    // A message of the person is never grown, whatever is kept under its id.
    live.set('u', 'Not this');
    const next = withLiveTexts(items, live);
    expect(next).not.toBe(items);
    expect(next[0]).toBe(items[0]);
    expect(next[1]).toBe(items[1]);
    expect(next[2]).toMatchObject({ id: 'b', text: 'Two and more', streaming: true });
    expect(items[2]).toMatchObject({ text: 'Two' });
  });
});

describe('a reader of every text at once', () => {
  it('hears every change and can tell a new one by its count', () => {
    const live = createLiveTexts();
    let heard = 0;
    const stop = live.subscribeAll(() => heard++);
    const first = live.version();
    live.set('a', 'One');
    live.set('b', 'Two');
    live.set('b', 'Two');
    expect(heard).toBe(2);
    expect(live.version()).toBeGreaterThan(first);
    stop();
    live.drop('a');
    expect(heard).toBe(2);
  });

  it('keeps a list that moved past what is kept', () => {
    const items = [text('a', 'One and more')];
    const live = createLiveTexts();
    live.set('a', 'One');
    expect(withLiveTexts(items, live)).toBe(items);
  });
});
