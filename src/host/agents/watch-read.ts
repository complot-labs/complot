/**
 * What a watch read, and whether it is worth waking the agent for. Pure, so
 * the runner, the tools and the tests share one meaning of "changed".
 *
 * A reading is text (a part of a page, an address's text or JSON, an app
 * tool's answer), and, when what was read is a list (a feed, a JSON array, an
 * app's listing), the ids of its items. The runner keeps two readings: the
 * last one, and the baseline, what the agent was last told (or what the first
 * look learned). Each look compares the new reading with them under the
 * watch's test:
 *
 * - `changes` (the default): the text differs from the baseline, or the list
 *   gained or lost an item;
 * - `gains`: the list gained an item, or the text a line it did not have;
 * - `appears` / `disappears`: some words are there now and were not (or the
 *   reverse);
 * - `above` / `below`: the first number of the text passed the value.
 *
 * The level tests (`appears`, `disappears`, `above`, `below`) fire once when
 * they become true and are armed again only once they were false: a price that
 * stays above the line wakes the agent once, not on every look.
 */
import { READING_LIMIT, type WatchTest } from '../../shared/watch-kinds';

export interface Reading {
  /** Lines of text, tidied and bounded. */
  readonly text: string;
  /** The ids of a list's items, in order; `null` when what was read is not a list. */
  readonly ids: readonly string[] | null;
  /** What each new item says, for the wake (only on a fresh reading, never stored). */
  readonly items?: readonly { readonly id: string; readonly data: string }[];
}

/** The most ids kept of a list. */
const IDS_KEPT = 500;
/** The most characters of one side of a change, in the one-line summary. */
const SIDE_LIMIT = 48;

/** Text as a look keeps it: lines trimmed, runs of blanks squeezed, empty lines gone, bounded. */
export function tidy(text: string, limit = READING_LIMIT * 2): string {
  const lines = text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t  -​]+/g, ' ').trim())
    .filter((line) => line !== '');
  const joined = lines.join('\n');
  return joined.length <= limit ? joined : `${joined.slice(0, limit - 1)}…`;
}

export function reading(text: string, items: Reading['items'] | null = null): Reading {
  const list = items ?? null;
  return {
    text: tidy(text),
    ids: list === null ? null : list.map((item) => item.id).slice(0, IDS_KEPT),
    ...(list === null ? {} : { items: list }),
  };
}

/** A reading as it is stored: its text and ids, never the items' contents. */
export function storedReading(value: Reading): string {
  return JSON.stringify({ text: value.text, ids: value.ids });
}

export function parseReading(raw: string | null): Reading | null {
  if (raw === null || raw === '') return null;
  try {
    const value = JSON.parse(raw) as { text?: unknown; ids?: unknown };
    return {
      text: typeof value.text === 'string' ? value.text : '',
      ids: Array.isArray(value.ids) ? value.ids.map(String) : null,
    };
  } catch {
    return null;
  }
}

const fold = (text: string): string => text.toLocaleLowerCase().replace(/\s+/g, ' ');

/**
 * The first number of a text, read the way a page writes it: "1,234.50",
 * "1.234,50", "2 – 1" (2), "-3.5 %", "€ 12,50". `null` when there is none.
 */
export function firstNumber(text: string): number | null {
  const match = /-?\d+(?:[.,   ]\d{3})*(?:[.,]\d+)?/.exec(text);
  if (match === null) return null;
  let raw = match[0].replace(/[   ]/g, '');
  const dot = raw.lastIndexOf('.');
  const comma = raw.lastIndexOf(',');
  if (dot >= 0 && comma >= 0) {
    // Both: the last one is the decimal mark.
    raw = dot > comma ? raw.replace(/,/g, '') : raw.replace(/\./g, '').replace(',', '.');
  } else if (comma >= 0) {
    // "12,50" is a decimal; "1,234" (three digits after) is a thousand.
    const after = raw.length - comma - 1;
    raw = after === 3 && raw.indexOf(',') === comma ? raw.replace(',', '') : raw.replace(/,/g, '.');
    if ((raw.match(/\./g) ?? []).length > 1) raw = raw.replace(/\.(?=.*\.)/g, '');
  } else if (dot >= 0 && (raw.match(/\./g) ?? []).length > 1) {
    raw = raw.replace(/\./g, '');
  }
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

/** Whether a level test holds for a reading (`changes` and `gains` are not levels). */
export function holds(test: WatchTest, value: Reading): boolean {
  switch (test.kind) {
    case 'appears':
      return fold(value.text).includes(fold(test.text));
    case 'disappears':
      return !fold(value.text).includes(fold(test.text));
    case 'above': {
      const n = firstNumber(value.text);
      return n !== null && n > test.value;
    }
    case 'below': {
      const n = firstNumber(value.text);
      return n !== null && n < test.value;
    }
    default:
      return false;
  }
}

export function isLevel(test: WatchTest): boolean {
  return test.kind !== 'changes' && test.kind !== 'gains';
}

/** Lines of `after` that `before` did not have, and the reverse, in order. */
export function lineDiff(
  before: string,
  after: string,
): { readonly added: string[]; readonly removed: string[] } {
  const was = before === '' ? [] : before.split('\n');
  const now = after === '' ? [] : after.split('\n');
  const count = (lines: string[]) => {
    const map = new Map<string, number>();
    for (const line of lines) map.set(line, (map.get(line) ?? 0) + 1);
    return map;
  };
  const wasCount = count(was);
  const nowCount = count(now);
  const added: string[] = [];
  const removed: string[] = [];
  const seenNow = new Map<string, number>();
  for (const line of now) {
    const n = (seenNow.get(line) ?? 0) + 1;
    seenNow.set(line, n);
    if (n > (wasCount.get(line) ?? 0)) added.push(line);
  }
  const seenWas = new Map<string, number>();
  for (const line of was) {
    const n = (seenWas.get(line) ?? 0) + 1;
    seenWas.set(line, n);
    if (n > (nowCount.get(line) ?? 0)) removed.push(line);
  }
  return { added, removed };
}

export interface Verdict {
  /** Whether the agent is woken (the hold, the window and the ceiling still apply). */
  readonly fires: boolean;
  /** Whether what was read differs from the last reading (the log says "changed"). */
  readonly changed: boolean;
  /** The level test's arm after this look. */
  readonly armed: boolean;
  /** New items of a list (for a wake). */
  readonly added: readonly string[];
  readonly removed: readonly string[];
}

/**
 * What a look means under a test: `baseline` is what the agent was last told
 * (or what the first look learned), `last` the look before, `armed` whether a
 * level test may fire.
 */
export function judge(
  test: WatchTest,
  baseline: Reading,
  last: Reading | null,
  now: Reading,
  armed: boolean,
): Verdict {
  const previous = last ?? baseline;
  const changed = previous.text !== now.text || !sameIds(previous.ids, now.ids);
  const { added, removed } = listDiff(baseline, now);
  if (isLevel(test)) {
    const on = holds(test, now);
    return { fires: on && armed, changed, armed: !on, added, removed };
  }
  if (test.kind === 'gains') return { fires: added.length > 0, changed, armed, added, removed };
  // A list changes when an item comes or goes, and also when one keeps its id but what it
  // says changes (a table's points): its text tells that.
  const differs = added.length > 0 || removed.length > 0 || baseline.text !== now.text;
  return { fires: differs, changed, armed, added, removed };
}

/** The same ids, in any order. */
function sameMembers(a: readonly string[], b: readonly string[]): boolean {
  const set = new Set(a);
  return a.length === b.length && b.every((id) => set.has(id));
}

function sameIds(a: readonly string[] | null, b: readonly string[] | null): boolean {
  if (a === null || b === null) return a === b;
  return a.length === b.length && a.every((id, i) => id === b[i]);
}

/** Items (or, for text, lines) `now` has that `baseline` had not, and the reverse. */
function listDiff(
  baseline: Reading,
  now: Reading,
): { readonly added: string[]; readonly removed: string[] } {
  if (baseline.ids !== null && now.ids !== null) {
    const was = new Set(baseline.ids);
    const is = new Set(now.ids);
    return {
      added: now.ids.filter((id) => !was.has(id)),
      removed: baseline.ids.filter((id) => !is.has(id)),
    };
  }
  return lineDiff(baseline.text, now.text);
}

function clip(text: string, limit = SIDE_LIMIT): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length <= limit ? line : `${line.slice(0, limit - 1)}…`;
}

/**
 * What changed in one line, for the log and the line that starts the turn:
 * the first line that changed, before → after ("Hapoel 0 – 1 Juventus →
 * Hapoel 1 – 1 Juventus"), only the page's own words and an arrow. `null` for a
 * list, which is said as a count.
 */
export function changeLine(before: Reading, after: Reading): string | null {
  // A list that gained or lost items is said as a count; one whose items only changed what
  // they say is said like text, line by line.
  if (before.ids !== null && after.ids !== null && !sameMembers(before.ids, after.ids)) return null;
  const { added, removed } = lineDiff(before.text, after.text);
  const was = removed[0];
  const is = added[0];
  if (was === undefined && is === undefined) return null;
  if (was === undefined) return `→ ${clip(is ?? '')}`;
  if (is === undefined) return `${clip(was)} →`;
  return `${clip(was)} → ${clip(is)}`;
}
