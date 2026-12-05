import { describe, expect, it } from 'vitest';
import { RpcError } from '../../shared/rpc/errors';
import { checkName, isInside } from './roots';
import { fuzzyMatch, rankPaths } from './search';
import { splitPosition } from './service';
import { decodeText, detectEol, encodeText, looksBinary, UnencodableError } from './text';
import { isHeavyPath } from './watch';

describe('text encodings', () => {
  it('detects marks, mark-less UTF-16, UTF-8, the legacy code page and binary', () => {
    expect(decodeText(Buffer.from('plain'))).toEqual({ text: 'plain', encoding: 'utf8' });
    expect(decodeText(Buffer.from([0xef, 0xbb, 0xbf, 0x61]))).toEqual({
      text: 'a',
      encoding: 'utf8bom',
    });
    expect(decodeText(Buffer.from([0xfe, 0xff, 0, 0x61, 0, 0x62]))).toEqual({
      text: 'ab',
      encoding: 'utf16be',
    });
    expect(decodeText(Buffer.from('mark-less text', 'utf16le'))).toEqual({
      text: 'mark-less text',
      encoding: 'utf16le',
    });
    expect(decodeText(Buffer.from([0x93, 0x71, 0x94]))).toEqual({
      text: '“q”',
      encoding: 'windows1252',
    });
    expect(decodeText(Buffer.from([0, 1, 2, 3, 0xff, 0, 0, 0]))).toBeNull();
    expect(decodeText(Buffer.alloc(0))).toEqual({ text: '', encoding: 'utf8' });
    expect(looksBinary(Buffer.from('text\n'))).toBe(false);
  });

  it('round-trips every encoding and refuses what the legacy code page cannot hold', () => {
    const text = 'línea “uno”\r\n€';
    for (const encoding of ['utf8', 'utf8bom', 'utf16le', 'utf16be', 'windows1252'] as const) {
      expect(decodeText(encodeText(text, encoding))).toEqual({ text, encoding });
    }
    expect(() => encodeText('emoji 😀', 'windows1252')).toThrow(UnencodableError);
    expect(detectEol('a\r\nb\nc\n')).toBe('\r\n');
    expect(detectEol('a\nb')).toBe('\n');
  });
});

describe('fuzzy path ranking', () => {
  const index = (paths: string[]) => ({
    paths,
    lower: paths.map((path) => path.toLowerCase()),
    at: Date.now(),
  });
  const rank = async (paths: string[], query: string) =>
    (await rankPaths(index(paths), query, { limit: 10, cancelled: () => false })).results.map(
      (result) => result.path,
    );

  it('prefers file names, word starts and runs of letters', async () => {
    expect(
      await rank(
        ['src/components/button/index.ts', 'src/lib/button.ts', 'docs/buttons-and-toggles.md'],
        'button',
      ),
    ).toEqual([
      'src/lib/button.ts',
      'docs/buttons-and-toggles.md',
      'src/components/button/index.ts',
    ]);
    expect(await rank(['src/the/user/settings.ts', 'src/UserSettings.tsx'], 'usrset')).toEqual([
      'src/UserSettings.tsx',
      'src/the/user/settings.ts',
    ]);
    expect(await rank(['a/b/terminal-view.tsx', 'a/terminal/view.ts', 'tv.md'], 'tv')).toEqual([
      'tv.md',
      'a/b/terminal-view.tsx',
      'a/terminal/view.ts',
    ]);
    expect(await rank(['src/app.ts'], 'xyz')).toEqual([]);
    expect(await rank(['src\\app.ts'.replace(/\\/g, '/')], 'src\\app')).toEqual(['src/app.ts']);
  });

  it('reports matched positions, stops when cancelled and caps results', async () => {
    expect(fuzzyMatch('ab', 'x/ab.ts')?.matches).toEqual([2, 3]);
    const paths = Array.from({ length: 20_000 }, (_, i) => `dir${i % 50}/file${i}.ts`);
    let calls = 0;
    const cancelled = await rankPaths(index(paths), 'file', {
      limit: 5,
      cancelled: () => ++calls > 1,
    });
    expect(cancelled).toEqual({ results: [], truncated: false, cancelled: true });
    const capped = await rankPaths(index(paths), 'file1', { limit: 5, cancelled: () => false });
    expect(capped.results).toHaveLength(5);
    expect(capped.truncated).toBe(true);
    expect(capped.results[0]?.path).toBe('dir1/file1.ts');
  });
});

describe('paths', () => {
  it('splits a position off a printed path', () => {
    expect(splitPosition('src/app.ts:12:4')).toEqual({ path: 'src/app.ts', line: 12, column: 4 });
    expect(splitPosition('src/app.ts:12')).toEqual({ path: 'src/app.ts', line: 12, column: null });
    expect(splitPosition('C:\\x\\app.cs(10,5)')).toEqual({
      path: 'C:\\x\\app.cs',
      line: 10,
      column: 5,
    });
    expect(splitPosition('C:\\x\\app.ts')).toEqual({
      path: 'C:\\x\\app.ts',
      line: null,
      column: null,
    });
    expect(splitPosition('C:12')).toEqual({ path: 'C:12', line: null, column: null });
  });

  it('compares folders without regard to case and never by prefix alone', () => {
    expect(isInside('C:\\Work\\app', 'c:\\work\\APP\\src')).toBe(true);
    expect(isInside('C:\\Work\\app', 'C:\\Work\\app')).toBe(true);
    expect(isInside('C:\\Work\\app', 'C:\\Work\\app2\\x')).toBe(false);
    expect(isInside('C:\\Work\\app', 'C:\\Work')).toBe(false);
  });

  it('refuses names Windows does not allow', () => {
    for (const name of ['con', 'COM1.txt', 'a<b', 'a|b', 'end.', 'end ', '..', '', 'x\u0001']) {
      expect(() => checkName(name), name).toThrow(RpcError);
    }
    for (const name of ['console.log', 'a.b.c', '.env', 'naïve name']) {
      expect(() => checkName(name), name).not.toThrow();
    }
  });

  it('knows heavy folders anywhere in a path', () => {
    expect(isHeavyPath('node_modules/x/y.js')).toBe(true);
    expect(isHeavyPath('packages\\a\\.git\\index')).toBe(true);
    expect(isHeavyPath('src/node_modules_docs.md')).toBe(false);
  });
});

describe('runnable files', () => {
  it('knows programs and scripts, whatever the case or trailing dots', async () => {
    const { isRunnablePath } = await import('../../shared/files');
    expect(isRunnablePath('C:/x/setup.EXE')).toBe(true);
    expect(isRunnablePath('C:/x/run.cmd. .')).toBe(true);
    expect(isRunnablePath('C:/x.exe/notes.md')).toBe(false);
    expect(isRunnablePath('C:/x/.bat')).toBe(true);
    expect(isRunnablePath('C:/x/readme')).toBe(false);
  });
});
