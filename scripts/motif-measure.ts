/**
 * Measures what the dot-matrix pieces cost in the real, built app, on this
 * machine: processor time and graphics load of every backdrop variant while
 * it runs and while it is stopped, memory before, during and after, and the
 * cost of the agents' characters and of the working indicator.
 *
 *   node scripts/motif-measure.ts [--no-build] [--seconds 8] [--out file.json]
 *                                 [--only backdrop,stops,memory,bench] [--bench tick,indicator]
 *
 * Processor time is read from the app's own process metrics (seconds of CPU
 * between two readings, as a share of one core). Graphics load is the 3D
 * engine use of the app's GPU process, from the Windows performance counters.
 * The window is put at 1920 by 1080 and must stay in front and focused for
 * the whole run: the backdrop stops by design when it is not.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { buildApp, launchApp, removeDir, tempDataDir } from './lib/app.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    'no-build': { type: 'boolean', default: false },
    seconds: { type: 'string', default: '8' },
    out: { type: 'string' },
    only: { type: 'string', default: 'backdrop,stops,memory,bench' },
    bench: { type: 'string' },
  },
});
const SECONDS = Math.max(3, Number(values.seconds));
const PARTS = new Set(values.only.split(','));
const BENCH = values.bench?.split(',') ?? [
  'tick',
  'five-idle',
  'one-working',
  'one-browsing',
  'one-thinking',
  'one-waiting',
  'thirty-idle',
  'thirty-working',
  'indicator',
  'indicators',
  'shimmer',
];

interface Reading {
  readonly at: number;
  readonly processes: readonly {
    readonly type: string;
    readonly pid: number;
    readonly cpuSeconds: number;
    readonly workingSetMB: number;
  }[];
}

interface Row {
  readonly label: string;
  /** Share of one core, in percent, over the interval. */
  readonly cpu: { readonly renderer: number; readonly gpu: number; readonly all: number };
  /** Use of the 3D engine by the app's GPU process, in percent. */
  readonly gpuLoad: number;
  /** Working set at the end of the interval, in MB. */
  readonly memory: { readonly renderer: number; readonly gpu: number; readonly all: number };
  /** What the piece said about itself: frames drawn in its last second, or a note. */
  readonly note: string;
}

if (!values['no-build']) buildApp();
const dataDir = tempDataDir();
const { app, page } = await launchApp({ dataDir, settings: { 'appearance.theme': 'dark' } });
const rows: Row[] = [];
/** The renderer of the app's own window: a helper window opened here is not the app's cost. */
const ownRenderer = await app.evaluate(({ BrowserWindow }) =>
  BrowserWindow.getAllWindows()[0]?.webContents.getOSProcessId(),
);
const counted = (entry: { type: string; pid: number }): boolean =>
  entry.type !== 'Tab' || entry.pid === ownRenderer;

const round = (value: number): number => Math.round(value * 100) / 100;
const wait = (ms: number): Promise<void> => page.waitForTimeout(ms);

async function read(): Promise<Reading> {
  const processes = await app.evaluate(({ app: electronApp }) =>
    electronApp.getAppMetrics().map((metric) => ({
      type: metric.type,
      pid: metric.pid,
      cpuSeconds: metric.cpu.cumulativeCPUUsage ?? 0,
      workingSetMB: metric.memory.workingSetSize / 1024,
    })),
  );
  return { at: performance.now(), processes };
}

/** The average use of the 3D engine by one process over some seconds. */
function gpuLoad(pid: number, seconds: number): Promise<number> {
  const command = [
    `$samples = Get-Counter -Counter '\\GPU Engine(pid_${pid}_*engtype_3D)\\Utilization Percentage'`,
    `-SampleInterval 1 -MaxSamples ${seconds} -ErrorAction SilentlyContinue;`,
    'foreach ($sample in $samples) {',
    '$sum = ($sample.CounterSamples | Measure-Object -Property CookedValue -Sum).Sum;',
    "[string]::Format([cultureinfo]::InvariantCulture, '{0:F3}', $sum) }",
  ].join(' ');
  return new Promise((done) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], {
      windowsHide: true,
    });
    let text = '';
    child.stdout.on('data', (chunk: Buffer) => {
      text += chunk.toString();
    });
    child.on('error', () => done(Number.NaN));
    child.on('close', () => {
      const numbers = text
        .split(/\s+/)
        .filter((entry) => entry !== '')
        .map(Number)
        .filter((entry) => Number.isFinite(entry));
      done(
        numbers.length === 0
          ? Number.NaN
          : numbers.reduce((sum, entry) => sum + entry, 0) / numbers.length,
      );
    });
  });
}

async function measure(label: string, note: () => Promise<string>): Promise<Row> {
  const before = await read();
  const gpuPid = before.processes.find((entry) => entry.type === 'GPU')?.pid;
  const load = gpuPid === undefined ? Promise.resolve(Number.NaN) : gpuLoad(gpuPid, SECONDS);
  await wait(SECONDS * 1000);
  const after = await read();
  const seconds = (after.at - before.at) / 1000;
  const share = (pick: (type: string) => boolean): number => {
    let used = 0;
    for (const entry of after.processes) {
      if (!pick(entry.type) || !counted(entry)) continue;
      const start = before.processes.find((other) => other.pid === entry.pid);
      used += entry.cpuSeconds - (start?.cpuSeconds ?? entry.cpuSeconds);
    }
    return round((used / seconds) * 100);
  };
  const memory = (pick: (type: string) => boolean): number =>
    Math.round(
      after.processes
        .filter((entry) => pick(entry.type) && counted(entry))
        .reduce((sum, entry) => sum + entry.workingSetMB, 0),
    );
  const row: Row = {
    label,
    cpu: {
      renderer: share((type) => type === 'Tab'),
      gpu: share((type) => type === 'GPU'),
      all: share(() => true),
    },
    gpuLoad: round(await load),
    memory: {
      renderer: memory((type) => type === 'Tab'),
      gpu: memory((type) => type === 'GPU'),
      all: memory(() => true),
    },
    note: await note(),
  };
  rows.push(row);
  console.log(
    [
      label.padEnd(34),
      `cpu ${String(row.cpu.all).padStart(6)} % (renderer ${row.cpu.renderer}, gpu process ${row.cpu.gpu})`,
      `gpu ${row.gpuLoad} %`,
      `memory ${row.memory.all} MB (renderer ${row.memory.renderer}, gpu ${row.memory.gpu})`,
      row.note,
    ].join('  ·  '),
  );
  return row;
}

/** What the backdrop says about itself, read in the page. */
const BACKDROP_NOTE = `(() => {
  const element = document.querySelector('[data-stage] .motif-backdrop');
  if (element === null) return 'no backdrop';
  const stopped = element.getAttribute('data-stopped-by') || '';
  return [
    'renderer ' + (element.getAttribute('data-renderer') || 'none'),
    'frames in the last second ' + (element.getAttribute('data-frames') || '0'),
    stopped === '' ? 'running' : 'stopped by ' + stopped,
  ].join(', ');
})()`;
const backdropNote = (): Promise<string> => page.evaluate<string>(BACKDROP_NOTE);
const none = (): Promise<string> => Promise.resolve('');

const click = (selector: string): Promise<void> => page.click(selector);
const full = (on: boolean): Promise<void> =>
  click(on ? '[data-action="full"]' : '[data-action="leave-full"]');

/** Hides the window, or shows it again in front, and lets it settle. */
async function setShown(shown: boolean): Promise<void> {
  await app.evaluate(({ BrowserWindow }, show) => {
    const window = BrowserWindow.getAllWindows()[0];
    if (show) {
      window?.show();
      window?.focus();
    } else {
      window?.hide();
    }
  }, shown);
  await wait(1500);
}

/** A fresh empty thread with one variant, filling the window, settled and running. */
async function mount(variant: string): Promise<void> {
  await click(`[data-choice="variant:${variant}"]`);
  await click('[data-action="reset"]');
  await full(true);
  await wait(3000);
}

try {
  await app.evaluate(({ BrowserWindow, screen }) => {
    const window = BrowserWindow.getAllWindows()[0];
    if (!window) return;
    const { x, y } = screen.getPrimaryDisplay().bounds;
    window.unmaximize();
    window.setBounds({ x, y, width: 1920, height: 1080 });
    window.show();
    window.focus();
  });
  // The real focus of the window decides whether the backdrop runs: do not pretend.
  const client = await page.context().newCDPSession(page);
  await client.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  await page.evaluate("window.location.hash = '#/dev/motif'");
  await page.waitForSelector('.motif-dev', { timeout: 30_000 });
  const size = await page.evaluate<number[]>('[window.innerWidth, window.innerHeight]');
  console.log(`window ${size[0]} x ${size[1]}, ${SECONDS} s per reading`);

  await click('[data-tab="backdrop"]');
  if (PARTS.has('backdrop')) {
    // The backdrop, filling the window.
    await mount('none');
    await measure('backdrop: none (the baseline)', backdropNote);
    await full(false);
    for (const variant of ['field', 'matrix', 'picture', 'still']) {
      await mount(variant);
      await measure(`backdrop: ${variant}, running`, backdropNote);
      await full(false);
      if (variant === 'still') continue;
      await click('[data-action="pause"]');
      await full(true);
      await wait(1500);
      await measure(`backdrop: ${variant}, stopped`, backdropNote);
      await full(false);
      await click('[data-action="pause"]');
    }
  }

  // Memory first: the helper window of the next part leaves the GPU process larger.
  if (PARTS.has('memory')) {
    // Memory: before, during, after one backdrop, and after six more.
    await mount('none');
    await wait(3000);
    await measure('memory: before (no backdrop)', backdropNote);
    await full(false);
    await mount('field');
    await measure('memory: during (field running)', backdropNote);
    await click('[data-action="send"]');
    await wait(4000);
    await measure('memory: after the send', backdropNote);
    await full(false);
    for (const variant of ['field', 'matrix', 'picture', 'field', 'matrix', 'picture']) {
      await mount(variant);
      await click('[data-action="send"]');
      await wait(1200);
      await full(false);
    }
    await click('[data-choice="variant:none"]');
    await click('[data-action="reset"]');
    await full(true);
    await wait(4000);
    await measure('memory: after six more backdrops', backdropNote);
    await full(false);
  }

  if (PARTS.has('stops')) {
    // What a hidden window costs with no backdrop in it, to compare against.
    await mount('none');
    await setShown(false);
    await measure('backdrop: none, window hidden', backdropNote);
    await setShown(true);
    await full(false);

    // The real stop conditions, on the field.
    await mount('field');
    await app.evaluate(({ BrowserWindow }) => {
      const other = new BrowserWindow({ width: 320, height: 200, x: 40, y: 40 });
      other.focus();
      (globalThis as { other?: Electron.BrowserWindow }).other = other;
    });
    await wait(1500);
    await measure('backdrop: field, window unfocused', backdropNote);
    await app.evaluate(({ BrowserWindow }) => {
      (globalThis as { other?: Electron.BrowserWindow }).other?.destroy();
      BrowserWindow.getAllWindows()[0]?.focus();
    });
    await wait(1000);
    await setShown(false);
    await measure('backdrop: field, window hidden', backdropNote);
    await measure('backdrop: field, window hidden, later', backdropNote);
    await setShown(true);
    await full(false);
    await click('[data-action="software"]');
    await mount('field');
    await measure('backdrop: field in software, running', backdropNote);
    await full(false);
    await click('[data-action="software"]');
  }

  if (PARTS.has('bench')) {
    // The characters and the indicator.
    await click('[data-tab="bench"]');
    await wait(1000);
    await measure('bench: empty (the baseline)', none);
    for (const entry of BENCH) {
      await click(`[data-bench="${entry}"]`);
      await wait(2000);
      await measure(`bench: ${entry}`, none);
    }
  }

  const report = { machine: { window: size, secondsPerReading: SECONDS }, rows };
  if (values.out !== undefined) {
    const out = resolve(values.out);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
    console.log(out);
  }
} finally {
  await app.close();
  removeDir(dataDir);
}
