/**
 * A move between packages noted while its steps run (`moves.ts`): the note in a real database
 * made by the domain's migrations, and what a start does when it finds one.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../kernel/database';
import { runMigrations } from '../kernel/migrations';
import { toolUpdatesMigrations } from './index';
import { hasPackage, leftover, moveNotes, type Noted } from './moves';

const silent = { debug() {}, info() {}, warn() {}, error() {} } as never;
const PREFIX = join('C:', 'Users', 'someone', 'AppData', 'Roaming', 'npm');
const MOVE = { prefix: PREFIX, from: 'opencode-ai', to: '@opencode/cli' };
const folders: string[] = [];
const closing: (() => void)[] = [];

afterEach(() => {
  for (const close of closing.splice(0)) close();
  for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function notes() {
  const dir = mkdtempSync(join(tmpdir(), 'complot-moves-'));
  folders.push(dir);
  const db = openDatabase(join(dir, 'complot.db'));
  closing.push(() => db.close());
  runMigrations(db, [{ domain: 'toolUpdates', migrations: toolUpdatesMigrations }], silent);
  let at = 0;
  return moveNotes(db, () => ++at);
}

/** The files a prefix holds, by package. */
function prefixWith(...packages: string[]) {
  const files = new Set(
    packages.map((name) =>
      join(PREFIX, 'node_modules', ...name.split('/'), 'package.json').toLowerCase(),
    ),
  );
  return (path: string) => files.has(path.toLowerCase());
}

describe('a move noted while it runs', () => {
  it('is one row per tool, written before the steps and cleared after', () => {
    const note = notes();
    expect(note.all()).toEqual([]);
    note.begin('opencode', MOVE, '2.5.1');
    expect(note.all()).toEqual([{ providerId: 'opencode', move: MOVE, version: '2.5.1' }]);
    // Asked again (the first attempt failed and was put back): still one row, at the new version.
    note.begin('opencode', { ...MOVE, npm: 'C:\\node\\npm.cmd' }, '2.5.2');
    expect(note.all()).toEqual([
      { providerId: 'opencode', move: { ...MOVE, npm: 'C:\\node\\npm.cmd' }, version: '2.5.2' },
    ]);
    note.end('opencode');
    expect(note.all()).toEqual([]);
  });
});

describe('a note found at start', () => {
  const noted: Noted = { providerId: 'opencode', move: MOVE, version: '2.5.1' };

  it('with neither package in the prefix installs the new one at the noted version', () => {
    expect(leftover(noted, prefixWith())).toEqual({
      file: 'npm.cmd',
      args: ['install', '-g', '--prefix', PREFIX, '@opencode/cli@2.5.1'],
    });
  });

  it('with either package there does nothing but clear it', () => {
    expect(leftover(noted, prefixWith('opencode-ai'))).toBeNull();
    expect(leftover(noted, prefixWith('@opencode/cli'))).toBeNull();
  });

  it('looks for a scoped package under its scope folder', () => {
    expect(hasPackage(PREFIX, '@opencode/cli', prefixWith('@opencode/cli'))).toBe(true);
    expect(hasPackage(PREFIX, '@opencode/cli', prefixWith('opencode-ai'))).toBe(false);
  });
});
