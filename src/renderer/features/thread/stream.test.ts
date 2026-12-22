import { createElement, Fragment } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { MOTION } from '../../styles/motion';
import { INDICATOR_FRAME_MS } from '../motif/indicator/patterns';
import { BlockStream } from './markdown/blocks';
import { type RenderContext, renderBlock } from './markdown/render';
import {
  heightToKeep,
  layoutRows,
  mountedRows,
  nextPinned,
  PIN_SLACK,
  rowAt,
  startsAt,
  tailRange,
  visibleRange,
} from './pinning';
import { RECORDED_PACE } from './recorded-pace';
import { REVEAL, RevealBuffer, snapToWord, TextPictures, WordAges } from './reveal';

// The parts a block can hold reach for the window's bridge when they load; none is used here.
vi.mock('../../lib/bridge', () => ({ bridge: {} }));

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

/** The recording as arrivals, gathered as the host sends them: a batch at once, the next no sooner than 33 ms after. */
const RECORDED: readonly (readonly [number, number])[] = (() => {
  const out: [number, number][] = [];
  let at = 0;
  for (const [waited, characters] of RECORDED_PACE) {
    at += waited;
    const last = out.at(-1);
    if (last !== undefined && at <= last[0]) last[1] += characters;
    else out.push([last === undefined ? at : Math.max(at, last[0] + 33), characters]);
  }
  return out;
})();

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

  it('shows the whole of a text that became shorter while it waited, though nothing more comes', () => {
    const buffer = new RevealBuffer();
    buffer.push(400, 0);
    for (let now = 0; now <= 100; now += 16) buffer.tick(now);
    expect(buffer.shown).toBeLessThan(200);
    buffer.push(200, 110);
    for (let now = 112; now <= 110 + REVEAL.mostMs + 50; now += 16) buffer.tick(now);
    expect(buffer.shown).toBe(200);
    expect(buffer.pending).toBe(false);
  });

  it('rests when there is nothing to show', () => {
    const buffer = new RevealBuffer();
    buffer.push(10, 0);
    for (let now = 0; now < 400; now += 16) buffer.tick(now);
    expect(buffer.pending).toBe(false);
  });

  it('waits no longer than it needs behind a tool that writes evenly', () => {
    const mean = (all: readonly number[]): number =>
      all.reduce((sum, lag) => sum + lag, 0) / all.length;
    // Seventy characters sixteen times a second; nineteen every 47 ms; forty every 130 ms.
    for (const [every, characters, behind] of [
      [62, 70, 90],
      [47, 19, 90],
      [130, 40, 190],
    ] as const) {
      const arrivals = Array.from(
        { length: 60 },
        (_, index) => [index * every, characters] as const,
      );
      const trace = play(arrivals, 60 * every, MOTION.textBeat);
      expect(mean(lags(arrivals, trace).slice(characters * 10))).toBeLessThan(behind);
      // And the text grows in every beat but a few: it flows, it does not step.
      const during = trace.filter((entry) => entry.at > 500 && entry.at < 60 * every);
      const grew = during.filter((entry, index) => entry.shown > (during[index - 1]?.shown ?? 0));
      expect(grew.length / during.length).toBeGreaterThan(0.9);
    }
  });

  it('spreads a piece by the pace of the tool, within its limits', () => {
    const buffer = new RevealBuffer();
    buffer.push(10, 0);
    expect(buffer.spreadMs).toBe(REVEAL.firstMs);
    // Evenly, every 20 ms: next to nothing to bridge.
    for (let index = 1; index <= 60; index++) buffer.push(10 + index * 10, index * 20);
    expect(buffer.spreadMs).toBe(REVEAL.leastMs);
    // Evenly, every 130 ms.
    for (let index = 1; index <= 60; index++) buffer.push(610 + index * 10, 1200 + index * 130);
    expect(buffer.spreadMs).toBeCloseTo(130 * REVEAL.gaps, -1);
    // The same pace on average, now and then a long wait: it needs the whole reserve.
    let at = 9000;
    for (let index = 1; index <= 40; index++) {
      at += index % 4 === 0 ? 350 : 60;
      buffer.push(1210 + index * 10, at);
    }
    expect(buffer.spreadMs).toBe(REVEAL.mostMs);
  });

  it('never lands a big piece at once, and speeds up softly for it', () => {
    const arrivals = [
      ...Array.from({ length: 12 }, (_, index) => [index * 130, 40] as const),
      [1560, 600] as const,
    ];
    const trace = play(arrivals, 4000, MOTION.textBeat);
    const steps = trace.map((entry, index) => entry.shown - (trace[index - 1]?.shown ?? 0));
    // Fifteen times its usual piece: it gets the whole spread, some thirty characters a beat.
    expect(Math.max(...steps)).toBeLessThanOrEqual(40);
    // And no beat takes more than six characters above the one before.
    const rises = steps.map((step, index) => step - (steps[index - 1] ?? step));
    expect(Math.max(...rises.slice(10))).toBeLessThanOrEqual(6);
    const done = trace.find((entry) => entry.shown === 1080);
    expect((done as { at: number }).at - 1560).toBeLessThanOrEqual(REVEAL.mostMs + 16);
  });

  it('does not crawl: what a tool leaves when it stops writing is there within the spread', () => {
    for (const left of [3, 40, 600]) {
      const arrivals = [
        ...Array.from({ length: 20 }, (_, index) => [index * 130, 40] as const),
        [2600, left] as const,
      ];
      const trace = play(arrivals, 9000, MOTION.textBeat);
      const done = trace.find((entry) => entry.shown === 800 + left);
      expect((done as { at: number }).at - 2600).toBeLessThanOrEqual(REVEAL.mostMs + 16);
    }
  });

  it('shows the rest at once when the turn ends or is stopped, whatever waits', () => {
    // A piece that has just come, and the end of the turn 30 ms after it.
    const arrivals = RECORDED.slice(0, 40);
    const last = (arrivals.at(-1) as readonly [number, number])[0];
    const trace = play([...arrivals, [last + 1, 500]], last + 31, MOTION.textBeat);
    const done = trace.find((entry) => entry.shown === entry.total && entry.at > last + 31);
    expect((done as { at: number }).at - (last + 31)).toBeLessThanOrEqual(150);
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
});

describe('the words that come in', () => {
  const INK = MOTION.wordInk;

  it('gives a word two inks by its age, then none', () => {
    const ages = new WordAges(INK);
    // The first drawing: every word has just come.
    expect(ages.inks(1000)).toEqual([0, 0]);
    ages.note(1000, 4);
    expect(ages.inks(1000 + INK / 2)).toEqual([0, 0]);
    ages.note(1000 + INK / 2, 6);
    // The first four are nearly in, the two after them have just come.
    expect(ages.inks(1000 + INK)).toEqual([4, 0]);
    expect(ages.settled(1000 + 2 * INK)).toBe(false);
    expect(ages.inks(1000 + 2 * INK)).toEqual([6, 4]);
    expect(ages.settled(1000 + 2.5 * INK)).toBe(true);
    expect(ages.inks(5000)).toEqual([6, 6]);
  });

  it('gives none to a text that was there from the start, only to what comes after', () => {
    const ages = new WordAges(INK);
    ages.note(Number.NEGATIVE_INFINITY, 30);
    expect(ages.settled(10)).toBe(true);
    expect(ages.inks(10)).toEqual([30, 30]);
    ages.note(10, 32);
    expect(ages.inks(20)).toEqual([30, 30]);
    expect(ages.settled(20)).toBe(false);
  });
});

/** An answer as it is written, on the window's pace: every picture it asks for. */
function write(text: string, arrivals: readonly (readonly [number, number])[]) {
  const buffer = new RevealBuffer();
  const pictures = new TextPictures(0, MOTION.wordInk);
  const stream = new BlockStream();
  const ages = new Map<string, WordAges>();
  const drawn: { at: number; words: { ink: string; word: string }[]; text: string }[] = [];
  const end = (arrivals.at(-1)?.[0] ?? 0) + 2000;
  let total = 0;
  let next = 0;
  for (let now = 0; now <= end; now += MOTION.textBeat) {
    for (; next < arrivals.length && (arrivals[next]?.[0] ?? 0) <= now; next++) {
      total = Math.min(text.length, total + (arrivals[next]?.[1] ?? 0));
      buffer.push(total, now);
    }
    const shown = snapToWord(text, Math.min(buffer.tick(now), total));
    if (!pictures.at(now, shown).draw) continue;
    const seen = text.slice(0, shown);
    const html = stream.update(seen).map((block) => {
      const age = ages.get(block.key) ?? new WordAges(MOTION.wordInk);
      ages.set(block.key, age);
      const context: RenderContext = {
        live: true,
        inks: age.inks(now),
        words: { count: 0 },
        onOpenLink: undefined,
        onOpenFile: undefined,
        onViewMedia: undefined,
      };
      const node = renderBlock(block.token, block.key, context);
      if (block.live) age.note(now, context.words.count);
      return renderToStaticMarkup(createElement(Fragment, null, node));
    });
    const marked = [...html.join('').matchAll(/data-ink="(\d)">([^<]*)</g)];
    const words = marked.map(([, ink = '', word = '']) => ({ ink, word }));
    drawn.push({ at: now, words, text: html.join(' ').replace(/<[^>]*>/g, '') });
  }
  return { drawn, seconds: (arrivals.at(-1)?.[0] ?? 0) / 1000 };
}

describe('an answer while it is written', () => {
  const answer =
    'the total is the sum of every line and the discount is applied once at the end '.repeat(60);
  const written = write(answer, RECORDED);
  /** A tool that writes fast: seventy characters every 62 ms. */
  const fast = write(
    answer,
    Array.from({ length: 24 }, (_, index) => [index * 62, 70] as const),
  );
  const growth = ({ drawn, seconds }: typeof written) =>
    drawn.filter(({ at, text }, index) => at <= seconds * 1000 && text !== drawn[index - 1]?.text);

  it('flows evenly at the pace a real model wrote', () => {
    const grew = growth(written);
    const waits = grew.slice(1).map(({ at }, index) => at - (grew[index] as { at: number }).at);
    const over = (ms: number): number =>
      Math.round((100 * waits.filter((wait) => wait > ms).length) / waits.length);
    // Before the reserve, each piece shown in some 120 ms: 23, 9 and 5 in a hundred.
    expect(over(50)).toBeLessThanOrEqual(12);
    expect(over(100)).toBeLessThanOrEqual(6);
    expect(over(200)).toBeLessThanOrEqual(3);
    // Sixteen pictures a second then, ten characters at a time.
    expect(grew.length / written.seconds).toBeGreaterThanOrEqual(25);
    const sizes = grew
      .slice(1)
      .map(({ text }, index) => text.length - (grew[index]?.text.length ?? 0));
    expect(sizes.sort((a, b) => a - b)[Math.floor(sizes.length / 2)]).toBeLessThanOrEqual(7);
    // Nothing is more than its spread behind the tool.
    const trace = play(RECORDED, RECORDED.at(-1)?.[0] ?? 0, MOTION.textBeat);
    expect(Math.max(...lags(RECORDED, trace))).toBeLessThanOrEqual(REVEAL.mostMs + 16);
  });

  it('draws only what shows a word more, and never over the beat', () => {
    const during = written.drawn.filter(({ at }) => at <= written.seconds * 1000);
    // The rest are a word's change of ink while no other comes.
    expect(during.length / written.seconds).toBeLessThanOrEqual(36);
    expect(growth(written).length / during.length).toBeGreaterThan(0.75);
    expect(growth(fast).length / fast.seconds).toBeLessThanOrEqual(1000 / MOTION.textBeat + 1);
    // The working sign's pictures fall on the same beats, and so does each change of a word's ink.
    expect(INDICATOR_FRAME_MS % MOTION.textBeat).toBe(0);
    expect(MOTION.wordInk % MOTION.textBeat).toBe(0);
  });

  // That their ink is no animation is held with the other rules of motion (motion-tokens.test.ts).
  it('has a few words in a lighter ink at once, the newest', () => {
    const most = ({ drawn }: typeof written): number =>
      Math.max(...drawn.map(({ words }) => words.length));
    expect(most(written)).toBeLessThanOrEqual(24);
    expect(most(fast)).toBeLessThanOrEqual(45);
  });

  it('grows a list, code and a table a few characters at a time, as it does prose', () => {
    // The flow is of the answer as it was written: what the characters mean does not change it.
    const rows = Array.from({ length: 12 }, (_, row) => `| place ${row} | each line |`).join('\n');
    const source = `- round once at the end\n- keep integer cents\n\n\`\`\`ts\nconst total = lines.reduce(sum, 0);\nreturn round(total);\n\`\`\`\n\n| Where | Rounds |\n| --- | --- |\n${rows}\n`;
    const buffer = new RevealBuffer();
    const sizes: number[] = [];
    let shown = 0;
    let next = 0;
    let total = 0;
    for (let now = 0; shown < source.length && now < 60_000; now += MOTION.textBeat) {
      for (; next < RECORDED.length && (RECORDED[next]?.[0] ?? 0) <= now; next++) {
        total = Math.min(source.length, total + (RECORDED[next]?.[1] ?? 0));
        buffer.push(total, now);
      }
      const cut = snapToWord(source, Math.min(buffer.tick(now), total));
      if (cut > shown) sizes.push(cut - shown);
      shown = Math.max(shown, cut);
    }
    expect(shown).toBe(source.length);
    expect(Math.max(...sizes)).toBeLessThanOrEqual(24);
  });

  it('draws two pictures more once nothing comes, and then none', () => {
    const { drawn } = write(answer, [[0, 20]]);
    const grew = drawn.filter(({ text }, index) => text !== drawn[index - 1]?.text);
    // One while its last word was still to come, two that settle it.
    expect(drawn.length - grew.length).toBeLessThanOrEqual(3);
    expect(drawn.at(-1)?.words).toEqual([]);
    const last = drawn.at(-1)?.at ?? 0;
    expect(last - (grew.at(-1)?.at ?? 0)).toBe(2 * MOTION.wordInk);
  });

  it('never puts a word back in a lighter ink when the block is read again', () => {
    // Bold, code and a list close one after another: each time their words are in new elements.
    const source =
      'A **bold claim that goes on** and `code(with, commas)` then *more of it here*\n\n- one item of a list\n- another **item** at last';
    const { drawn } = write(
      source,
      Array.from({ length: 40 }, (_, index) => [index * 90, 6]),
    );
    // The newest words are always the last ones of the text, the lightest at the end.
    for (const { words, text } of drawn) {
      const inks = words.map(({ ink }) => ink).join('');
      expect(inks).toMatch(/^2*1*$/);
      const end = words.map(({ word }) => word).join('');
      expect(text.replace(/\s/g, '').endsWith(end.replace(/\s/g, ''))).toBe(true);
    }
    expect(drawn.at(-1)?.words).toEqual([]);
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

describe('where a view that appears stands', () => {
  const row = { key: 'user:u4', offset: 12 };

  it('is the row it was left at, or its end when it was there', () => {
    expect(startsAt({ pinned: false, anchor: row }, false)).toBe(row);
    expect(startsAt({ pinned: true, anchor: row }, false)).toBeNull();
    expect(startsAt({ pinned: false, anchor: null }, false)).toBeNull();
  });

  it('is its end each time for a conversation that opens at what was said last', () => {
    // Beside the page: he had been at the top of it once, and had written twice since.
    expect(startsAt({ pinned: false, anchor: row }, true)).toBeNull();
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
