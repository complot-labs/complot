import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { StartFiles, startPaths } from './start-files';

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

const HTML = `<!doctype html>
<script type="module" crossorigin src="./assets/index-Ab_1.js"></script>
<link rel="modulepreload" crossorigin href="./assets/react-B.js">
<link rel="modulepreload" crossorigin href="./assets/react-B.js">
<link rel="stylesheet" crossorigin href="./assets/styles-C.css">
<link rel="icon" href="https://example.com/icon.png">
<link rel="x" href="./assets/../../secret.txt">`;

describe('the files of the first picture', () => {
  it('are the ones the document names in its own folder, each once', () => {
    expect(startPaths(HTML)).toEqual([
      'assets/index-Ab_1.js',
      'assets/react-B.js',
      'assets/styles-C.css',
    ]);
  });

  it('are handed over once; a missing one, or another, is left to the disk', async () => {
    const root = mkdtempSync(join(tmpdir(), 'start-files-'));
    folders.push(root);
    mkdirSync(join(root, 'assets'));
    writeFileSync(join(root, 'index.html'), HTML);
    writeFileSync(join(root, 'assets', 'react-B.js'), 'code');
    const files = new StartFiles(root);
    expect((await files.take(join(root, 'index.html')))?.toString()).toBe(HTML);
    expect((await files.take(join(root, 'assets', 'react-B.js')))?.toString()).toBe('code');
    expect(await files.take(join(root, 'assets', 'react-B.js'))).toBeNull();
    expect(await files.take(join(root, 'assets', 'index-Ab_1.js'))).toBeNull();
    expect(await files.take(join(root, 'assets', 'other.js'))).toBeNull();
  });
});
