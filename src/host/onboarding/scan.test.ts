import { mkdirSync, mkdtempSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { scanRepositories } from './scan';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tree(paths: readonly string[]): string {
  const root = mkdtempSync(join(tmpdir(), 'complot-scan-'));
  dirs.push(root);
  for (const path of paths) mkdirSync(join(root, path), { recursive: true });
  return root;
}

describe('looking for repositories', () => {
  it('finds them two levels deep, newest first, and skips dependencies', async () => {
    const root = tree([
      'shop/.git',
      'clients/acme/.git',
      'clients/acme/packages/inner/.git',
      'notes',
      'node_modules/lib/.git',
      '.hidden/.git',
    ]);
    const old = new Date('2026-01-01T00:00:00Z');
    utimesSync(join(root, 'shop/.git'), old, old);
    const found = await scanRepositories([root, join(root, 'missing')]);
    expect(found.map((repo) => repo.name)).toEqual(['acme', 'shop']);
    expect(found[1]?.path).toBe(join(root, 'shop'));
  });

  it('answers nothing for folders that do not exist', async () => {
    expect(await scanRepositories([join(tmpdir(), 'complot-none-here-at-all')])).toEqual([]);
  });
});
