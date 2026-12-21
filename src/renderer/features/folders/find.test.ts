import { describe, expect, it } from 'vitest';
import { isWordPair } from '../../../shared/files';
import { codeFolder, type FolderPiece, folderShape, linkFolder, splitFolders } from './find';

/** The candidates of a running text, as written. */
const found = (text: string): string[] =>
  (splitFolders(text) ?? [])
    .filter((piece): piece is Exclude<FolderPiece, string> => typeof piece !== 'string')
    .map((piece) => piece.path);

describe('folder candidates in running text', () => {
  it('finds a path with separators and no extension', () => {
    expect(found('The pieces live in src/renderer/features and are drawn there.')).toEqual([
      'src/renderer/features',
    ]);
    expect(found('Open C:\\work\\notes to see them')).toEqual(['C:\\work\\notes']);
    expect(found('everything under docs/ is written by hand')).toEqual(['docs/']);
    expect(found('look at ./scripts, ../shared/lib and ~/projects/app')).toEqual([
      './scripts',
      '../shared/lib',
      '~/projects/app',
    ]);
    expect(found('D:/data/exports/2026 holds the rest')).toEqual(['D:/data/exports/2026']);
    expect(found('a Windows path such as src\\renderer works too')).toEqual(['src\\renderer']);
    expect(found('see .github/workflows and node_modules/.bin')).toEqual([
      '.github/workflows',
      'node_modules/.bin',
    ]);
    expect(found('packages/ui-kit and apps/web2 are the two')).toEqual([
      'packages/ui-kit',
      'apps/web2',
    ]);
  });

  it('keeps the text around a candidate, in order', () => {
    expect(splitFolders('See src/app/ui, then docs/.')).toEqual([
      'See ',
      { path: 'src/app/ui', text: 'src/app/ui' },
      ', then ',
      { path: 'docs/', text: 'docs/' },
      '.',
    ]);
    expect(splitFolders('(in src/host/files)')).toEqual([
      '(in ',
      { path: 'src/host/files', text: 'src/host/files' },
      ')',
    ]);
  });

  it('leaves the dot that ends a sentence out of the name', () => {
    expect(found('It is all in src/host/files.')).toEqual(['src/host/files']);
    expect(found('It is all in src/host/files...')).toEqual(['src/host/files']);
    expect(found('The one above is ../.. from here')).toEqual([]);
    expect(found('go up to ../shared/..')).toEqual(['../shared/..']);
  });

  it('asks about two words joined by a slash, which the host takes only as spelled on disk', () => {
    for (const pair of [
      'and/or',
      'input/output',
      'TCP/IP',
      'read/write',
      'client/server',
      'yes/no',
      'I/O',
      'km/h',
      'w/o',
      'n/a',
      'src/renderer',
    ]) {
      // A candidate, never a chip by itself: it stays these words until the host says a
      // folder of exactly this spelling is there (`files.folders`), and for good when not.
      expect(found(`It handles ${pair} as well.`), pair).toEqual([pair]);
      expect(isWordPair(pair), pair).toBe(true);
    }
    // Anything more than two plain words is a path the host looks up as Windows does.
    for (const path of ['src/renderer/features', 'src\\renderer', 'docs/', 'apps/web2']) {
      expect(isWordPair(path), path).toBe(false);
    }
  });

  it('never takes a word alone, a number, a date or a command', () => {
    for (const text of [
      'src',
      'the scripts folder',
      '1/2',
      '24/7',
      '2026/12/21',
      '12/21/2026',
      '3.5/5',
      '/model',
      '/clear the screen',
      'a / b',
      '--out/--in',
    ]) {
      expect(found(text), text).toEqual([]);
    }
  });

  it('leaves files, addresses and longer things alone', () => {
    for (const text of [
      'src/app/main.ts',
      'README.md:12',
      'docs/guide.md',
      'scripts/build:12',
      'https://example.com/docs/guide',
      'see example.com/docs/guide.html',
      'mailto:someone@example.com',
      'app/(tabs)/home',
      'version 1.2/1.3',
    ]) {
      expect(found(text), text).toEqual([]);
    }
  });

  it('does not read a text with no separator at all', () => {
    expect(splitFolders('A sentence with nothing of the kind in it.')).toBeNull();
    expect(splitFolders('')).toBeNull();
  });

  it('reads names in other alphabets and with the marks folders carry', () => {
    expect(found('está en diseño/íconos/año_2026')).toEqual(['diseño/íconos/año_2026']);
    expect(found('node_modules/@types/node holds them')).toEqual(['node_modules/@types/node']);
  });
});

describe('an inline code as a folder candidate', () => {
  it('takes a path, and a name alone', () => {
    for (const text of [
      'src',
      'scripts',
      '.github',
      'node_modules',
      'my-app',
      'src/renderer',
      'src/renderer/features/',
      'docs/',
      'C:\\work\\notes',
      'C:/Program Files/App',
      '~/My Documents/plans',
      './scripts',
      'app/(tabs)/[id]',
      '/src/app',
      // Looked up like the rest: the host says these are not folders.
      'and/or',
      'feat/login',
      'useState',
    ]) {
      expect(codeFolder(text), text).toBe(text);
    }
    expect(codeFolder('  src/app  ')).toBe('src/app');
  });

  it('refuses a command, an option, a file, a number, an address', () => {
    for (const text of [
      'cd src/app',
      'git checkout feat/login',
      'pnpm run build',
      '--force',
      'src/--force',
      'main.ts',
      'src/app/main.ts',
      'package.json',
      'v1.2',
      '42',
      '1/2',
      '/model',
      'https://example.com/docs',
      'a=b/c',
      '$HOME/x',
      '{a,b}/c',
      '\\\\server\\share',
      '//server/share',
      'C:',
      'C:\\',
      './',
      '...',
      'src//app',
      '',
      `x${'/long'.repeat(80)}`,
    ]) {
      expect(codeFolder(text), text).toBeNull();
    }
  });

  it('takes a path that ends in a separator whatever its last name', () => {
    expect(codeFolder('my.app/')).toBe('my.app/');
    expect(codeFolder('dist/v1.2/')).toBe('dist/v1.2/');
    expect(codeFolder('my.app')).toBeNull();
  });
});

describe('a link’s target as a folder candidate', () => {
  it('takes a local path with no extension', () => {
    expect(linkFolder('src/renderer/features')).toBe('src/renderer/features');
    expect(linkFolder('docs/')).toBe('docs/');
    expect(linkFolder('docs')).toBe('docs');
    expect(linkFolder('C:\\work\\my notes')).toBe('C:\\work\\my notes');
    expect(linkFolder('docs/guides#setup')).toBe('docs/guides');
  });

  it('refuses a file', () => {
    expect(linkFolder('src/app/main.ts')).toBeNull();
    expect(linkFolder('README.md')).toBeNull();
    expect(linkFolder('')).toBeNull();
  });
});

describe('the shape of a folder’s path', () => {
  it('needs a separator in running text, and not elsewhere', () => {
    expect(folderShape('src', 'text')).toBe(false);
    expect(folderShape('src', 'code')).toBe(true);
    expect(folderShape('src', 'link')).toBe(true);
  });

  it('lets spaces in only under a drive or the person’s own folder', () => {
    expect(folderShape('C:\\Program Files\\App', 'code')).toBe(true);
    expect(folderShape('~/My Documents', 'link')).toBe(true);
    expect(folderShape('my folder/sub', 'code')).toBe(false);
    expect(folderShape('C:\\Program Files\\App', 'text')).toBe(false);
  });
});
