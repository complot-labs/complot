import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Shot, Thumbs } from './thumbs';

const SETTLE = 500;
const GAP = 2500;

function setup(kept = 12) {
  const captured: string[] = [];
  const got: { thumbId: string; tabId: string; shot: Shot }[] = [];
  let next = 0;
  const thumbs = new Thumbs({
    settleMs: SETTLE,
    gapMs: GAP,
    kept,
    now: () => Date.now(),
    capture: async (tabId, width, height) => {
      captured.push(tabId);
      next += 1;
      return { data: `${tabId}#${next}`, width, height, scale: 1 };
    },
  });
  const sink = (thumbId: string, tabId: string, shot: Shot): void => {
    got.push({ thumbId, tabId, shot });
  };
  return { thumbs, captured, got, sink };
}

/** Lets the timers due in `ms` run, and the captures they start finish. */
async function pass(ms: number): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
}

describe('page thumbnails', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('captures a page once a card shows it, and not before', async () => {
    const { thumbs, captured, got, sink } = setup();
    thumbs.changed('a');
    await pass(10_000);
    expect(captured).toEqual([]);
    thumbs.watch('card1', 'a', 320, 200, sink);
    await pass(0);
    expect(captured).toEqual(['a']);
    expect(got.map((entry) => entry.shot.data)).toEqual(['a#1']);
  });

  it('takes a page again only after it changed, and at a low rate', async () => {
    const { thumbs, captured, sink } = setup();
    thumbs.watch('card1', 'a', 320, 200, sink);
    await pass(0);
    // Nothing changes: nothing is captured, however long the card stays.
    await pass(60_000);
    expect(captured).toEqual(['a']);
    // A burst of changes (an agent acting) is one capture after the page settles.
    thumbs.changed('a');
    thumbs.changed('a');
    thumbs.changed('a');
    await pass(SETTLE);
    expect(captured).toEqual(['a', 'a']);
    // Changes keep coming: never more than one capture per gap.
    const start = Date.now();
    const times: number[] = [];
    for (let step = 0; step < 40; step++) {
      thumbs.changed('a');
      const before = captured.length;
      await pass(250);
      if (captured.length > before) times.push(Date.now() - start);
    }
    for (let index = 1; index < times.length; index++) {
      expect((times[index] ?? 0) - (times[index - 1] ?? 0)).toBeGreaterThanOrEqual(GAP);
    }
    expect(times.length).toBeLessThanOrEqual(Math.ceil((40 * 250) / GAP) + 1);
  });

  it('captures nothing while no card is on screen, and catches up when one is', async () => {
    const { thumbs, captured, got, sink } = setup();
    thumbs.watch('card1', 'a', 320, 200, sink);
    await pass(0);
    // The card leaves the screen (the tab is hidden, the window is hidden).
    thumbs.unwatch('card1');
    thumbs.changed('a');
    thumbs.changed('a');
    await pass(60_000);
    expect(captured).toEqual(['a']);
    // Back on screen: the last picture at once, then one new one for what changed.
    thumbs.watch('card2', 'a', 320, 200, sink);
    expect(got.at(-1)).toMatchObject({ thumbId: 'card2', shot: { data: 'a#1' } });
    await pass(SETTLE);
    expect(captured).toEqual(['a', 'a']);
    expect(got.at(-1)).toMatchObject({ thumbId: 'card2', shot: { data: 'a#2' } });
  });

  it('drops a change that arrives while a card leaves before the capture runs', async () => {
    const { thumbs, captured, sink } = setup();
    thumbs.watch('card1', 'a', 320, 200, sink);
    await pass(0);
    await pass(GAP);
    thumbs.changed('a');
    expect(thumbs.pending('a')).toBe(true);
    thumbs.unwatch('card1');
    expect(thumbs.pending('a')).toBe(false);
    await pass(10_000);
    expect(captured).toEqual(['a']);
  });

  it('a card that comes back with nothing changed costs no capture', async () => {
    const { thumbs, captured, got, sink } = setup();
    thumbs.watch('card1', 'a', 320, 200, sink);
    await pass(0);
    thumbs.unwatch('card1');
    thumbs.watch('card1', 'a', 320, 200, sink);
    await pass(10_000);
    expect(captured).toEqual(['a']);
    expect(got).toHaveLength(2);
  });

  it('takes a page again when a card needs a much larger picture', async () => {
    const { thumbs, captured, sink } = setup();
    thumbs.watch('card1', 'a', 200, 125, sink);
    await pass(0);
    thumbs.watch('card1', 'a', 640, 400, sink);
    // Still no sooner than the gap after the last capture.
    await pass(SETTLE);
    expect(captured).toEqual(['a']);
    await pass(GAP);
    expect(captured).toEqual(['a', 'a']);
  });

  it('takes a page again when its card grows a little, not when it shrinks', async () => {
    const { thumbs, captured, sink } = setup();
    thumbs.watch('card1', 'a', 600, 375, sink);
    await pass(0);
    thumbs.watch('card1', 'a', 560, 350, sink);
    await pass(10_000);
    expect(captured).toEqual(['a']);
    thumbs.watch('card1', 'a', 640, 400, sink);
    await pass(10_000);
    expect(captured).toEqual(['a', 'a']);
  });

  it('keeps the last picture of a handful of pages, never one a card shows', async () => {
    const { thumbs, sink } = setup(3);
    for (const tab of ['a', 'b', 'c', 'd', 'e']) {
      thumbs.watch(`card-${tab}`, tab, 320, 200, sink);
      await pass(0);
      thumbs.unwatch(`card-${tab}`);
    }
    expect(thumbs.keptCount).toBe(3);
    thumbs.watch('card-x', 'x', 320, 200, sink);
    thumbs.watch('card-y', 'y', 320, 200, sink);
    thumbs.watch('card-z', 'z', 320, 200, sink);
    thumbs.watch('card-w', 'w', 320, 200, sink);
    await pass(0);
    // Four cards on screen: all four keep theirs, the idle ones give way.
    expect(thumbs.keptCount).toBe(4);
  });

  it('forgets a closed page and stops everything a closed port watched', async () => {
    const { thumbs, captured, sink } = setup();
    thumbs.watch('card1', 'a', 320, 200, sink);
    thumbs.watch('card2', 'b', 320, 200, sink);
    await pass(0);
    thumbs.closed('a');
    expect(thumbs.keptCount).toBe(1);
    thumbs.unwatchAll(sink);
    thumbs.changed('b');
    await pass(10_000);
    expect(captured).toEqual(['a', 'b']);
  });

  it('a page with nothing to show (asleep, gone) leaves the card as it was', async () => {
    const got: string[] = [];
    const thumbs = new Thumbs({ capture: async () => null, settleMs: SETTLE, gapMs: GAP });
    thumbs.watch('card1', 'a', 320, 200, (_id, _tab, shot) => got.push(shot.data));
    await pass(0);
    thumbs.changed('a');
    await pass(GAP);
    expect(got).toEqual([]);
    expect(thumbs.keptCount).toBe(0);
  });
});
