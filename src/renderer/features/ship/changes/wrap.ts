import type { DiffLine } from '../../../../shared/git';
import { columnsOf, MAX_COLUMNS } from './rows';

/**
 * Where a long line of code is cut to fit the width there is. The cuts are
 * worked out here instead of by the page, so the height of every row is known
 * before it is drawn: the diff is a window over rows of known height.
 */

export interface Wrap {
  /** Where each line on screen starts, after the first: indexes into the line's text. */
  readonly breaks: readonly number[];
  /** How far the lines after the first are set in, in cells: under the line's own code. */
  readonly indent: number;
}

const TAB = 4;
/** Cells a line set in keeps at least, and the least of a line that is filled before it is cut. */
const DEEPEST = 0.4;
const SOONEST = 0.45;

/** Cells of the text's unit at `index`, and how many characters it is made of. */
function unit(text: string, index: number, at: number): { cells: number; length: number } {
  const code = text.charCodeAt(index);
  if (code === 9) return { cells: TAB - (at % TAB), length: 1 };
  // A pair of surrogates is one character (an emoji, mostly) and is as wide as two cells.
  if (code >= 0xd800 && code <= 0xdbff && index + 1 < text.length) return { cells: 2, length: 2 };
  return { cells: code >= 0x1100 ? 2 : 1, length: 1 };
}

const SPACE = /\s/;
const AFTER = /[,;:(){}[\]|&=+\-*/.<>?!]/;

/** The cuts of a text for `cells` cells across; null when it fits. */
export function wrapText(full: string, cells: number): Wrap | null {
  const text = full.length > MAX_COLUMNS ? full.slice(0, MAX_COLUMNS) : full;
  const across = Math.max(8, Math.floor(cells));
  if (columnsOf(text) <= across && !/[\u1100-\uffff]/.test(text)) return null;
  const lead = /^\s*/.exec(text)?.[0] ?? '';
  const indent = Math.min(columnsOf(lead) + 2, Math.floor(across * DEEPEST));
  const breaks: number[] = [];
  let start = 0;
  let room = across;
  while (start < text.length) {
    let used = 0;
    let index = start;
    /** The last place after a space, and after a sign, that leaves a line well filled. */
    let space = -1;
    let sign = -1;
    while (index < text.length) {
      const next = unit(text, index, used);
      if (used + next.cells > room) break;
      used += next.cells;
      index += next.length;
      if (used < room * SOONEST) continue;
      const character = text[index - 1] as string;
      if (SPACE.test(character)) space = index;
      else if (AFTER.test(character)) sign = index;
    }
    if (index >= text.length) break;
    // The space the line would end on hangs past its edge rather than opening the next one.
    if (SPACE.test(text[index] as string)) space = index + 1;
    const cut = space > start ? space : sign > start ? sign : Math.max(index, start + 1);
    if (cut >= text.length) break;
    breaks.push(cut);
    start = cut;
    room = across - indent;
  }
  return breaks.length === 0 ? null : { breaks, indent };
}

const kept = new WeakMap<DiffLine, { readonly cells: number; readonly wrap: Wrap | null }>();

/** The same for a line of the diff, worked out once for a width. */
export function wrapOf(line: DiffLine, cells: number): Wrap | null {
  const known = kept.get(line);
  if (known !== undefined && known.cells === cells) return known.wrap;
  const wrap = wrapText(line.text, cells);
  kept.set(line, { cells, wrap });
  return wrap;
}

/** How many lines on screen it takes. */
export function linesTaken(wrap: Wrap | null): number {
  return wrap === null ? 1 : wrap.breaks.length + 1;
}
