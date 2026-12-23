/**
 * The phone's page in a browser of this computer, with a host behind it: `pnpm pocket:dev`.
 *
 *   pnpm pocket:dev [--port 5199] [--data <folder>] [--built] [--allow] [--language en|es]
 *
 * A host runs in this process on a scratch data folder (kept with `--data`) with the scripted
 * tool: nothing of the person's is read and no coding tool is started. The page comes from
 * `src/pocket` with hot reload, or from `out/pocket` as it was built (`--built`: with the policy,
 * the worker and the files of the real one). The way in is the real one too: open the address
 * printed here, and press Enter in this terminal for "Allow" (`--allow`: pressed by itself after a
 * second). Nothing listens but on 127.0.0.1.
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import { createServer } from 'vite';
import type { Contract } from '../src/shared/contract.ts';
import { pocketConfig } from './build/pocket.ts';

const ROOT = resolve(import.meta.dirname, '..');
const { values } = parseArgs({
  // `pnpm pocket:dev -- --port 1` passes the dashes on.
  args: process.argv.slice(2).filter((arg) => arg !== '--'),
  options: {
    port: { type: 'string', default: '5199' },
    data: { type: 'string' },
    built: { type: 'boolean', default: false },
    allow: { type: 'boolean', default: false },
    language: { type: 'string', default: 'en' },
  },
});
const port = Number(values.port);
const address = `http://127.0.0.1:${port}`;
const dataDir = values.data ?? mkdtempSync(join(tmpdir(), 'complot-pocket-'));
mkdirSync(dataDir, { recursive: true });

process.env.COMPLOT_PROVIDERS = 'demo';
process.env.COMPLOT_DEMO_DRIVER = '1';
process.env.COMPLOT_TEST_POCKET_ADDRESS = address;
process.env.COMPLOT_TEST_POCKET_PAGES = join(ROOT, 'out/pocket');
process.env.COMPLOT_TEST_SETTINGS = JSON.stringify({ 'general.language': values.language });

// The host's own sources, as the build reads them.
const loader = await createServer({
  configFile: false,
  root: ROOT,
  appType: 'custom',
  logLevel: 'warn',
  server: { middlewareMode: true, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] },
  // Packages are Node's to load: some of them (the terminals') are not modules Vite can run.
  ssr: {
    external: ['node-pty', '@xterm/headless', '@xterm/addon-serialize', '@xterm/addon-unicode11'],
  },
});
const load = <T>(file: string): Promise<T> =>
  loader.ssrLoadModule(`/${file}`, { fixStacktrace: true }) as Promise<T>;
const { startKernel } = await load<typeof import('../src/host/kernel/kernel.ts')>(
  'src/host/kernel/kernel.ts',
);
const { RpcClient } = await load<typeof import('../src/shared/rpc/client.ts')>(
  'src/shared/rpc/client.ts',
);
const { createMemoryTransportPair } = await load<typeof import('../src/shared/rpc/transport.ts')>(
  'src/shared/rpc/transport.ts',
);

const quiet = { debug: () => undefined, info: () => undefined };
const loud = (words: string, detail?: unknown): void => console.error(words, detail ?? '');
const log: import('../src/node/log.ts').Logger = {
  ...quiet,
  warn: loud,
  error: loud,
  child: () => log,
};

const kernel = await startKernel({ dataDir, log });
const window = new RpcClient<Contract>();
const [mine, its] = createMemoryTransportPair();
kernel.accept(its, { id: 'dev', kind: 'window' });
window.attach(mine);

if (existsSync(join(ROOT, 'scripts/lib/pocket-seed.ts'))) {
  const seed = await load<{ seed(client: typeof window, dataDir: string): Promise<void> }>(
    'scripts/lib/pocket-seed.ts',
  );
  await seed.seed(window, dataDir);
}

await window.call('pocket.turnOn');
const door = Number(
  (
    kernel.db.prepare("SELECT value FROM pocket_kept WHERE name = 'port'").get() as {
      value: string;
    }
  ).value,
);

// In front of the door, as the private network's own program stands there: it passes everything on
// with the name it was asked by.
const target = `http://127.0.0.1:${door}`;
const page = existsSync(join(ROOT, 'src/pocket/index.html'));
if (!page && !values.built)
  console.error('src/pocket/index.html is not there yet: only /door/* answers');
const front = await createServer({
  // As the build reads it: the page's own modules in the place of the window's.
  ...pocketConfig({ root: ROOT, out: join(ROOT, 'out'), dev: true }),
  appType: 'spa',
  server: {
    host: '127.0.0.1',
    port,
    strictPort: true,
    proxy: values.built
      ? { '/': { target, ws: true } }
      : { '/door/': { target, ws: true }, '/manifest.webmanifest': { target } },
  },
});
await front.listen();

const invite = async (): Promise<void> => {
  const { url } = await window.call('pocket.invite');
  console.log(`\n  Pair   ${url}\n  Open   ${address}/   (once paired)\n`);
};
let asked = '';
window.on('pocket.changed', (state) => {
  const { asking } = state;
  if (asking === null || asking.id === asked) return;
  asked = asking.id;
  console.log(`  ${asking.name} asks to come in: ${asking.number}. Enter allows it.`);
  if (values.allow) {
    setTimeout(() => {
      window.call('pocket.answer', { id: asking.id, letIn: true }).catch(() => undefined);
    }, 1000);
  }
});
await invite();
console.log('  Enter: allow the phone that asks, else a new code · Ctrl+C: end');

const lines = createInterface({ input: process.stdin });
lines.on('line', () => {
  void (async () => {
    const { asking } = await window.call('pocket.state');
    if (asking === null) await invite();
    else await window.call('pocket.answer', { id: asking.id, letIn: true });
  })().catch((error: unknown) => console.error(String(error)));
});

let ending = false;
const end = async (): Promise<void> => {
  if (ending) return;
  ending = true;
  lines.close();
  await front.close();
  await kernel.stop();
  await loader.close();
  if (values.data === undefined) rmSync(dataDir, { recursive: true, force: true });
  process.exit(0);
};
process.on('SIGINT', () => void end());
process.on('SIGTERM', () => void end());
