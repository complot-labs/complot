import { type ChildProcess, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type ElectronApplication, expect, type Page, test } from '@playwright/test';
import { launchApp, ROOT, removeDir } from '../../scripts/lib/app.ts';

/**
 * The Device tab in the built app, over a stand-in Expo project whose dev server answers as the
 * CLI's does (`scripts/lib/standin-expo.mjs`): one phone, two, each a page of its own that is
 * told which phone it is, whole at any width of the panel, kept for the project. Nothing is
 * installed and nothing leaves this computer.
 */

const PORT = 8093;

function expoProject(dir: string): string {
  mkdirSync(dir, { recursive: true });
  const packages = { expo: '~54.0.0', 'react-dom': '19.1.0', 'react-native-web': '~0.21.0' };
  const scripts = { start: `expo start --port ${PORT}` };
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({ name: 'phones', private: true, scripts, dependencies: packages }),
  );
  writeFileSync(join(dir, 'app.json'), JSON.stringify({ expo: { name: 'Phones' } }));
  return dir;
}

/** What each page of the device's own browser says of itself, in the order of their screens. */
async function told(app: ElectronApplication): Promise<string[]> {
  const said = await app.evaluate(async ({ session, webContents }) => {
    const device = session.fromPartition('persist:browser-device');
    const pages = webContents
      .getAllWebContents()
      .filter((contents) => contents.session === device && !contents.isDestroyed());
    return Promise.all(
      pages.map((page) =>
        page
          .executeJavaScript(
            `[innerWidth + 'x' + innerHeight, /iPhone|Android/.exec(navigator.userAgent)?.[0], matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'].join(' ')`,
          )
          .catch(() => ''),
      ),
    );
  });
  return said.map(String).sort();
}

/** Where main draws the pages, and where the glass of each phone is. */
async function places(app: ElectronApplication, page: Page) {
  const drawn = await app.evaluate(({ BrowserWindow }) =>
    (BrowserWindow.getAllWindows()[0]?.contentView.children ?? [])
      .filter((view) => view.children.length > 0)
      .map((view) => {
        const { x, y, width, height } = view.getBounds();
        return [x, y, width, height].join(' ');
      }),
  );
  const glass = await page.locator('.dv-screen').evaluateAll((all) =>
    all.map((element) => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return [x, y, width, height].map(Math.round).join(' ');
    }),
  );
  return { drawn: drawn.sort(), glass: glass.sort() };
}

test('two phones of one app: each its own page, whole at any width, kept for the project', async () => {
  test.setTimeout(180_000);
  mkdirSync(join(ROOT, '.tmp'), { recursive: true });
  const work = mkdtempSync(join(ROOT, '.tmp', 'device-smoke-'));
  const project = expoProject(join(work, 'phones'));
  const launch = () =>
    launchApp({ dataDir: join(work, 'data'), settings: { 'workspace.panelOpen': true } });
  let server: ChildProcess | undefined;
  let app: ElectronApplication | undefined;
  try {
    server = spawn(
      process.execPath,
      [join(ROOT, 'scripts', 'lib', 'standin-expo.mjs'), '--port', String(PORT), '--root', project],
      { stdio: 'ignore', windowsHide: true },
    );
    let page: Page;
    ({ app, page } = await launch());
    const open = async (p: Page): Promise<void> => {
      await p.evaluate(() => {
        window.location.hash = '#/dev/dock';
      });
      await p.getByLabel('Folder').fill(project);
      await p.getByRole('button', { name: 'Use', exact: true }).click();
      await p.locator('.dock-tab[data-kind="device"]').click({ timeout: 30_000 });
      await expect(p.locator('[data-browser-view]').first()).toBeVisible({ timeout: 30_000 });
    };
    await open(page);
    const running = app;
    await expect.poll(() => told(running)).toEqual(['402x874 iPhone light']);

    const bar = page.locator('.dv-root > .dock-bar');
    await bar.getByRole('button', { name: 'Add a phone' }).click();
    await expect(page.locator('[data-browser-view]')).toHaveCount(2, { timeout: 30_000 });
    await expect
      .poll(() => told(running))
      .toEqual(['402x874 iPhone light', '412x924 Android light']);
    await expect(bar.getByRole('button', { name: 'Add a phone' })).toHaveCount(0);
    await expect(async () => {
      const { drawn, glass } = await places(running, page);
      expect(glass).toHaveLength(2);
      expect(drawn).toEqual(glass);
    }).toPass({ timeout: 15_000 });

    await bar.getByRole('button', { name: 'Dark appearance' }).click();
    await expect.poll(() => told(running)).toEqual(['402x874 iPhone dark', '412x924 Android dark']);

    // As narrow as the panel goes: one at a time, and the other a press away.
    const grip = await page.locator('.shell-panel-grip').boundingBox();
    if (grip === null) throw new Error('the panel has no edge to take');
    await page.mouse.move(grip.x + grip.width / 2, grip.y + 300);
    await page.mouse.down();
    await page.mouse.move(page.viewportSize()?.width ?? 1280, grip.y + 300, { steps: 12 });
    await page.mouse.up();
    await expect(page.locator('.dv-screen')).toHaveCount(1);
    await expect(page.locator('.dv-stage')).toHaveAttribute('data-phone', 'iphone-18-pro');
    await page.locator('.dv-head').getByRole('button', { name: 'Pixel 10', exact: true }).click();
    await expect(page.locator('.dv-stage')).toHaveAttribute('data-phone', 'pixel-10');
    await expect(async () => {
      const { drawn, glass } = await places(running, page);
      expect(drawn).toEqual(glass);
    }).toPass({ timeout: 15_000 });

    // The pair is the project's, after a restart too.
    await app.close();
    ({ app, page } = await launch());
    const again = app;
    await open(page);
    await expect
      .poll(async () => (await told(again)).length, { timeout: 30_000 })
      .toBeGreaterThanOrEqual(1);
    await page.locator('.dv-head').getByRole('button').first().click();
    await page.getByRole('menuitem', { name: 'Remove' }).click();
    await expect.poll(() => told(again)).toEqual(['412x924 Android dark']);
  } finally {
    await app?.close().catch(() => undefined);
    server?.kill();
    removeDir(work);
  }
});
