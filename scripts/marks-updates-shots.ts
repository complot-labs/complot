/**
 * Pictures of the tool marks in their makers' colors and of the coding tools' updates, in the
 * real built app, for review:
 *
 * - every place a mark is drawn over fixtures (the marks' specimen, the composer's model
 *   control and its picker with the tools' rail, Accounts and Models in Settings);
 * - Accounts over fixtures with an update the app can run, one installed another way, one that
 *   failed and one up to date, and the one notice that counts them;
 * - the real flow against a stand-in tool and a loopback feed: the notice, the card with the
 *   update, the update running in its terminal, updated, failed, and the switch.
 *
 * Dark and light, English and Spanish, 1280 × 800 and 720 × 600. Writes `index.txt` beside the
 * pictures. Nothing real is read or updated: the stand-in is a script in a temporary folder.
 *
 *   node scripts/marks-updates-shots.ts --out <folder> [--no-build]
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Locator, Page } from '@playwright/test';
import { buildApp, launchApp, removeDir, tempDataDir } from './lib/app.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    out: { type: 'string' },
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

async function go(page: Page, hash: string): Promise<void> {
  await page.evaluate(`window.location.hash = ${JSON.stringify(hash)}`);
  await page.waitForTimeout(450);
}

async function shot(page: Page, name: string, what: string, clip?: Locator): Promise<void> {
  await page.mouse.move(2, 2);
  await page.waitForTimeout(300);
  const file = `${name}.png`;
  if (clip === undefined) await page.screenshot({ path: join(out, file) });
  else await clip.screenshot({ path: join(out, file) });
  index.push(`${file}  ${what}`);
  process.stdout.write(`${file}\n`);
}

async function closeAll(page: Page): Promise<void> {
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
  }
}

const settingsDialog = (page: Page): Locator =>
  page.getByRole('dialog', { name: /Settings|Configuración/ });

// ── Over fixtures: every place a mark is drawn, Accounts with every update state ──────────

async function fixtures(theme: string, language: string, width: number, height: number) {
  const tag = `${theme}-${language}-${width}`;
  const dataDir = tempDataDir();
  const { app, page } = await launchApp({
    dataDir,
    settings: { 'appearance.theme': theme, 'general.language': language },
  });
  try {
    await resize(app, width, height);

    if (language === 'en' && width === 1280) {
      await go(page, '#/dev/gallery/icons');
      const marks = page.locator('section', { hasText: 'Provider marks' }).first();
      await marks.scrollIntoViewIfNeeded();
      await shot(
        page,
        `marks-specimen-${tag}`,
        `the seven marks at 14, 20 and 32 px (${theme})`,
        marks,
      );
    }

    await go(page, '#/dev/composer');
    const claude = page.locator('[data-specimen="tool-claude"]');
    await claude.waitFor();
    await claude.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    await shot(
      page,
      `composer-model-control-${tag}`,
      `composer: the model control carries the tool's mark (${tag})`,
    );
    // The specimen whose picker can switch tools: its rail holds every tool's mark.
    const strip = page.locator('[data-specimen="strip"]');
    await strip.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    await strip.locator('[data-control="model"]').click();
    await page.waitForTimeout(300);
    await shot(
      page,
      `composer-picker-rail-${tag}`,
      `the model picker open: the tools' rail of marks (${tag})`,
    );
    await closeAll(page);

    await go(page, '#/dev/settings');
    await page.locator('[data-open="accounts"]').waitFor();
    await page.waitForTimeout(600);
    await shot(
      page,
      `notice-fixtures-${tag}`,
      `the one notice counting three tools with updates (${tag})`,
    );
    await page.locator('[data-open="accounts"]').click();
    await settingsDialog(page).waitFor();
    await page.waitForTimeout(500);
    await shot(
      page,
      `accounts-fixtures-${tag}`,
      `Accounts over fixtures: Claude Code with Update, Codex installed another way, OpenCode up to date, Grok's update failed (${tag})`,
    );
    const section = settingsDialog(page).locator('[id="settings-row-accounts-check-tools"]');
    await section.scrollIntoViewIfNeeded();
    await shot(
      page,
      `accounts-setting-${tag}`,
      `the switch and the last check, under the tools (${tag})`,
    );
    if (width === 1280) {
      await closeAll(page);
      await page.locator('[data-open="models"]').click();
      await settingsDialog(page).waitFor();
      await page.waitForTimeout(500);
      // The tools' places, each with its mark, are at the end of the page.
      await settingsDialog(page)
        .locator('.settings-page-scroll .ui-scroll-view')
        .evaluate((element) => {
          element.scrollTop = element.scrollHeight;
        });
      await page.waitForTimeout(300);
      await shot(
        page,
        `models-${tag}`,
        `Settings › Models: where the tools are, each with its mark (${tag})`,
      );
    }
  } finally {
    await app.close();
    removeDir(dataDir);
  }
}

// ── The real flow against a stand-in ─────────────────────────────────────────────────────

const LATEST = '2.4.5';
const STAND_IN = [
  '@echo off',
  'if /i "%~1"=="--version" goto version',
  'if /i "%~1"=="update" goto update',
  'exit /b 1',
  // A label, not a block: `exit /b` inside parentheses loses its code under `cmd /c`.
  ':version',
  'type "%~dp0version.txt"',
  'exit /b 0',
  ':update',
  'echo stand-in: looking for a newer version',
  'ping -n 5 127.0.0.1 >nul',
  'if exist "%~dp0fail.txt" goto fail',
  `>"%~dp0version.txt" echo ${LATEST}`,
  `echo stand-in: updated to ${LATEST}`,
  'exit /b 0',
  ':fail',
  'echo stand-in: the download failed',
  'exit /b 3',
  '',
].join('\r\n');

async function standIn(theme: string, language: string, width: number, height: number) {
  const tag = `${theme}-${language}-${width}`;
  const es = language === 'es';
  const folder = mkdtempSync(join(tmpdir(), 'complot-stand-in-'));
  const tool = join(folder, 'stand-in.cmd');
  writeFileSync(tool, STAND_IN);
  writeFileSync(join(folder, 'version.txt'), '2.3.2\r\n');
  const server = createServer((request, response) => {
    if (request.url === '/latest') response.writeHead(200).end(`${LATEST}\n`);
    else response.writeHead(404).end();
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const feed = `http://127.0.0.1:${(server.address() as AddressInfo).port}/latest`;
  const dataDir = tempDataDir();
  const { app, page } = await launchApp({
    dataDir,
    settings: { 'appearance.theme': theme, 'general.language': language },
    env: {
      COMPLOT_TEST_TOOL_UPDATES: JSON.stringify({ providerId: 'demo', tool, feed, delayMs: 1500 }),
    },
  });
  try {
    await resize(app, width, height);
    const notice = page.locator('.ui-toast');
    await notice.first().waitFor({ timeout: 20_000 });
    await shot(page, `notice-${tag}`, `the notice after the first check, over the window (${tag})`);
    await notice.getByRole('button', { name: es ? 'Ver' : 'Show' }).click();
    const dialog = settingsDialog(page);
    await dialog.waitFor();
    await page.waitForTimeout(500);
    const card = dialog.locator('.ui-settings-card', {
      has: page.locator('[id="settings-row-accounts-demo"]'),
    });
    await shot(
      page,
      `real-update-${tag}`,
      `Accounts: the stand-in's card says 2.3.2 → 2.4.5 with Update (${tag})`,
    );

    const update = es ? 'Actualizar' : 'Update';
    await card.getByRole('button', { name: update, exact: true }).click();
    // The terminal draws on a canvas: wait for its first line by time, the stand-in takes 4 s.
    await card.locator('.tu-terminal .xterm').waitFor({ timeout: 20_000 });
    await page.waitForTimeout(2000);
    await card.scrollIntoViewIfNeeded();
    await shot(
      page,
      `real-updating-${tag}`,
      `the update running in its terminal, in the card (${tag})`,
    );
    await card
      .getByRole('status')
      .filter({ hasText: es ? 'Se actualizó' : 'Updated to' })
      .waitFor({ timeout: 30_000 });
    await shot(
      page,
      `real-updated-${tag}`,
      `updated: the card reads the new version, the output stays until closed (${tag})`,
    );
    await card.getByRole('button', { name: es ? 'Cerrar' : 'Close' }).click();
    await page.waitForTimeout(300);
    await shot(page, `real-none-${tag}`, `up to date: the version alone, no action (${tag})`);

    writeFileSync(join(folder, 'version.txt'), '2.3.2\r\n');
    writeFileSync(join(folder, 'fail.txt'), 'fail');
    await dialog
      .locator('[id="settings-row-accounts-last-check"]')
      .getByRole('button', { name: es ? 'Buscar ahora' : 'Check now' })
      .click();
    await card.getByRole('button', { name: update, exact: true }).waitFor({ timeout: 20_000 });
    await card.getByRole('button', { name: update, exact: true }).click();
    await card
      .getByRole('status')
      .filter({ hasText: es ? 'falló' : 'failed' })
      .waitFor({ timeout: 30_000 });
    await card.scrollIntoViewIfNeeded();
    await shot(
      page,
      `real-failed-${tag}`,
      `failed: the exit code, Try again and Close, the output above (${tag})`,
    );
    await card.getByRole('button', { name: es ? 'Cerrar' : 'Close' }).click();

    const toggle = dialog.locator('[id="settings-row-accounts-check-tools"]').getByRole('switch');
    await toggle.scrollIntoViewIfNeeded();
    await shot(page, `real-setting-on-${tag}`, `the switch on, with the last check (${tag})`);
    await toggle.click();
    await page.waitForTimeout(400);
    await shot(
      page,
      `real-setting-off-${tag}`,
      `the switch off: no last check, the card says nothing about updates (${tag})`,
    );
  } finally {
    await app.close();
    removeDir(dataDir);
    await new Promise<void>((done) => server.close(() => done()));
    rmSync(folder, { recursive: true, force: true });
  }
}

await fixtures('dark', 'en', 1280, 800);
await fixtures('light', 'en', 1280, 800);
await fixtures('light', 'es', 1280, 800);
await fixtures('dark', 'es', 720, 600);
await standIn('dark', 'en', 1280, 800);
await standIn('light', 'es', 720, 600);

writeFileSync(join(out, 'index.txt'), `${index.join('\n')}\n`);
process.stdout.write(`${index.length} pictures, index.txt\n`);
