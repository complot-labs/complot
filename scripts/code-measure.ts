/**
 * Measures what the Code section costs at rest in the real, built app, on
 * this machine, with the scripted tool: processor time and memory with no
 * project, then with five threads that were all opened and none running —
 * once with a conversation on screen and once on the empty thread.
 *
 *   node scripts/code-measure.ts [--no-build] [--seconds 30] [--out file.json]
 *
 * Processor time is read from the app's own process metrics (seconds of CPU
 * between two readings, as a share of one core). Memory is the working set of
 * every process of the app. The window stays in front for the whole run.
 * Repositories and the data folder are throwaway; git runs with a config file
 * of its own.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ElectronApplication } from '@playwright/test';
import { buildApp, launchApp, removeDir, tempDataDir } from './lib/app.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    'no-build': { type: 'boolean', default: false },
    seconds: { type: 'string', default: '30' },
    out: { type: 'string' },
  },
});
const SECONDS = Math.max(5, Number(values.seconds));
const THREADS = 5;

interface Reading {
  readonly type: string;
  readonly name: string;
  readonly pid: number;
  readonly cpuSeconds: number;
  readonly workingSetMB: number;
}

interface Row {
  readonly name: string;
  readonly seconds: number;
  /** Share of one core, in percent, over the whole window. */
  readonly cpu: { readonly all: number; readonly renderer: number; readonly host: number };
  /** Working set, in MB. */
  readonly memory: {
    readonly all: number;
    readonly renderer: number;
    readonly host: number;
    readonly main: number;
    readonly gpu: number;
  };
  readonly processes: number;
}

const round = (value: number): number => Math.round(value * 100) / 100;

function read(app: ElectronApplication): Promise<Reading[]> {
  return app.evaluate(({ app: electronApp }) =>
    electronApp.getAppMetrics().map((metric) => ({
      type: metric.type,
      name: metric.name ?? metric.serviceName ?? '',
      pid: metric.pid,
      cpuSeconds: metric.cpu.cumulativeCPUUsage ?? 0,
      workingSetMB: metric.memory.workingSetSize / 1024,
    })),
  );
}

const isHost = (entry: Reading): boolean => entry.type === 'Utility' && /host/i.test(entry.name);

async function measure(app: ElectronApplication, name: string): Promise<Row> {
  const before = await read(app);
  const startedAt = Date.now();
  await new Promise((done) => setTimeout(done, SECONDS * 1000));
  const after = await read(app);
  const seconds = (Date.now() - startedAt) / 1000;
  const used = (pick: (entry: Reading) => boolean): number => {
    let total = 0;
    for (const entry of after) {
      if (!pick(entry)) continue;
      const start = before.find((other) => other.pid === entry.pid);
      total += entry.cpuSeconds - (start?.cpuSeconds ?? entry.cpuSeconds);
    }
    return round((total / seconds) * 100);
  };
  const held = (pick: (entry: Reading) => boolean): number =>
    round(after.filter(pick).reduce((sum, entry) => sum + entry.workingSetMB, 0));
  const row: Row = {
    name,
    seconds: round(seconds),
    cpu: {
      all: used(() => true),
      renderer: used((entry) => entry.type === 'Tab'),
      host: used(isHost),
    },
    memory: {
      all: held(() => true),
      renderer: held((entry) => entry.type === 'Tab'),
      host: held(isHost),
      main: held((entry) => entry.type === 'Browser'),
      gpu: held((entry) => entry.type === 'GPU'),
    },
    processes: after.length,
  };
  process.stdout.write(
    `${name.padEnd(46)} cpu ${String(row.cpu.all).padStart(5)} % of a core (window ${row.cpu.renderer}, host ${row.cpu.host})` +
      `   memory ${String(row.memory.all).padStart(7)} MB (window ${row.memory.renderer}, host ${row.memory.host}, main ${row.memory.main}, gpu ${row.memory.gpu})\n`,
  );
  return row;
}

if (!values['no-build']) buildApp();

const box = mkdtempSync(join(tmpdir(), 'complot-code-'));
const config = join(box, 'gitconfig');
writeFileSync(
  config,
  [
    '[user]\n\tname = Test Person\n\temail = person@example.invalid',
    '[init]\n\tdefaultBranch = main',
    '[core]\n\tautocrlf = false\n\tfsmonitor = false',
    '[commit]\n\tgpgsign = false',
    '[gc]\n\tauto = 0',
    '',
  ].join('\n'),
);
const gitEnv = { GIT_CONFIG_GLOBAL: config, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };
const git = (cwd: string, ...args: string[]): void => {
  execFileSync('git', args, {
    cwd,
    env: { ...process.env, ...gitEnv },
    encoding: 'utf8',
    windowsHide: true,
  });
};
const repo = join(box, 'storefront');
mkdirSync(join(repo, 'src'), { recursive: true });
git(repo, 'init', '--quiet', '--initial-branch=main');
writeFileSync(join(repo, 'README.md'), '# storefront\n');
writeFileSync(join(repo, 'src', 'app.ts'), 'export const answer = 42;\n');
git(repo, 'add', '--all');
git(repo, 'commit', '--quiet', '-m', 'Initial commit');

const dataDir = tempDataDir();
const { app, page } = await launchApp({ dataDir, env: gitEnv });
const rows: Row[] = [];
try {
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win?.unmaximize();
    win?.setSize(1280, 800);
    win?.center();
    win?.focus();
  });
  await page.locator('.code-side').waitFor();
  // The app settles after it starts (fonts, first readings) before anything is counted.
  await page.waitForTimeout(5000);
  rows.push(await measure(app, 'no project, the empty thread'));

  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = (async () => ({
      canceled: false,
      filePaths: [folder],
    })) as typeof dialog.showOpenDialog;
  }, repo);
  await page.locator('.code-side').getByRole('button', { name: 'Add project' }).first().click();
  await page.locator('[data-project]', { hasText: 'storefront' }).waitFor();

  // Five threads, each in a worktree of its own, each with tools and a long answer.
  const editor = page.locator('.code-main [role="textbox"]');
  // Words the scripted tool answers without asking for anything, so every turn ends by itself.
  const prompts = [
    'Use the tools on the readme',
    'Give me the slow answer',
    'Explain the retry policy',
    'Use the tools on the tests',
    'Give me another slow answer',
  ];
  for (const prompt of prompts.slice(0, THREADS)) {
    await page.keyboard.press('Control+n');
    await editor.click();
    await page.keyboard.type(prompt);
    await page.keyboard.press('Enter');
    await page.locator('.code-title').waitFor({ timeout: 30_000 });
    await page.locator('.th-footer').first().waitFor({ timeout: 60_000 });
  }
  // Every one is opened, so all five conversations are loaded; the last stays on screen.
  const threads = page.locator('[data-project] [data-thread]');
  const count = await threads.count();
  if (count !== THREADS) throw new Error(`expected ${THREADS} threads, found ${count}`);
  for (let index = 0; index < count; index++) {
    await threads.nth(index).click();
    await page.locator('.th-footer').first().waitFor({ timeout: 30_000 });
  }
  const working = await page.locator('.code-side section', { hasText: 'Working' }).count();
  if (working !== 0) throw new Error('a thread is still working');
  await page.mouse.move(640, 300);
  await page.waitForTimeout(5000);
  rows.push(await measure(app, `${THREADS} threads opened, none running, one on screen`));

  await page.keyboard.press('Control+n');
  await page.waitForTimeout(3000);
  rows.push(await measure(app, `${THREADS} threads opened, none running, empty thread`));
} finally {
  // Quitting asks first while a turn works: after a failure the script says yes.
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = (async () => ({
      response: 0,
      checkboxChecked: false,
    })) as typeof dialog.showMessageBox;
  });
  const closed = app.close().then(() => true);
  const late = new Promise<boolean>((done) => setTimeout(() => done(false), 20_000));
  if (!(await Promise.race([closed, late]))) app.process().kill();
  removeDir(dataDir);
  removeDir(box);
}

if (values.out !== undefined) {
  const out = resolve(values.out);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify({ seconds: SECONDS, threads: THREADS, rows }, null, 2)}\n`);
  process.stdout.write(`written to ${out}\n`);
}
