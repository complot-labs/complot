import { describe, expect, it } from 'vitest';
import { changeOf, type Disk, entryIn, listed, listingOf, ROOT } from './testing';
import {
  absoluteOf,
  affected,
  ancestorKeys,
  baseName,
  closed,
  closedAll,
  edgeOf,
  emptyTree,
  entryOf,
  indexOfKey,
  isHeavy,
  isShowing,
  joinPath,
  keyOf,
  leftOf,
  markOf,
  marksOf,
  moved,
  NO_MARKS,
  nameProblem,
  opened,
  openToRemember,
  parentKey,
  REMEMBER_LIMIT,
  type Row,
  relativeOf,
  rememberedOpen,
  revealStep,
  rightOf,
  rowsOf,
  sameMarks,
  samePath,
  stemEnd,
  stepFrom,
  type Tree,
  typeAhead,
  wanted,
  withError,
  withListing,
  withoutListings,
  withRefusal,
} from './tree';

const disk: Disk = {
  'C:\\repo': ['src/', 'Docs/', 'node_modules/', 'README.md', 'package.json', '~debug.log'],
  'C:\\repo\\src': ['util/', 'app.ts', 'styles.css', 'server.ts'],
  'C:\\repo\\src\\util': ['math.ts', 'strings.ts'],
  'C:\\repo\\Docs': [],
  'C:\\repo\\node_modules': ['left-pad/'],
  'C:\\repo\\node_modules\\left-pad': ['index.js'],
};

/** The names on show, indented by depth; notes and drafts in brackets. */
function drawn(rows: readonly Row[]): string[] {
  return rows.map((row) => {
    const pad = '  '.repeat(row.depth);
    if (row.type === 'entry') {
      return `${pad}${row.entry.name}${row.folder ? (row.open ? ' v' : ' >') : ''}`;
    }
    return row.type === 'note' ? `${pad}[${row.note}]` : `${pad}[new ${row.kind}]`;
  });
}

function open(tree: Tree, ...keys: string[]): Tree {
  let next = tree;
  for (const key of keys) next = listed(opened(next, key), disk, key);
  return next;
}

const rootOnly = (): Tree => listed(emptyTree(ROOT), disk, '');

describe('paths', () => {
  it('tells where a path is inside a root, however both are written', () => {
    expect(relativeOf('C:\\repo', 'C:\\repo\\src\\app.ts')).toBe('src/app.ts');
    expect(relativeOf('C:\\repo\\', 'c:/REPO/src')).toBe('src');
    expect(relativeOf('C:\\repo', 'C:\\repo')).toBe('');
    expect(relativeOf('C:\\repo', 'C:\\repository\\a')).toBeNull();
    expect(relativeOf('C:\\repo\\src', 'C:\\repo')).toBeNull();
    expect(samePath('C:\\Repo\\', 'c:/repo')).toBe(true);
    expect(samePath('C:\\repo', 'C:\\repo\\src')).toBe(false);
  });

  it('writes a path inside a root the way the root is written', () => {
    expect(absoluteOf('C:\\repo', 'src/app.ts')).toBe('C:\\repo\\src\\app.ts');
    expect(absoluteOf('C:\\', 'a')).toBe('C:\\a');
    expect(absoluteOf('/home/me', 'a/b')).toBe('/home/me/a/b');
    expect(absoluteOf('C:\\repo', '')).toBe('C:\\repo');
    expect(joinPath('C:\\repo\\src', 'new.ts')).toBe('C:\\repo\\src\\new.ts');
    expect(baseName('C:\\repo\\src\\')).toBe('src');
  });

  it('names folders by key', () => {
    expect(keyOf('Src\\Util/')).toBe('src/util');
    expect(parentKey('src/util/math.ts')).toBe('src/util');
    expect(parentKey('readme.md')).toBe('');
    expect(ancestorKeys('a/b/c')).toEqual(['a', 'a/b']);
    expect(ancestorKeys('a')).toEqual([]);
  });
});

describe('lazy loading', () => {
  it('asks for one level at a time, and only for what is open and on show', () => {
    let tree = emptyTree(ROOT);
    expect(wanted(tree)).toEqual([{ key: '', path: ROOT }]);
    expect(rowsOf(tree)).toEqual([]);

    tree = listed(tree, disk, '');
    expect(wanted(tree)).toEqual([]);
    expect(drawn(rowsOf(tree))).toEqual([
      'Docs >',
      'node_modules >',
      'src >',
      'debug.log',
      'package.json',
      'README.md',
    ]);

    tree = opened(tree, 'src');
    expect(wanted(tree)).toEqual([{ key: 'src', path: 'C:\\repo\\src' }]);
    // Open, not listed yet: the row says so and shows nothing under it.
    expect(rowsOf(tree).find((row) => row.key === 'src')).toMatchObject({
      open: true,
      loading: true,
    });

    tree = listed(tree, disk, 'src');
    expect(wanted(tree)).toEqual([]);
    expect(drawn(rowsOf(tree)).slice(2, 7)).toEqual([
      'src v',
      '  util >',
      '  app.ts',
      '  server.ts',
      '  styles.css',
    ]);
  });

  it('never lists the folder the repository keeps for itself', () => {
    const tree = listed(
      emptyTree(ROOT),
      { [ROOT]: ['.git/', '.github/', '.gitignore', 'src/'] },
      '',
    );
    expect(drawn(rowsOf(tree))).toEqual(['.github >', 'src >', '.gitignore']);
  });

  it('does not ask for a folder that is open under a closed one', () => {
    let tree = open(rootOnly(), 'src', 'src/util');
    tree = withoutListings(closed(tree, 'src'), ['src', 'src/util']);
    expect(wanted(tree)).toEqual([]);
    expect(isShowing(tree, 'src/util')).toBe(false);
    // Opening the folder above brings back what was open inside it, a level at a time.
    tree = opened(tree, 'src');
    expect(wanted(tree)).toEqual([{ key: 'src', path: 'C:\\repo\\src' }]);
    tree = listed(tree, disk, 'src');
    expect(wanted(tree)).toEqual([{ key: 'src/util', path: 'C:\\repo\\src\\util' }]);
    expect(isShowing(tree, 'src/util')).toBe(true);
  });

  it('never opens a heavy folder from memory: only the press of the person does', () => {
    let tree = emptyTree(ROOT, rememberedOpen(['node_modules', 'src', 'node_modules/left-pad']));
    tree = listed(tree, disk, '');
    expect(tree.open.has('node_modules')).toBe(false);
    expect(wanted(tree)).toEqual([{ key: 'src', path: 'C:\\repo\\src' }]);
    expect(isHeavy(tree, 'node_modules')).toBe(true);
    expect(isHeavy(tree, 'node_modules/left-pad')).toBe(true);
    expect(isHeavy(tree, 'src')).toBe(false);

    // The person opens it: it is listed like any other, and stays open through later listings.
    tree = opened(tree, 'node_modules');
    expect(wanted(tree)).toContainEqual({ key: 'node_modules', path: 'C:\\repo\\node_modules' });
    tree = listed(listed(tree, disk, 'node_modules'), disk, '');
    expect(tree.open.has('node_modules')).toBe(true);
  });

  it('lets go of what was under a folder that is gone', () => {
    let tree = open(rootOnly(), 'src', 'src/util');
    const without: Disk = { ...disk, 'C:\\repo\\src': ['app.ts'] };
    tree = listed(tree, without, 'src');
    expect(tree.folders.has('src/util')).toBe(false);
    expect(tree.open.has('src/util')).toBe(false);
    expect(tree.open.has('src')).toBe(true);
    expect(entryOf(tree, 'src/util')).toBeNull();
    expect(entryOf(tree, 'src/app.ts')?.path).toBe('C:\\repo\\src\\app.ts');
  });

  it('says in place why a folder could not be listed, and stops asking', () => {
    let tree = opened(rootOnly(), 'src');
    tree = withError(tree, 'src', 'C:\\repo\\src', 'Windows refused to list this folder');
    expect(wanted(tree)).toEqual([]);
    expect(drawn(rowsOf(tree)).slice(2, 4)).toEqual(['src v', '  [error]']);
    expect(rowsOf(tree).find((row) => row.type === 'note')).toMatchObject({
      folder: 'src',
      message: 'Windows refused to list this folder',
    });
  });

  it('stays cheap on a folder of 5,000 entries', () => {
    const names = Array.from({ length: 5000 }, (_, index) => `file-${index}.ts`);
    const big: Disk = { 'C:\\repo': ['big/'], 'C:\\repo\\big': names };
    let tree = listed(emptyTree(ROOT), big, '');
    tree = listed(opened(tree, 'big'), big, 'big');
    const started = performance.now();
    const rows = rowsOf(tree);
    expect(rows).toHaveLength(5001);
    const found = rows[typeAhead(rows, 0, 'file-4999')];
    expect(found?.type === 'entry' && found.entry.name).toBe('file-4999.ts');
    expect(stepFrom(rows, 0, 5000)).toBe(5000);
    expect(performance.now() - started).toBeLessThan(250);
  });
});

describe('rows', () => {
  it('draws notes where they belong: an empty folder, a cut listing, a new entry being named', () => {
    let tree = open(rootOnly(), 'docs');
    expect(drawn(rowsOf(tree)).slice(0, 3)).toEqual(['Docs v', '  [empty]', 'node_modules >']);

    // A new file being named in an empty folder takes the place of the note.
    expect(drawn(rowsOf(tree, { folder: 'docs', kind: 'file' })).slice(0, 3)).toEqual([
      'Docs v',
      '  [new file]',
      'node_modules >',
    ]);
    // At the root it is the first row.
    expect(drawn(rowsOf(tree, { folder: '', kind: 'dir' }))[0]).toBe('[new dir]');

    tree = withListing(tree, 'docs', { ...listingOf(disk, 'C:\\repo\\src'), truncated: true });
    const rows = drawn(rowsOf(tree));
    expect(rows.slice(0, 6)).toEqual([
      'Docs v',
      '  util >',
      '  app.ts',
      '  server.ts',
      '  styles.css',
      '  [truncated]',
    ]);
  });

  it('says under the field, in place, why a name was refused', () => {
    const tree = open(rootOnly(), 'docs', 'src');
    // A new file in Docs: the reason stands right under its field, at its depth.
    const drafting = rowsOf(tree, { folder: 'docs', kind: 'file' });
    const draft = drafting.find((row) => row.type === 'draft');
    const refused = withRefusal(drafting, {
      key: draft?.key ?? '',
      message: 'A name cannot contain \\ / : * ? " < > |',
    });
    expect(drawn(refused).slice(0, 4)).toEqual([
      'Docs v',
      '  [new file]',
      '  [refused]',
      'node_modules >',
    ]);
    expect(refused[2]).toMatchObject({
      type: 'note',
      folder: 'docs',
      message: 'A name cannot contain \\ / : * ? " < > |',
    });

    // A rename: under the row being renamed, never after what the folder holds.
    const rows = rowsOf(tree);
    const renamed = withRefusal(rows, { key: 'src', message: '“Docs” already exists here' });
    const at = indexOfKey(renamed, 'src');
    expect(drawn(renamed).slice(at, at + 3)).toEqual(['src v', '[refused]', '  util >']);
    // The keys walk over it as over every note.
    expect(stepFrom(renamed, at, 1)).toBe(at + 2);

    // Nothing refused, or a row no longer there: the rows as they were.
    expect(withRefusal(rows, null)).toBe(rows);
    expect(withRefusal(rows, { key: 'gone.ts', message: 'x' })).toBe(rows);
  });

  it('keeps the ignored flag and the parent of every entry', () => {
    const rows = rowsOf(open(rootOnly(), 'src'));
    const log = rows.find((row) => row.key === 'debug.log');
    expect(log).toMatchObject({ type: 'entry', depth: 0, parent: '' });
    expect(log?.type === 'entry' && log.entry.ignored).toBe(true);
    expect(rows.find((row) => row.key === 'src/app.ts')).toMatchObject({ depth: 1, parent: 'src' });
  });
});

describe('keyboard', () => {
  const tree = open(rootOnly(), 'src', 'docs');
  const rows = rowsOf(tree);
  // Docs v, [empty], node_modules >, src v, util >, app.ts, server.ts, styles.css, debug.log, package.json, README.md
  const at = (key: string): number => indexOfKey(rows, key);

  it('moves up and down over entries only, and stops at the ends', () => {
    expect(drawn(rows)[1]).toBe('  [empty]');
    expect(stepFrom(rows, at('docs'), 1)).toBe(at('node_modules'));
    expect(stepFrom(rows, at('node_modules'), -1)).toBe(at('docs'));
    expect(stepFrom(rows, at('docs'), -1)).toBe(at('docs'));
    expect(stepFrom(rows, at('readme.md'), 1)).toBe(at('readme.md'));
    // From nowhere: down takes the first entry, up the last.
    expect(stepFrom(rows, -1, 1)).toBe(0);
    expect(stepFrom(rows, -1, -1)).toBe(rows.length - 1);
    expect(edgeOf(rows, 'first')).toBe(0);
    expect(edgeOf(rows, 'last')).toBe(at('readme.md'));
    // A page is so many entries, cut at the end.
    expect(stepFrom(rows, at('docs'), 4)).toBe(at('src/app.ts'));
    expect(stepFrom(rows, at('src/app.ts'), 40)).toBe(at('readme.md'));
    expect(stepFrom(rows, at('src/app.ts'), -40)).toBe(0);
    expect(stepFrom([], -1, 1)).toBe(-1);
    expect(indexOfKey(rows, null)).toBe(-1);
    expect(indexOfKey(rows, 'gone')).toBe(-1);
  });

  it('goes sideways: right opens or enters, left closes or leaves', () => {
    expect(rightOf(rows, at('node_modules'))).toEqual({ type: 'open', key: 'node_modules' });
    expect(rightOf(rows, at('src'))).toEqual({ type: 'select', key: 'src/util' });
    expect(rightOf(rows, at('src/app.ts'))).toBeNull();
    // An open folder with nothing in it gives nothing.
    expect(rightOf(rows, at('docs'))).toBeNull();

    expect(leftOf(rows, at('src'))).toEqual({ type: 'close', key: 'src' });
    expect(leftOf(rows, at('src/app.ts'))).toEqual({ type: 'select', key: 'src' });
    expect(leftOf(rows, at('src/util'))).toEqual({ type: 'select', key: 'src' });
    expect(leftOf(rows, at('readme.md'))).toBeNull();
    expect(leftOf(rows, at('node_modules'))).toBeNull();
    expect(leftOf(rows, 1)).toBeNull();
  });

  it('asks again for a folder that failed when right is pressed on it', () => {
    const failed = withError(opened(rootOnly(), 'src'), 'src', 'C:\\repo\\src', 'refused');
    const list = rowsOf(failed);
    expect(rightOf(list, indexOfKey(list, 'src'))).toEqual({ type: 'open', key: 'src' });
  });

  it('finds a name as it is typed', () => {
    // One letter walks through the names that start with it, around the end.
    expect(typeAhead(rows, at('docs'), 's')).toBe(at('src'));
    expect(typeAhead(rows, at('src'), 's')).toBe(at('src/server.ts'));
    expect(typeAhead(rows, at('src/server.ts'), 's')).toBe(at('src/styles.css'));
    expect(typeAhead(rows, at('src/styles.css'), 's')).toBe(at('src'));
    expect(typeAhead(rows, at('src'), 'ss')).toBe(at('src/server.ts'));
    // More letters narrow down, starting with the row we are on.
    expect(typeAhead(rows, at('src'), 'st')).toBe(at('src/styles.css'));
    expect(typeAhead(rows, at('src/styles.css'), 'sty')).toBe(at('src/styles.css'));
    expect(typeAhead(rows, -1, 'read')).toBe(at('readme.md'));
    expect(typeAhead(rows, at('readme.md'), 'PACK')).toBe(at('package.json'));
    expect(typeAhead(rows, 0, 'zzz')).toBe(-1);
    expect(typeAhead(rows, 0, '')).toBe(-1);
    // A closed folder's children are not on show, so they are not found.
    expect(typeAhead(rowsOf(rootOnly()), 0, 'app')).toBe(-1);
  });

  it('closes everything at once', () => {
    expect(drawn(rowsOf(closedAll(tree)))).toEqual(drawn(rowsOf(rootOnly())));
    const bare = rootOnly();
    expect(closedAll(bare)).toBe(bare);
  });
});

describe('changes on disk', () => {
  it('lists again the folders on show that hold a change, and forgets the hidden ones', () => {
    let tree = open(rootOnly(), 'src', 'src/util');
    expect(affected(tree, { paths: ['src/util/new.ts'], overflow: false })).toEqual({
      reload: [{ key: 'src/util', path: 'C:\\repo\\src\\util' }],
      forget: [],
    });
    expect(affected(tree, { paths: ['NEW.md', 'src/app.ts'], overflow: false })).toEqual({
      reload: [
        { key: '', path: ROOT },
        { key: 'src', path: 'C:\\repo\\src' },
      ],
      forget: [],
    });
    // A folder that was never listed has nothing to refresh.
    expect(affected(tree, { paths: ['docs/a.md'], overflow: false })).toEqual({
      reload: [],
      forget: [],
    });

    // Hidden under a closed folder: forgotten, and asked for again when it shows.
    tree = closed(tree, 'src');
    const change = affected(tree, { paths: ['src/util/new.ts', 'src/x.ts'], overflow: false });
    expect(change.reload).toEqual([]);
    expect([...change.forget].sort()).toEqual(['src', 'src/util']);
    tree = withoutListings(tree, change.forget);
    expect(wanted(opened(tree, 'src'))).toEqual([{ key: 'src', path: 'C:\\repo\\src' }]);
  });

  it('leaves heavy folders alone, even when everything changed', () => {
    const tree = open(rootOnly(), 'src', 'node_modules');
    expect(affected(tree, { paths: ['node_modules/x/index.js'], overflow: false }).reload).toEqual(
      [],
    );
    const all = affected(tree, { paths: [], overflow: true });
    expect(all.reload.map((item) => item.key).sort()).toEqual(['', 'src']);
    expect(all.forget).toEqual([]);
  });

  it('keeps what was open under a renamed folder', () => {
    const tree = moved(open(rootOnly(), 'src', 'src/util'), 'src', 'source');
    expect([...tree.open].sort()).toEqual(['source', 'source/util']);
    expect(tree.folders.has('src')).toBe(false);
    expect(tree.folders.has('')).toBe(true);
  });
});

describe('showing a path', () => {
  it('opens the folders above it as their listings arrive, then selects it', () => {
    let tree = emptyTree(ROOT);
    let step = revealStep(tree, 'src/util/math.ts');
    expect(step).toMatchObject({ done: false, select: null });

    tree = listed(step.tree, disk, '');
    step = revealStep(tree, 'src/util/math.ts');
    expect(step.done).toBe(false);
    expect(step.tree.open.has('src')).toBe(true);
    expect(wanted(step.tree)).toEqual([{ key: 'src', path: 'C:\\repo\\src' }]);

    tree = listed(step.tree, disk, 'src');
    step = revealStep(tree, 'src/util/math.ts');
    tree = listed(step.tree, disk, 'src/util');
    step = revealStep(tree, 'src/util/math.ts');
    expect(step).toMatchObject({ done: true, select: 'src/util/math.ts' });
    expect(indexOfKey(rowsOf(step.tree), 'src/util/math.ts')).toBeGreaterThan(0);
  });

  it('stops at a closed heavy folder, and at the nearest thing that exists', () => {
    const tree = rootOnly();
    const heavy = revealStep(tree, 'node_modules/left-pad/index.js');
    expect(heavy).toMatchObject({ done: true, select: 'node_modules' });
    expect(heavy.tree.open.has('node_modules')).toBe(false);

    const missing = revealStep(open(tree, 'src'), 'src/nothing/here.ts');
    expect(missing).toMatchObject({ done: true, select: 'src' });
    expect(revealStep(tree, 'nothing.ts')).toMatchObject({ done: true, select: null });
    // A file in the way of a longer path is as far as it goes.
    expect(revealStep(tree, 'readme.md/x')).toMatchObject({ done: true, select: 'readme.md' });
  });

  it('opens a folder it was asked to open, and only then', () => {
    const tree = listed(open(rootOnly(), 'src'), disk, 'src');
    const shown = revealStep(tree, 'src/util');
    expect(shown).toMatchObject({ done: true, select: 'src/util' });
    expect(shown.tree.open.has('src/util')).toBe(false);

    const opened = revealStep(tree, 'src/util', true);
    expect(opened).toMatchObject({ done: true, select: 'src/util' });
    expect(opened.tree.open.has('src/util')).toBe(true);
    expect(wanted(opened.tree)).toEqual([{ key: 'src/util', path: 'C:\\repo\\src\\util' }]);

    // A heavy folder is selected and left closed; a file is only selected.
    const heavy = revealStep(rootOnly(), 'node_modules', true);
    expect(heavy).toMatchObject({ done: true, select: 'node_modules' });
    expect(heavy.tree.open.has('node_modules')).toBe(false);
    expect(revealStep(rootOnly(), 'readme.md', true)).toMatchObject({ select: 'readme.md' });
  });
});

describe('what a tab remembers', () => {
  it('keeps the open folders, the shallow ones first, never a heavy one', () => {
    const tree = open(rootOnly(), 'src', 'src/util', 'node_modules');
    expect(openToRemember(tree)).toEqual(['src', 'src/util']);
  });

  it('stays inside what one tab may keep', () => {
    const many = Array.from({ length: 400 }, (_, index) => `folder-${index}/${'x'.repeat(60)}`);
    const kept = openToRemember(emptyTree(ROOT, many));
    expect(kept.length).toBeLessThanOrEqual(REMEMBER_LIMIT);
    expect(JSON.stringify({ expanded: kept }).length).toBeLessThan(8000);
    expect(kept.length).toBeGreaterThan(50);
  });

  it('reads back only a list of paths', () => {
    expect(rememberedOpen(['Src', 'src/util/', 4, '', null])).toEqual(['src', 'src/util']);
    expect(rememberedOpen('src')).toEqual([]);
    expect(rememberedOpen(undefined)).toEqual([]);
  });
});

describe('names', () => {
  const siblings = [entryIn(ROOT, 'README.md'), entryIn(ROOT, 'src/')];

  it('says why a name cannot be given', () => {
    expect(nameProblem('notes.md', siblings)).toBeNull();
    expect(nameProblem('   ', siblings)).toBe('empty');
    expect(nameProblem('a/b.ts', siblings)).toBe('characters');
    expect(nameProblem('a\\b.ts', siblings)).toBe('characters');
    expect(nameProblem('what?.ts', siblings)).toBe('characters');
    expect(nameProblem('tab\tname', siblings)).toBe('characters');
    expect(nameProblem('..', siblings)).toBe('reserved');
    expect(nameProblem('name.', siblings)).toBe('reserved');
    expect(nameProblem(' name', siblings)).toBe('reserved');
    expect(nameProblem('readme.md', siblings)).toBe('exists');
    expect(nameProblem('SRC', siblings)).toBe('exists');
    // A rename may change only the case of the name it has.
    expect(nameProblem('Readme.md', siblings, 'README.md')).toBeNull();
    expect(nameProblem('src', siblings, 'README.md')).toBe('exists');
    expect(nameProblem('.gitignore', siblings)).toBeNull();
  });

  it('knows where the extension starts', () => {
    expect(stemEnd('app.test.ts')).toBe(8);
    expect(stemEnd('.gitignore')).toBe(10);
    expect(stemEnd('Makefile')).toBe(8);
  });
});

describe('git marks', () => {
  it('gives one sign per file: the strongest thing that is true of it', () => {
    expect(markOf(changeOf('a', 'modified'))).toBe('modified');
    expect(markOf(changeOf('a', null, 'modified'))).toBe('modified');
    expect(markOf(changeOf('a', 'untracked'))).toBe('untracked');
    expect(markOf(changeOf('a', 'modified', 'added'))).toBe('added');
    expect(markOf(changeOf('a', null, 'copied'))).toBe('added');
    expect(markOf(changeOf('a', 'deleted', 'modified'))).toBe('deleted');
    expect(markOf(changeOf('a', null, 'deleted'))).toBe('deleted');
    // Deleted in the index and there again, untracked: it reads as new.
    expect(markOf(changeOf('a', 'untracked', 'deleted'))).toBe('untracked');
    expect(markOf(changeOf('a', 'modified', 'renamed'))).toBe('renamed');
    expect(markOf(changeOf('a', 'conflicted', 'conflicted'))).toBe('conflicted');
    expect(markOf(changeOf('a', 'typeChanged'))).toBe('modified');
  });

  it('marks files by key and every folder above a change', () => {
    const marks = marksOf(ROOT, {
      root: ROOT,
      files: [
        changeOf('src/App.ts', 'modified'),
        changeOf('src/util/new.ts', 'untracked'),
        changeOf('README.md', 'deleted'),
      ],
    });
    expect([...marks.files]).toEqual([
      ['src/app.ts', 'modified'],
      ['src/util/new.ts', 'untracked'],
      ['readme.md', 'deleted'],
    ]);
    expect([...marks.folders].sort()).toEqual(['src', 'src/util']);
  });

  it('maps a status of the repository onto a tree that starts below its root', () => {
    const marks = marksOf('C:\\repo\\packages\\app', {
      root: 'C:/repo',
      files: [
        changeOf('packages/app/src/main.ts', 'modified'),
        changeOf('packages/other/index.ts', 'modified'),
        changeOf('README.md', 'modified'),
      ],
    });
    expect([...marks.files.keys()]).toEqual(['src/main.ts']);
    expect([...marks.folders]).toEqual(['src']);
  });

  it('has nothing to show without a status, and knows when nothing changed', () => {
    expect(marksOf(ROOT, null)).toBe(NO_MARKS);
    expect(marksOf(ROOT, { root: ROOT, files: [] })).toBe(NO_MARKS);
    const status = { root: ROOT, files: [changeOf('a/b.ts', 'modified')] };
    expect(sameMarks(marksOf(ROOT, status), marksOf(ROOT, status))).toBe(true);
    expect(sameMarks(marksOf(ROOT, status), NO_MARKS)).toBe(false);
    expect(
      sameMarks(
        marksOf(ROOT, status),
        marksOf(ROOT, { root: ROOT, files: [changeOf('a/b.ts', 'untracked')] }),
      ),
    ).toBe(false);
  });
});
