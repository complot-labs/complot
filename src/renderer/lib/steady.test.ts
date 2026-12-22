import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { holdAll, newKept, sameList } from './steady';

const drawnTwice = (first: Record<string, unknown>, second: Record<string, unknown>) => {
  const kept = newKept();
  return [holdAll('', first, kept), holdAll('', second, kept)] as const;
};

describe('steady props', () => {
  it('are the same object while what is drawn is the same, handlers and small objects included', () => {
    const list = ['a'];
    const props = () => ({
      list,
      state: 'idle',
      onSend: () => undefined,
      place: { project: { name: 'storefront' }, branch: null, onOpenFolder: () => undefined },
    });
    const [before, after] = drawnTwice(props(), props());
    expect(after).toBe(before);
  });

  it('call the latest handler through the first identity', () => {
    const old = vi.fn();
    const latest = vi.fn(() => 'sent');
    const [before] = drawnTwice({ onSend: old }, { onSend: latest });
    expect((before.onSend as (text: string) => unknown)('hello')).toBe('sent');
    expect(latest).toHaveBeenCalledWith('hello');
    expect(old).not.toHaveBeenCalled();
  });

  it('change with a value, however deep, and keep what did not', () => {
    const files = { root: 'a' };
    const [before, after] = drawnTwice(
      { files, place: { branch: { name: 'main', changes: 0 } } },
      { files, place: { branch: { name: 'main', changes: 3 } } },
    );
    expect(after).not.toBe(before);
    expect(after.place).toEqual({ branch: { name: 'main', changes: 3 } });
    expect(after.files).toBe(before.files);
  });

  it('change when a handler comes or goes, and with a function that gives an answer', () => {
    const [with_, without] = drawnTwice({ onStop: () => undefined }, {});
    expect(without).not.toBe(with_);
    const [one, other] = drawnTwice({ files: () => [] }, { files: () => [] });
    expect(other).not.toBe(one);
  });

  it('hand a ref on as it is: what is written to it reaches its owner', () => {
    const handle: { current: unknown } = { current: null };
    const [before, after] = drawnTwice({ handle }, { handle });
    expect(before.handle).toBe(handle);
    expect(after).toBe(before);
  });

  it('never look inside an element, a list or an instance', () => {
    const [one, other] = drawnTwice({ row: createElement('i') }, { row: createElement('i') });
    expect(other).not.toBe(one);
    const map = new Map();
    const [a, b] = drawnTwice({ map, list: [1] }, { map, list: [1] });
    expect(b.map).toBe(map);
    expect(b).not.toBe(a);
  });
});

describe('the same list', () => {
  it('holds the same entries in the same order', () => {
    expect(sameList(['a', 'b'], ['a', 'b'])).toBe(true);
    expect(sameList(['a', 'b'], ['b', 'a'])).toBe(false);
    expect(sameList(['a'], ['a', 'b'])).toBe(false);
    expect(sameList([], [])).toBe(true);
  });
});
