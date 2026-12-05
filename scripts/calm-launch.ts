/**
 * How long the built app takes from its start to a window a person can use,
 * on this machine, a few times in a row, each on a fresh data folder in
 * `.tmp/` with the scripted tool:
 *
 *   window      the window exists (the main process is up and created it)
 *   shown       the window is on screen (the renderer painted its first frame)
 *   connected   the renderer talks to the host
 *   usable      the Code section's composer is there and takes typing
 *
 *   node scripts/calm-launch.ts [--no-build] [--rounds 5] [--out file.json] [--app <folder>]
 *
 * `--app` times another build (a folder with its own package.json and out/).
 *
 * The first round after a build reads the app's files from disk; the later
 * rounds find them in the system's cache, as most launches do. The load of
 * the machine is printed with each round.
 */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { _electron } from '@playwright/test';
import { buildApp, ROOT, removeDir } from './lib/app.ts';
import { machineSample, round } from './lib/measure.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    'no-build': { type: 'boolean', default: false },
    rounds: { type: 'string', default: '5' },
    out: { type: 'string' },
    app: { type: 'string' },
  },
});
const APP = values.app === undefined ? ROOT : resolve(values.app);
const ROUNDS = Math.max(1, Number(values.rounds) || 5);
const say = (text: string): void => {
  process.stdout.write(`${text}\n`);
};

if (!values['no-build'] && values.app === undefined) buildApp();
mkdirSync(join(ROOT, '.tmp'), { recursive: true });

interface Launch {
  readonly windowMs: number;
  readonly shownMs: number;
  readonly connectedMs: number;
  readonly usableMs: number;
  /** What the logs say: the host's own start, ms. */
  readonly hostReadyMs: number | null;
  readonly kernelMs: number | null;
  readonly machine: number;
}

/** A number from the first log line with this message, under `fields`. */
function logged(dataDir: string, file: string, message: string, field: string): number | null {
  try {
    for (const line of readFileSync(join(dataDir, 'logs', file), 'utf8').split('\n')) {
      if (!line.includes(message)) continue;
      const entry = JSON.parse(line) as { fields?: Record<string, unknown> };
      const value = entry.fields?.[field];
      return typeof value === 'number' ? value : null;
    }
  } catch {
    // no log
  }
  return null;
}

async function launchOnce(): Promise<Launch> {
  const dataDir = mkdtempSync(join(ROOT, '.tmp', 'calm-launch-'));
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && key !== 'ELECTRON_RENDERER_URL' && key !== 'ELECTRON_RUN_AS_NODE') {
      env[key] = value;
    }
  }
  env.COMPLOT_DATA_DIR = dataDir;
  env.COMPLOT_PROVIDERS = 'demo';
  env.COMPLOT_DEMO_DRIVER = '1';
  env.COMPLOT_TEST_NOTIFY = 'record';
  env.COMPLOT_TEST_SETTINGS = JSON.stringify({ 'onboarding.done': true });

  const load = machineSample();
  const start = performance.now();
  const app = await _electron.launch({ args: [APP], cwd: APP, env, timeout: 90_000 });
  try {
    const page = await app.firstWindow({ timeout: 90_000 });
    const windowMs = performance.now() - start;
    await page.waitForSelector('html[data-window="visible"]', { timeout: 90_000 });
    const shownMs = performance.now() - start;
    await page.waitForSelector('html[data-host="connected"]', { timeout: 90_000 });
    const connectedMs = performance.now() - start;
    await page.locator('.code-main [role="textbox"]').waitFor({ timeout: 90_000 });
    const usableMs = performance.now() - start;
    const machine = load();
    await page.waitForTimeout(1500);
    return {
      windowMs: Math.round(windowMs),
      shownMs: Math.round(shownMs),
      connectedMs: Math.round(connectedMs),
      usableMs: Math.round(usableMs),
      hostReadyMs: logged(dataDir, 'main.log', 'host ready', 'ms'),
      kernelMs: logged(dataDir, 'host.log', 'kernel ready', 'ms'),
      machine,
    };
  } finally {
    const closed = app.close().then(() => true);
    const late = new Promise<boolean>((done) => setTimeout(() => done(false), 30_000));
    if (!(await Promise.race([closed, late]))) app.process().kill();
    removeDir(dataDir);
  }
}

const launches: Launch[] = [];
for (let index = 0; index < ROUNDS; index++) {
  const one = await launchOnce();
  launches.push(one);
  say(
    `launch ${index + 1}: window ${one.windowMs} ms, shown ${one.shownMs} ms, connected ${one.connectedMs} ms, usable ${one.usableMs} ms (host ready after ${one.hostReadyMs ?? '?'} ms, its kernel ${one.kernelMs ?? '?'} ms) · machine ${one.machine} %`,
  );
}
const median = (pick: (launch: Launch) => number): number => {
  const sorted = launches.map(pick).sort((a, b) => a - b);
  return round(sorted[Math.floor(sorted.length / 2)] ?? 0, 0);
};
say(
  `median of ${launches.length}: window ${median((l) => l.windowMs)} ms, shown ${median((l) => l.shownMs)} ms, connected ${median((l) => l.connectedMs)} ms, usable ${median((l) => l.usableMs)} ms`,
);
if (values.out !== undefined) {
  const file = resolve(values.out);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ launches }, null, 1)}\n`);
  say(`written ${file}`);
}
