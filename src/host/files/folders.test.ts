import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, win32 } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RpcError } from '../../shared/rpc/errors';
import { folderPlace, folderToOpen, whichFolders } from './folders';

/**
 * Which paths of an answer are folders, on a real folder made for the test:
 *
 *   project/            the folder the answer was written in
 *     src/renderer/features/
 *     docs/
 *     scripts/
 *     README.md
 *     LICENSE
 *   elsewhere/notes/    a folder outside it
 */
let root: string;
let project: string;
let elsewhere: string;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'complot-folders-'));
  project = join(root, 'project');
  elsewhere = join(root, 'elsewhere');
  mkdirSync(join(project, 'src', 'renderer', 'features'), { recursive: true });
  mkdirSync(join(project, 'docs'));
  mkdirSync(join(project, 'scripts'));
  writeFileSync(join(project, 'README.md'), '# project\n');
  writeFileSync(join(project, 'LICENSE'), 'none\n');
  mkdirSync(join(elsewhere, 'notes'), { recursive: true });
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('where a written path is on disk', () => {
  const base = 'C:\\work\\app';

  it('reads a path from the folder the answer was written in', () => {
    expect(folderPlace(base, 'src/renderer/features')).toEqual({
      path: 'C:\\work\\app\\src\\renderer\\features',
      spelled: null,
    });
    expect(folderPlace(base, 'src\\renderer')).toEqual({
      path: 'C:\\work\\app\\src\\renderer',
      spelled: null,
    });
    expect(folderPlace(base, 'docs/')).toEqual({ path: 'C:\\work\\app\\docs', spelled: null });
    expect(folderPlace(base, './scripts')).toEqual({
      path: 'C:\\work\\app\\scripts',
      spelled: null,
    });
    expect(folderPlace(base, '../other')).toEqual({ path: 'C:\\work\\other', spelled: null });
    expect(folderPlace(base, '.')).toEqual({ path: base, spelled: null });
    // One leading separator is the project's top, as its own paths are written.
    expect(folderPlace(base, '/src/app')).toEqual({
      path: 'C:\\work\\app\\src\\app',
      spelled: null,
    });
  });

  it('takes an absolute path as written, and the person’s own folder for a tilde', () => {
    expect(folderPlace(base, 'D:/notes/2026')).toEqual({ path: 'D:\\notes\\2026', spelled: null });
    expect(folderPlace(base, 'C:\\work\\notes\\')).toEqual({
      path: 'C:\\work\\notes',
      spelled: null,
    });
    expect(folderPlace(base, '~/projects')).toEqual({
      path: win32.join(homedir(), 'projects'),
      spelled: null,
    });
  });

  it('knows a name alone, and two words joined by one slash', () => {
    expect(folderPlace(base, 'src')).toEqual({ path: 'C:\\work\\app\\src', spelled: ['src'] });
    expect(folderPlace(base, '.github')).toEqual({
      path: 'C:\\work\\app\\.github',
      spelled: ['.github'],
    });
    expect(folderPlace(base, 'src/renderer')).toEqual({
      path: 'C:\\work\\app\\src\\renderer',
      spelled: ['src', 'renderer'],
    });
  });

  it('never looks at another computer, a device, a stream or what is no path', () => {
    for (const text of [
      '\\\\server\\share',
      '\\\\server\\share\\docs',
      '//server/share/docs',
      '\\\\?\\C:\\work',
      '\\\\.\\pipe\\name',
      'C:',
      'C:work',
      'docs:stream',
      'C:\\work\\notes:hidden',
      'what?',
      'a<b>',
      '',
      '   ',
      '/',
      `x${'/long'.repeat(300)}`,
    ]) {
      expect(folderPlace(base, text), text).toBeNull();
    }
  });
});

describe('which paths are folders', () => {
  it('answers many at once, in order: a folder’s path, or null', async () => {
    const answers = await whichFolders(project, [
      'src/renderer/features',
      'src\\renderer',
      'docs/',
      './scripts',
      'src/nothing',
      'README.md',
      'src/renderer/features/missing/deeper',
      '.',
      join(elsewhere, 'notes'),
      '../elsewhere/notes',
      join(root, 'gone'),
    ]);
    expect(answers).toEqual([
      join(project, 'src', 'renderer', 'features'),
      join(project, 'src', 'renderer'),
      join(project, 'docs'),
      join(project, 'scripts'),
      null,
      null,
      null,
      project,
      join(elsewhere, 'notes'),
      join(elsewhere, 'notes'),
      null,
    ]);
  });

  it('takes a name alone only when a folder right in the base is spelled exactly so', async () => {
    const answers = await whichFolders(project, [
      'src',
      'scripts',
      'docs',
      'Src',
      'DOCS',
      'renderer',
      'LICENSE',
      'README',
      'useState',
    ]);
    expect(answers).toEqual([
      join(project, 'src'),
      join(project, 'scripts'),
      join(project, 'docs'),
      null,
      null,
      null,
      null,
      null,
      null,
    ]);
    // With a separator it is a path, and Windows does not mind the case.
    expect(await whichFolders(project, ['Docs/', 'SRC/Renderer/Features'])).toEqual([
      join(project, 'Docs'),
      join(project, 'SRC', 'Renderer', 'Features'),
    ]);
  });

  it('takes two words joined by one slash only when that folder is spelled exactly so', async () => {
    const answers = await whichFolders(project, [
      'src/renderer',
      'SRC/Renderer',
      'src/Renderer',
      'and/or',
      'input/output',
      'docs/renderer',
    ]);
    expect(answers).toEqual([join(project, 'src', 'renderer'), null, null, null, null, null]);
  });

  it('answers null for what is never looked at, and for everything when there is nothing', async () => {
    expect(await whichFolders(project, ['\\\\server\\share', 'docs:stream', ''])).toEqual([
      null,
      null,
      null,
    ]);
    expect(await whichFolders(project, [])).toEqual([]);
    expect(await whichFolders(join(root, 'gone'), ['src', 'docs/'])).toEqual([null, null]);
  });
});

describe('the folder to show in the file manager', () => {
  it('is a folder that exists, given whole', async () => {
    expect(await folderToOpen(join(elsewhere, 'notes'))).toBe(join(elsewhere, 'notes'));
    expect(await folderToOpen(`${join(project, 'docs')}\\`)).toBe(join(project, 'docs'));
  });

  it('says a folder that has gone is not found, and a file is not a folder', async () => {
    for (const path of [join(root, 'gone'), join(project, 'README.md')]) {
      const error = await folderToOpen(path).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(RpcError);
      expect((error as RpcError).code).toBe('files.not_found');
    }
  });

  it('refuses what is not a whole path on this computer', async () => {
    for (const path of ['docs', './docs', '\\\\server\\share', '//server/share', '~/projects']) {
      const error = await folderToOpen(path).catch((caught: unknown) => caught);
      expect(error, path).toBeInstanceOf(RpcError);
      expect((error as RpcError).code, path).toBe('files.invalid_path');
    }
  });
});
