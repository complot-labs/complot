import { describe, expect, it } from 'vitest';
import {
  addLiveEntries,
  escapeLayerCount,
  facts,
  liveEntries,
  liveVersion,
  peelEscapeLayer,
  pushEscapeLayer,
  setFact,
} from './runtime';

describe('the layers Escape peels', () => {
  it('undoes the newest first, and says when none is left', () => {
    const order: string[] = [];
    pushEscapeLayer(() => order.push('search'));
    pushEscapeLayer(() => order.push('recording'));
    expect(peelEscapeLayer()).toBe(true);
    expect(peelEscapeLayer()).toBe(true);
    // Nothing left: the dialog itself may close.
    expect(peelEscapeLayer()).toBe(false);
    expect(order).toEqual(['recording', 'search']);
  });

  it('forgets a layer whose owner took it back', () => {
    let undone = 0;
    const pop = pushEscapeLayer(() => undone++);
    pop();
    pop();
    expect(escapeLayerCount()).toBe(0);
    expect(peelEscapeLayer()).toBe(false);
    expect(undone).toBe(0);
  });
});

describe('live entries', () => {
  it('come from their sources as they stand, and a failing source costs only itself', () => {
    const before = liveVersion.get();
    const names = ['one'];
    const remove = addLiveEntries(() =>
      names.map((name) => ({
        key: `test/${name}`,
        kind: 'live' as const,
        page: 'models' as const,
        row: null,
        title: () => name,
      })),
    );
    const broken = addLiveEntries(() => {
      throw new Error('not ready');
    });
    expect(liveVersion.get()).toBeGreaterThan(before);
    expect(liveEntries().map((entry) => entry.key)).toContain('test/one');
    names.push('two');
    expect(liveEntries().filter((entry) => entry.key.startsWith('test/'))).toHaveLength(2);
    remove();
    broken();
    expect(liveEntries().some((entry) => entry.key.startsWith('test/'))).toBe(false);
  });
});

describe('facts', () => {
  it('are false until set, and keep the same object when nothing changes', () => {
    expect(facts.get().projects).toBeUndefined();
    setFact('projects', true);
    const snapshot = facts.get();
    setFact('projects', true);
    expect(facts.get()).toBe(snapshot);
    setFact('projects', false);
    expect(facts.get().projects).toBe(false);
  });
});
