import type { DiffFile, DiffHunk, DiffLine, FileDiff } from '../../../../shared/git';
import { mediaKindOf } from '../../../../shared/media';
import { wordDiff } from '../../thread/diff';
import { anchoredAt, type LineNote } from './notes';
import { linesTaken, type Wrap, wrapOf } from './wrap';

/**
 * The diff as a flat list of rows of known height: what the viewer draws a
 * window of. Files follow one another; each is a header, then per hunk a
 * header row (what is hidden above it, the section, its actions) and its
 * lines. Pure, so the layout and its arithmetic are tested without a screen.
 */

export type Layout = 'unified' | 'split';

/** Character ranges inside a line: [start, end). */
export type Marks = readonly (readonly [number, number])[];

export type FileState =
  /** Not asked yet. */
  | 'pending'
  | 'loading'
  | 'loaded'
  | 'failed'
  /** Big enough that it waits for the person to ask. */
  | 'deferred';

export interface FileModel {
  readonly file: DiffFile;
  readonly state: FileState;
  readonly diff: FileDiff | null;
  readonly collapsed: boolean;
  /** Unchanged lines shown above a hunk, by hunk index, once the person asked for them. */
  readonly expanded: ReadonlyMap<number, readonly DiffLine[]>;
}

export interface Metrics {
  readonly line: number;
  readonly file: number;
  readonly hunk: number;
  readonly note: number;
  /** A changed picture, seen in place of lines. */
  readonly picture: number;
  readonly space: number;
  /** A kept review note under its lines. */
  readonly kept: number;
}

export type NoteKind = 'loading' | 'binary' | 'picture' | 'large' | 'deferred' | 'empty' | 'failed';

interface Base {
  readonly key: string;
  readonly fileIndex: number;
  readonly path: string;
}

export type Row =
  | (Base & { readonly kind: 'file' })
  | (Base & {
      readonly kind: 'hunk';
      readonly hunkIndex: number;
      readonly hunk: DiffHunk;
      /** Unchanged lines hidden above this hunk (0 once shown, or when there are none). */
      readonly hidden: number;
    })
  | (Base & {
      readonly kind: 'line';
      readonly hunkIndex: number;
      readonly line: DiffLine;
      readonly marks: Marks | null;
      /** Where the line is cut to fit; null when it is one line on screen. */
      readonly wrap: Wrap | null;
    })
  | (Base & {
      readonly kind: 'pair';
      readonly hunkIndex: number;
      readonly left: DiffLine | null;
      readonly right: DiffLine | null;
      readonly leftMarks: Marks | null;
      readonly rightMarks: Marks | null;
      readonly leftWrap: Wrap | null;
      readonly rightWrap: Wrap | null;
    })
  | (Base & { readonly kind: 'note'; readonly note: NoteKind })
  /** A review note the person kept, under the line it was written on. */
  | (Base & { readonly kind: 'kept'; readonly kept: LineNote })
  | (Base & { readonly kind: 'space' });

export interface RowModel {
  readonly rows: readonly Row[];
  /** `offsets[i]` is the top of row `i`; the last entry is the total height. */
  readonly offsets: Float64Array;
  /** The longest shown line, in character cells; 0 when long lines wrap (nothing is out of sight). */
  readonly columns: number;
  /** Row index of each file's header, by path. */
  readonly fileRows: ReadonlyMap<string, number>;
  /** Digits of the widest line number. */
  readonly digits: number;
}

/** What stands before a line's code: its numbers (each in `digits` cells and 16 px) and its sign. */
export function gutterOf(layout: Layout, digits: number, char: number): number {
  return (layout === 'unified' ? 2 : 1) * (digits * char + 16) + char * 2;
}

/** The air kept after a wrapped line's last cell, in px. */
const END_AIR = 8;

/** Lines longer than this are cut for display; nobody reads them and they cost layout. */
export const MAX_COLUMNS = 2000;
const TAB = 4;

export function columnsOf(text: string): number {
  if (!text.includes('\t')) return text.length;
  let columns = 0;
  for (let index = 0; index < text.length; index++) {
    columns += text.charCodeAt(index) === 9 ? TAB - (columns % TAB) : 1;
  }
  return columns;
}

/** Lines of the new side hidden above a hunk, given the hunk before it. */
export function hiddenAbove(hunk: DiffHunk, previous: DiffHunk | null): number {
  // A side with no lines names the line the change sits after, not its first line.
  const before = hunk.newLines === 0 ? hunk.newStart : hunk.newStart - 1;
  if (previous === null) return Math.max(0, before);
  const end =
    previous.newLines === 0 ? previous.newStart : previous.newStart + previous.newLines - 1;
  return Math.max(0, before - end);
}

const markCache = new WeakMap<DiffHunk, ReadonlyMap<DiffLine, Marks>>();

/** Word-level emphasis: each removed line paired with the added line that replaced it. */
export function marksOf(hunk: DiffHunk): ReadonlyMap<DiffLine, Marks> {
  const known = markCache.get(hunk);
  if (known !== undefined) return known;
  const marks = new Map<DiffLine, Marks>();
  const { lines } = hunk;
  let index = 0;
  while (index < lines.length) {
    if (lines[index]?.kind !== 'del') {
      index++;
      continue;
    }
    const delStart = index;
    while (lines[index]?.kind === 'del') index++;
    const addStart = index;
    while (lines[index]?.kind === 'add') index++;
    const pairs = Math.min(addStart - delStart, index - addStart);
    for (let pair = 0; pair < pairs; pair++) {
      const removed = lines[delStart + pair] as DiffLine;
      const added = lines[addStart + pair] as DiffLine;
      if (removed.text.length > MAX_COLUMNS || added.text.length > MAX_COLUMNS) continue;
      const found = wordDiff(removed.text, added.text);
      if (found === null) continue;
      if (found.a.length > 0) marks.set(removed, found.a);
      if (found.b.length > 0) marks.set(added, found.b);
    }
  }
  markCache.set(hunk, marks);
  return marks;
}

export interface RowOptions {
  /**
   * Whether the hunks of a file have actions of their own (stage, discard).
   * Without them a hunk with nothing hidden above it and no section has
   * nothing to say, so it gets no row.
   */
  readonly hunkActions: (path: string) => boolean;
  /** The review notes kept on a file: each is drawn under the line it was written on. */
  readonly notes?: (path: string) => readonly LineNote[];
  /** Long lines wrap in the room one side of the diff has, in px, with cells `char` px wide. */
  readonly wrap?: { readonly room: number; readonly char: number } | null;
}

/** Digits of the widest line number the hunks can show. */
function digitsOf(files: readonly FileModel[]): number {
  let highest = 0;
  for (const { diff, collapsed } of files) {
    if (diff === null || collapsed) continue;
    for (const hunk of diff.hunks) {
      highest = Math.max(
        highest,
        hunk.oldStart + hunk.oldLines - 1,
        hunk.newStart + hunk.newLines - 1,
      );
    }
  }
  return Math.max(2, String(highest).length);
}

export function buildRows(
  files: readonly FileModel[],
  layout: Layout,
  metrics: Metrics,
  options: RowOptions = { hunkActions: () => true },
): RowModel {
  const rows: Row[] = [];
  const heights: number[] = [];
  const fileRows = new Map<string, number>();
  let columns = 0;
  const digits = digitsOf(files);
  const wrapping = options.wrap ?? null;
  const cells =
    wrapping === null
      ? 0
      : Math.floor(
          (wrapping.room - gutterOf(layout, digits, wrapping.char) - END_AIR) / wrapping.char,
        );
  const cut = (line: DiffLine | null): Wrap | null =>
    line === null || cells <= 0 ? null : wrapOf(line, cells);
  const push = (row: Row, height: number): void => {
    rows.push(row);
    heights.push(height);
  };
  const see = (line: DiffLine): void => {
    if (cells > 0) return;
    const width = Math.min(MAX_COLUMNS, columnsOf(line.text));
    if (width > columns) columns = width;
  };

  files.forEach((model, fileIndex) => {
    const { path } = model.file;
    const base = { fileIndex, path };
    if (fileIndex > 0) push({ ...base, kind: 'space', key: `s:${path}` }, metrics.space);
    fileRows.set(path, rows.length);
    push({ ...base, kind: 'file', key: `f:${path}` }, metrics.file);
    if (model.collapsed) return;

    // Each kept note is drawn once, under the first line that is still its own.
    const notes = options.notes?.(path) ?? [];
    const placed = new Set<string>();
    const keep = (note: LineNote): void => {
      placed.add(note.id);
      push({ ...base, kind: 'kept', key: `k:${note.id}`, kept: note }, metrics.kept);
    };
    const under = (line: DiffLine | null): void => {
      if (line === null || notes.length === 0) return;
      for (const note of notes) {
        if (!placed.has(note.id) && note.on !== 'file' && anchoredAt(note, line)) keep(note);
      }
    };
    const onFile = (): void => {
      for (const note of notes) if (note.on === 'file') keep(note);
    };

    const diff = model.diff;
    // What stands in for the lines when there are none to show.
    const instead: NoteKind | null =
      model.state === 'failed'
        ? 'failed'
        : model.state === 'deferred'
          ? 'deferred'
          : model.file.binary || diff?.binary
            ? mediaKindOf(path) === 'image'
              ? 'picture'
              : 'binary'
            : diff === null
              ? 'loading'
              : diff.tooLarge
                ? 'large'
                : diff.hunks.length === 0
                  ? 'empty'
                  : null;
    if (instead !== null || diff === null) {
      push(
        { ...base, kind: 'note', key: `n:${path}`, note: instead ?? 'loading' },
        instead === 'picture' ? metrics.picture : metrics.note,
      );
      onFile();
      return;
    }
    onFile();

    diff.hunks.forEach((hunk, hunkIndex) => {
      const shown = model.expanded.get(hunkIndex);
      const hidden = shown !== undefined ? 0 : hiddenAbove(hunk, diff.hunks[hunkIndex - 1] ?? null);
      const says = hidden > 0 || (hunk.section !== null && hunk.section !== '');
      if (says || options.hunkActions(path)) {
        push(
          { ...base, kind: 'hunk', key: `h:${path}:${hunkIndex}`, hunkIndex, hunk, hidden },
          metrics.hunk,
        );
      }
      const marks = marksOf(hunk);
      const lines = shown === undefined ? hunk.lines : [...shown, ...hunk.lines];
      if (layout === 'unified') {
        for (const line of lines) {
          see(line);
          const wrap = cut(line);
          push(
            {
              ...base,
              kind: 'line',
              key: `l:${path}:${line.oldLine ?? ''}:${line.newLine ?? ''}`,
              hunkIndex,
              line,
              marks: marks.get(line) ?? null,
              wrap,
            },
            metrics.line * linesTaken(wrap),
          );
          under(line);
        }
        return;
      }
      let index = 0;
      while (index < lines.length) {
        const line = lines[index] as DiffLine;
        if (line.kind === 'context') {
          see(line);
          const wrap = cut(line);
          push(
            {
              ...base,
              kind: 'pair',
              key: `p:${path}:${line.oldLine ?? ''}:${line.newLine ?? ''}`,
              hunkIndex,
              left: line,
              right: line,
              leftMarks: null,
              rightMarks: null,
              leftWrap: wrap,
              rightWrap: wrap,
            },
            metrics.line * linesTaken(wrap),
          );
          under(line);
          index++;
          continue;
        }
        const delStart = index;
        while (lines[index]?.kind === 'del') index++;
        const addStart = index;
        while (lines[index]?.kind === 'add') index++;
        const dels = addStart - delStart;
        const adds = index - addStart;
        for (let pair = 0; pair < Math.max(dels, adds); pair++) {
          const left = pair < dels ? (lines[delStart + pair] as DiffLine) : null;
          const right = pair < adds ? (lines[addStart + pair] as DiffLine) : null;
          if (left !== null) see(left);
          if (right !== null) see(right);
          const leftWrap = cut(left);
          const rightWrap = cut(right);
          push(
            {
              ...base,
              kind: 'pair',
              key: `p:${path}:${left?.oldLine ?? ''}:${right?.newLine ?? ''}`,
              hunkIndex,
              left,
              right,
              leftMarks: left === null ? null : (marks.get(left) ?? null),
              rightMarks: right === null ? null : (marks.get(right) ?? null),
              leftWrap,
              rightWrap,
            },
            metrics.line * Math.max(linesTaken(leftWrap), linesTaken(rightWrap)),
          );
          under(left);
          under(right);
        }
      }
    });
  });

  const offsets = new Float64Array(rows.length + 1);
  for (let index = 0; index < heights.length; index++) {
    offsets[index + 1] = (offsets[index] as number) + (heights[index] as number);
  }
  return { rows, offsets, columns, fileRows, digits };
}

/** The index of the row that contains the offset `y` (binary search over the tops). */
/** What a row shows and where: two rows with the same answer are the same line of the same file. */
function shown(row: Row | undefined): string | null {
  if (row === undefined) return null;
  if (row.kind === 'line') return `${row.key}\n${row.line.kind}\n${row.line.text}`;
  if (row.kind === 'pair') {
    return `${row.key}\n${row.left?.text ?? ''}\n${row.right?.text ?? ''}`;
  }
  return `${row.kind}:${row.key}`;
}

/**
 * Whether rows `from..to` hold the same lines in both lists. The diff is read again
 * whenever the tree is looked at; a selection made on one list still means the same
 * on the other only while this holds.
 */
export function sameLines(
  before: readonly Row[],
  after: readonly Row[],
  from: number,
  to: number,
): boolean {
  for (let index = from; index <= to; index++) {
    const was = shown(before[index]);
    if (was === null || was !== shown(after[index])) return false;
  }
  return true;
}

export function rowAt(offsets: Float64Array, y: number): number {
  let low = 0;
  let high = offsets.length - 2;
  if (high < 0) return 0;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if ((offsets[middle] as number) <= y) low = middle;
    else high = middle - 1;
  }
  return low;
}

export interface FindMatch {
  readonly row: number;
  /** Which text of the row: the only one in unified, old or new side by side. */
  readonly side: 'line' | 'left' | 'right';
  readonly start: number;
  readonly end: number;
}

/** Every place the words appear in the shown lines, top to bottom. Case is ignored. */
export function findMatches(rows: readonly Row[], query: string, limit = 5000): FindMatch[] {
  const needle = query.toLowerCase();
  const matches: FindMatch[] = [];
  if (needle === '') return matches;
  const scan = (row: number, side: FindMatch['side'], text: string): void => {
    const hay = text.toLowerCase();
    let from = 0;
    while (matches.length < limit) {
      const at = hay.indexOf(needle, from);
      if (at < 0) return;
      matches.push({ row, side, start: at, end: at + needle.length });
      from = at + needle.length;
    }
  };
  for (let index = 0; index < rows.length && matches.length < limit; index++) {
    const row = rows[index] as Row;
    if (row.kind === 'line') scan(index, 'line', row.line.text);
    else if (row.kind === 'pair') {
      if (row.left !== null) scan(index, 'left', row.left.text);
      // An unchanged line is one line shown twice: it matches once.
      if (row.right !== null && row.right !== row.left) scan(index, 'right', row.right.text);
    }
  }
  return matches;
}

/** The lines a selection of rows covers, on the side the person picked. */
export function linesOf(
  rows: readonly Row[],
  from: number,
  to: number,
  side: 'old' | 'new' | null,
): DiffLine[] {
  const lines: DiffLine[] = [];
  for (let index = Math.min(from, to); index <= Math.max(from, to); index++) {
    const row = rows[index];
    if (row === undefined) continue;
    if (row.kind === 'line') lines.push(row.line);
    else if (row.kind === 'pair') {
      const line = side === 'old' ? row.left : (row.right ?? row.left);
      if (line !== null && lines.at(-1) !== line) lines.push(line);
    }
  }
  return lines;
}

/** Unchanged lines `from..to` (1-based, inclusive) of a file's text, as context lines. */
export function contextLines(
  text: string,
  from: number,
  to: number,
  oldOffset: number,
): DiffLine[] {
  const all = text.split('\n');
  const lines: DiffLine[] = [];
  for (let number = Math.max(1, from); number <= to && number <= all.length; number++) {
    const raw = all[number - 1] as string;
    lines.push({
      kind: 'context',
      oldLine: number + oldOffset,
      newLine: number,
      text: raw.endsWith('\r') ? raw.slice(0, -1) : raw,
      noNewline: false,
    });
  }
  return lines;
}
