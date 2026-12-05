/**
 * Screenshots of the thread gallery pages for review: each page at the four
 * stage widths, in dark and light, and the states that matter (a turn
 * running, a request waiting, mid-stream, the empty thread). One app launch
 * per theme, against a throwaway data folder.
 *
 *   node scripts/thread-shots.ts --out <folder> [--themes dark,light] [--widths 360,560,900,1400]
 *                                [--pages thread,work,stream,requests,notices,empty] [--no-build]
 */
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Page } from '@playwright/test';
import { buildApp, launchApp, removeDir, tempDataDir } from './lib/app.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    out: { type: 'string' },
    themes: { type: 'string', default: 'dark,light' },
    widths: { type: 'string', default: '360,560,900,1400' },
    pages: { type: 'string', default: 'thread,work,stream,requests,notices,empty' },
    'no-build': { type: 'boolean', default: false },
  },
});

if (values.out === undefined) {
  process.stderr.write('Missing --out <folder>\n');
  process.exit(2);
}
const out = resolve(values.out);
mkdirSync(out, { recursive: true });
if (!values['no-build']) buildApp();

const pages = new Set(values.pages.split(','));
const widths = values.widths.split(',').map(Number);

async function resize(app: ElectronApplication, width: number, height: number): Promise<void> {
  await app.evaluate(
    ({ BrowserWindow }, size) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (!win) return;
      win.unmaximize();
      win.setSize(size.width, size.height);
      win.center();
    },
    { width, height },
  );
}

async function go(page: Page, hash: string): Promise<void> {
  await page.evaluate(`window.location.hash = ${JSON.stringify(hash)}`);
  await page.waitForTimeout(400);
}

async function shoot(page: Page, name: string): Promise<void> {
  // The pointer rests where it lights nothing up.
  await page.mouse.move(2, 2);
  await page.waitForTimeout(150);
  await page.screenshot({ path: join(out, `${name}.png`) });
  process.stdout.write(`${name}.png\n`);
}

/** The stage at `width`, in a window just wide enough to hold it. */
async function stage(app: ElectronApplication, page: Page, width: number): Promise<void> {
  await resize(app, Math.max(560, width + 64), 940);
  await page.waitForTimeout(250);
  await page.click(`[data-width="${width}"]`);
  await page.waitForTimeout(300);
}

/** A page that scrolls as a whole: one file per screen. */
async function screens(page: Page, name: string, limit = 6): Promise<void> {
  const scroller = page.locator('main');
  const { view, full } = await scroller.evaluate((element) => ({
    view: element.clientHeight,
    full: element.scrollHeight,
  }));
  const step = view - 96;
  const count = Math.min(limit, Math.max(1, Math.ceil((full - view) / step) + 1));
  for (let index = 0; index < count; index++) {
    await scroller.evaluate((element, top) => {
      element.scrollTop = top;
    }, index * step);
    await page.waitForTimeout(200);
    await shoot(page, `${name}${count > 1 ? `-${index + 1}` : ''}`);
  }
  await scroller.evaluate((element) => {
    element.scrollTop = 0;
  });
}

/** Scrolls the thread to a fraction of its length. */
async function threadTo(page: Page, part: number): Promise<void> {
  await page.locator('.th-scroll').evaluate((element, at) => {
    element.scrollTop = (element.scrollHeight - element.clientHeight) * at;
  }, part);
  await page.waitForTimeout(350);
}

for (const theme of values.themes.split(',')) {
  const dataDir = tempDataDir();
  const { app, page } = await launchApp({ dataDir, settings: { 'appearance.theme': theme } });
  try {
    for (const width of widths) {
      const tag = `${width}-${theme}`;
      if (pages.has('thread')) {
        await go(page, '#/dev/thread');
        await stage(app, page, width);
        // The thread comes back where the last width left it: its end is asked for.
        await threadTo(page, 1);
        await shoot(page, `thread-end-${tag}`);
        await threadTo(page, 0);
        await shoot(page, `thread-start-${tag}`);
        await threadTo(page, 0.3);
        await shoot(page, `thread-middle-${tag}`);
        await threadTo(page, 0.62);
        await shoot(page, `thread-later-${tag}`);
        await page.getByRole('radio', { name: 'Running' }).click();
        await page.waitForTimeout(500);
        await shoot(page, `thread-running-${tag}`);
        await page.getByRole('radio', { name: 'Waiting' }).click();
        await page.waitForTimeout(500);
        await shoot(page, `thread-waiting-${tag}`);
        await page.getByRole('radio', { name: 'Done' }).click();
      }
      if (pages.has('work')) {
        await go(page, '#/dev/thread/work');
        await stage(app, page, width);
        await screens(page, `work-${tag}`, 8);
      }
      if (pages.has('stream')) {
        await go(page, '#/dev/thread/stream');
        await stage(app, page, width);
        await page.click('[data-sim="reset"]');
        await page.click('[data-rate="300"]');
        await page.click('[data-sim="start"]');
        await page.waitForTimeout(2600);
        await shoot(page, `stream-working-${tag}`);
        await page.waitForTimeout(6000);
        await shoot(page, `stream-writing-${tag}`);
        await page.waitForSelector('[data-kind="footer"]', { timeout: 60_000 });
        await page.waitForTimeout(600);
        await shoot(page, `stream-done-${tag}`);
      }
      if (pages.has('requests')) {
        await go(page, '#/dev/thread/requests');
        await stage(app, page, width);
        await screens(page, `requests-${tag}`);
      }
      if (pages.has('notices')) {
        await go(page, '#/dev/thread/notices');
        await stage(app, page, width);
        await screens(page, `notices-${tag}`);
      }
      if (pages.has('empty')) {
        await go(page, '#/dev/thread/empty');
        await stage(app, page, width);
        await page.click('[data-empty-reset]');
        await page.waitForTimeout(300);
        await shoot(page, `empty-${tag}`);
      }
    }
  } finally {
    await app.close();
    removeDir(dataDir);
  }
}
