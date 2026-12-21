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
import { REVEAL, RevealBuffer, snapToWord, WordAges } from './reveal';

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

  it('holds at the rate of any display: 165, 120 and 60 pictures a second', () => {
    // A tool that writes: batches of about seventy characters, some sixteen times a second.
    const steady = Array.from({ length: 60 }, (_, index) => [index * 62, 70] as const);
    for (const frame of [1000 / 165, 1000 / 120, 1000 / 60]) {
      const trace = play(steady, 60 * 62, frame);
      const waited = lags(steady, trace);
      expect(Math.max(...waited)).toBeLessThanOrEqual(REVEAL.maxLagMs + frame);
      // On average a character waits less than the time to the next batch.
      const mean = waited.reduce((sum, lag) => sum + lag, 0) / waited.length;
      expect(mean).toBeLessThan(62);
      // The text grows in most pictures while it streams: it flows, it does not step.
      const during = trace.filter((entry) => entry.at > 200 && entry.at < 60 * 62);
      const grew = during.filter((entry, index) => {
        const before = during[index - 1];
        return before !== undefined && entry.shown > before.shown;
      });
      expect(grew.length / during.length).toBeGreaterThan(0.9);
    }
  });

  it('shows a tool that writes every few frames within a few frames', () => {
    // Twenty characters every 47 ms: what the host hands over of a tool that writes fast.
    const fast = Array.from({ length: 80 }, (_, index) => [index * 47, 19] as const);
    const frame = 1000 / 165;
    const trace = play(fast, 80 * 47, frame);
    const waited = lags(fast, trace);
    const mean = waited.reduce((sum, lag) => sum + lag, 0) / waited.length;
    expect(mean).toBeLessThan(40);
    // Once the pace is known nothing waits long: the time constant came down to the least.
    const settled = lags(fast, trace).slice(19 * 20);
    expect(Math.max(...settled)).toBeLessThan(100);
  });

  it('spreads the pieces of a tool that writes a line at a time over the wait for the next', () => {
    // Forty characters every 130 ms: a real free model, as measured.
    const lines = Array.from({ length: 40 }, (_, index) => [index * 130, 40] as const);
    const frame = 1000 / 165;
    const trace = play(lines, 40 * 130, frame);
    const waited = lags(lines, trace);
    const mean = waited.reduce((sum, lag) => sum + lag, 0) / waited.length;
    // Less than the wait for the next piece, and less than the quarter second nothing may wait.
    expect(mean).toBeLessThan(100);
    expect(Math.max(...waited)).toBeLessThanOrEqual(REVEAL.maxLagMs + frame);
    // The flow does not stop between two pieces, and no picture shows a whole word at once.
    const during = trace.filter((entry) => entry.at > 500 && entry.at < 40 * 130);
    const steps = during
      .slice(1)
      .map((entry, index) => entry.shown - (during[index] as { shown: number }).shown);
    expect(steps.filter((step) => step > 0).length / steps.length).toBeGreaterThan(0.9);
    expect(Math.max(...steps)).toBeLessThanOrEqual(6);
  });

  it('follows the pace it is given: the time constant is a part of the gap, within its limits', () => {
    const buffer = new RevealBuffer();
    buffer.push(10, 0);
    const first = buffer.shareMs;
    for (let index = 1; index <= 40; index++) buffer.push(10 + index * 10, index * 20);
    expect(buffer.shareMs).toBe(REVEAL.minShareMs);
    for (let index = 1; index <= 40; index++) buffer.push(410 + index * 10, 800 + index * 100);
    expect(buffer.shareMs).toBeCloseTo(100 * REVEAL.gapShare, 0);
    // A long silence is not a pace: it counts for no more than a slow piece.
    buffer.push(2000, 60_000);
    for (let index = 1; index <= 40; index++) buffer.push(2000 + index, 60_000 + index * 3000);
    expect(buffer.shareMs).toBe(REVEAL.maxShareMs);
    expect(first).toBeGreaterThanOrEqual(REVEAL.minShareMs);
    expect(first).toBeLessThanOrEqual(REVEAL.maxShareMs);
  });

  it('never shows a batch in one picture on a fast display', () => {
    const frame = 1000 / 165;
    const trace = play([[0, 80]], 2000, frame);
    const steps = trace.map((entry, index) => entry.shown - (trace[index - 1]?.shown ?? 0));
    expect(Math.max(...steps)).toBeLessThan(20);
    expect(steps.filter((step) => step > 0).length).toBeGreaterThanOrEqual(10);
  });

  it('starts a burst that comes after a rest as gently as the first one', () => {
    const buffer = new RevealBuffer();
    buffer.push(40, 0);
    for (let now = 0; now <= 600; now += 6) buffer.tick(now);
    expect(buffer.pending).toBe(false);
    // A second of nothing, then a hundred characters at once.
    buffer.push(140, 1600);
    expect(buffer.tick(1606) - 40).toBeLessThan(25);
  });

  it('lets the last characters of a burst out at a steady rate, not ever more slowly', () => {
    const frame = 1000 / 165;
    const trace = play([[0, 6]], 2000, frame);
    const done = trace.find((entry) => entry.shown === 6);
    expect((done as { at: number }).at).toBeLessThanOrEqual(60);
  });
});

describe('the words that fade in', () => {
  const FADE = 150;

  it('fades every word of a block drawn for the first time', () => {
    const ages = new WordAges(FADE);
    expect(ages.fadeFrom(1000)).toBe(0);
  });

  it('keeps a word fading for the length of the fade, then leaves it plain', () => {
    const ages = new WordAges(FADE);
    ages.note(1000, 4);
    // Drawn again soon after with two more words: the first four are still coming in.
    expect(ages.fadeFrom(1060)).toBe(0);
    ages.note(1060, 6);
    // Once the first drawing is older than the fade, its words are plain text.
    expect(ages.fadeFrom(1000 + FADE)).toBe(4);
    ages.note(1000 + FADE, 9);
    expect(ages.fadeFrom(1060 + FADE)).toBe(6);
    expect(ages.fadeFrom(5000)).toBe(9);
  });

  it('fades nothing of a text that was there from the start, and only what comes after', () => {
    const ages = new WordAges(FADE);
    ages.note(Number.NEGATIVE_INFINITY, 30);
    expect(ages.fadeFrom(10)).toBe(30);
    ages.note(10, 33);
    expect(ages.fadeFrom(40)).toBe(30);
    expect(ages.fadeFrom(10 + FADE)).toBe(33);
  });

  it('does not grow with drawings that add no word', () => {
    const ages = new WordAges(FADE);
    ages.note(0, 5);
    for (let now = 6; now < 600; now += 6) {
      ages.fadeFrom(now);
      ages.note(now, 5);
    }
    expect(ages.fadeFrom(600)).toBe(5);
    ages.note(600, 6);
    expect(ages.fadeFrom(606)).toBe(5);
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
