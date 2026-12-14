import { describe, expect, it } from 'vitest';
import {
  heightToKeep,
  layoutRows,
  mountedRows,
  nextPinned,
  PIN_SLACK,
  rowAt,
  tailRange,
  visibleRange,
} from './pinning';
import { REVEAL, RevealBuffer, snapToWord, TICK_MS, wordOpacity } from './reveal';

/** Plays a stream: `arrivals` are [time, characters added]; ticks run every `frame` ms. */
function play(
  arrivals: readonly (readonly [number, number])[],
  endAt: number,
  frame = 16,
): { at: number; shown: number; total: number }[] {
  const buffer = new RevealBuffer();
  const trace: { at: number; shown: number; total: number }[] = [];
  let total = 0;
  let next = 0;
  let ended = false;
  for (let now = 0; now <= endAt + 1000; now += frame) {
    while (next < arrivals.length && (arrivals[next] as readonly [number, number])[0] <= now) {
      total += (arrivals[next] as readonly [number, number])[1];
      buffer.push(total, (arrivals[next] as readonly [number, number])[0]);
      next++;
    }
    if (!ended && now >= endAt) {
      buffer.end(endAt);
      ended = true;
    }
    trace.push({ at: now, shown: buffer.tick(now), total });
  }
  return trace;
}

/** For each character, how long it waited between arriving and being shown. */
function lags(
  arrivals: readonly (readonly [number, number])[],
  trace: readonly { at: number; shown: number }[],
): number[] {
  const out: number[] = [];
  let total = 0;
  for (const [at, count] of arrivals) {
    for (let index = total + 1; index <= total + count; index++) {
      const shownAt = trace.find((entry) => entry.shown >= index)?.at ?? Number.POSITIVE_INFINITY;
      out.push(shownAt - at);
    }
    total += count;
  }
  return out;
}

describe('RevealBuffer', () => {
  it('keeps the lag of a steady stream under the limit', () => {
    // 300 characters a second, in batches thirty times a second.
    const arrivals = Array.from({ length: 90 }, (_, index) => [index * 33, 10] as const);
    const trace = play(arrivals, 90 * 33);
    const worst = Math.max(...lags(arrivals, trace));
    expect(worst).toBeLessThanOrEqual(REVEAL.maxLagMs + 16);
  });

  it('spreads a burst over several frames instead of dumping it', () => {
    const arrivals = [[0, 400]] as const;
    const trace = play(arrivals, 2000);
    const steps = trace.map((entry, index) => entry.shown - (trace[index - 1]?.shown ?? 0));
    expect(Math.max(...steps)).toBeLessThan(120);
    expect(steps.filter((step) => step > 0).length).toBeGreaterThanOrEqual(8);
    expect(Math.max(...lags(arrivals, trace))).toBeLessThanOrEqual(REVEAL.maxLagMs + 16);
  });

  it('never takes text back and never shows more than arrived', () => {
    const arrivals = [
      [0, 3],
      [40, 120],
      [45, 1],
      [300, 60],
      [900, 500],
    ] as const;
    const trace = play(arrivals, 1200);
    for (let index = 1; index < trace.length; index++) {
      const entry = trace[index] as { shown: number; total: number };
      expect(entry.shown).toBeGreaterThanOrEqual((trace[index - 1] as { shown: number }).shown);
      expect(entry.shown).toBeLessThanOrEqual(entry.total);
    }
  });

  it('flushes what is left within the limit once the stream ends', () => {
    const arrivals = [[0, 2000]] as const;
    const trace = play(arrivals, 20);
    const done = trace.find((entry) => entry.shown === 2000);
    expect(done).toBeDefined();
    expect((done as { at: number }).at).toBeLessThanOrEqual(20 + REVEAL.flushMs + 16);
  });

  it('catches up at once after frames stopped (the window was hidden)', () => {
    const buffer = new RevealBuffer();
    buffer.push(100, 0);
    buffer.tick(0);
    buffer.push(900, 500);
    // No frames for three seconds.
    expect(buffer.tick(3000)).toBe(900);
    expect(buffer.pending).toBe(false);
  });

  it('shows text that was already there at once, and follows a text that was replaced', () => {
    const buffer = new RevealBuffer();
    buffer.push(500, 0);
    buffer.showAll();
    expect(buffer.shown).toBe(500);
    buffer.push(200, 10);
    expect(buffer.shown).toBe(200);
  });

  it('rests when there is nothing to show', () => {
    const buffer = new RevealBuffer();
    buffer.push(10, 0);
    for (let now = 0; now < 400; now += 16) buffer.tick(now);
    expect(buffer.pending).toBe(false);
  });

  it('keeps its limits at sixteen ticks a second, the pace the thread drives it at', () => {
    expect(1000 / TICK_MS).toBeLessThanOrEqual(20);
    // On the window's pace the text shares pictures with the indicator (250 ms) and the shimmer (125 ms).
    expect(250 % TICK_MS).toBe(0);
    expect(125 % TICK_MS).toBe(0);
    const steady = Array.from({ length: 90 }, (_, index) => [index * 33, 10] as const);
    const trace = play(steady, 90 * 33, TICK_MS);
    expect(Math.max(...lags(steady, trace))).toBeLessThanOrEqual(REVEAL.maxLagMs + TICK_MS);
    // A burst still comes in over several ticks, not in one.
    const burst = play([[0, 400]], 2000, TICK_MS);
    const steps = burst.map((entry, index) => entry.shown - (burst[index - 1]?.shown ?? 0));
    expect(steps.filter((step) => step > 0).length).toBeGreaterThanOrEqual(4);
    const flushed = play([[0, 2000]], 20, TICK_MS).find((entry) => entry.shown === 2000);
    expect((flushed as { at: number }).at).toBeLessThanOrEqual(20 + REVEAL.flushMs + TICK_MS);
  });
});

describe('wordOpacity', () => {
  const FADE = 150;

  it('is part way in on the tick a word appears and fully in once the fade is over', () => {
    expect(wordOpacity(0, FADE)).toBeGreaterThan(0.3);
    expect(wordOpacity(0, FADE)).toBeLessThan(1);
    expect(wordOpacity(FADE, FADE)).toBe(1);
    expect(wordOpacity(FADE * 4, FADE)).toBe(1);
  });

  it('only rises with age, one step a tick, and is in by the end of the fade', () => {
    const levels = [0, 1, 2, 3].map((ticks) => wordOpacity(ticks * TICK_MS, FADE));
    for (let index = 1; index < levels.length; index++) {
      expect(levels[index] as number).toBeGreaterThanOrEqual(levels[index - 1] as number);
    }
    expect(levels.filter((level) => level < 1).length).toBeGreaterThanOrEqual(2);
    expect(wordOpacity(FADE - 1, FADE)).toBe(1);
  });

  it('counts whole ticks: a draw a little early or late gives the same picture', () => {
    expect(wordOpacity(TICK_MS - 6, FADE)).toBe(wordOpacity(TICK_MS + 6, FADE));
    expect(wordOpacity(4, FADE)).toBe(wordOpacity(0, FADE));
    expect(String(wordOpacity(TICK_MS, FADE)).length).toBeLessThanOrEqual(4);
  });
});

describe('snapToWord', () => {
  it('moves a cut inside a word to the end of that word', () => {
    expect(snapToWord('hello world again', 8)).toBe(11);
    expect(snapToWord('hello world', 5)).toBe(5);
    expect(snapToWord('hello wor', 7)).toBe(9);
    expect(snapToWord('x'.repeat(100), 10)).toBe(10);
    expect(snapToWord('hello', 0)).toBe(0);
    expect(snapToWord('hello', 9)).toBe(5);
  });
});

describe('nextPinned', () => {
  const move = (previousTop: number, top: number, distance: number, programmatic = false) => ({
    previousTop,
    top,
    distance,
    programmatic,
  });

  it('leaves the bottom the moment the person moves up', () => {
    expect(nextPinned(true, move(1000, 990, 10))).toBe(false);
    expect(nextPinned(true, move(1000, 400, 600))).toBe(false);
  });

  it('pins again when the person comes back to the bottom', () => {
    expect(nextPinned(false, move(400, 990, PIN_SLACK - 1))).toBe(true);
    expect(nextPinned(false, move(400, 700, 300))).toBe(false);
  });

  it('ignores positions the app set itself', () => {
    expect(nextPinned(true, move(1000, 900, 100, true))).toBe(true);
    expect(nextPinned(false, move(100, 1000, 0, true))).toBe(false);
  });

  it('stays pinned when the content shrank under it', () => {
    // A group collapsed: the view was clamped upward but still sits at the end.
    expect(nextPinned(true, move(1000, 800, 0))).toBe(true);
  });

  it('does not unpin when the content grows without a scroll', () => {
    expect(nextPinned(true, move(1000, 1000, 240))).toBe(true);
  });

  it('keeps following when the browser moved the view as its width changed', () => {
    // A side panel opened: the rows wrapped taller and the browser took the view to the top,
    // before the timeline saw the new width. The person did not move.
    expect(nextPinned(true, { ...move(10, 0, 82), reflowed: true })).toBe(true);
    expect(nextPinned(false, { ...move(10, 0, 82), reflowed: true })).toBe(false);
  });
});

describe('the mounted window', () => {
  const layout = layoutRows(Array.from({ length: 100 }, () => 50));

  it('finds the row at an offset', () => {
    expect(layout.total).toBe(5000);
    expect(rowAt(layout, 0)).toBe(0);
    expect(rowAt(layout, 49)).toBe(0);
    expect(rowAt(layout, 50)).toBe(1);
    expect(rowAt(layout, 99999)).toBe(99);
    expect(rowAt(layoutRows([]), 10)).toBe(0);
  });

  it('mounts the rows in view plus the overscan', () => {
    expect(visibleRange(layout, 1000, 500, 0)).toEqual({ start: 20, end: 31 });
    expect(visibleRange(layout, 1000, 500, 200)).toEqual({ start: 16, end: 35 });
    expect(visibleRange(layout, 0, 500, 200)).toEqual({ start: 0, end: 15 });
    expect(visibleRange(layout, 4500, 500, 200)).toEqual({ start: 86, end: 100 });
    expect(visibleRange(layoutRows([]), 0, 500, 200)).toEqual({ start: 0, end: 0 });
  });

  it('mounts the end of the list when the view opens on the latest', () => {
    expect(tailRange(layout, 700)).toEqual({ start: 86, end: 100 });
    expect(tailRange(layoutRows([10, 10]), 700)).toEqual({ start: 0, end: 2 });
  });

  it('keeps the rows of a selection mounted outside the window', () => {
    expect(mountedRows({ start: 20, end: 24 }, null, 100)).toEqual([20, 21, 22, 23]);
    expect(mountedRows({ start: 20, end: 23 }, { start: 5, end: 7 }, 100)).toEqual([
      5, 6, 20, 21, 22,
    ]);
    expect(mountedRows({ start: 20, end: 23 }, { start: 21, end: 26 }, 100)).toEqual([
      20, 21, 22, 23, 24, 25,
    ]);
    // A selection across thousands of rows keeps its two ends only.
    const wide = mountedRows({ start: 2000, end: 2003 }, { start: 10, end: 2900 }, 3000);
    expect(wide).toEqual([10, 2000, 2001, 2002, 2899]);
    expect(mountedRows({ start: 98, end: 140 }, null, 100)).toEqual([98, 99]);
  });
});

describe('a thread whose section is hidden', () => {
  // Recorded in the real app: the rows of an agent's conversation as measured on screen,
  // then as the page reported them while the Code section was in front (all 0, not drawn).
  const shown = [72, 40, 247, 0, 72, 40, 72, 94, 0, 303, 40, 247, 0];

  /** What the timeline keeps after the trip, and the rows it then mounts for a 852 px view. */
  function afterTrip(): number {
    const kept = shown.map((before) => heightToKeep(before, 0, false) ?? before);
    const range = visibleRange(layoutRows(kept), 0, 852, 400);
    return range.end - range.start;
  }

  it('keeps the heights it knew, and every row is drawn again', () => {
    expect(heightToKeep(247, 0, false)).toBeNull();
    expect(afterTrip()).toBe(shown.length);
  });

  it('still takes a row that really is empty, or that changed', () => {
    expect(heightToKeep(undefined, 0, true)).toBe(0);
    expect(heightToKeep(72, 96, true)).toBe(96);
    expect(heightToKeep(72, 72.3, true)).toBeNull();
  });

  it('would mount a single row with the zeros kept', () => {
    const zeros = shown.map(() => 0);
    const range = visibleRange(layoutRows(zeros), 0, 852, 400);
    expect(range.end - range.start).toBe(1);
  });
});
