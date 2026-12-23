import { type ChildProcess, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type ElectronApplication, expect, type Page, test } from '@playwright/test';
import { launchApp, ROOT, removeDir, tempDataDir } from '../../scripts/lib/app.ts';

/**
 * The Device tab in the built app, over a stand-in Expo project whose dev server answers as the
 * CLI's does (`scripts/lib/standin-expo.mjs`): one phone, two, each a page of its own that is
 * told which phone it is, whole at any width of the panel, kept for the project. Then the same
 * app among its project's terminals, each phone a place of its own. Nothing is installed and
 * nothing leaves this computer.
 */

const PORT = 8093;
const DESK_PORT = 8095;
const SERVER = join(ROOT, 'scripts', 'lib', 'standin-expo.mjs');

function expoProject(dir: string, port = PORT): string {
  mkdirSync(join(dir, 'node_modules', '.bin'), { recursive: true });
  const packages = { expo: '~54.0.0', 'react-dom': '19.1.0', 'react-native-web': '~0.21.0' };
  const scripts = { start: `expo start --port ${port}` };
  // What the project's own start script runs is the stand-in.
  writeFileSync(
    join(dir, 'node_modules', '.bin', 'expo.cmd'),
    `@ECHO off\r\nnode "${SERVER}" %*\r\n`,
  );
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
    server = spawn(process.execPath, [SERVER, '--port', String(PORT), '--root', project], {
      stdio: 'ignore',
      windowsHide: true,
    });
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

/** The phones on screen: their models from left to right, and what is empty around each. */
async function standing(page: Page) {
  const all = await page
    .locator('.desk-pane[data-leaf^="phone:"]:not([data-away])')
    .evaluateAll((panes) =>
      panes
        .map((pane) => {
          const place = pane.getBoundingClientRect();
          const phone = pane.querySelector('.dv-phone')?.getBoundingClientRect();
          return {
            at: place.x,
            model: pane.querySelector('.dv-place')?.getAttribute('data-phone') ?? '',
            beside: phone === undefined ? -1 : Math.round(place.width - phone.width),
          };
        })
        .sort((a, b) => a.at - b.at),
    );
  return { models: all.map((one) => one.model), beside: all.map((one) => one.beside) };
}

test('phones among the terminals: a place each, in the shape of the phone, there after a restart', async () => {
  test.setTimeout(300_000);
  const work = tempDataDir();
  const project = expoProject(join(work, 'phones'), DESK_PORT);
  const three = ['iphone-18-pro', 'pixel-10', 'iphone-18-pro-max'];
  let app: ElectronApplication | undefined;
  const pagesOnGlass = async (running: ElectronApplication, page: Page, count: number) =>
    expect(async () => {
      const { drawn, glass } = await places(running, page);
      expect(glass).toHaveLength(count);
      expect(drawn).toEqual(glass);
    }).toPass({ timeout: 20_000 });
  try {
    let page: Page;
    ({ app, page } = await launchApp({ dataDir: join(work, 'data') }));
    const running = app;
    await running.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0]?.setBounds({ x: 0, y: 0, width: 1900, height: 1000 }),
    );
    await running.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = (async () => ({
        canceled: false,
        filePaths: [path],
      })) as typeof dialog.showOpenDialog;
    }, project);

    await test.step('one press starts the app in a terminal, with its phones beside it', async () => {
      await page.getByRole('tab', { name: 'Terminals' }).click();
      await page.locator('.desk-side').getByRole('button', { name: 'Add project' }).click();
      await page.locator('[data-action="expo"]').click();
      await pagesOnGlass(running, page, 2);
      await expect
        .poll(() => told(running))
        .toEqual(['402x874 iPhone light', '412x924 Android light']);
      const { models, beside } = await standing(page);
      expect(models).toEqual(three.slice(0, 2));
      // 10 px of air at each side, and nothing else.
      for (const empty of beside) expect(empty).toBeLessThanOrEqual(24);
      // The side panel there has no Device tab to show them a second time.
      await page.keyboard.press('Control+Alt+B');
      await expect(page.locator('.desk-panel').getByRole('tab', { name: 'Files' })).toBeVisible();
      await expect(page.locator('.dock-tab[data-kind="device"]')).toHaveCount(0);
      await page.keyboard.press('Control+Alt+B');
      await pagesOnGlass(running, page, 2);
    });

    const name = (model: string) =>
      page.locator('.desk-pane:not([data-away])').getByRole('button', { name: model, exact: true });
    await test.step('a third one, and no more', async () => {
      await name('Pixel 10').click();
      await page.getByRole('menuitem', { name: 'Add a phone' }).click();
      await expect.poll(async () => (await standing(page)).models).toEqual(three);
      await pagesOnGlass(running, page, 3);
      await name('Pixel 10').click();
      await expect(page.getByRole('menuitemradio', { name: 'iPhone Air' })).toBeVisible();
      await expect(page.getByRole('menuitem', { name: 'Add a phone' })).toHaveCount(0);
      await page.keyboard.press('Escape');
    });

    await test.step('one is moved to a page of its own, and back beside the others', async () => {
      const head = page.locator('.desk-pane:has([data-phone="iphone-18-pro-max"]) > .desk-head');
      await head.click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'Move to a new page' }).click();
      await expect.poll(async () => (await standing(page)).models).toEqual([three[2]]);
      await pagesOnGlass(running, page, 1);
      await page.keyboard.press('Control+Shift+PageUp');
      await expect.poll(async () => (await standing(page)).models).toEqual(three);
      await pagesOnGlass(running, page, 3);
    });

    await test.step('turned, its place turns with it', async () => {
      const pane = page.locator('.desk-pane:has([data-phone="pixel-10"])');
      await pane.locator('.desk-head').hover();
      await pane.locator('.desk-head').click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'Rotate' }).click();
      await expect
        .poll(() => told(running))
        .toEqual(['402x874 iPhone light', '440x956 iPhone light', '924x412 Android light']);
      await expect
        .poll(async () => {
          const box = await pane.boundingBox();
          return box !== null && box.width > box.height;
        })
        .toBe(true);
      await pagesOnGlass(running, page, 3);
    });

    await page.waitForTimeout(800);
    await app.close();
    app = undefined;
    await test.step('after a restart they stand where they stood, and wait for the app', async () => {
      ({ app, page } = await launchApp({ dataDir: join(work, 'data') }));
      const again = app;
      const phones = page.locator('.desk-pane[data-leaf^="phone:"]:not([data-away])');
      await expect(phones).toHaveCount(3);
      expect([...(await standing(page)).models].sort()).toEqual([...three].sort());
      await phones.first().getByRole('button', { name: 'Start', exact: true }).click();
      await pagesOnGlass(again, page, 3);
      await expect
        .poll(() => told(again))
        .toEqual(['402x874 iPhone light', '440x956 iPhone light', '924x412 Android light']);
    });
  } finally {
    await app?.close().catch(() => undefined);
    removeDir(work);
  }
});
