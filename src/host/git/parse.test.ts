import { describe, expect, it } from 'vitest';
import {
  extractHunkPatch,
  parseNumstat,
  parsePatch,
  parsePorcelainV2,
  parseRawNumstat,
  parseWorktreeList,
} from './parse';

const H = '1'.repeat(40);
const I = '2'.repeat(40);

describe('porcelain v2', () => {
  it('reads branch headers, every entry kind and the stash count', () => {
    const output = [
      `# branch.oid ${H}`,
      '# branch.head feature/x',
      '# branch.upstream origin/feature/x',
      '# branch.ab +2 -1',
      '# stash 3',
      `1 .M N... 100644 100644 100644 ${H} ${H} src/a b.ts`,
      `1 A. N... 000000 100644 100644 ${'0'.repeat(40)} ${I} new.txt`,
      `2 R. N... 100644 100644 100644 ${H} ${H} R100 renamed.ts`,
      'old name.ts',
      `u UU N... 100644 100644 100644 100644 ${H} ${I} ${H} conflict.txt`,
      '? untracked/ünïcode.md',
      '',
    ].join('\0');
    const status = parsePorcelainV2(output);
    expect(status).toMatchObject({
      oid: H,
      head: 'feature/x',
      upstream: 'origin/feature/x',
      ahead: 2,
      behind: 1,
      stashes: 3,
    });
    expect(status.entries).toEqual([
      { path: 'src/a b.ts', oldPath: null, x: '.', y: 'M', kind: 'ordinary' },
      { path: 'new.txt', oldPath: null, x: 'A', y: '.', kind: 'ordinary' },
      { path: 'renamed.ts', oldPath: 'old name.ts', x: 'R', y: '.', kind: 'renamed' },
      { path: 'conflict.txt', oldPath: null, x: 'U', y: 'U', kind: 'unmerged' },
      { path: 'untracked/ünïcode.md', oldPath: null, x: '?', y: '?', kind: 'untracked' },
    ]);
  });

  it('reads an unborn branch and a detached head', () => {
    expect(parsePorcelainV2('# branch.oid (initial)\0# branch.head main\0')).toMatchObject({
      oid: null,
      head: 'main',
      ahead: null,
    });
    expect(parsePorcelainV2(`# branch.oid ${H}\0# branch.head (detached)\0`)).toMatchObject({
      oid: H,
      head: null,
    });
  });
});

describe('numstat', () => {
  it('reads counts, binary files and renames', () => {
    const output = '3\t1\tsrc/a.ts\0-\t-\timage.png\0' + '5\t0\t\0old.ts\0new.ts\0';
    expect(parseNumstat(output)).toEqual([
      { path: 'src/a.ts', oldPath: null, added: 3, removed: 1, binary: false },
      { path: 'image.png', oldPath: null, added: null, removed: null, binary: true },
      { path: 'new.ts', oldPath: 'old.ts', added: 5, removed: 0, binary: false },
    ]);
  });

  it('counts no lines in a document git takes for text', () => {
    expect(parseNumstat('32\t0\tout/report.pdf\x002\t0\tdata.csv\0')).toEqual([
      { path: 'out/report.pdf', oldPath: null, added: null, removed: null, binary: true },
      { path: 'data.csv', oldPath: null, added: 2, removed: 0, binary: false },
    ]);
  });

  it('reads raw and numstat together', () => {
    const output = [
      `:100644 100644 ${H} ${I} M`,
      'src/a.ts',
      `:100644 100644 ${H} ${H} R090`,
      'old.ts',
      'new.ts',
      `:000000 100644 ${'0'.repeat(40)} ${I} A`,
      'added.txt',
      '1\t1\tsrc/a.ts',
      '2\t1\t',
      'old.ts',
      'new.ts',
      '4\t0\tadded.txt',
      '',
    ].join('\0');
    const { raw, numstat } = parseRawNumstat(output);
    expect(raw).toEqual([
      { path: 'src/a.ts', oldPath: null, status: 'modified' },
      { path: 'new.ts', oldPath: 'old.ts', status: 'renamed' },
      { path: 'added.txt', oldPath: null, status: 'added' },
    ]);
    expect(numstat.map((entry) => [entry.path, entry.added, entry.removed])).toEqual([
      ['src/a.ts', 1, 1],
      ['new.ts', 2, 1],
      ['added.txt', 4, 0],
    ]);
  });
});

describe('patches', () => {
  const patch = [
    'diff --git a/f.txt b/f.txt',
    'index 1111111..2222222 100644',
    '--- a/f.txt',
    '+++ b/f.txt',
    '@@ -1,3 +1,3 @@ function top()',
    ' one',
    '-two',
    '+TWO',
    ' three',
    '@@ -10,2 +10,3 @@',
    ' ten',
    ' eleven',
    '+twelve',
    '\\ No newline at end of file',
    '',
  ].join('\n');

  it('numbers lines per hunk and notes a missing final newline', () => {
    const parsed = parsePatch(patch);
    expect(parsed).toMatchObject({ binary: false, added: 2, removed: 1 });
    expect(parsed.hunks).toHaveLength(2);
    const [first, second] = parsed.hunks;
    expect(first).toMatchObject({
      oldStart: 1,
      oldLines: 3,
      newStart: 1,
      newLines: 3,
      section: 'function top()',
    });
    expect(first?.lines.map((line) => [line.kind, line.oldLine, line.newLine, line.text])).toEqual([
      ['context', 1, 1, 'one'],
      ['del', 2, null, 'two'],
      ['add', null, 2, 'TWO'],
      ['context', 3, 3, 'three'],
    ]);
    expect(second?.lines.at(-1)).toMatchObject({
      kind: 'add',
      newLine: 12,
      text: 'twelve',
      noNewline: true,
    });
  });

  it('recognizes binary patches', () => {
    const binary =
      'diff --git a/x.png b/x.png\nindex 1..2 100644\nBinary files a/x.png and b/x.png differ\n';
    expect(parsePatch(binary)).toMatchObject({ binary: true, hunks: [] });
  });

  it('cuts one hunk out with the file header', () => {
    const one = extractHunkPatch(patch, '@@ -10,2 +10,3 @@');
    expect(one).not.toBeNull();
    expect(one).toContain('--- a/f.txt');
    expect(one).toContain('+twelve');
    expect(one).not.toContain('+TWO');
    expect(extractHunkPatch(patch, '@@ -99,1 +99,1 @@')).toBeNull();
  });
});

describe('worktree list', () => {
  it('reads every worktree record', () => {
    const output = [
      'worktree C:/work/main',
      `HEAD ${H}`,
      'branch refs/heads/main',
      '',
      'worktree C:/data/worktrees/main/feature-1a2b',
      `HEAD ${I}`,
      'branch refs/heads/feature',
      'locked reason here',
      '',
      'worktree C:/gone',
      `HEAD ${I}`,
      'detached',
      'prunable gitdir file points to non-existent location',
      '',
      '',
    ].join('\0');
    const list = parseWorktreeList(output);
    expect(list.map((item) => [item.branch, item.detached, item.locked, item.prunable])).toEqual([
      ['main', false, false, false],
      ['feature', false, true, false],
      [null, true, false, true],
    ]);
    expect(list[0]?.head).toBe(H);
  });
});
