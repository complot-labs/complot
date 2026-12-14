/**
 * Pictures of the places in the window that show the app's mark, in the real built app, for
 * review: Settings › About, which opens with the mark beside the name, and the development page
 * of the mark (`#/dev/motif`), which shows every icon file's pixels and the mark in the
 * interface's sizes. Dark in English and light in Spanish, each at 1280 × 800 and 720 × 600
 * (`--all` adds light English and dark Spanish). The data folder is a throwaway one inside
 * `.tmp/`. Writes `index.txt` beside the pictures, one line per picture saying what it should show.
 *
 *   node scripts/mark-shots.ts --out <folder> [--no-build] [--all]
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Page } from '@playwright/test';
import { buildApp, launchApp, ROOT, removeDir } from './lib/app.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    out: { type: 'string' },
    'no-build': { type: 'boolean', default: false },
    all: { type: 'boolean', default: false },
  },
});
if (values.out === undefined) {
  process.stderr.write('Missing --out <folder>\n');
  process.exit(2);
}
const out = resolve(values.out);
mkdirSync(out, { recursive: true });
if (!values['no-build']) buildApp();

const index: string[] = [];

async function resize(app: ElectronApplication, width: number, height: number): Promise<void> {
  await app.evaluate(
    ({ BrowserWindow }, size) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (!win) return;
      win.unmaximize();
      win.setMinimumSize(320, 400);
      win.setContentSize(size.width, size.height);
      win.center();
    },
    { width, height },
  );
  await new Promise((done) => setTimeout(done, 400));
}

async function shot(page: Page, name: string, what: string): Promise<void> {
  await page.mouse.move(2, 2);
  await page.waitForTimeout(350);
  const file = `${name}.png`;
  await page.screenshot({ path: join(out, file) });
  index.push(`${file}  ${what}`);
  process.stdout.write(`${file}\n`);
}

async function go(page: Page, hash: string): Promise<void> {
  await page.evaluate(`window.location.hash = ${JSON.stringify(hash)}`);
  await page.waitForTimeout(500);
}

async function run(theme: 'dark' | 'light', language: 'en' | 'es'): Promise<void> {
  const dataDir = join(ROOT, '.tmp', `mark-shots-${process.pid}-${theme}-${language}`);
  mkdirSync(dataDir, { recursive: true });
  const { app, page } = await launchApp({
    dataDir,
    settings: { 'appearance.theme': theme, 'general.language': language },
  });
  try {
    for (const [width, height] of [
      [1280, 800],
      [720, 600],
    ] as const) {
      const tag = `${theme}-${language}-${width}`;
      await resize(app, width, height);
      await go(page, '#/settings/about');
      const identity = page.locator('[data-about-identity]');
      await identity.waitFor();
      await shot(
        page,
        `about-${tag}`,
        `Settings › About (${theme}, ${language}, ${width} × ${height}): the page opens with the mark at 24 px beside "Complot" in the text's ink, the Version row right under it; nothing else changed`,
      );
      // The dialog does not follow a route outside settings: close it before leaving.
      for (let tries = 0; tries < 3 && (await identity.count()) > 0; tries += 1) {
        await page.keyboard.press('Escape');
        await page.waitForTimeout(300);
      }
      await identity.waitFor({ state: 'detached' });
      await go(page, '#/dev/motif');
      await page.locator('.motif-mark').first().waitFor();
      await shot(
        page,
        `motif-mark-${tag}`,
        `Development page, Mark tab (${theme}, ${width} × ${height}; the page itself is not translated): the 256 px app icon, the app icon at 16 to 64 px and the tray at every size, plain and lit, on dark and light taskbars, the same enlarged, and AppMark at 12 to 96 px in the current color`,
      );
    }
  } finally {
    await app.close();
    removeDir(dataDir);
  }
}

const sets: ['dark' | 'light', 'en' | 'es'][] = [
  ['dark', 'en'],
  ['light', 'es'],
];
if (values.all) sets.push(['light', 'en'], ['dark', 'es']);
for (const [theme, language] of sets) await run(theme, language);
writeFileSync(join(out, 'index.txt'), `${index.join('\n')}\n`);
