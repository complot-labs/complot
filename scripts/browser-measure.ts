/**
 * Measures the browser's cost in the real app: memory per live tab, per
 * sleeping tab, and the CPU of a live preview at its frame cap. Local pages
 * only (127.0.0.1), a throwaway data folder in `.tmp/`.
 *
 *   node scripts/browser-measure.ts [--no-build] [--skip-sleep]
 */
import { mkdirSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Page } from '@playwright/test';
import { buildApp, launchApp, processMemory, ROOT, removeDir } from './lib/app.ts';
import { serveTestSite } from './lib/browser-site.ts';
import { connectHub, grantEnv } from './lib/hub-client.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    'no-build': { type: 'boolean', default: false },
    'skip-sleep': { type: 'boolean', default: false },
  },
});

if (!values['no-build']) buildApp();
mkdirSync(join(ROOT, '.tmp'), { recursive: true });
const work = mkdtempSync(join(ROOT, '.tmp', 'browser-measure-'));
mkdirSync(join(work, 'grants'));
const site = await serveTestSite();
const { app, page } = await launchApp({
  dataDir: join(work, 'data'),
  settings: { 'browser.sleepAfterMinutes': 1 },
  env: grantEnv(join(work, 'grants'), [
    { name: 'demo', profile: 'agent:demo', mode: 'free', approval: 'deny' },
  ]),
});
const report = (line: string): void => {
  process.stdout.write(`${line}\n`);
};
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function total(application: ElectronApplication): Promise<number> {
  const all = await processMemory(application);
  return Math.round(all.reduce((sum, p) => sum + p.workingSetMB, 0));
}

async function tabTable(p: Page): Promise<string[]> {
  await p.getByRole('button', { name: 'Memory' }).click();
  await p.waitForTimeout(600);
  return p.getByTestId('memory').locator('tr').allInnerTexts();
}

/** Average CPU percent (all of the app's processes together) over a window. */
async function cpu(application: ElectronApplication, ms: number): Promise<number> {
  const sample = () =>
    application.evaluate(({ app: electronApp }) =>
      electronApp.getAppMetrics().reduce((sum, m) => sum + m.cpu.percentCPUUsage, 0),
    );
  await sample();
  const readings: number[] = [];
  const end = Date.now() + ms;
  while (Date.now() < end) {
    await sleep(1000);
    readings.push(await sample());
  }
  return Math.round((readings.reduce((a, b) => a + b, 0) / readings.length) * 10) / 10;
}

try {
  await page.evaluate("window.location.hash = '#/dev/browser'");
  await sleep(3000);
  const base = await total(app);
  report(`app with no tab: ${base} MB (all processes, working set)`);

  const hub = await connectHub(join(work, 'grants'), 'demo');
  await hub.call('navigate', { url: `${site.origin}/table.html` });
  await sleep(3000);
  const one = await total(app);
  report(`one live tab (simple page): +${one - base} MB total`);
  for (const path of ['forms.html', 'frames.html']) {
    await hub.call('tabs', { action: 'new', url: `${site.origin}/${path}` });
  }
  await sleep(4000);
  const three = await total(app);
  report(
    `three live tabs: +${three - base} MB total (frames.html adds a cross-site frame process)`,
  );
  for (const row of await tabTable(page)) report(`  tab ${row.replace(/\t/g, ' | ')}`);

  // Preview CPU: an animated page, previewed on screen, then with the preview off.
  // The window must really be on screen: an occluded window draws nothing.
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win?.setAlwaysOnTop(true);
    win?.focus();
  });
  const idle = await cpu(app, 10_000);
  report(`app idle on screen, three unseen tabs: ${idle}% CPU (100% = one core)`);
  await hub.call('tabs', { action: 'new', url: `${site.origin}/anim.html` });
  await sleep(3000);
  const frames = await page.evaluate<number>(`(() => {
    const c = document.querySelector('[data-agent-preview] canvas');
    const x = c && c.getContext('2d');
    if (!c || !x || !c.width) return 0;
    const d = x.getImageData(0, 0, c.width, c.height).data;
    let n = 0; for (let i = 3; i < d.length; i += 16) if (d[i]) n++;
    return n;
  })()`);
  report(`preview painted: ${frames > 1000 ? 'yes' : 'no'}`);
  const withPreview = await cpu(app, 10_000);
  report(`animated page with the live preview on screen: ${withPreview}% CPU (100% = one core)`);
  await page.evaluate("window.location.hash = '#/'");
  await sleep(10_000);
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]?.setAlwaysOnTop(false),
  );
  const without = await cpu(app, 10_000);
  report(`same page, preview closed, tab unseen and idle: ${without}% CPU`);
  await hub.close();

  if (!values['skip-sleep']) {
    // Unseen, undriven, unwatched tabs sleep after the setting (1 minute here; checked every minute).
    const before = await total(app);
    await sleep(135_000);
    const after = await total(app);
    await page.evaluate("window.location.hash = '#/dev/browser'");
    await sleep(1500);
    const rows = await tabTable(page);
    for (const row of rows) report(`  tab ${row.replace(/\t/g, ' | ')}`);
    const asleep = rows.filter((row) => row.includes('asleep')).length;
    report(`after sleep: ${asleep} of ${rows.length} tabs asleep, ${before - after} MB freed`);
  }
} finally {
  await app.close().catch(() => undefined);
  await site.close();
  removeDir(work);
}
