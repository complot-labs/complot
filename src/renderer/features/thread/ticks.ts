/**
 * The map of the scroll: one tick per message of the person, at the left edge of the column.
 *
 * A tick stands for an exchange: the person's message and everything up to their next one. It
 * is longer when that exchange runs past a screen, and marked while any of it is on screen.
 * A short conversation has no map at all. When there are more messages than ticks fit, one
 * tick stands for several messages in a row.
 */
import type { TimelineRow } from './model';
import type { RowLayout, RowRange } from './pinning';

/** Fewer messages of the person than this: the conversation is short, there is no map. */
export const MAP_FROM = 3;
/** Pixels from one tick to the next, at the closest. */
export const TICK_STEP = 7;
/** At the widest: a few ticks spread out a little, never so far they stop reading as one map. */
export const TICK_STEP_MOST = 14;
/** How many characters of a message a tick says on hover. */
const WORDS = 64;

export interface ScrollTick {
  /** The row of the first message it stands for: pressing the tick goes there. */
  readonly key: string;
  /** That message's first words. */
  readonly words: string;
  /** The exchange runs past a screen. */
  readonly long: boolean;
  /** The ordinals of the messages it stands for, first and last. */
  readonly from: number;
  readonly to: number;
}

/** Where the person's messages are among the rows. */
export function messageRows(rows: readonly TimelineRow[]): number[] {
  const out: number[] = [];
  rows.forEach((row, index) => {
    if (row.kind === 'user') out.push(index);
  });
  return out;
}

/** A message's first words, cut at a word. */
export function firstWords(text: string, most = WORDS): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= most) return flat;
  const cut = flat.slice(0, most);
  const space = cut.lastIndexOf(' ');
  return `${(space > most / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/**
 * The ticks for these rows. `viewport` is the height of the view, `room` the height the map
 * may take.
 */
export function scrollTicks(
  rows: readonly TimelineRow[],
  messages: readonly number[],
  layout: RowLayout,
  viewport: number,
  room: number,
): ScrollTick[] {
  if (messages.length < MAP_FROM || viewport <= 0 || layout.total < viewport * 1.5) return [];
  const fit = Math.max(1, Math.floor(room / TICK_STEP));
  const per = Math.ceil(messages.length / fit);
  const ticks: ScrollTick[] = [];
  for (let first = 0; first < messages.length; first += per) {
    const last = Math.min(messages.length, first + per) - 1;
    const at = messages[first] as number;
    const after = messages[last + 1];
    const top = layout.tops[at] ?? 0;
    const end = after === undefined ? layout.total : (layout.tops[after] ?? layout.total);
    const row = rows[at];
    ticks.push({
      key: row?.key ?? '',
      words: row?.kind === 'user' ? firstWords(row.item.text) : '',
      long: (end - top) / (last - first + 1) > viewport,
      from: first,
      to: last,
    });
  }
  return ticks;
}

/**
 * The ticks to draw: `before` itself when `next` says the same, so a map that did not change
 * is not drawn again each time a row of the thread changes its height.
 */
export function keepTicks(
  before: readonly ScrollTick[],
  next: readonly ScrollTick[],
): readonly ScrollTick[] {
  if (before.length !== next.length) return next;
  for (let index = 0; index < next.length; index++) {
    const a = before[index] as ScrollTick;
    const b = next[index] as ScrollTick;
    if (
      a.key !== b.key ||
      a.words !== b.words ||
      a.long !== b.long ||
      a.from !== b.from ||
      a.to !== b.to
    ) {
      return next;
    }
  }
  return before;
}

/** The space from one tick to the next for this many ticks in this room. */
export function tickStep(count: number, room: number): number {
  if (count <= 0) return TICK_STEP;
  return Math.min(TICK_STEP_MOST, Math.max(TICK_STEP, Math.floor(room / count)));
}

/**
 * The ordinals of the first and the last exchange on screen, from the rows on screen. Rows
 * before the first message belong to the first exchange.
 */
export function seenMessages(
  messages: readonly number[],
  range: RowRange,
): readonly [number, number] {
  if (messages.length === 0 || range.end <= range.start) return [-1, -1];
  const holding = (row: number): number => {
    // The last message at or before this row.
    let low = 0;
    let high = messages.length - 1;
    let found = 0;
    while (low <= high) {
      const middle = (low + high) >> 1;
      if ((messages[middle] as number) <= row) {
        found = middle;
        low = middle + 1;
      } else {
        high = middle - 1;
      }
    }
    return found;
  };
  return [holding(range.start), holding(range.end - 1)];
}
