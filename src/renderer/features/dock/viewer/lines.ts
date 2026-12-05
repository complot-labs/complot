/**
 * A file's text as lines, without copying it: where each line starts, which
 * lines a scroll position shows, where a search matches. Built once per text;
 * everything the view asks afterwards is a lookup. Nothing here knows React.
 */

export interface LineIndex {
  readonly text: string;
  /** The offset of the first character of each line. */
  readonly starts: Uint32Array;
  /** A text that ends with a line break has one more, empty, line: as an editor shows it. */
  readonly count: number;
}

export function buildLineIndex(text: string): LineIndex {
  let count = 1;
  for (let at = text.indexOf('\n'); at !== -1; at = text.indexOf('\n', at + 1)) count++;
  const starts = new Uint32Array(count);
  let line = 1;
  for (let at = text.indexOf('\n'); at !== -1; at = text.indexOf('\n', at + 1)) {
    starts[line++] = at + 1;
  }
  return { text, starts, count };
}

/** How many lines a text has, without keeping where they start. */
export function countLines(text: string): number {
  let count = 1;
  for (let at = text.indexOf('\n'); at !== -1; at = text.indexOf('\n', at + 1)) count++;
  return count;
}

/** The index of the first `limit` lines only: for a file with more lines than a view can hold. */
export function headOf(index: LineIndex, limit: number): LineIndex {
  if (index.count <= limit) return index;
  return {
    text: index.text.slice(0, (index.starts[limit] as number) - 1),
    starts: index.starts.subarray(0, limit),
    count: limit,
  };
}

/** Where a line (0-based) ends, before its line break. */
export function lineEnd(index: LineIndex, line: number): number {
  return line + 1 < index.count ? (index.starts[line + 1] as number) - 1 : index.text.length;
}

/** The text of a line (0-based), without its line break. */
export function lineText(index: LineIndex, line: number): string {
  if (line < 0 || line >= index.count) return '';
  return index.text.slice(index.starts[line] as number, lineEnd(index, line));
}

/** The text of whole lines, 1-based and inclusive, without the last line break. */
export function linesText(index: LineIndex, startLine: number, endLine: number): string {
  const first = clamp(Math.min(startLine, endLine), 1, index.count) - 1;
  const last = clamp(Math.max(startLine, endLine), 1, index.count) - 1;
  return index.text.slice(index.starts[first] as number, lineEnd(index, last));
}

/** The line (0-based) that holds an offset. */
export function lineOfOffset(index: LineIndex, offset: number): number {
  let low = 0;
  let high = index.count - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if ((index.starts[middle] as number) <= offset) low = middle;
    else high = middle - 1;
  }
  return low;
}

export interface Position {
  /** 1-based. */
  readonly line: number;
  /** 1-based. */
  readonly column: number;
}

export function positionOf(index: LineIndex, offset: number): Position {
  const at = clamp(offset, 0, index.text.length);
  const line = lineOfOffset(index, at);
  return { line: line + 1, column: at - (index.starts[line] as number) + 1 };
}

/** The offset of a 1-based line and column; both are brought inside the text. */
export function offsetOf(index: LineIndex, line: number, column = 1): number {
  const at = clamp(line, 1, index.count) - 1;
  const start = index.starts[at] as number;
  return clamp(start + column - 1, start, lineEnd(index, at));
}

function clamp(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(high, value));
}

// ------------------------------------------------------------------ the window

export interface LineWindow {
  /** First line drawn (0-based). */
  readonly first: number;
  /** One past the last line drawn. */
  readonly last: number;
}

export interface WindowInput {
  readonly scrollTop: number;
  readonly viewport: number;
  readonly lineHeight: number;
  readonly count: number;
  /** Lines drawn beyond each edge, so a scroll shows text at once. */
  readonly overscan?: number;
  /** The window moves in steps of this many lines, so most scroll events change nothing. */
  readonly step?: number;
}

/**
 * The lines to draw for a scroll position. However long the file, at most
 * `viewport / lineHeight + 2 * overscan + step + 1` lines.
 */
export function windowOf({
  scrollTop,
  viewport,
  lineHeight,
  count,
  overscan = 12,
  step = 8,
}: WindowInput): LineWindow {
  if (count <= 0 || lineHeight <= 0) return { first: 0, last: 0 };
  const top = Math.floor(Math.max(0, scrollTop) / lineHeight);
  const inSight = Math.ceil(Math.max(0, viewport) / lineHeight) + 1;
  // Both ends follow the same step, so the window changes once per step, not once per end.
  const base = Math.floor(top / step) * step;
  const first = clamp(base - overscan, 0, count);
  const last = clamp(base + step + inSight + overscan, first, count);
  return { first, last };
}

// ---------------------------------------------------------------------- search

export interface Matches {
  /** Offsets where the words start, in order. */
  readonly starts: readonly number[];
  /** How long each match is. */
  readonly length: number;
  /** There are more than were counted. */
  readonly capped: boolean;
}

export const NO_MATCHES: Matches = { starts: [], length: 0, capped: false };

function escapeForSearch(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Every place `query` appears, up to `cap`. Case is ignored unless `matchCase`. */
export function findAll(
  text: string,
  query: string,
  options: { readonly cap?: number; readonly matchCase?: boolean } = {},
): Matches {
  if (query === '') return NO_MATCHES;
  const cap = options.cap ?? 1000;
  const pattern = new RegExp(escapeForSearch(query), options.matchCase === true ? 'g' : 'gi');
  const starts: number[] = [];
  let capped = false;
  for (let match = pattern.exec(text); match !== null; match = pattern.exec(text)) {
    if (starts.length >= cap) {
      capped = true;
      break;
    }
    starts.push(match.index);
    // A match of no width (never with an escaped query) must not stall the loop.
    if (match[0].length === 0) pattern.lastIndex++;
  }
  return { starts, length: query.length, capped };
}

/** The index of the first match that starts at or after `offset`; `starts.length` when none does. */
export function firstMatchFrom(starts: readonly number[], offset: number): number {
  let low = 0;
  let high = starts.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((starts[middle] as number) < offset) low = middle + 1;
    else high = middle;
  }
  return low;
}

export interface Hit {
  /** Columns in the line, 0-based; `to` is one past the end. */
  readonly from: number;
  readonly to: number;
  readonly active: boolean;
}

/** The matches inside one line (0-based), as columns of that line. */
export function hitsInLine(
  index: LineIndex,
  line: number,
  matches: Matches,
  activeMatch: number,
): readonly Hit[] {
  if (matches.starts.length === 0) return NO_HITS;
  const start = index.starts[line] as number;
  const end = lineEnd(index, line);
  const hits: Hit[] = [];
  for (let at = firstMatchFrom(matches.starts, start); at < matches.starts.length; at++) {
    const offset = matches.starts[at] as number;
    if (offset >= end) break;
    hits.push({
      from: offset - start,
      to: Math.min(end, offset + matches.length) - start,
      active: at === activeMatch,
    });
  }
  return hits.length === 0 ? NO_HITS : hits;
}

const NO_HITS: readonly Hit[] = [];

/** A run of a line: its text, the highlighter's scope, and whether a match covers it. */
export interface Run {
  readonly text: string;
  readonly scope: string;
  /** 0 none, 1 a match, 2 the selected match. */
  readonly hit: 0 | 1 | 2;
}

/** A line's colored runs cut where matches begin and end. */
export function paintLine(
  tokens: readonly (readonly [text: string, scope: string])[],
  hits: readonly Hit[],
): Run[] {
  const runs: Run[] = [];
  let column = 0;
  let next = 0;
  for (const [text, scope] of tokens) {
    let from = 0;
    while (from < text.length) {
      while (next < hits.length && (hits[next] as Hit).to <= column + from) next++;
      const hit = hits[next];
      const at = column + from;
      if (hit === undefined || hit.from >= column + text.length) {
        runs.push({ text: text.slice(from), scope, hit: 0 });
        break;
      }
      if (hit.from > at) {
        runs.push({ text: text.slice(from, hit.from - column), scope, hit: 0 });
        from = hit.from - column;
        continue;
      }
      const to = Math.min(text.length, hit.to - column);
      runs.push({ text: text.slice(from, to), scope, hit: hit.active ? 2 : 1 });
      from = to;
    }
    column += text.length;
  }
  return runs;
}

// ------------------------------------------------------------------ go to line

/** `12`, `12:4` or `12,4`: a line and maybe a column, both 1-based. Null for anything else. */
export function parsePosition(text: string): { line: number; column: number | null } | null {
  const match = /^\s*(\d{1,8})(?:\s*[:,]\s*(\d{1,6}))?\s*$/.exec(text);
  if (match === null) return null;
  const line = Number(match[1]);
  if (line < 1) return null;
  const column = match[2] === undefined ? null : Math.max(1, Number(match[2]));
  return { line, column };
}

// ----------------------------------------------------------------- indentation

/** What one level of indentation is in this text: a tab, or the narrowest run of spaces it uses. */
export function detectIndent(text: string): string {
  let tabs = 0;
  let spaces = 0;
  let narrowest = Number.POSITIVE_INFINITY;
  let line = 0;
  for (let start = 0; start < text.length && line < 2000; line++) {
    const code = text.charCodeAt(start);
    if (code === 9) tabs++;
    else if (code === 32) {
      let width = 1;
      while (text.charCodeAt(start + width) === 32) width++;
      // One space is alignment (a comment's ` * `), not a level.
      if (width >= 2 && text.charCodeAt(start + width) !== 10) {
        spaces++;
        if (width < narrowest) narrowest = width;
      }
    }
    const end = text.indexOf('\n', start);
    if (end === -1) break;
    start = end + 1;
  }
  if (tabs > spaces) return '\t';
  if (spaces === 0) return '  ';
  return ' '.repeat(narrowest >= 8 ? 8 : narrowest >= 4 ? 4 : narrowest === 3 ? 3 : 2);
}

export interface TextEdit {
  /** The part of the text to replace. */
  readonly from: number;
  readonly to: number;
  readonly insert: string;
  /** Where the selection is afterwards. */
  readonly selectFrom: number;
  readonly selectTo: number;
}

/**
 * Tab and Shift+Tab over a selection: every line it touches gains or loses
 * one level. Returned as one replacement, so the field's own undo takes it back.
 */
export function shiftLines(
  text: string,
  selectFrom: number,
  selectTo: number,
  indent: string,
  outdent: boolean,
): TextEdit {
  const from = text.lastIndexOf('\n', Math.max(0, selectFrom - 1)) + 1;
  // A selection that ends at the start of a line does not include that line.
  const reach = selectTo > selectFrom && text[selectTo - 1] === '\n' ? selectTo - 1 : selectTo;
  const nextBreak = text.indexOf('\n', reach);
  const to = nextBreak === -1 ? text.length : nextBreak;
  const lines = text.slice(from, to).split('\n');
  let firstDelta = 0;
  let total = 0;
  const changed = lines.map((line, at) => {
    let delta = 0;
    let next = line;
    if (outdent) {
      if (line.startsWith('\t')) {
        next = line.slice(1);
        delta = -1;
      } else {
        const width = indent === '\t' ? 4 : indent.length;
        let remove = 0;
        while (remove < width && line[remove] === ' ') remove++;
        next = line.slice(remove);
        delta = -remove;
      }
    } else if (line !== '' || lines.length === 1) {
      next = indent + line;
      delta = indent.length;
    }
    if (at === 0) firstDelta = delta;
    total += delta;
    return next;
  });
  const start = Math.max(from, selectFrom + firstDelta);
  return {
    from,
    to,
    insert: changed.join('\n'),
    selectFrom: start,
    selectTo: Math.max(start, selectTo + total),
  };
}

/** The white space a line starts with. */
export function leadingSpace(text: string, lineStart: number): string {
  let end = lineStart;
  while (text[end] === ' ' || text[end] === '\t') end++;
  return text.slice(lineStart, end);
}
