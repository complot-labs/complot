/**
 * What a tool asks on the screen of its terminal, read as the choices it is. Only where the
 * computer already says that it asks (`DeskState` `needs`), and only a list with the tool's own
 * numbers and its own mark on one of them: anything else stays what it is, a screen.
 */

export interface ScreenChoice {
  /** The tool's own number for it, from 1. */
  readonly number: number;
  readonly label: string;
}

export interface ScreenQuestion {
  readonly choices: readonly ScreenChoice[];
  /** The number the tool's mark stands on. */
  readonly at: number;
}

const ROW = /^[\s│|]*([❯›▶▸>→*●]?)\s*(\d)[.)]\s+(\S.*?)[\s│|]*$/u;
/** A long choice goes on in the next row, under its own words. */
const GOES_ON = /^[\s│|]{4,}(\S.*?)[\s│|]*$/u;
/** The line of help under a list is no choice of it. */
const HELP = /^(?:esc|enter|tab|ctrl|space|↑|↓|press|use)\b/iu;

/** Reads the last list on the screen; null when there is none, or it is not surely one. */
export function questionOn(rows: readonly string[]): ScreenQuestion | null {
  for (let end = rows.length; end > 0; ) {
    // From the foot up: the last row of a list, then the list it is in.
    const last = rows.slice(0, end).findLastIndex((row) => ROW.test(row));
    if (last < 0) return null;
    const found = listEndingAt(rows, last);
    if (found !== null) return found;
    end = last;
  }
  return null;
}

function listEndingAt(rows: readonly string[], last: number): ScreenQuestion | null {
  const choices: ScreenChoice[] = [];
  const marked: number[] = [];
  const under = GOES_ON.exec(rows[last + 1] ?? '')?.[1];
  let more: string[] = under === undefined || HELP.test(under) ? [] : [under];
  for (let index = last; index >= 0; index--) {
    const row = rows[index] ?? '';
    const read = ROW.exec(row);
    if (read === null) {
      const next = GOES_ON.exec(row)?.[1];
      if (next === undefined || more.length > 1) return null;
      more = [next, ...more];
      continue;
    }
    const [, mark = '', digit = '', words = ''] = read;
    const number = Number(digit);
    const below = choices[0];
    if (below !== undefined && number !== below.number - 1) return null;
    choices.unshift({ number, label: [words, ...more].join(' ') });
    more = [];
    if (mark !== '') marked.push(number);
    if (number === 1) break;
  }
  const [at] = marked;
  if (choices[0]?.number !== 1 || choices.length < 2 || marked.length !== 1) return null;
  return at === undefined ? null : { choices, at };
}

/** The keys that take the mark from where it is to a choice, one at a time. */
export function stepsTo(question: ScreenQuestion, number: number): readonly ('up' | 'down')[] {
  const by = number - question.at;
  return Array.from({ length: Math.abs(by) }, () => (by < 0 ? 'up' : 'down'));
}

/** What a key sends with Control held: a letter's place in the alphabet. */
export function withControl(text: string): string {
  const code = text.toUpperCase().charCodeAt(0);
  return code >= 0x40 && code <= 0x5f ? String.fromCharCode(code & 0x1f) : text;
}
