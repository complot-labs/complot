import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type ElectronApplication, expect, type Locator, type Page, test } from '@playwright/test';
import { launchApp, removeDir, tempDataDir } from '../../scripts/lib/app.ts';

/**
 * The coding tools' update check in the real built app, against a stand-in: a script in a
 * temporary folder that prints its version for `--version` and changes it for `update`, and a
 * feed served here, on loopback, that names a newer one. No real tool is read or updated and
 * nothing leaves this computer. The stand-in takes the place of the scripted demo tool.
 */

test.describe.configure({ mode: 'serial' });

const INSTALLED = '2.3.2';
const LATEST = '2.4.5';

/** Prints its version; `update` waits a moment, then writes the newer one (or fails). */
const STAND_IN = [
  '@echo off',
  '>>"%~dp0calls.txt" echo %*',
  'if /i "%~1"=="--version" goto version',
  'if /i "%~1"=="update" goto update',
  'exit /b 1',
  // A label, not a block: `exit /b` inside parentheses loses its code under `cmd /c`.
  ':version',
  'type "%~dp0version.txt"',
  'exit /b 0',
  ':update',
  'echo stand-in: looking for a newer version',
  'ping -n 3 127.0.0.1 >nul',
  'if exist "%~dp0fail.txt" goto fail',
  `>"%~dp0version.txt" echo ${LATEST}`,
  `echo stand-in: updated to ${LATEST}`,
  'exit /b 0',
  ':fail',
  'echo stand-in: the download failed',
  'exit /b 3',
  '',
].join('\r\n');

let server: Server;
let feed: string;
const requests: string[] = [];
let folder: string;
let tool: string;
let dataDir: string;
let app: ElectronApplication;
let page: Page;

test.beforeAll(async () => {
  server = createServer((request, response) => {
    requests.push(request.url ?? '');
    if (request.url === '/latest') {
      response.writeHead(200, { 'content-type': 'text/plain' });
      response.end(`${LATEST}\n`);
      return;
    }
    response.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  feed = `http://127.0.0.1:${(server.address() as AddressInfo).port}/latest`;
  folder = mkdtempSync(join(tmpdir(), 'complot-stand-in-'));
  tool = join(folder, 'stand-in.cmd');
  writeFileSync(tool, STAND_IN);
  writeFileSync(join(folder, 'version.txt'), `${INSTALLED}\r\n`);
  dataDir = tempDataDir();
  ({ app, page } = await launchApp({
    dataDir,
    settings: { 'appearance.theme': 'dark' },
    env: {
      COMPLOT_TEST_TOOL_UPDATES: JSON.stringify({ providerId: 'demo', tool, feed, delayMs: 500 }),
    },
  }));
});

test.afterAll(async () => {
  await app?.close();
  removeDir(dataDir);
  await new Promise<void>((resolve) => server.close(() => resolve()));
  rmSync(folder, { recursive: true, force: true });
});

const dialog = (): Locator => page.getByRole('dialog', { name: 'Settings' });
const card = (): Locator =>
  dialog().locator('.ui-settings-card', { has: page.locator('[id="settings-row-accounts-demo"]') });
const toasts = (): Locator => page.locator('.ui-toast');
/** How the stand-in was called, in order. */
const calls = (): string[] =>
  readFileSync(join(folder, 'calls.txt'), 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '');

test('a newer version is found once the window is up, and one notice counts it', async () => {
  const notice = toasts().filter({ hasText: '1 tool has an update' });
  await expect(notice).toHaveCount(1, { timeout: 20_000 });
  expect(requests).toEqual(['/latest']);
  // Its version was read with `--version`, as a driver reads a tool's: nothing else ran.
  expect(calls()).toEqual(['--version']);
  await notice.getByRole('button', { name: 'Show' }).click();
  await expect(dialog()).toBeVisible();
  await expect(page.locator('#settings-page-title')).toHaveText('Accounts');
  await expect(card().locator('[data-update]')).toHaveText(`${INSTALLED} → ${LATEST}`);
  await expect(card().getByRole('button', { name: 'Update', exact: true })).toBeVisible();
});

test('Update runs the tool’s own command in a terminal in its card, then the card settles', async () => {
  await card().getByRole('button', { name: 'Update', exact: true }).click();
  const block = card().getByRole('region', { name: 'Update of Demo' });
  await expect(block.getByRole('status')).toHaveText('Updating…');
  await expect(block.locator('.tu-terminal .xterm')).toBeVisible();
  // Said once: the row's version is the new one, the line under it only says it went well.
  await expect(block.getByRole('status')).toHaveText('Updated', { timeout: 30_000 });
  // The terminal draws on a canvas: what ran is read from the stand-in's own record.
  expect(calls()).toEqual(['--version', 'update', '--version']);
  expect(readFileSync(join(folder, 'version.txt'), 'utf8').trim()).toBe(LATEST);
  await expect(card().locator('.ui-settings-detail')).toHaveText(LATEST);
  await expect(card().getByRole('button', { name: 'Update', exact: true })).toHaveCount(0);
  await block.getByRole('button', { name: 'Close' }).click();
  await expect(block).toHaveCount(0);
});

test('the same version is never announced twice; a failed update says so', async () => {
  // Back to the older version: the check finds the same newer one, already told.
  writeFileSync(join(folder, 'version.txt'), `${INSTALLED}\r\n`);
  writeFileSync(join(folder, 'fail.txt'), 'fail');
  const lastCheck = dialog().locator('[id="settings-row-accounts-last-check"]');
  await lastCheck.getByRole('button', { name: 'Search now' }).click();
  await expect(card().locator('[data-update]')).toHaveText(`${INSTALLED} → ${LATEST}`);
  await page.waitForTimeout(500);
  await expect(toasts().filter({ hasText: 'has an update' })).toHaveCount(0);

  await card().getByRole('button', { name: 'Update', exact: true }).click();
  const block = card().getByRole('region', { name: 'Update of Demo' });
  // Words first: what failed, once; Try again beside it is the card's one retry. The exit
  // code is the detail, on hover.
  const status = block.getByRole('status');
  await expect(status).toHaveText('The update failed', { timeout: 30_000 });
  expect(calls().slice(3)).toEqual(['--version', 'update', '--version']);
  await expect(block.getByRole('button', { name: 'Try again' })).toBeVisible();
  await expect(card().getByRole('button', { name: 'Check again' })).toHaveCount(0);
  await status.hover();
  await expect(page.locator('.ui-tip')).toHaveText('Exit code 3');
  // The tool's own line, to run by hand.
  await expect(block.locator('.tu-command')).toHaveText(/^& '.+' update$/);
  await expect(block.getByRole('button', { name: 'Copy the command' })).toBeVisible();
  await block.getByRole('button', { name: 'Close' }).click();
  await expect(card().locator('[data-update]')).toHaveText(`${INSTALLED} → ${LATEST}`);
});

test('with the switch off nothing is read and the card says nothing about updates', async () => {
  const asked = requests.length;
  const toggle = dialog().locator('[id="settings-row-accounts-check-tools"]').getByRole('switch');
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  // The version its driver read: the stand-in stood in for the update check only.
  await expect(card().locator('.ui-settings-detail')).toHaveText('1.0.0');
  await expect(card().getByRole('button', { name: 'Update', exact: true })).toHaveCount(0);
  await expect(dialog().locator('[id="settings-row-accounts-last-check"]')).toHaveCount(0);
  await page.waitForTimeout(1500);
  expect(requests.length).toBe(asked);
});
