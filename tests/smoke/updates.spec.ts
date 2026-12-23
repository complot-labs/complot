import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { type ElectronApplication, expect, type Locator, type Page, test } from '@playwright/test';
import { launchApp, removeDir, tempDataDir } from '../../scripts/lib/app.ts';

/**
 * The updater in the real built app against a feed served here, on
 * loopback: nothing is downloaded from anywhere else, and the install is a
 * dry run (`COMPLOT_TEST_UPDATE_DRY=1`) that records the installer it would
 * start instead of starting it. The "installer" is random bytes.
 */

test.describe.configure({ mode: 'serial' });

const VERSION = '99.0.0';
const FILE = `Complot-Setup-${VERSION}.exe`;
const payload = randomBytes(256 * 1024);
const sha512 = createHash('sha512').update(payload).digest('base64');

let server: Server;
let feed: string;
/** Serves other bytes than the feed promises. */
let tamper = false;
const requests: string[] = [];

test.beforeAll(async () => {
  server = createServer((request, response) => {
    requests.push(request.url ?? '');
    if (request.url === '/latest.yml') {
      response.writeHead(200, { 'content-type': 'text/yaml' });
      response.end(
        [
          `version: ${VERSION}`,
          'files:',
          `  - url: ${FILE}`,
          `    sha512: ${sha512}`,
          `    size: ${payload.length}`,
          `path: ${FILE}`,
          `sha512: ${sha512}`,
          "releaseDate: '2026-12-05T00:00:00.000Z'",
          '',
        ].join('\n'),
      );
      return;
    }
    if (request.url === `/${FILE}`) {
      const body = tamper ? randomBytes(payload.length) : payload;
      response.writeHead(200, { 'content-length': String(body.length) });
      response.end(body);
      return;
    }
    response.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  feed = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});

test.afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

async function withApp(
  env: Record<string, string>,
  run: (app: ElectronApplication, page: Page, dataDir: string) => Promise<void>,
): Promise<void> {
  const dataDir = tempDataDir();
  if (env.COMPLOT_TEST_UPDATE_FEED !== undefined) {
    // This feed has answered before: the updates row is there from the start.
    const kept = { feed: env.COMPLOT_TEST_UPDATE_FEED, checkedAt: null };
    writeFileSync(join(dataDir, 'update-feed.json'), JSON.stringify(kept));
  }
  const { app, page } = await launchApp({ dataDir, settings: { 'appearance.theme': 'dark' }, env });
  try {
    await run(app, page, dataDir);
  } finally {
    await app.close();
    removeDir(dataDir);
  }
}

const updatesRow = (page: Page): Locator => page.locator('[id="settings-row-about-updates"]');

async function about(page: Page): Promise<void> {
  await page.evaluate(`window.location.hash = '#/settings/about'`);
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
}

test('without a feed there is no updates row and nothing in the title bar', async () => {
  await withApp({}, async (_app, page) => {
    await about(page);
    await expect(page.locator('[id="settings-row-about-welcome"]')).toBeVisible();
    await expect(updatesRow(page)).toHaveCount(0);
    await expect(page.locator('.upd-title')).toHaveCount(0);
    await expect(page.locator('html')).toHaveAttribute('data-update', 'none');
  });
});

test('a feed with nothing at its address leaves no trace on screen', async () => {
  const nothing = `${feed}nothing-here/`;
  const dataDir = tempDataDir();
  const { app, page } = await launchApp({
    dataDir,
    env: { COMPLOT_TEST_UPDATE_FEED: nothing, COMPLOT_TEST_UPDATE_DRY: '1' },
  });
  try {
    await about(page);
    await expect(page.locator('[id="settings-row-about-welcome"]')).toBeVisible();
    // The first look comes half a minute after the start.
    await expect
      .poll(() => requests.includes('/nothing-here/latest.yml'), { timeout: 60_000 })
      .toBe(true);
    await expect(updatesRow(page)).toHaveCount(0);
    await expect(page.locator('html')).toHaveAttribute('data-update', 'none');
    expect(existsSync(join(dataDir, 'updates'))).toBe(false);
  } finally {
    await app.close();
    removeDir(dataDir);
    requests.length = 0;
  }
});

test('a newer release is downloaded, verified, and installed only when asked (dry run)', async () => {
  await withApp(
    { COMPLOT_TEST_UPDATE_FEED: feed, COMPLOT_TEST_UPDATE_DRY: '1' },
    async (app, page, dataDir) => {
      await about(page);
      const row = updatesRow(page);
      await expect(row).toBeVisible();
      await row.getByRole('button', { name: 'Check now' }).click();
      await expect(row).toContainText(`Version ${VERSION} is ready`);
      await expect(page.locator('html[data-update="ready"]')).toHaveCount(1);
      // In the title bar, for whoever is not in Settings: behind a dialog nothing of it is there.
      const update = page.getByRole('button', { name: 'Update', exact: true });
      await expect(update).toHaveCount(0);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog', { name: 'Settings' })).toHaveCount(0);
      await expect(update).toBeVisible();
      await about(page);

      const kept = join(dataDir, 'updates', FILE);
      expect(existsSync(kept)).toBe(true);
      expect(createHash('sha512').update(readFileSync(kept)).digest('base64')).toBe(sha512);
      expect(readdirSync(join(dataDir, 'updates'))).toEqual([FILE]);

      await row.getByRole('button', { name: 'Restart to update' }).click();
      await expect
        .poll(() =>
          app.evaluate(
            () =>
              (globalThis as { __complotUpdate?: { installs: string[] } }).__complotUpdate
                ?.installs ?? [],
          ),
        )
        .toEqual([kept]);
      // Still running: the dry run starts nothing and does not quit.
      expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(
        1,
      );
    },
  );
});

test('a download that does not match the feed is thrown away', async () => {
  tamper = true;
  await withApp(
    { COMPLOT_TEST_UPDATE_FEED: feed, COMPLOT_TEST_UPDATE_DRY: '1' },
    async (_app, page, dataDir) => {
      await about(page);
      const row = updatesRow(page);
      await row.getByRole('button', { name: 'Check now' }).click();
      await expect(row).toContainText('Could not update');
      await expect(row.getByRole('button', { name: 'Restart to update' })).toHaveCount(0);
      expect(readdirSync(join(dataDir, 'updates'))).toEqual([]);
    },
  );
  tamper = false;
  expect(requests.every((url) => url === '/latest.yml' || url === `/${FILE}`)).toBe(true);
});
