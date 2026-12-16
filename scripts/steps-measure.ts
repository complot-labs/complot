/**
 * How many steps a turn takes, in the real built app, with OpenCode on a free model, in a
 * scratch home (every home variable moved, so the tool never sees the person's own folders
 * or sign-ins). Runs the fixed set of `stepsTestHook` (`src/host/agents/test-hooks.ts`):
 * five turns of an agent's main conversation, two of a Code thread in a throwaway
 * repository. Prints each turn's tool calls in order and its time to first words and to
 * the end; the whole record goes to `--out`.
 *
 *   node scripts/steps-measure.ts --model <part of a free model's id> [--no-build] [--out file.json]
 *
 * Spends free model turns only: run it by hand, never from a test.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { buildApp, hostPid, launchApp, ROOT, removeDir, untilGone } from './lib/app.ts';
import { machineLoad } from './lib/measure.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    model: { type: 'string' },
    'no-build': { type: 'boolean', default: false },
    out: { type: 'string' },
    rounds: { type: 'string', default: '2' },
  },
});
if (values.model === undefined || !values.model.endsWith('free')) {
  throw new Error('--model must name a free model (its id ends in "free")');
}
if (!values['no-build']) buildApp();
mkdirSync(join(ROOT, '.tmp'), { recursive: true });
const work = mkdtempSync(join(ROOT, '.tmp', 'steps-'));
const out = resolve(values.out ?? join(ROOT, '.tmp', `steps-${Date.now()}.json`));
const say = (text: string) => process.stdout.write(`${text}\n`);
// A record left by an earlier run would read as this one finished.
rmSync(out, { force: true });

// The scratch home: every variable a tool finds its home by.
const home = join(work, 'home');
const homeEnv: Record<string, string> = {
  USERPROFILE: home,
  HOME: home,
  APPDATA: join(home, 'AppData', 'Roaming'),
  LOCALAPPDATA: join(home, 'AppData', 'Local'),
  XDG_CONFIG_HOME: join(home, '.config'),
  XDG_DATA_HOME: join(home, '.local', 'share'),
  XDG_CACHE_HOME: join(home, '.cache'),
  XDG_STATE_HOME: join(home, '.local', 'state'),
};
for (const dir of Object.values(homeEnv)) mkdirSync(dir, { recursive: true });

// The Code thread's repositories, one per round.
const ROUNDS = Math.max(1, Number(values.rounds));
const repos = join(work, 'repos');
for (let round = 1; round <= ROUNDS; round++) {
  const repo = join(repos, `r${round}`);
  mkdirSync(repo, { recursive: true });
  writeFileSync(
    join(repo, 'app.js'),
    'export function greet(name) {\n  return "Hello, " + name;\n}\n\nexport const VERSION = "1.4.0";\n',
  );
  writeFileSync(join(repo, 'notes.txt'), 'Status: draft\nOwner: the team\n');
  execFileSync('git', ['init', '-q'], { cwd: repo });
}

say(`load before: ${await machineLoad()} %`);
const { app } = await launchApp({
  dataDir: join(work, 'data'),
  env: {
    ...homeEnv,
    COMPLOT_PROVIDERS: 'opencode',
    COMPLOT_DEMO_DRIVER: '0',
    COMPLOT_TEST_STEPS: JSON.stringify({
      providerId: 'opencode',
      model: values.model,
      cwd: repos,
      out,
      rounds: ROUNDS,
    }),
  },
});
const pid = await hostPid(app);
try {
  const deadline = Date.now() + ROUNDS * 20 * 60_000;
  for (;;) {
    const status = existsSync(out)
      ? (JSON.parse(readFileSync(out, 'utf8')) as { status?: string }).status
      : undefined;
    if (status === 'done' || status === 'failed') break;
    if (Date.now() > deadline) throw new Error('the set did not finish in time');
    await new Promise((done) => setTimeout(done, 2000));
  }
} finally {
  await app.close().catch(() => undefined);
  await untilGone(pid);
}
say(`load after: ${await machineLoad()} %`);

interface Turn {
  readonly round: number;
  readonly section: string;
  readonly name: string;
  readonly status: string;
  readonly firstWordsMs: number | null;
  readonly endMs: number;
  readonly steps: readonly string[];
  readonly answer: string;
}
const record = JSON.parse(readFileSync(out, 'utf8')) as {
  turns: Turn[];
  error?: string;
  controls?: unknown;
};
if (record.error !== undefined) say(`error: ${record.error}`);
say(`controls: ${JSON.stringify(record.controls)}`);
const s = (ms: number | null) => (ms === null ? '-' : `${(ms / 1000).toFixed(1)} s`);
for (const turn of record.turns) {
  say(
    `${turn.round} ${turn.section} / ${turn.name}: ${turn.steps.length} steps, first words ${s(turn.firstWordsMs)}, end ${s(turn.endMs)}, ${turn.status}`,
  );
  for (const step of turn.steps) say(`    ${step}`);
  say(`    -> ${turn.answer.replace(/\s+/g, ' ').slice(0, 160)}`);
}
say(`record: ${out}`);
removeDir(work);
