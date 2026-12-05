/**
 * The one tiny live check of the agents engine: up to three one-line turns
 * of an installed coding tool in the real app, with the cheapest model and
 * the lowest effort it offers, in the careful mode an agent starts in. An
 * agent remembers a fact, a new conversation of the same agent recalls it,
 * then it forgets it; nothing is approved on the person's behalf, so any
 * prompt for the app's own tools shows up as a recorded request. The whole
 * exchange (items and requests) is kept in `.tmp/agents-live-<tool>-<time>.json`.
 * Spends a little of the tool's own quota: run it by hand.
 *
 *   node scripts/agents-live.ts --provider claude|codex|grok [--turns remember,recall,forget] [--no-build]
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
    turns: { type: 'string', default: 'remember,recall,forget' },
    'no-build': { type: 'boolean', default: false },
  },
});
const provider = values.provider;
if (provider !== 'claude' && provider !== 'codex' && provider !== 'grok') {
  process.stderr.write('Give --provider claude, codex or grok\n');
  process.exit(2);
}
const turns = values.turns.split(',').map((turn) => turn.trim());
if (turns.some((turn) => !['remember', 'recall', 'forget'].includes(turn))) {
  process.stderr.write('Turns are remember, recall and forget\n');
  process.exit(2);
}

if (!values['no-build']) buildApp();
mkdirSync(join(ROOT, '.tmp'), { recursive: true });
const work = mkdtempSync(join(ROOT, '.tmp', 'agents-live-'));
const out = join(ROOT, '.tmp', `agents-live-${provider}-${Date.now()}.json`);
const { app } = await launchApp({
  dataDir: join(work, 'data'),
  env: {
    COMPLOT_PROVIDERS: provider,
    COMPLOT_DEMO_DRIVER: '0',
    COMPLOT_TEST_AGENTS_LIVE: JSON.stringify({
      providerId: provider,
      word: 'marigold',
      turns,
      out,
    }),
  },
});
try {
  const deadline = Date.now() + 480_000;
  const done = () => {
    if (!existsSync(out)) return false;
    try {
      const report = JSON.parse(readFileSync(out, 'utf8')) as {
        status?: unknown;
        error?: unknown;
      };
      return report.status !== undefined || report.error !== undefined;
    } catch {
      return false; // written between turns: read it again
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
