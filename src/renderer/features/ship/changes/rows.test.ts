import { describe, expect, it } from 'vitest';
import type { DiffFile, DiffHunk, DiffLine, FileDiff } from '../../../../shared/git';
import { noteTarget } from './notes';
import {
  buildRows,
  contextLines,
  type FileModel,
  findMatches,
  gutterOf,
  hiddenAbove,
  linesOf,
  type Metrics,
  marksOf,
  type Row,
  rowAt,
  sameLines,
} from './rows';
import { filterFiles, nameOf, treeOrder, treeRows } from './tree';

const METRICS: Metrics = {
  line: 19,
  file: 36,
  hunk: 28,
  note: 40,
  picture: 200,
  space: 12,
  kept: 32,
};

const ctx = (n: number, o: number, text: string): DiffLine => ({
  kind: 'context',
  oldLine: o,
  newLine: n,
  text,
  noNewline: false,
});
const add = (n: number, text: string): DiffLine => ({
  kind: 'add',
  oldLine: null,
  newLine: n,
  text,
  noNewline: false,
});
const del = (o: number, text: string): DiffLine => ({
  kind: 'del',
  oldLine: o,
  newLine: null,
  text,
  noNewline: false,
});

function hunk(oldStart: number, newStart: number, lines: DiffLine[]): DiffHunk {
  return {
    header: `@@ -${oldStart} +${newStart} @@`,
    oldStart,
    oldLines: lines.filter((line) => line.kind !== 'add').length,
    newStart,
    newLines: lines.filter((line) => line.kind !== 'del').length,
    section: null,
    lines,
  };
}

function file(path: string, overrides: Partial<DiffFile> = {}): DiffFile {
  return {
    path,
    oldPath: null,
    status: 'modified',
    binary: false,
    added: 1,
    removed: 1,
    ...overrides,
  } as DiffFile;
}

function model(
  path: string,
  hunks: DiffHunk[] | null,
  overrides: Partial<FileModel> = {},
): FileModel {
  const diff: FileDiff | null =
    hunks === null
      ? null
      : ({
          path,
          oldPath: null,
          status: 'modified',
          binary: false,
          tooLarge: false,
          bytes: 0,
          added: 0,
          removed: 0,
          hunks,
        } as FileDiff);
  return {
    file: file(path),
    state: hunks === null ? 'loading' : 'loaded',
    diff,
    collapsed: false,
    expanded: new Map(),
    ...overrides,
  };
}

/** A hunk at lines 10-13: one line replaced by two, between two unchanged lines. */
const EDIT = hunk(10, 10, [
  ctx(10, 10, 'const a = 1;'),
  del(11, 'const total = price * count;'),
  add(11, 'const total = price * quantity;'),
  add(12, 'const tax = total * rate;'),
  ctx(13, 12, 'return total;'),
]);

const kinds = (rows: readonly Row[]): string[] => rows.map((row) => row.kind);

describe('rows of the diff', () => {
  it('lays a file out as its header, a hunk row and one row per line', () => {
    const built = buildRows([model('src/a.ts', [EDIT])], 'unified', METRICS);
    expect(kinds(built.rows)).toEqual(['file', 'hunk', 'line', 'line', 'line', 'line', 'line']);
    expect(built.fileRows.get('src/a.ts')).toBe(0);
    // Tops are the running sum of the heights.
    expect([...built.offsets]).toEqual([0, 36, 64, 83, 102, 121, 140, 159]);
    expect(built.digits).toBe(2);
    expect(built.columns).toBe('const total = price * quantity;'.length);
  });

  it('pairs removed and added lines side by side', () => {
    const built = buildRows([model('src/a.ts', [EDIT])], 'split', METRICS);
    expect(kinds(built.rows)).toEqual(['file', 'hunk', 'pair', 'pair', 'pair', 'pair']);
    const pairs = built.rows.filter((row) => row.kind === 'pair');
    expect(pairs.map((row) => [row.left?.text ?? null, row.right?.text ?? null])).toEqual([
      ['const a = 1;', 'const a = 1;'],
      ['const total = price * count;', 'const total = price * quantity;'],
      [null, 'const tax = total * rate;'],
      ['return total;', 'return total;'],
    ]);
  });

  it('makes a row as tall as the lines its code is cut into, and leaves nothing out of sight', () => {
    // 47 cells of code: 11 cells of numbers and sign before it, 16 px of air by number, 8 at the end.
    const long = 'const total = lines.reduce((sum, line) => sum + line.price * line.quantity, 0);';
    const files = [model('src/a.ts', [hunk(1, 1, [ctx(1, 1, 'a'), del(2, 'b'), add(2, long)])])];
    const char = 7;
    const room = 47 * char + gutterOf('unified', 2, char) + 8;
    const built = buildRows(files, 'unified', METRICS, {
      hunkActions: () => false,
      wrap: { room, char },
    });
    const heights = [...built.offsets]
      .slice(1)
      .map((top, index) => top - (built.offsets[index] ?? 0));
    expect(heights).toEqual([36, 19, 19, 38]);
    expect(built.columns).toBe(0);
    const last = built.rows.at(-1);
    // The space it is cut after hangs past the edge.
    expect(last?.kind === 'line' && last.wrap?.breaks).toEqual([48]);

    // Side by side a pair is as tall as the taller of its two.
    const half = buildRows(files, 'split', METRICS, {
      hunkActions: () => false,
      wrap: { room: 47 * char + gutterOf('split', 2, char) + 8, char },
    });
    expect([...half.offsets]).toEqual([0, 36, 55, 93]);
  });

  it('keeps every row key unique, in both layouts', () => {
    const files = [
      model('a.ts', [EDIT, hunk(40, 41, [del(40, 'x'), add(41, 'y')])]),
      model('b.ts', [EDIT]),
    ];
    for (const layout of ['unified', 'split'] as const) {
      const keys = buildRows(files, layout, METRICS).rows.map((row) => row.key);
      expect(new Set(keys).size).toBe(keys.length);
    }
  });

  it('separates files and folds a collapsed one to its header', () => {
    const built = buildRows(
      [model('a.ts', [EDIT], { collapsed: true }), model('b.ts', [EDIT])],
      'unified',
      METRICS,
    );
    expect(kinds(built.rows).slice(0, 4)).toEqual(['file', 'space', 'file', 'hunk']);
    expect(built.fileRows.get('b.ts')).toBe(2);
  });

  it('says what stands in for the lines when there are none', () => {
    const note = (item: FileModel): string | null => {
      const row = buildRows([item], 'unified', METRICS).rows[1];
      return row?.kind === 'note' ? row.note : null;
    };
    expect(note(model('a.ts', null))).toBe('loading');
    expect(note(model('a.ts', null, { state: 'deferred' }))).toBe('deferred');
    expect(note(model('a.ts', null, { state: 'failed' }))).toBe('failed');
    expect(note(model('a.bin', null, { file: file('a.bin', { binary: true }) }))).toBe('binary');
    // A picture is seen; what only its own app opens is one line.
    const picture = model('a.png', null, { file: file('a.png', { binary: true }) });
    expect(note(picture)).toBe('picture');
    const { offsets } = buildRows([picture], 'unified', METRICS);
    expect(offsets.at(-1)).toBe(METRICS.file + METRICS.picture);
    expect(note(model('a.pdf', null, { file: file('a.pdf', { binary: true }) }))).toBe('binary');
    expect(note(model('a.ts', []))).toBe('empty');
    const large = model('a.ts', []);
    expect(note({ ...large, diff: { ...(large.diff as FileDiff), tooLarge: true } })).toBe('large');
  });

  it('gives a hunk a row only when it has something to say or to do', () => {
    const top = hunk(1, 1, [ctx(1, 1, 'a'), add(2, 'b')]);
    const hunks = (rows: readonly Row[]): number =>
      rows.filter((row) => row.kind === 'hunk').length;
    // Nothing hidden above it, no section, no actions: only its lines.
    const bare = buildRows([model('a.ts', [top])], 'unified', METRICS, {
      hunkActions: () => false,
    });
    expect(hunks(bare.rows)).toBe(0);
    expect(bare.rows.filter((row) => row.kind === 'line')).toHaveLength(2);
    // With actions of its own it has a row to hold them.
    expect(hunks(buildRows([model('a.ts', [top])], 'unified', METRICS).rows)).toBe(1);
    // Lines hidden above it are offered from its row, actions or not.
    const below = buildRows([model('a.ts', [EDIT])], 'unified', METRICS, {
      hunkActions: () => false,
    });
    expect(hunks(below.rows)).toBe(1);
    // The choice is made per file.
    const mixed = buildRows([model('a.ts', [top]), model('b.ts', [top])], 'unified', METRICS, {
      hunkActions: (path) => path === 'b.ts',
    });
    expect(mixed.rows.filter((row) => row.kind === 'hunk').map((row) => row.path)).toEqual([
      'b.ts',
    ]);
  });

  it('counts the unchanged lines hidden above a hunk', () => {
    expect(hiddenAbove(EDIT, null)).toBe(9);
    const next = hunk(30, 31, [ctx(31, 30, 'x')]);
    // EDIT ends at new line 13; the next starts at 31: lines 14-30 are hidden.
    expect(hiddenAbove(next, EDIT)).toBe(17);
    expect(hiddenAbove(hunk(1, 1, [add(1, 'x')]), null)).toBe(0);
  });

  it('shows expanded lines above the hunk and stops offering them', () => {
    const shown = contextLines('l1\nl2\nl3\nl4\nl5\nl6\nl7\nl8\nl9\nrest', 1, 9, 0);
    expect(shown).toHaveLength(9);
    expect(shown[0]).toMatchObject({ kind: 'context', oldLine: 1, newLine: 1, text: 'l1' });
    const built = buildRows(
      [model('a.ts', [EDIT], { expanded: new Map([[0, shown]]) })],
      'unified',
      METRICS,
    );
    const head = built.rows[1];
    expect(head?.kind === 'hunk' ? head.hidden : -1).toBe(0);
    expect(built.rows.filter((row) => row.kind === 'line')).toHaveLength(14);
  });

  it('numbers expanded lines on both sides when earlier hunks moved them', () => {
    // Two lines were added above: new line 20 is old line 18.
    const lines = contextLines(
      Array.from({ length: 30 }, (_, i) => `l${i + 1}`).join('\n'),
      20,
      21,
      -2,
    );
    expect(lines.map((line) => [line.oldLine, line.newLine, line.text])).toEqual([
      [18, 20, 'l20'],
      [19, 21, 'l21'],
    ]);
  });

  it('finds the row at an offset', () => {
    const { offsets } = buildRows([model('a.ts', [EDIT])], 'unified', METRICS);
    expect(rowAt(offsets, 0)).toBe(0);
    expect(rowAt(offsets, 35)).toBe(0);
    expect(rowAt(offsets, 36)).toBe(1);
    expect(rowAt(offsets, 64)).toBe(2);
    expect(rowAt(offsets, 100)).toBe(3);
    expect(rowAt(offsets, 1e9)).toBe(6);
    expect(rowAt(offsets, -5)).toBe(0);
  });

  it('marks the words that changed between a removed line and the one that replaced it', () => {
    const marks = marksOf(EDIT);
    const removed = EDIT.lines[1] as DiffLine;
    const added = EDIT.lines[2] as DiffLine;
    const cut = (line: DiffLine): string[] =>
      (marks.get(line) ?? []).map(([start, end]) => line.text.slice(start, end));
    expect(cut(removed).join('')).toContain('count');
    expect(cut(added).join('')).toContain('quantity');
    // A line that was only added has nothing to compare with.
    expect(marks.get(EDIT.lines[3] as DiffLine)).toBeUndefined();
  });
});

describe('find in the diff', () => {
  it('finds every occurrence, case ignored, and says where', () => {
    const { rows } = buildRows([model('a.ts', [EDIT])], 'unified', METRICS);
    const found = findMatches(rows, 'TOTAL');
    expect(found.map((match) => [match.row, match.start, match.end])).toEqual([
      [3, 6, 11],
      [4, 6, 11],
      [5, 12, 17],
      [6, 7, 12],
    ]);
    expect(findMatches(rows, '')).toEqual([]);
    expect(findMatches(rows, 'nowhere')).toEqual([]);
  });

  it('looks at both sides of a pair, once for an unchanged line', () => {
    const { rows } = buildRows([model('a.ts', [EDIT])], 'split', METRICS);
    const found = findMatches(rows, 'total');
    expect(found.map((match) => [match.row, match.side])).toEqual([
      [3, 'left'],
      [3, 'right'],
      [4, 'right'],
      [5, 'left'],
    ]);
  });

  it('stops at its limit', () => {
    const many = hunk(
      1,
      1,
      Array.from({ length: 50 }, (_, index) => add(index + 1, 'aaaa')),
    );
    const { rows } = buildRows([model('a.ts', [many])], 'unified', METRICS);
    expect(findMatches(rows, 'a', 25)).toHaveLength(25);
  });
});

describe('a review note', () => {
  const { rows } = buildRows([model('src/a.ts', [EDIT])], 'unified', METRICS);

  it('points at the lines of the file as it is now, and quotes them', () => {
    // Rows 3-5: the removed line and the two that replaced it.
    const target = noteTarget(linesOf(rows, 3, 5, null));
    expect(target).toEqual({
      on: 'new',
      startLine: 11,
      endLine: 12,
      text: '-const total = price * count;\n+const total = price * quantity;\n+const tax = total * rate;',
    });
  });

  it('works whichever end was picked first', () => {
    expect(noteTarget(linesOf(rows, 5, 3, null))).toEqual(noteTarget(linesOf(rows, 3, 5, null)));
  });

  it('quotes unchanged lines without marks', () => {
    expect(noteTarget(linesOf(rows, 2, 2, null))).toEqual({
      on: 'new',
      startLine: 10,
      endLine: 10,
      text: 'const a = 1;',
    });
  });

  it('uses the old numbers for lines that only exist on the old side', () => {
    expect(noteTarget([del(11, 'gone')])).toEqual({
      on: 'removed',
      startLine: 11,
      endLine: 11,
      text: '-gone',
    });
  });

  it('takes the picked side of a pair', () => {
    const split = buildRows([model('src/a.ts', [EDIT])], 'split', METRICS).rows;
    expect(linesOf(split, 3, 3, 'old').map((line) => line.text)).toEqual([
      'const total = price * count;',
    ]);
    expect(linesOf(split, 3, 4, 'new').map((line) => line.text)).toEqual([
      'const total = price * quantity;',
      'const tax = total * rate;',
    ]);
    // Rows that are not lines (headers) are skipped.
    expect(linesOf(split, 0, 2, null).map((line) => line.text)).toEqual(['const a = 1;']);
  });

  it('is nothing for no lines', () => {
    expect(noteTarget([])).toBeNull();
  });
});

describe('a selection when the diff is read again', () => {
  const first = buildRows([model('src/a.ts', [EDIT])], 'unified', METRICS).rows;

  it('still means the same while the lines are the same ones in the same rows', () => {
    const again = buildRows([model('src/a.ts', [EDIT])], 'unified', METRICS).rows;
    expect(again).not.toBe(first);
    expect(sameLines(first, again, 3, 5)).toBe(true);
  });

  it('means nothing once a line under it changed, moved, or the layout did', () => {
    const edited = hunk(10, 10, [
      ctx(10, 10, 'const a = 1;'),
      del(11, 'const total = price * count;'),
      add(11, 'const total = price * amount;'),
      add(12, 'const tax = total * rate;'),
      ctx(13, 12, 'return total;'),
    ]);
    const changed = buildRows([model('src/a.ts', [edited])], 'unified', METRICS).rows;
    expect(sameLines(first, changed, 3, 5)).toBe(false);
    const moved = buildRows(
      [model('src/0.ts', [EDIT]), model('src/a.ts', [EDIT])],
      'unified',
      METRICS,
    ).rows;
    expect(sameLines(first, moved, 3, 5)).toBe(false);
    const split = buildRows([model('src/a.ts', [EDIT])], 'split', METRICS).rows;
    expect(sameLines(first, split, 3, 4)).toBe(false);
    expect(sameLines(first, [], 3, 5)).toBe(false);
  });
});

describe('the file tree', () => {
  const files = [
    file('src/host/ship/watch.ts'),
    file('src/host/ship/index.ts'),
    file('src/renderer/app.tsx'),
    file('README.md'),
    file('docs/guide/intro.md'),
  ];

  it('joins a chain of folders that hold nothing else, folders first', () => {
    const rows = treeRows(files, new Set());
    expect(
      rows.map(
        (row) => `${'  '.repeat(row.depth)}${row.kind === 'folder' ? `${row.name}/` : row.name}`,
      ),
    ).toEqual([
      'docs/guide/',
      '  intro.md',
      'src/',
      '  host/ship/',
      '    index.ts',
      '    watch.ts',
      '  renderer/',
      '    app.tsx',
      'README.md',
    ]);
    expect(rows.find((row) => row.path === 'src')?.count).toBe(3);
  });

  it('hides what a closed folder holds', () => {
    const rows = treeRows(files, new Set(['src']));
    expect(rows.map((row) => row.path)).toEqual([
      'docs/guide',
      'docs/guide/intro.md',
      'src',
      'README.md',
    ]);
    expect(rows.find((row) => row.path === 'src')?.open).toBe(false);
  });

  it('orders the diff like the tree', () => {
    expect(treeOrder(files).map((item) => item.path)).toEqual([
      'docs/guide/intro.md',
      'src/host/ship/index.ts',
      'src/host/ship/watch.ts',
      'src/renderer/app.tsx',
      'README.md',
    ]);
  });

  it('filters by every word typed, wherever it is in the path', () => {
    expect(filterFiles(files, 'ship watch').map((item) => item.path)).toEqual([
      'src/host/ship/watch.ts',
    ]);
    expect(filterFiles(files, 'MD')).toHaveLength(2);
    expect(filterFiles(files, '  ')).toHaveLength(5);
    expect(filterFiles([file('new.ts', { oldPath: 'old-name.ts' })], 'old-name')).toHaveLength(1);
  });

  it('names a file by its last part', () => {
    expect(nameOf('src/a/b.ts')).toBe('b.ts');
    expect(nameOf('b.ts')).toBe('b.ts');
  });
});
