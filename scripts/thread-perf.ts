/**
 * Measures the thread on this machine, in the built app, against a throwaway
 * data folder: scrolling a 3,000-item thread, an answer streaming at 300
 * characters a second, typing next to it while it streams, and what the app
 * costs once everything has settled.
 *
 *   node scripts/thread-perf.ts [--no-build] [--only scroll,stream,idle] [--json <file>]
 *                               [--css "<rule>"]   (an extra style rule, to try a change)
 *                               [--pointer rows|margin]   (where the pointer rests while scrolling)
 *
 * Frames are counted from requestAnimationFrame timestamps, which follow the
 * display: an interval longer than one refresh means the page missed a frame.
 * Main-thread time comes from the browser's own task accounting. Nothing polls
 * the page while it is measured: a harness that looks at the page every frame
 * costs frames of its own.
 */
import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import type { CDPSession, ElectronApplication, Page } from '@playwright/test';
import { buildApp, launchApp, removeDir, tempDataDir } from './lib/app.ts';
import { ask, installThreadProbe } from './lib/thread-page.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    'no-build': { type: 'boolean', default: false },
    only: { type: 'string', default: 'scroll,stream,idle' },
    json: { type: 'string' },
    css: { type: 'string' },
    pointer: { type: 'string', default: 'rows' },
  },
});
if (!values['no-build']) buildApp();
const only = new Set(values.only.split(','));

interface FrameStats {
  readonly frames: number;
  /** The display's refresh interval, as the page sees it. */
  readonly refreshMs: number;
  readonly p95Ms: number;
  readonly p99Ms: number;
  readonly maxMs: number;
  /** Frames longer than 8 ms: at this refresh rate, frames the page missed. */
  readonly over8: number;
  readonly over8Percent: number;
  /** The frames that took longer than 50 ms: how long, and when (ms from the start). */
  readonly hitches: readonly string[];
  /** Tasks of 50 ms or more on the main thread. */
  readonly longTasks: number;
}

const round = (value: number): number => Math.round(value * 100) / 100;

// A wheel turned fast: a notch is about a hundred pixels, sent as fast as the app takes them.
const WHEEL_PX = 120;
const WHEEL_EVERY_MS = 8;
const WHEEL_STEPS = 400;
/** The whole thread and back in this long: a scrollbar dragged end to end. */
const SWEEP_MS = 10_000;

function stats(sample: { deltas: readonly number[]; long: number }): FrameStats {
  const sorted = [...sample.deltas].sort((a, b) => a - b);
  const at = (part: number): number =>
    sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * part))] ?? 0;
  const hitches: string[] = [];
  let clock = 0;
  for (const delta of sample.deltas) {
    clock += delta;
    if (delta > 50) hitches.push(`${Math.round(delta)} ms at ${Math.round(clock)}`);
  }
  const over8 = sorted.filter((delta) => delta > 8).length;
  return {
    frames: sorted.length,
    refreshMs: round(at(0.5)),
    p95Ms: round(at(0.95)),
    p99Ms: round(at(0.99)),
    maxMs: round(sorted.at(-1) ?? 0),
    over8,
    over8Percent: round((over8 / Math.max(1, sorted.length)) * 100),
    hitches,
    longTasks: sample.long,
  };
}

const stopFrames = (page: Page): Promise<{ deltas: number[]; long: number }> =>
  ask<{ deltas: number[]; long: number }>(page, 'stopFrames');

/** Main-thread time the page has used so far, in milliseconds, by kind. */
async function taskTime(cdp: CDPSession): Promise<Record<string, number>> {
  const { metrics } = await cdp.send('Performance.getMetrics');
  const pick = (name: string): number =>
    (metrics.find((metric) => metric.name === name)?.value ?? 0) * 1000;
  return {
    task: pick('TaskDuration'),
    script: pick('ScriptDuration'),
    layout: pick('LayoutDuration'),
    style: pick('RecalcStyleDuration'),
  };
}

function spent(before: Record<string, number>, after: Record<string, number>, frames: number) {
  const per = (key: string): number => round(((after[key] ?? 0) - (before[key] ?? 0)) / frames);
  return {
    mainThreadMsPerFrame: per('task'),
    scriptMsPerFrame: per('script'),
    layoutMsPerFrame: per('layout'),
    styleMsPerFrame: per('style'),
  };
}

async function go(page: Page, hash: string): Promise<void> {
  await page.evaluate(`window.location.hash = ${JSON.stringify(hash)}`);
  await page.waitForTimeout(500);
}

/** CPU the window's own process used since the last call, as a percentage of one core. */
async function rendererCpu(app: ElectronApplication): Promise<number> {
  return app.evaluate(({ app: electronApp }) =>
    electronApp
      .getAppMetrics()
      .filter((metric) => metric.type === 'Tab')
      .reduce((sum, metric) => sum + metric.cpu.percentCPUUsage, 0),
  );
}

const report: Record<string, unknown> = {};
const dataDir = tempDataDir();
const { app, page } = await launchApp({ dataDir, settings: { 'appearance.theme': 'dark' } });
try {
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    if (!win) return;
    win.unmaximize();
    win.setSize(1280, 900);
    win.center();
    win.focus();
  });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  await installThreadProbe(page);
  if (values.css !== undefined) await ask(page, 'adoptCss', values.css);

  // What this machine does with a page where nothing happens: other work on a shared machine
  // costs frames too, and the numbers below only mean something next to this one.
  await go(page, '#/dev/thread/notices');
  await page.mouse.move(2, 2);
  await page.waitForTimeout(1000);
  await ask(page, 'startFrames');
  await page.waitForTimeout(8000);
  report.stillPage = stats(await stopFrames(page));

  if (only.has('scroll')) {
    await go(page, '#/dev/thread');
    await page.click('[data-width="full"]');
    await page.getByRole('radio', { name: '3,000 items' }).click();
    await page.waitForTimeout(800);
    const box = await page.locator('.th-scroll').boundingBox();
    if (box === null) throw new Error('no thread');
    // Over the rows (they light up as they pass under it), or beside the column.
    const x = values.pointer === 'margin' ? box.x + 40 : box.x + box.width / 2;
    await page.mouse.move(x, box.y + box.height / 2);
    const mounted = await ask<number>(page, 'mounted');
    const threadHeight = await ask<number>(page, 'height');

    // Up through the thread with the wheel, then back down.
    const before = await taskTime(cdp);
    await ask(page, 'startFrames');
    const wheelStart = Date.now();
    for (let step = 0; step < WHEEL_STEPS; step++) {
      await page.mouse.wheel(0, -WHEEL_PX);
      await page.waitForTimeout(WHEEL_EVERY_MS);
    }
    for (let step = 0; step < WHEEL_STEPS; step++) {
      await page.mouse.wheel(0, WHEEL_PX);
      await page.waitForTimeout(WHEEL_EVERY_MS);
    }
    const wheelMs = Date.now() - wheelStart;
    const wheel = await stopFrames(page);
    const after = await taskTime(cdp);

    await ask(page, 'startFrames');
    const travelled = await ask<number>(page, 'sweep', SWEEP_MS);
    const sweep = await stopFrames(page);

    report.scroll = {
      items: 3000,
      rowsOnThePage: mounted,
      threadHeightPx: threadHeight,
      wheel: {
        pxPerSecond: Math.round((WHEEL_PX * WHEEL_STEPS * 2 * 1000) / wheelMs),
        ...stats(wheel),
        ...spent(before, after, wheel.deltas.length),
      },
      sweep: {
        pxPerSecond: Math.round((travelled * 2 * 1000) / SWEEP_MS),
        ...stats(sweep),
      },
    };
  }

  if (only.has('stream')) {
    await go(page, '#/dev/thread/stream');
    await page.click('[data-width="full"]');
    await page.click('[data-rate="300"]');
    await page.waitForTimeout(400);

    // The answer alone: nothing else touches the page while it streams.
    await page.click('[data-sim="reset"]');
    await page.waitForTimeout(400);
    const before = await taskTime(cdp);
    await page.click('[data-sim="start"]');
    await page.mouse.move(2, 2);
    await ask(page, 'startFrames');
    await ask(page, 'turnEnds');
    const frames = await stopFrames(page);
    const after = await taskTime(cdp);
    const pinned = await ask<number>(page, 'fromEnd');

    // Again, typing in the field next to the thread while it streams.
    await page.click('[data-sim="reset"]');
    await page.waitForTimeout(400);
    await ask(page, 'watchTyping', '[data-sibling]');
    await page.click('[data-sim="start"]');
    await page.waitForTimeout(2500);
    await page.focus('[data-sibling]');
    await page.keyboard.type('typing next to a streaming answer stays instant, every key', {
      delay: 80,
    });
    const latencies = await ask<number[]>(page, 'typingLatencies');
    const stillStreaming = !(await ask<boolean>(page, 'hasFooter'));
    await ask(page, 'turnEnds');
    const sorted = [...latencies].sort((a, b) => a - b);

    report.stream = {
      charsPerSecond: 300,
      ...stats(frames),
      ...spent(before, after, frames.deltas.length),
      endsPxFromEnd: pinned,
      typing: {
        keys: sorted.length,
        streamedThroughout: stillStreaming,
        keyToFrameMedianMs: round(sorted[Math.floor(sorted.length / 2)] ?? 0),
        keyToFrameP95Ms: round(sorted[Math.floor(sorted.length * 0.95)] ?? 0),
        keyToFrameMaxMs: round(sorted.at(-1) ?? 0),
      },
    };
  }

  if (only.has('idle')) {
    /** Ten seconds of nothing: what the window's process uses meanwhile. */
    const rest = async (): Promise<{ cpuPercent: number; mainThreadMs: number }> => {
      await page.mouse.move(2, 2);
      await page.waitForTimeout(3000);
      const before = await taskTime(cdp);
      await rendererCpu(app);
      await page.waitForTimeout(10_000);
      const cpu = await rendererCpu(app);
      const after = await taskTime(cdp);
      return {
        cpuPercent: round(cpu),
        mainThreadMs: round((after.task ?? 0) - (before.task ?? 0)),
      };
    };
    // A finished thread on screen, next to the same window with no thread in it.
    await go(page, '#/dev/thread');
    await page.getByRole('radio', { name: 'Session' }).click();
    await page.getByRole('radio', { name: 'Done' }).click();
    const thread = await rest();
    await go(page, '#/');
    const shell = await rest();
    report.idle = { seconds: 10, finishedThread: thread, windowWithoutThread: shell };
  }
} finally {
  await app.close();
  removeDir(dataDir);
}

const text = JSON.stringify(report, null, 2);
process.stdout.write(`${text}\n`);
if (values.json !== undefined) writeFileSync(values.json, `${text}\n`);
