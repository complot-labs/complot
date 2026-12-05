/**
 * Measures what the side panel of the Code section costs in the real built
 * app: memory with the panel closed and with each tab open, the CPU of every
 * state at rest, and whether anything draws while the panel is closed.
 *
 *   node scripts/dock-measure.ts [--no-build] [--seconds 10]
 *
 * A throwaway project and data folder in `.tmp/`, local pages only, no
 * installed coding tool. The shell it opens ends with the app.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { buildApp, hostPid, launchApp, ROOT, removeDir } from './lib/app.ts';
import { serveTestSite } from './lib/browser-site.ts';
import { quitDockApp } from './lib/dock-app.ts';
import { makeDockProject } from './lib/dock-project.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    'no-build': { type: 'boolean', default: false },
    seconds: { type: 'string', default: '10' },
  },
});
const SECONDS = Math.max(3, Number(values.seconds) || 10);

if (!values['no-build']) buildApp();
mkdirSync(join(ROOT, '.tmp'), { recursive: true });
const work = mkdtempSync(join(ROOT, '.tmp', 'dock-measure-'));
const project = makeDockProject(join(work, 'project'), join(work, 'home'));
const site = await serveTestSite();
const { app, page } = await launchApp({
  dataDir: join(work, 'data'),
  settings: { 'appearance.theme': 'dark', 'workspace.panelOpen': false },
  env: { GIT_CONFIG_GLOBAL: join(work, 'home', 'gitconfig') },
});

const report = (line: string): void => {
  process.stdout.write(`${line}\n`);
};
const round = (value: number): number => Math.round(value * 10) / 10;
const wait = (ms: number): Promise<void> => page.waitForTimeout(ms);

interface Reading {
  readonly at: number;
  readonly processes: readonly {
    readonly type: string;
    readonly name: string;
    readonly pid: number;
    readonly cpuSeconds: number;
    readonly workingSetMB: number;
  }[];
}

async function read(): Promise<Reading> {
  const processes = await app.evaluate(({ app: electronApp }) =>
    electronApp.getAppMetrics().map((metric) => ({
      type: metric.type,
      name: metric.name ?? metric.serviceName ?? '',
      pid: metric.pid,
      cpuSeconds: metric.cpu.cumulativeCPUUsage ?? 0,
      workingSetMB: metric.memory.workingSetSize / 1024,
    })),
  );
  return { at: performance.now(), processes };
}

/** The renderer of the app's own window; every other `Tab` process is a web page. */
const ownRenderer = await app.evaluate(({ BrowserWindow }) =>
  BrowserWindow.getAllWindows()[0]?.webContents.getOSProcessId(),
);
const host = await hostPid(app);

/** Working set of the processes the host started (shells and their consoles), by name. Read-only. */
function hostChildren(): string {
  if (host === undefined) return 'unknown';
  const script = [
    `$all = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, Name, WorkingSetSize;`,
    `$ids = @(${host}); $found = @();`,
    'do { $next = @($all | Where-Object { $ids -contains $_.ParentProcessId -and $found.ProcessId -notcontains $_.ProcessId });',
    '$found += $next; $ids = @($next.ProcessId) } while ($next.Count -gt 0);',
    "$found | ForEach-Object { '{0}:{1}' -f $_.Name, [math]::Round($_.WorkingSetSize / 1MB) }",
  ].join(' ');
  try {
    const out = execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { encoding: 'utf8', windowsHide: true },
    );
    const rows = out.split(/\r?\n/).filter((row) => row.trim() !== '');
    return rows.length === 0 ? 'none' : rows.join(', ');
  } catch {
    return 'unknown';
  }
}

/** Frames the window actually presented in a while, counted by the compositor. */
async function framesPresented(ms: number): Promise<number> {
  await app.evaluate(({ BrowserWindow }) => {
    const contents = BrowserWindow.getAllWindows()[0]?.webContents;
    const state = globalThis as unknown as { dockFrames?: number };
    state.dockFrames = 0;
    contents?.beginFrameSubscription(true, () => {
      state.dockFrames = (state.dockFrames ?? 0) + 1;
    });
  });
  await wait(ms);
  return app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.webContents.endFrameSubscription();
    return (globalThis as unknown as { dockFrames?: number }).dockFrames ?? 0;
  });
}

interface Row {
  readonly label: string;
  readonly totalMB: number;
  readonly rendererMB: number;
  readonly gpuMB: number;
  readonly hostMB: number;
  readonly pagesMB: number;
  readonly cpu: number;
  readonly rendererCpu: number;
  readonly frames: number;
  readonly animations: number;
  readonly dockNodes: number;
  readonly children: string;
}

const rows: Row[] = [];

async function state(label: string): Promise<Row> {
  // Nothing may hold the focus with a blinking caret, and the pointer rests off every control.
  await page.mouse.move(4, 300);
  await wait(4000);
  const before = await read();
  await wait(SECONDS * 1000);
  const after = await read();
  const seconds = (after.at - before.at) / 1000;
  const used = (pick: (entry: Reading['processes'][number]) => boolean): number => {
    let total = 0;
    for (const entry of after.processes) {
      if (!pick(entry)) continue;
      const start = before.processes.find((other) => other.pid === entry.pid);
      total += entry.cpuSeconds - (start?.cpuSeconds ?? entry.cpuSeconds);
    }
    return round((total / seconds) * 100);
  };
  const memory = (pick: (entry: Reading['processes'][number]) => boolean): number =>
    Math.round(after.processes.filter(pick).reduce((sum, entry) => sum + entry.workingSetMB, 0));
  const frames = await framesPresented(5000);
  const inPage = await page.evaluate(() => ({
    animations: document.getAnimations().filter((animation) => animation.playState === 'running')
      .length,
    dockNodes: document.querySelectorAll('.dock-body, .dock-body *, .dock-strip, .dock-strip *')
      .length,
  }));
  const row: Row = {
    label,
    totalMB: memory(() => true),
    rendererMB: memory((entry) => entry.pid === ownRenderer),
    gpuMB: memory((entry) => entry.type === 'GPU'),
    hostMB: memory((entry) => entry.pid === host),
    pagesMB: memory((entry) => entry.type === 'Tab' && entry.pid !== ownRenderer),
    cpu: used(() => true),
    rendererCpu: used((entry) => entry.pid === ownRenderer),
    frames,
    animations: inPage.animations,
    dockNodes: inPage.dockNodes,
    children: hostChildren(),
  };
  rows.push(row);
  report(
    [
      label.padEnd(44),
      `total ${String(row.totalMB).padStart(4)} MB`,
      `window ${String(row.rendererMB).padStart(3)}`,
      `gpu ${String(row.gpuMB).padStart(3)}`,
      `host ${String(row.hostMB).padStart(3)}`,
      `pages ${String(row.pagesMB).padStart(3)}`,
      `| cpu ${String(row.cpu).padStart(4)} % (window ${row.rendererCpu})`,
      `| frames in 5 s ${String(row.frames).padStart(3)}`,
      `| running animations ${row.animations}`,
      `| panel nodes ${row.dockNodes}`,
      `| started by the host: ${row.children}`,
    ].join('  '),
  );
  return row;
}

const tab = (kind: string) => page.locator(`.dock-tab[data-kind="${kind}"]`).first();
const blur = (): Promise<void> =>
  page.evaluate(() => {
    const active = document.activeElement;
    if (active instanceof HTMLElement) active.blur();
  });

try {
  // The window must really be on screen: an occluded window draws nothing and would flatter the numbers.
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win?.unmaximize();
    win?.setSize(1440, 900);
    win?.center();
    win?.setAlwaysOnTop(true);
    win?.focus();
  });
  await page.evaluate("window.location.hash = '#/dev/dock'");
  await page.getByLabel('Folder').fill(project);
  await page.getByRole('button', { name: 'Use', exact: true }).click();
  await page.getByText('Thread A ·').waitFor();
  await blur();
  const closed = await state('panel closed (thread on screen)');

  await page.getByRole('button', { name: 'Open files' }).click();
  await tab('files').waitFor();
  await page.locator('.dock-body [role="tree"]').waitFor();
  await blur();
  await state('Files tab');

  await page.getByLabel('File request').fill('data/large.ts:25000');
  await page.getByRole('button', { name: 'Open file', exact: true }).click();
  await tab('file').waitFor();
  await page.locator('.dock-body').getByText('value25000', { exact: false }).first().waitFor();
  await blur();
  await state('File tab (50,000 lines, highlighted)');

  await page.getByRole('button', { name: 'Open terminal' }).click();
  await page.locator('.dock-body .xterm').waitFor({ timeout: 30_000 });
  await wait(4000);
  await blur();
  await state('Terminal tab (one shell at its prompt)');

  await page.getByLabel('Page request').fill(`${site.origin}/table.html`);
  await page.getByRole('button', { name: 'Open page' }).click();
  await tab('browser').waitFor();
  await page.waitForFunction(
    () =>
      [...document.querySelectorAll('.dock-tab[data-kind="browser"]')].some((element) =>
        (element.textContent ?? '').includes('Table'),
      ),
    undefined,
    { timeout: 30_000 },
  );
  await blur();
  await state('Browser tab (one local page)');

  await tab('files').click();
  await blur();
  await state('Files tab again (shell kept, page unseen)');

  await page.keyboard.press('Control+Alt+B');
  await page.locator('.dock-body').waitFor({ state: 'detached' });
  await blur();
  const again = await state('panel closed again (shell kept, page unseen)');

  report('');
  report(
    `closed panel: ${closed.dockNodes} panel nodes, ${closed.frames} frames in 5 s, ${closed.animations} running animations, ${closed.cpu} % CPU`,
  );
  report(
    `closed again: ${again.dockNodes} panel nodes, ${again.frames} frames in 5 s, ${again.animations} running animations, ${again.cpu} % CPU`,
  );
  for (const row of rows.slice(1)) {
    report(
      `${row.label}: ${row.totalMB - closed.totalMB >= 0 ? '+' : ''}${row.totalMB - closed.totalMB} MB over the closed panel`,
    );
  }
} finally {
  await quitDockApp(app, page, join(work, 'data'));
  await site.close();
  removeDir(work);
}
