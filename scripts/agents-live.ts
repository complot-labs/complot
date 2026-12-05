/**
 * The one tiny live check of the agents engine: three short turns of an
 * installed coding tool in the real app, with the cheapest model and the
 * lowest effort it offers. An agent remembers a word, says it again in a
 * fresh main conversation (from its instructions or recall), then opens a
 * local test page in its own browser and reports the title. Spends a little
 * of the tool's own quota: run it by hand.
 *
 *   node scripts/agents-live.ts --provider claude|codex [--no-build]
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
const work = mkdtempSync(join(ROOT, '.tmp', 'agents-live-'));
const out = join(work, 'live.json');
const site = await serveTestSite();
const { app } = await launchApp({
  dataDir: join(work, 'data'),
  env: {
    COMPLOT_PROVIDERS: provider,
    COMPLOT_DEMO_DRIVER: '0',
    COMPLOT_TEST_AGENTS_LIVE: JSON.stringify({
      providerId: provider,
      word: 'marigold',
      pageUrl: `${site.origin}/table.html`,
      out,
    }),
  },
});
try {
  const deadline = Date.now() + 480_000;
  while (!existsSync(out) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  process.stdout.write(
    existsSync(out) ? `${readFileSync(out, 'utf8')}\n` : 'No outcome after 480 s\n',
  );
} finally {
  await app.close().catch(() => undefined);
  await site.close();
  removeDir(work);
}
