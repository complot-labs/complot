import { describe, expect, it } from 'vitest';
import type { DiffFile, DiffHunk, DiffLine, FileDiff } from '../../../../shared/git';
import { selectionText } from '../../../../shared/line-notes';
import {
  type LineNote,
  MAX_NOTES,
  noteAttachment,
  noteOnFile,
  noteOnLines,
  parseNotes,
  sameRange,
  storedNotes,
  toolPathOf,
} from './notes';
import { buildRows, type FileModel, linesOf, type Metrics, type Row } from './rows';

const METRICS: Metrics = {
  line: 19,
  file: 36,
  hunk: 28,
  note: 40,
  picture: 200,
  space: 12,
  kept: 32,
};

const line = (
  kind: DiffLine['kind'],
  o: number | null,
  n: number | null,
  text: string,
): DiffLine => ({
  kind,
  oldLine: o,
  newLine: n,
  text,
  noNewline: false,
});

const EDIT: DiffHunk = {
  header: '@@ -10,4 +10,5 @@',
  oldStart: 10,
  oldLines: 4,
  newStart: 10,
  newLines: 5,
  section: null,
  lines: [
    line('context', 10, 10, 'const a = 1;'),
    line('del', 11, null, 'const total = price * count;'),
    line('add', null, 11, 'const total = price * quantity;'),
    line('add', null, 12, 'const tax = total * rate;'),
    line('context', 12, 13, 'return total;'),
  ],
};

function model(path: string, hunks: DiffHunk[], binary = false): FileModel {
  const file = {
    path,
    oldPath: null,
    status: 'modified',
    binary,
    added: 2,
    removed: 1,
  } as DiffFile;
  const diff = {
    path,
    oldPath: null,
    status: 'modified',
    binary,
    tooLarge: false,
    bytes: 100,
    hunks,
  } as unknown as FileDiff;
  return { file, state: 'loaded', diff, collapsed: false, expanded: new Map() };
}

const fields = (note: string) => ({
  path: 'src/a.ts',
  toolPath: 'src/a.ts',
  note,
  scope: { kind: 'turn', turnId: 't1' } as const,
  now: 1_000,
});

const unified = buildRows([model('src/a.ts', [EDIT])], 'unified', METRICS).rows;

describe('a note made on the lines of a change', () => {
  it('on added lines: the new side, numbered as the file is now', () => {
    const note = noteOnLines(linesOf(unified, 4, 5, null), fields('Rename quantity')) as LineNote;
    expect(note).toMatchObject({ on: 'new', startLine: 11, endLine: 12 });
    expect(noteAttachment(note)).toEqual({
      kind: 'selection',
      path: 'src/a.ts',
      startLine: 11,
      endLine: 12,
      text: '+const total = price * quantity;\n+const tax = total * rate;',
      note: 'Rename quantity',
    });
    expect(selectionText(noteAttachment(note))).toBe(
      'src/a.ts:11-12\n```\n+const total = price * quantity;\n+const tax = total * rate;\n```\nNote: Rename quantity',
    );
  });

  it('on a removed line: the old side, numbered as the file was', () => {
    const note = noteOnLines(linesOf(unified, 3, 3, null), fields('Keep this')) as LineNote;
    expect(note).toMatchObject({ on: 'removed', startLine: 11, endLine: 11 });
    const attachment = noteAttachment(note);
    expect(attachment).toMatchObject({ on: 'removed', text: '-const total = price * count;' });
    expect(selectionText(attachment).split('\n')[0]).toBe('src/a.ts:11 (removed lines)');
  });

  it('on both sides: numbers of the file as it is now, both sides quoted with their marks', () => {
    const note = noteOnLines(linesOf(unified, 2, 6, null), fields('Simplify')) as LineNote;
    expect(note).toMatchObject({ on: 'new', startLine: 10, endLine: 13 });
    expect(note.quote.split('\n')).toEqual([
      ' const a = 1;',
      '-const total = price * count;',
      '+const total = price * quantity;',
      '+const tax = total * rate;',
      ' return total;',
    ]);
  });

  it('on the left of side-by-side lines: the old line only', () => {
    const split = buildRows([model('src/a.ts', [EDIT])], 'split', METRICS).rows;
    const note = noteOnLines(linesOf(split, 3, 3, 'old'), fields('x')) as LineNote;
    expect(note).toMatchObject({ on: 'removed', startLine: 11, endLine: 11 });
  });

  it('on a file with no lines: the file alone, with no quote', () => {
    const note = noteOnFile({
      ...fields('Smaller, please'),
      path: 'logo.png',
      toolPath: 'logo.png',
    });
    expect(noteAttachment(note)).toEqual({
      kind: 'selection',
      path: 'logo.png',
      startLine: 1,
      endLine: 1,
      text: '',
      note: 'Smaller, please',
      on: 'file',
    });
    expect(selectionText(noteAttachment(note))).toBe('logo.png\nNote: Smaller, please');
  });

  it('keeps a long quote already cut, and the whole note', () => {
    const many = Array.from({ length: 100 }, (_, index) =>
      line('add', null, index + 1, `x${index}`),
    );
    const long = 'w'.repeat(3000);
    const note = noteOnLines(many, fields(long)) as LineNote;
    expect(note.quote.split('\n')).toHaveLength(30);
    expect(note.note).toBe(long);
    expect(note).toMatchObject({ startLine: 1, endLine: 100 });
  });

  it('knows the same lines noted twice', () => {
    const a = noteOnLines(linesOf(unified, 4, 4, null), fields('a')) as LineNote;
    const b = noteOnLines(linesOf(unified, 4, 4, null), fields('b')) as LineNote;
    const c = noteOnLines(linesOf(unified, 4, 5, null), fields('c')) as LineNote;
    expect(sameRange(a, b)).toBe(true);
    expect(sameRange(a, c)).toBe(false);
  });
});

describe('where a kept note is drawn', () => {
  const kinds = (rows: readonly Row[]): string[] => rows.map((row) => row.kind);

  it('under the last line it was written on, in both layouts', () => {
    const note = noteOnLines(linesOf(unified, 3, 4, null), fields('n')) as LineNote;
    const notes = () => [note];
    const one = buildRows([model('src/a.ts', [EDIT])], 'unified', METRICS, {
      hunkActions: () => true,
      notes,
    });
    expect(kinds(one.rows)).toEqual([
      'file',
      'hunk',
      'line',
      'line',
      'line',
      'kept',
      'line',
      'line',
    ]);
    // Its height counts: the rows under it stand lower.
    expect(one.offsets[6]).toBe((one.offsets[5] as number) + METRICS.kept);
    const two = buildRows([model('src/a.ts', [EDIT])], 'split', METRICS, {
      hunkActions: () => true,
      notes,
    });
    expect(kinds(two.rows)).toEqual(['file', 'hunk', 'pair', 'pair', 'kept', 'pair', 'pair']);
  });

  it('nowhere when its line reads differently now, and it stays kept', () => {
    const note = noteOnLines(linesOf(unified, 4, 4, null), fields('n')) as LineNote;
    const changed: DiffHunk = {
      ...EDIT,
      lines: EDIT.lines.map((each) =>
        each.newLine === 11 ? { ...each, text: 'const total = price * amount;' } : each,
      ),
    };
    const rows = buildRows([model('src/a.ts', [changed])], 'unified', METRICS, {
      hunkActions: () => true,
      notes: () => [note],
    }).rows;
    expect(kinds(rows)).not.toContain('kept');
    // What the agent is sent is what was written on.
    expect(noteAttachment(note).text).toBe('+const total = price * quantity;');
  });

  it('a note on a whole file under its notice', () => {
    const note = noteOnFile({ ...fields('n'), path: 'logo.png', toolPath: 'logo.png' });
    const rows = buildRows([model('logo.png', [], true)], 'unified', METRICS, {
      hunkActions: () => true,
      notes: (path) => (path === 'logo.png' ? [note] : []),
    }).rows;
    expect(kinds(rows)).toEqual(['file', 'note', 'kept']);
  });
});

describe('the path the agent is given', () => {
  it('is the diff path when the thread works at the top of the repository', () => {
    expect(toolPathOf('C:/work/app', 'C:\\work\\app\\', 'src/a.ts')).toBe('src/a.ts');
  });

  it('is relative to the thread folder inside it, whole outside it', () => {
    expect(toolPathOf('C:/work/app', 'C:/work/app/web', 'web/src/a.ts')).toBe('src/a.ts');
    expect(toolPathOf('C:/work/app', 'C:/work/app/web', 'api/b.ts')).toBe('C:/work/app/api/b.ts');
  });
});

describe('keeping notes per thread', () => {
  it('reads back what was stored', () => {
    const a = noteOnLines(linesOf(unified, 4, 5, null), fields('first')) as LineNote;
    const b = noteOnLines(linesOf(unified, 3, 3, null), fields('second')) as LineNote;
    const c = noteOnFile({ ...fields('third'), path: 'logo.png', toolPath: 'logo.png' });
    const stored = JSON.parse(JSON.stringify(storedNotes([a, b, c])));
    expect(parseNotes(stored)).toEqual([a, b, c]);
  });

  it('stores nothing for no notes', () => {
    expect(storedNotes([])).toBeNull();
    expect(parseNotes(null)).toEqual([]);
    expect(parseNotes(undefined)).toEqual([]);
  });

  it('leaves out what is damaged and keeps the rest', () => {
    const good = noteOnLines(linesOf(unified, 4, 4, null), fields('kept')) as LineNote;
    const value = {
      version: 1,
      notes: [{ ...good, startLine: 0 }, { ...good, id: '' }, { nonsense: true }, good, good],
    };
    expect(parseNotes(value)).toEqual([good]);
    expect(parseNotes({ version: 2, notes: [good] })).toEqual([]);
  });

  it('keeps at most as many as one message carries', () => {
    const many = Array.from(
      { length: MAX_NOTES + 5 },
      (_, index) => ({ ...noteOnFile(fields(`n${index}`)), id: `id${index}` }) as LineNote,
    );
    expect(parseNotes(storedNotes(many))).toHaveLength(MAX_NOTES);
  });
});
