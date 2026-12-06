/**
 * What the app holds in memory on this machine, per process, in the real,
 * built app with the scripted tool, against throwaway folders:
 *
 *   rest       the Code section, 20 s after the window is usable
 *   long       the thread gallery's 3,000-item thread, wheeled end to end
 *   back       the Code section again, 15 s after leaving the long thread
 *   panel      the side panel with three tabs in use (a shell, a local page,
 *              the files list)
 *   closed     the same three tabs closed, 15 s later
 *   collected  the same, once the window's script memory is collected: what
 *              the window still holds then is kept, not merely not yet freed
 *
 * Each reading is the app's own process metrics: private memory (what the
 * process alone holds) and working set (what it has in physical memory,
 * shared pages included), in MB, for the window, the graphics process, the
 * host, the main process, the side panel's pages and the rest of the app's
 * helpers. The shell the terminal runs is the system's, not the app's, and
 * is not counted. Each reading also gives the window's script memory in use.
 *
 *   node scripts/calm-memory.ts [--no-build] [--out file.json] [--app <folder>]
 */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Page } from '@playwright/test';
import { buildApp, launchApp, ROOT, removeDir } from './lib/app.ts';
import { serveTestSite } from './lib/browser-site.ts';
import { makeDockProject } from './lib/dock-project.ts';
import { machineLoad } from './lib/measure.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    'no-build': { type: 'boolean', default: false },
    out: { type: 'string' },
    app: { type: 'string' },
  },
});
const APP = values.app === undefined ? undefined : resolve(values.app);
if (!values['no-build'] && APP === undefined) buildApp();
mkdirSync(join(ROOT, '.tmp'), { recursive: true });

type Kind = 'window' | 'gpu' | 'host' | 'main' | 'pages' | 'other';
type Memory = Record<Kind | 'all', { readonly private: number; readonly workingSet: number }>;
interface Row {
  readonly label: string;
  readonly memory: Memory;
  /** The window's script memory in use, MB: what the page's own objects hold. */
  readonly script: number;
  readonly machine: number;
}

async function memoryOf(app: ElectronApplication): Promise<Memory> {
  const { metrics, windowPid } = await app.evaluate(({ app: electronApp, BrowserWindow }) => ({
    metrics: electronApp.getAppMetrics().map((metric) => ({
      type: metric.type,
      name: metric.name ?? metric.serviceName ?? '',
      pid: metric.pid,
      privateKB: metric.memory.privateBytes ?? 0,
      workingSetKB: metric.memory.workingSetSize,
    })),
    windowPid: BrowserWindow.getAllWindows()[0]?.webContents.getOSProcessId(),
  }));
  const kindOf = (entry: (typeof metrics)[number]): Kind => {
    if (entry.type === 'Tab') return entry.pid === windowPid ? 'window' : 'pages';
    if (entry.type === 'GPU') return 'gpu';
    if (entry.type === 'Browser') return 'main';
    if (entry.type === 'Utility' && /host/i.test(entry.name)) return 'host';
    return 'other';
  };
  const sums = new Map<Kind | 'all', { private: number; workingSet: number }>();
  for (const entry of metrics) {
    for (const key of [kindOf(entry), 'all'] as const) {
      const sum = sums.get(key) ?? { private: 0, workingSet: 0 };
      sum.private += entry.privateKB / 1024;
      sum.workingSet += entry.workingSetKB / 1024;
      sums.set(key, sum);
    }
  }
  const out = {} as Record<Kind | 'all', { private: number; workingSet: number }>;
  for (const key of ['window', 'gpu', 'host', 'main', 'pages', 'other', 'all'] as const) {
    const sum = sums.get(key) ?? { private: 0, workingSet: 0 };
    out[key] = { private: Math.round(sum.private), workingSet: Math.round(sum.workingSet) };
  }
  return out;
}

function format(row: Row): string {
  const part = (key: Kind | 'all') =>
    `${key} ${row.memory[key].private}/${row.memory[key].workingSet}`;
  return [
    row.label.padEnd(10),
    `MB private/working set: ${(['all', 'window', 'gpu', 'host', 'main', 'pages', 'other'] as const).map(part).join(' · ')}`,
    `window script ${row.script} MB`,
    `machine ${row.machine} %`,
  ].join('  ·  ');
}

const rows: Row[] = [];
async function take(app: ElectronApplication, page: Page, label: string, waitMs: number) {
  await page.waitForTimeout(waitMs);
  const machine = await machineLoad(2000);
  const session = await page.context().newCDPSession(page);
  const { usedSize } = await session.send('Runtime.getHeapUsage');
  await session.detach();
  const row = {
    label,
    memory: await memoryOf(app),
    script: Math.round(usedSize / 2 ** 20),
    machine,
  };
  rows.push(row);
  process.stdout.write(`${format(row)}\n`);
}

const work = mkdtempSync(join(ROOT, '.tmp', 'calm-memory-'));
const project = makeDockProject(join(work, 'project'), join(work, 'home'));
const site = await serveTestSite();
const { app, page } = await launchApp({
  dataDir: join(work, 'data'),
  appDir: APP,
  settings: { 'appearance.theme': 'dark' },
  env: { GIT_CONFIG_GLOBAL: join(work, 'home', 'gitconfig') },
});
try {
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win?.unmaximize();
    win?.setSize(1440, 900);
    win?.center();
    win?.focus();
  });
  const go = async (hash: string): Promise<void> => {
    await page.evaluate(`window.location.hash = ${JSON.stringify(hash)}`);
    await page.waitForTimeout(800);
  };
  await page.locator('.code-side').waitFor();
  await take(app, page, 'rest', 20_000);

  await go('#/dev/thread');
  await page.click('[data-width="full"]');
  await page.getByRole('radio', { name: '3,000 items' }).click();
  await page.locator('.th-scroll').waitFor();
  const box = await page.locator('.th-scroll').boundingBox();
  if (box === null) throw new Error('no thread');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (const direction of [-1, 1]) {
    for (let step = 0; step < 300; step++) {
      await page.mouse.wheel(0, direction * 600);
      await page.waitForTimeout(16);
    }
  }
  await take(app, page, 'long', 2000);
  await go('#/');
  await page.locator('.code-side').waitFor();
  await take(app, page, 'back', 15_000);

  await go('#/dev/dock');
  await page.getByLabel('Folder').fill(project);
  await page.getByRole('button', { name: 'Use', exact: true }).click();
  await page.getByText('Thread A ·').waitFor();
  await page.getByRole('button', { name: 'Open files' }).click();
  await page.locator('.dock-tab[data-kind="files"]').first().waitFor({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Open terminal' }).click();
  await page.locator('.dock-body .xterm').waitFor({ timeout: 30_000 });
  await page.keyboard.type('dir');
  await page.keyboard.press('Enter');
  // The page last, so it is the tab in front and its renderer is running when it is read.
  await page.getByLabel('Page request').fill(`${site.origin}/table.html`);
  await page.getByRole('button', { name: 'Open page' }).click();
  await page.locator('.dock-tab[data-kind="browser"]').first().waitFor({ timeout: 30_000 });
  const pageProcesses = async (): Promise<number> => (await memoryOf(app)).pages.workingSet;
  for (let wait = 0; wait < 60 && (await pageProcesses()) === 0; wait++) {
    await page.waitForTimeout(500);
  }
  await take(app, page, 'panel', 5000);
  while ((await page.locator('.dock-tab-close').count()) > 0) {
    await page.locator('.dock-tab-close').first().click();
    await page.waitForTimeout(300);
  }
  await take(app, page, 'closed', 15_000);
  const session = await page.context().newCDPSession(page);
  await session.send('HeapProfiler.collectGarbage');
  await session.detach();
  await take(app, page, 'collected', 5000);
} finally {
  await app.close().catch(() => undefined);
  await site.close();
  removeDir(work);
}

const out = values.out === undefined ? undefined : resolve(ROOT, values.out);
if (out !== undefined) {
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify({ rows }, null, 2));
}
