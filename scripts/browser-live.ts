/**
 * The one tiny live check of the browser toolset: a real turn of an installed
 * coding tool, in a scratch thread of the real app, asked to read the title
 * of a local test page through the browser tool. One line of prompt, the
 * cheapest model and the lowest effort the tool offers; only its browser tool
 * calls are allowed. Spends a little of the tool's own quota: run it by hand.
 *
 *   node scripts/browser-live.ts --provider claude|codex [--no-build]
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { buildApp, launchApp, ROOT, removeDir } from './lib/app.ts';
import { serveTestSite } from './lib/browser-site.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    provider: { type: 'string' },
    'no-build': { type: 'boolean', default: false },
  },
});
const provider = values.provider;
if (provider !== 'claude' && provider !== 'codex') {
  process.stderr.write('Give --provider claude or --provider codex\n');
  process.exit(2);
}

if (!values['no-build']) buildApp();
mkdirSync(join(ROOT, '.tmp'), { recursive: true });
const work = mkdtempSync(join(ROOT, '.tmp', 'browser-live-'));
const project = join(work, 'project');
mkdirSync(project);
const out = join(work, 'live.json');
const site = await serveTestSite();
const url = `${site.origin}/table.html`;
const { app } = await launchApp({
  dataDir: join(work, 'data'),
  env: {
    COMPLOT_PROVIDERS: provider,
    COMPLOT_DEMO_DRIVER: '0',
    COMPLOT_TEST_LIVE_TURN: JSON.stringify({
      providerId: provider,
      cwd: project,
      text: `Use the browser tool to open ${url} and reply with only the page title.`,
      out,
    }),
  },
});
try {
  const deadline = Date.now() + 200_000;
  while (!existsSync(out) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  process.stdout.write(
    existsSync(out) ? `${readFileSync(out, 'utf8')}\n` : 'No outcome after 200 s\n',
  );
} finally {
  await app.close().catch(() => undefined);
  await site.close();
  removeDir(work);
}
