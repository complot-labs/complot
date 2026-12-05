/**
 * What the material costs on this machine: the same window and the same pages,
 * with Glass on and with it off, in turns (on, off, then off, on, …) so that
 * whatever else the machine is doing lands on both.
 *
 *   node scripts/glass-measure.ts [--no-build] [--rounds 2] [--json <file>]
 *
 * Each run, in the built app against a throwaway data folder:
 *
 *   rest     a finished thread on screen, nothing moving, for ten seconds
 *   scroll   a long thread wheeled up and back down under the header bar and the pill
 *   stream   an answer arriving at 300 characters a second, the thread following it under the pill
 *   memory   what the window's process and the GPU process hold at the end
 *
 * CPU is what the window's process and the GPU process used, as a percentage
 * of one core (the blur is composited in the GPU process, so it is counted).
 * Frames are the time between requestAnimationFrame callbacks, which follow
 * the display: an interval well over one refresh is a frame the page missed.
 * Nothing polls the page while it is measured.
 *
 * The gallery's thread page has the pill, the chips above it and "Jump to
 * latest"; the header bar of the real screen is added here as one more bar of
 * the material across the top, so the blurred area is the real screen's.
 */
import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Page } from '@playwright/test';
import { buildApp, launchApp, removeDir, tempDataDir } from './lib/app.ts';
import { ask, installThreadProbe } from './lib/thread-page.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    'no-build': { type: 'boolean', default: false },
    rounds: { type: 'string', default: '2' },
    json: { type: 'string' },
  },
});
if (!values['no-build']) buildApp();
const ROUNDS = Math.max(1, Number(values.rounds) || 2);

const WHEEL_PX = 120;
const WHEEL_EVERY_MS = 8;
const WHEEL_STEPS = 200;
const REST_SECONDS = 10;

const round = (value: number): number => Math.round(value * 100) / 100;

interface Reading {
  readonly type: string;
  readonly pid: number;
  readonly cpuSeconds: number;
  readonly workingSetMB: number;
}

function read(app: ElectronApplication): Promise<Reading[]> {
  return app.evaluate(({ app: electronApp }) =>
    electronApp.getAppMetrics().map((metric) => ({
      type: metric.type,
      pid: metric.pid,
      cpuSeconds: metric.cpu.cumulativeCPUUsage ?? 0,
      workingSetMB: metric.memory.workingSetSize / 1024,
    })),
  );
}

interface Cpu {
  readonly seconds: number;
  /** The window's own process, percent of one core. */
  readonly window: number;
  /** The GPU process, percent of one core. */
  readonly gpu: number;
  readonly both: number;
}

/** What the window's process and the GPU process use while `work` runs. */
async function cpuOver<T>(
  app: ElectronApplication,
  work: () => Promise<T>,
): Promise<{ result: T; cpu: Cpu }> {
  const before = await read(app);
  const startedAt = Date.now();
  const result = await work();
  const after = await read(app);
  const seconds = (Date.now() - startedAt) / 1000;
  const used = (type: string): number => {
    let total = 0;
    for (const entry of after) {
      if (entry.type !== type) continue;
      const start = before.find((other) => other.pid === entry.pid);
      total += entry.cpuSeconds - (start?.cpuSeconds ?? entry.cpuSeconds);
    }
    return (total / seconds) * 100;
  };
  const window = used('Tab');
  const gpu = used('GPU');
  return {
    result,
    cpu: {
      seconds: round(seconds),
      window: round(window),
      gpu: round(gpu),
      both: round(window + gpu),
    },
  };
}

interface Frames {
  readonly frames: number;
  readonly p50Ms: number;
  readonly p95Ms: number;
  readonly p99Ms: number;
  readonly maxMs: number;
  /** Intervals longer than one and a half refreshes: frames the page missed. */
  readonly missed: number;
  readonly missedPercent: number;
  readonly longTasks: number;
}

function frameStats(sample: { deltas: readonly number[]; long: number }): Frames {
  const sorted = [...sample.deltas].sort((a, b) => a - b);
  const at = (part: number): number =>
    sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * part))] ?? 0;
  const refresh = at(0.5);
  const missed = sorted.filter((delta) => delta > refresh * 1.5).length;
  return {
    frames: sorted.length,
    p50Ms: round(refresh),
    p95Ms: round(at(0.95)),
    p99Ms: round(at(0.99)),
    maxMs: round(sorted.at(-1) ?? 0),
    missed,
    missedPercent: round((missed / Math.max(1, sorted.length)) * 100),
    longTasks: sample.long,
  };
}

const stopFrames = (page: Page): Promise<{ deltas: number[]; long: number }> =>
  ask<{ deltas: number[]; long: number }>(page, 'stopFrames');

async function go(page: Page, hash: string): Promise<void> {
  await page.evaluate(`window.location.hash = ${JSON.stringify(hash)}`);
  await page.waitForTimeout(600);
}

/** The header bar of the real thread screen, on the gallery's thread: a bar of the material over the top. */
const ADD_BAR = `(() => {
  const root = document.querySelector('.th-root');
  if (root === null || root.querySelector('[data-measure-bar]') !== null) return false;
  const bar = document.createElement('div');
  bar.className = 'ui-glass';
  bar.dataset.weight = 'bar';
  bar.dataset.measureBar = '';
  root.append(bar);
  return true;
})()`;
const BAR_RULE =
  '[data-measure-bar]{position:absolute;inset:0 0 auto;z-index:2;height:44px;pointer-events:none}';

interface Run {
  readonly glass: 'on' | 'off';
  /** What the page itself says: `none`, or the filter the pill declares. */
  readonly pillFilter: string;
  readonly rest: Cpu;
  readonly scroll: Frames & { readonly cpu: Cpu };
  readonly stream: Frames & { readonly cpu: Cpu; readonly endsPxFromEnd: number };
  readonly memory: { readonly windowMB: number; readonly gpuMB: number };
}

async function run(glass: boolean): Promise<Run> {
  const dataDir = tempDataDir();
  const { app, page } = await launchApp({
    dataDir,
    settings: { 'appearance.theme': 'dark', 'appearance.glass': glass },
  });
  try {
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (!win) return;
      win.unmaximize();
      win.setSize(1280, 900);
      win.center();
      win.focus();
    });
    await installThreadProbe(page);
    await ask(page, 'adoptCss', BAR_RULE);

    // Rest: a finished thread, the pointer out of the way.
    await go(page, '#/dev/thread');
    await page.click('[data-width="full"]');
    await page.getByRole('radio', { name: 'Session' }).click();
    await page.getByRole('radio', { name: 'Done' }).click();
    await page.evaluate(ADD_BAR);
    await page.mouse.move(2, 2);
    await page.waitForTimeout(3000);
    const pillFilter = await page
      .locator('[data-composer]')
      .first()
      .evaluate((element) => getComputedStyle(element).backdropFilter);
    const rest = await cpuOver(app, () => page.waitForTimeout(REST_SECONDS * 1000));

    // Scroll: the long thread, wheeled up and back with the pointer over the rows.
    await page.getByRole('radio', { name: '3,000 items' }).click();
    await page.waitForTimeout(1000);
    await page.evaluate(ADD_BAR);
    const box = await page.locator('.th-scroll').boundingBox();
    if (box === null) throw new Error('no thread');
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    const scroll = await cpuOver(app, async () => {
      await ask(page, 'startFrames');
      for (let step = 0; step < WHEEL_STEPS; step++) {
        await page.mouse.wheel(0, -WHEEL_PX);
        await page.waitForTimeout(WHEEL_EVERY_MS);
      }
      for (let step = 0; step < WHEEL_STEPS; step++) {
        await page.mouse.wheel(0, WHEEL_PX);
        await page.waitForTimeout(WHEEL_EVERY_MS);
      }
      return stopFrames(page);
    });

    // Stream: an answer at 300 characters a second, the view following it under the pill.
    await go(page, '#/dev/thread/stream');
    await page.click('[data-width="full"]');
    await page.click('[data-rate="300"]');
    await page.click('[data-sim="reset"]');
    await page.waitForTimeout(600);
    await page.evaluate(ADD_BAR);
    const stream = await cpuOver(app, async () => {
      await page.click('[data-sim="start"]');
      await page.mouse.move(2, 2);
      await ask(page, 'startFrames');
      await ask(page, 'turnEnds');
      return stopFrames(page);
    });
    const endsPxFromEnd = await ask<number>(page, 'fromEnd');

    await page.waitForTimeout(2000);
    const held = await read(app);
    const sum = (type: string): number =>
      round(
        held
          .filter((entry) => entry.type === type)
          .reduce((total, entry) => total + entry.workingSetMB, 0),
      );

    return {
      glass: glass ? 'on' : 'off',
      pillFilter,
      rest: rest.cpu,
      scroll: { ...frameStats(scroll.result), cpu: scroll.cpu },
      stream: { ...frameStats(stream.result), cpu: stream.cpu, endsPxFromEnd },
      memory: { windowMB: sum('Tab'), gpuMB: sum('GPU') },
    };
  } finally {
    const closed = app.close().then(() => true);
    const late = new Promise<boolean>((done) => setTimeout(() => done(false), 15_000));
    if (!(await Promise.race([closed, late]))) app.process().kill();
    removeDir(dataDir);
  }
}

const runs: Run[] = [];
for (let index = 0; index < ROUNDS; index++) {
  const order = index % 2 === 0 ? [true, false] : [false, true];
  for (const glass of order) {
    const one = await run(glass);
    runs.push(one);
    process.stdout.write(
      `round ${index + 1} glass ${one.glass}: rest ${one.rest.both} %, scroll p50 ${one.scroll.p50Ms} p95 ${one.scroll.p95Ms} ms (${one.scroll.missedPercent} % missed) cpu ${one.scroll.cpu.both} %, stream cpu ${one.stream.cpu.both} % p95 ${one.stream.p95Ms} ms, memory ${one.memory.windowMB} + ${one.memory.gpuMB} MB\n`,
    );
  }
}

/** The middle of each number over the runs of one setting. */
function middle(list: readonly number[]): number {
  const sorted = [...list].sort((a, b) => a - b);
  const half = Math.floor(sorted.length / 2);
  return round(
    sorted.length % 2 === 1
      ? (sorted[half] as number)
      : ((sorted[half - 1] as number) + (sorted[half] as number)) / 2,
  );
}

function summary(glass: 'on' | 'off') {
  const mine = runs.filter((entry) => entry.glass === glass);
  const of = (pick: (entry: Run) => number): number => middle(mine.map(pick));
  return {
    runs: mine.length,
    pillFilter: mine[0]?.pillFilter ?? '',
    restCpuPercent: of((entry) => entry.rest.both),
    scroll: {
      p50Ms: of((entry) => entry.scroll.p50Ms),
      p95Ms: of((entry) => entry.scroll.p95Ms),
      p99Ms: of((entry) => entry.scroll.p99Ms),
      missedPercent: of((entry) => entry.scroll.missedPercent),
      cpuPercent: of((entry) => entry.scroll.cpu.both),
    },
    stream: {
      cpuPercent: of((entry) => entry.stream.cpu.both),
      windowCpuPercent: of((entry) => entry.stream.cpu.window),
      gpuCpuPercent: of((entry) => entry.stream.cpu.gpu),
      p50Ms: of((entry) => entry.stream.p50Ms),
      p95Ms: of((entry) => entry.stream.p95Ms),
      missedPercent: of((entry) => entry.stream.missedPercent),
    },
    memoryMB: {
      window: of((entry) => entry.memory.windowMB),
      gpu: of((entry) => entry.memory.gpuMB),
      both: of((entry) => entry.memory.windowMB + entry.memory.gpuMB),
    },
  };
}

const on = summary('on');
const off = summary('off');
const relative = (a: number, b: number): number => (b === 0 ? 0 : round(((a - b) / b) * 100));
const report = {
  rounds: ROUNDS,
  on,
  off,
  difference: {
    restCpuPoints: round(on.restCpuPercent - off.restCpuPercent),
    streamCpuRelativePercent: relative(on.stream.cpuPercent, off.stream.cpuPercent),
    scrollP95Ms: round(on.scroll.p95Ms - off.scroll.p95Ms),
    scrollMissedPoints: round(on.scroll.missedPercent - off.scroll.missedPercent),
    memoryMB: round(on.memoryMB.both - off.memoryMB.both),
  },
  runs,
};
const text = JSON.stringify(report, null, 2);
process.stdout.write(`${text}\n`);
if (values.json !== undefined) writeFileSync(values.json, `${text}\n`);
