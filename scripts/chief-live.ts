/**
 * The one tiny live check of the chief of staff: three one-line turns of an
 * installed coding tool in the real app, with the cheapest model and the
 * lowest effort it offers, in the careful mode an agent starts in. The person
 * asks the chief to hand a specialist a one-line task; the specialist answers;
 * the answer comes back to the chief, which reports it. Nothing is approved
 * on the person's behalf. The whole exchange is kept in
 * `.tmp/chief-live-<tool>-<time>.json` (with a plain `transcript`).
 * Spends a little of the tool's own quota: run it by hand.
 *
 *   node scripts/chief-live.ts --provider claude|codex|grok [--no-build]
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { buildApp, launchApp, ROOT, removeDir } from './lib/app.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    provider: { type: 'string' },
    'no-build': { type: 'boolean', default: false },
  },
});
const provider = values.provider;
if (provider !== 'claude' && provider !== 'codex' && provider !== 'grok') {
  process.stderr.write('Give --provider claude, codex or grok\n');
  process.exit(2);
}

if (!values['no-build']) buildApp();
mkdirSync(join(ROOT, '.tmp'), { recursive: true });
const work = mkdtempSync(join(ROOT, '.tmp', 'chief-live-'));
const out = join(ROOT, '.tmp', `chief-live-${provider}-${Date.now()}.json`);
const { app } = await launchApp({
  dataDir: join(work, 'data'),
  env: {
    COMPLOT_PROVIDERS: provider,
    COMPLOT_DEMO_DRIVER: '0',
    COMPLOT_TEST_CHIEF_LIVE: JSON.stringify({ providerId: provider, out }),
  },
});
try {
  const deadline = Date.now() + 480_000;
  const done = () => {
    if (!existsSync(out)) return false;
    try {
      const report = JSON.parse(readFileSync(out, 'utf8')) as { status?: unknown; error?: unknown };
      return report.status !== undefined || report.error !== undefined;
    } catch {
      return false;
    }
  };
  while (!done() && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  process.stdout.write(
    existsSync(out) ? `Exchange written to ${out}\n` : 'No outcome after 480 s\n',
  );
} finally {
  await app.close().catch(() => undefined);
  removeDir(work);
}
