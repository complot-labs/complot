import { describe, expect, it } from 'vitest';
import { LoadKeys } from './load-keys';

describe('LoadKeys', () => {
  it('leaves the keyboard alone for a load nobody asked for (the preview opening)', () => {
    const keys = new LoadKeys();
    keys.started(false);
    expect(keys.committed()).toBe(false);
    keys.stopped();
  });

  it('leaves it alone on every such load: a reload at the end of a turn, a new address', () => {
    const keys = new LoadKeys();
    for (let load = 0; load < 3; load += 1) {
      keys.started(false);
      expect(keys.committed()).toBe(false);
      keys.stopped();
    }
  });

  it('gives it to a load the person asked for, as it commits', () => {
    const keys = new LoadKeys();
    keys.started(false);
    expect(keys.asked(true)).toBe(false);
    expect(keys.committed()).toBe(true);
  });

  it('keeps a word that came before the load was heard to start', () => {
    const keys = new LoadKeys();
    expect(keys.asked(true)).toBe(false);
    keys.started(false);
    expect(keys.committed()).toBe(true);
  });

  it('gives it at once when the word comes after the commit', () => {
    const keys = new LoadKeys();
    keys.started(false);
    expect(keys.committed()).toBe(false);
    expect(keys.asked(true)).toBe(true);
  });

  it('does nothing for a word when nothing loads (a back with nowhere to go)', () => {
    const keys = new LoadKeys();
    keys.started(false);
    keys.committed();
    keys.stopped();
    expect(keys.asked(false)).toBe(false);
    keys.started(false);
    expect(keys.committed()).toBe(false);
  });

  it('spends the word with its load: the next load nobody asked for leaves it alone', () => {
    const keys = new LoadKeys();
    keys.started(false);
    keys.asked(true);
    keys.stopped();
    keys.started(false);
    expect(keys.committed()).toBe(false);
  });

  it('gives it once per load', () => {
    const keys = new LoadKeys();
    keys.started(false);
    keys.asked(true);
    expect(keys.committed()).toBe(true);
    expect(keys.committed()).toBe(false);
  });

  it('keeps it in a page that held it as its load began (a link pressed in it)', () => {
    const keys = new LoadKeys();
    keys.started(true);
    expect(keys.committed()).toBe(true);
  });

  it('gives it when the page is placed if it came while the page was off screen', () => {
    const keys = new LoadKeys();
    expect(keys.placed()).toBe(false);
    keys.waitForPlace();
    expect(keys.placed()).toBe(true);
    expect(keys.placed()).toBe(false);
  });

  it('forgets a wait for the screen when another load starts', () => {
    const keys = new LoadKeys();
    keys.waitForPlace();
    keys.started(false);
    expect(keys.placed()).toBe(false);
  });
});
