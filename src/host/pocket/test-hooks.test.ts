import { join } from 'node:path';
import { build } from 'vite';
import { expect, it } from 'vitest';

const NAMES = /COMPLOT_TEST_\w+/g;

/** The domain as a build of that mode writes it. */
async function built(mode: string): Promise<string> {
  const made = await build({
    configFile: false,
    root: join(__dirname, '../../..'),
    mode,
    logLevel: 'silent',
    build: {
      write: false,
      ssr: join(__dirname, 'index.ts'),
      rolldownOptions: { external: (id) => !id.startsWith('.') && !/^[A-Za-z]:|^\//.test(id) },
    },
  });
  const outputs = Array.isArray(made) ? made : [made];
  return outputs
    .flatMap((one) => ('output' in one ? one.output : []))
    .map((file) => (file.type === 'chunk' ? file.code : ''))
    .join('\n');
}

it('is not in the installable app: nothing there names another program, address or folder', async () => {
  const names = (code: string): string[] =>
    [...new Set(code.match(NAMES) ?? [])].filter((name) => /POCKET|TAILSCALE/.test(name)).sort();
  expect(names(await built('production'))).toEqual([
    'COMPLOT_TEST_POCKET_ADDRESS',
    'COMPLOT_TEST_POCKET_PAGES',
    'COMPLOT_TEST_TAILSCALE',
  ]);
  expect(names(await built('package'))).toEqual([]);
}, 60_000);
