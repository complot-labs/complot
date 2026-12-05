import { describe, expect, it } from 'vitest';
import {
  absolutePath,
  baseName,
  dirName,
  extensionOf,
  iconFor,
  isAbsolutePath,
  isImagePath,
  isInside,
  isMarkdownPath,
  isVectorPath,
  languageFor,
  normalizePath,
  pathKey,
  relativePath,
  samePath,
} from './paths';

describe('paths of the viewer', () => {
  it('tells an absolute Windows path from a relative one', () => {
    expect(isAbsolutePath('C:\\work\\a.ts')).toBe(true);
    expect(isAbsolutePath('c:/work/a.ts')).toBe(true);
    expect(isAbsolutePath('\\\\server\\share\\a.ts')).toBe(true);
    expect(isAbsolutePath('src/a.ts')).toBe(false);
    expect(isAbsolutePath('.\\a.ts')).toBe(false);
    expect(isAbsolutePath('C:a.ts')).toBe(false);
  });

  it('gives one spelling to a path', () => {
    expect(normalizePath('c:/work//repo/./src/../README.md')).toBe('C:\\work\\repo\\README.md');
    expect(normalizePath('C:\\work\\repo\\')).toBe('C:\\work\\repo');
    expect(normalizePath('C:\\..\\..\\a')).toBe('C:\\a');
    expect(normalizePath('c:/')).toBe('C:\\');
    expect(normalizePath('//server/share/dir/../a.ts')).toBe('\\\\server\\share\\a.ts');
  });

  it('resolves what a request names against the folder of the thread', () => {
    const cwd = 'C:\\work\\repo';
    expect(absolutePath(cwd, 'src/app.ts')).toBe('C:\\work\\repo\\src\\app.ts');
    expect(absolutePath(cwd, '.\\src\\..\\README.md')).toBe('C:\\work\\repo\\README.md');
    expect(absolutePath(cwd, 'D:/other/x.md')).toBe('D:\\other\\x.md');
    expect(absolutePath(null, 'D:/other/x.md')).toBe('D:\\other\\x.md');
    // A relative path means nothing without a folder.
    expect(absolutePath(null, 'src/app.ts')).toBeNull();
    expect(absolutePath(cwd, '   ')).toBeNull();
  });

  it('treats two spellings of a file as the same file', () => {
    expect(samePath('C:\\Work\\Repo\\SRC\\App.ts', 'c:/work/repo/src/app.ts')).toBe(true);
    expect(samePath('C:\\work\\repo\\a.ts', 'C:\\work\\repo\\b.ts')).toBe(false);
    expect(pathKey('C:/Work/Repo/')).toBe('c:\\work\\repo');
  });

  it('shows a path relative to the folder when it is inside it', () => {
    const cwd = 'C:\\work\\repo';
    expect(relativePath(cwd, 'C:\\work\\repo\\src\\util\\math.ts')).toBe('src/util/math.ts');
    expect(relativePath('c:/WORK/repo/', 'C:\\work\\repo\\README.md')).toBe('README.md');
    // A sibling folder that only starts with the same letters is not inside.
    expect(relativePath(cwd, 'C:\\work\\repo-two\\a.ts')).toBe('C:\\work\\repo-two\\a.ts');
    expect(relativePath(null, 'C:\\work\\repo\\a.ts')).toBe('C:\\work\\repo\\a.ts');
    expect(isInside(cwd, 'C:\\work\\repo\\a.ts')).toBe(true);
    expect(isInside(cwd, cwd)).toBe(false);
    expect(isInside('C:\\', 'C:\\a.ts')).toBe(true);
  });

  it('splits a path into its parts', () => {
    expect(baseName('C:\\work\\repo\\src\\app.ts')).toBe('app.ts');
    expect(baseName('src/app.ts')).toBe('app.ts');
    expect(dirName('C:\\work\\repo\\src\\app.ts')).toBe('C:\\work\\repo\\src');
    expect(dirName('C:\\app.ts')).toBe('C:\\');
    expect(extensionOf('C:\\a\\Photo.PNG')).toBe('png');
    expect(extensionOf('C:\\a\\.gitignore')).toBe('');
    expect(extensionOf('C:\\a\\Makefile')).toBe('');
    expect(extensionOf('C:\\a.b\\file')).toBe('');
  });

  it('names the language and the glyph of a file by its name', () => {
    expect(languageFor('a/b/app.tsx')).toBe('typescript');
    expect(languageFor('server.mjs')).toBe('javascript');
    expect(languageFor('C:\\x\\styles.CSS')).toBe('css');
    expect(languageFor('notes.md')).toBe('markdown');
    expect(languageFor('Makefile')).toBe('makefile');
    expect(languageFor('config.toml')).toBe('ini');
    expect(languageFor('data.bin')).toBe('');
    expect(languageFor('LICENSE')).toBe('');

    expect(iconFor('app.ts')).toBe('file-code');
    expect(iconFor('notes.md')).toBe('file-text');
    expect(iconFor('build.log')).toBe('file-text');
    expect(iconFor('logo.png')).toBe('image');
    expect(iconFor('logo.svg')).toBe('image');
    expect(iconFor('data.bin')).toBe('file');

    expect(isImagePath('a/logo.WEBP')).toBe(true);
    expect(isImagePath('a/logo.txt')).toBe(false);
    expect(isVectorPath('a/logo.svg')).toBe(true);
    expect(isVectorPath('a/logo.png')).toBe(false);
    expect(isMarkdownPath('README.MD')).toBe(true);
    expect(isMarkdownPath('README.txt')).toBe(false);
  });
});
