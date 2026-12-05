/**
 * Screenshots of the design system for review: every gallery page (scrolled
 * through, one file per screen) and the window shell at three widths with the
 * sidebar open and collapsed, in dark and light. One app launch per theme,
 * against a throwaway data folder.
 *
 *   node scripts/design-shots.ts --out <folder> [--themes dark,light] [--pages type,controls]
 *                                [--shell] [--gallery] [--no-build]
 *
 * Without --shell or --gallery it takes both.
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
    pages: { type: 'string', default: 'tokens,type,icons,controls,floating,lists,shell' },
    shell: { type: 'boolean', default: false },
    gallery: { type: 'boolean', default: false },
    'no-build': { type: 'boolean', default: false },
  },
});

if (values.out === undefined) {
  process.stderr.write('Missing --out <folder>\n');
  process.exit(2);
}
const out = resolve(values.out);
const both = !values.shell && !values.gallery;
mkdirSync(out, { recursive: true });
if (!values['no-build']) buildApp();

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
  await page.waitForTimeout(350);
}

async function shoot(page: Page, name: string): Promise<void> {
  // The pointer rests where it lights nothing up.
  await page.mouse.move(2, 2);
  await page.waitForTimeout(120);
  await page.screenshot({ path: join(out, `${name}.png`) });
  process.stdout.write(`${name}.png\n`);
}

for (const theme of values.themes.split(',')) {
  const dataDir = tempDataDir();
  const { app, page } = await launchApp({ dataDir, settings: { 'appearance.theme': theme } });
  try {
    if (both || values.gallery) {
      await resize(app, 1280, 800);
      for (const id of values.pages.split(',')) {
        await go(page, `#/dev/gallery/${id}`);
        const scroller = page.locator('[data-gallery-scroll]');
        const { view, full } = await scroller.evaluate((element) => ({
          view: element.clientHeight,
          full: element.scrollHeight,
        }));
        const step = view - 64;
        const screens = Math.max(1, Math.ceil((full - view) / step) + 1);
        for (let index = 0; index < screens; index++) {
          await scroller.evaluate((element, top) => {
            element.scrollTop = top;
          }, index * step);
          await shoot(page, `gallery-${id}-${theme}${screens > 1 ? `-${index + 1}` : ''}`);
        }
      }
    }
    if (both || values.shell) {
      await go(page, '#/');
      for (const [width, height] of [
        [1440, 900],
        [900, 700],
        [480, 700],
      ] as const) {
        await resize(app, width, height);
        await page.waitForTimeout(300);
        const narrow = width < 720;
        // Wide: the sidebar is open by default. Narrow: it is a sheet, closed by default.
        await shoot(page, `shell-${width}-${narrow ? 'collapsed' : 'open'}-${theme}`);
        await page.keyboard.press('Control+b');
        await page.waitForTimeout(300);
        await shoot(page, `shell-${width}-${narrow ? 'open' : 'collapsed'}-${theme}`);
        await page.keyboard.press('Control+b');
        await page.waitForTimeout(200);
      }
      // The other section, and the palette over the shell.
      await resize(app, 1440, 900);
      await page.keyboard.press('Control+2');
      await page.waitForTimeout(300);
      await shoot(page, `shell-1440-agents-${theme}`);
      await page.keyboard.press('Control+1');
      await page.keyboard.press('Control+k');
      await page.waitForTimeout(300);
      await shoot(page, `shell-1440-palette-${theme}`);
      await page.keyboard.press('Escape');
    }
  } finally {
    await app.close();
    removeDir(dataDir);
  }
}
