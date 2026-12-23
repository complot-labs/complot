import { resolve } from 'node:path';
import { build, type Plugin } from 'vite';
import { expect, it } from 'vitest';
import { pocketConfig } from './pocket';

const root = resolve(import.meta.dirname, '../..');

/**
 * A module that is there twice keeps two of what it holds: the page's settings did, and what the
 * computer told of its language and its merges went to the one nobody read.
 */
it('has every module of the page once', async () => {
  const ids: string[] = [];
  const list: Plugin = {
    name: 'list-modules',
    generateBundle() {
      ids.push(...this.getModuleIds());
    },
  };
  const config = pocketConfig({ root, out: resolve(root, 'out'), dev: false });
  await build({
    ...config,
    logLevel: 'silent',
    build: { ...config.build, write: false, emptyOutDir: false },
    plugins: [config.plugins, list],
  });
  const files = ids.map((id) => id.replaceAll('\\', '/')).filter((id) => id.includes('/src/'));
  const twice = files.filter((id, index) => files.indexOf(id) !== index);
  expect(files.some((id) => id.endsWith('/src/pocket/settings.ts'))).toBe(true);
  expect(twice).toEqual([]);
}, 60_000);
