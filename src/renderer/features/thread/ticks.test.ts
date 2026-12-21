import { describe, expect, it } from 'vitest';
import type { TimelineRow } from './model';
import { layoutRows } from './pinning';
import {
  firstWords,
  keepTicks,
  MAP_FROM,
  messageRows,
  type ScrollTick,
  scrollTicks,
  seenMessages,
  TICK_STEP,
  TICK_STEP_MOST,
  tickStep,
} from './ticks';

const userRow = (id: string, text: string): TimelineRow =>
  ({
    kind: 'user',
    key: `user:${id}`,
    item: { id, seq: 0, turnId: id, at: 0, kind: 'user', text, attachments: [] },
  }) as TimelineRow;
const footer = (id: string): TimelineRow =>
  ({ kind: 'working', key: `working:${id}`, since: 0 }) as TimelineRow;

/** Exchanges: a message, then a reply row of the given height. */
function thread(replies: readonly number[]): { rows: TimelineRow[]; heights: number[] } {
  const rows: TimelineRow[] = [];
  const heights: number[] = [];
  replies.forEach((height, index) => {
    rows.push(userRow(`m${index}`, `Message number ${index}`));
    heights.push(60);
    rows.push(footer(`r${index}`));
    heights.push(height);
  });
  return { rows, heights };
}

describe('the map of the scroll', () => {
  it('has no ticks for a short conversation', () => {
    const { rows, heights } = thread([400, 400]);
    expect(scrollTicks(rows, messageRows(rows), layoutRows(heights), 600, 400)).toEqual([]);
    // Enough messages, but all of it fits in about a screen.
    const few = thread([100, 100, 100]);
    expect(MAP_FROM).toBe(3);
    expect(scrollTicks(few.rows, messageRows(few.rows), layoutRows(few.heights), 800, 400)).toEqual(
      [],
    );
  });

  it('gives one tick per message, longer where the exchange runs past a screen', () => {
    const { rows, heights } = thread([300, 1400, 200, 300]);
    const ticks = scrollTicks(rows, messageRows(rows), layoutRows(heights), 600, 400);
    expect(ticks.map((tick) => tick.key)).toEqual(['user:m0', 'user:m1', 'user:m2', 'user:m3']);
    expect(ticks.map((tick) => tick.long)).toEqual([false, true, false, false]);
    expect(ticks[0]?.words).toBe('Message number 0');
  });

  it('lets one tick stand for several messages when they do not fit', () => {
    const { rows, heights } = thread(Array.from({ length: 10 }, () => 300));
    // Room for four ticks.
    const ticks = scrollTicks(rows, messageRows(rows), layoutRows(heights), 600, 28);
    expect(ticks.map((tick) => [tick.from, tick.to])).toEqual([
      [0, 2],
      [3, 5],
      [6, 8],
      [9, 9],
    ]);
  });

  it('marks the exchanges whose rows are on screen', () => {
    const { rows } = thread([300, 300, 300, 300]);
    const messages = messageRows(rows);
    // Rows 3..5: the reply of the second exchange, the third message and its reply.
    expect(seenMessages(messages, { start: 3, end: 6 })).toEqual([1, 2]);
    expect(seenMessages(messages, { start: 0, end: 1 })).toEqual([0, 0]);
    expect(seenMessages([], { start: 0, end: 4 })).toEqual([-1, -1]);
  });

  it('spreads a few ticks out and packs many close', () => {
    expect(tickStep(4, 480)).toBe(TICK_STEP_MOST);
    expect(tickStep(60, 480)).toBe(8);
    expect(tickStep(200, 480)).toBe(TICK_STEP);
  });

  it('says a message by its first words, cut at a word', () => {
    expect(firstWords('  Fix   the\nbuild  ')).toBe('Fix the build');
    expect(firstWords('one two three four five', 12)).toBe('one two…');
  });
});

describe('a map that did not change', () => {
  const tick = (key: string, long = false): ScrollTick => ({
    key,
    words: `Message ${key}`,
    long,
    from: 0,
    to: 0,
  });

  it('is the one already drawn, so it is not drawn again', () => {
    const before = [tick('a'), tick('b', true)];
    expect(keepTicks(before, [tick('a'), tick('b', true)])).toBe(before);
    expect(keepTicks([], [])).toEqual([]);
  });

  it('is the new one when a tick came, went or changed', () => {
    const before = [tick('a'), tick('b')];
    const longer = [tick('a'), tick('b', true)];
    expect(keepTicks(before, longer)).toBe(longer);
    const more = [tick('a'), tick('b'), tick('c')];
    expect(keepTicks(before, more)).toBe(more);
    const other = [tick('a'), { ...tick('b'), words: 'Edited' }];
    expect(keepTicks(before, other)).toBe(other);
  });
});
