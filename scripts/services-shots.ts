/**
 * Screenshots of the app services for review, in the real built app with the
 * demo tool: the welcome screen's three steps (on a real first run), the
 * usage ring with its popover, the composer's warning line, the limit card
 * before and after "Continue at", the palette's mixed results, the
 * Notifications page of Settings and an update waiting, in both themes.
 *
 *   node scripts/services-shots.ts --out <folder> [--themes dark,light] [--language en|es] [--no-build]
 *
 * In another language the files take its code after the theme (`dark-es-welcome-1-tools`); the
 * names the script looks for are listed below in both languages. The dev page keeps its English
 * buttons: it is a page for the team.
 *
 * Desktop notifications are recorded, not shown; no sound is played; no
 * installed coding tool is started (the demo tool only).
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
    language: { type: 'string', default: 'en' },
    'no-build': { type: 'boolean', default: false },
  },
});
if (values.out === undefined) {
  process.stderr.write('Missing --out <folder>\n');
  process.exit(2);
}
const out = resolve(values.out);
if (values.language !== 'en' && values.language !== 'es') {
  process.stderr.write('--language is en or es\n');
  process.exit(2);
}
const LANGUAGE = values.language;
// What the script looks for by name, as the app writes it in each language.
const NAMES = {
  en: {
    welcome: 'Welcome to Complot',
    next: 'Continue',
    skip: 'Skip',
    settings: 'Settings',
    palette: 'Command palette',
  },
  es: {
    welcome: 'Primeros pasos en Complot',
    next: 'Continuar',
    skip: 'Saltar',
    settings: 'Configuración',
    palette: 'Paleta de comandos',
  },
} as const;
const welcomeWords = { title: NAMES[LANGUAGE].welcome, ...NAMES[LANGUAGE] };
const SETTINGS = NAMES[LANGUAGE].settings;
const PALETTE = NAMES[LANGUAGE].palette;
mkdirSync(out, { recursive: true });
if (!values['no-build']) buildApp();

async function size(app: ElectronApplication, width: number, height: number): Promise<void> {
  await app.evaluate(
    ({ BrowserWindow }, next) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (!win) return;
      win.unmaximize();
      win.setSize(next.width, next.height);
      win.center();
    },
    { width, height },
  );
}

async function shot(page: Page, name: string, selector?: string): Promise<void> {
  await page.waitForTimeout(300);
  const path = join(out, `${name}.png`);
  if (selector === undefined) await page.screenshot({ path });
  else await page.locator(selector).first().screenshot({ path });
  process.stdout.write(`${name}\n`);
}

async function run(mode: string): Promise<void> {
  const dataDir = tempDataDir();
  // The name of every file: the theme, then the language when it is not English.
  const theme = LANGUAGE === 'en' ? mode : `${mode}-${LANGUAGE}`;
  try {
    const { app, page } = await launchApp({
      dataDir,
      settings: {
        'appearance.theme': mode,
        'general.language': LANGUAGE,
        'onboarding.done': false,
      },
    });
    await size(app, 1180, 820);
    // ── The welcome screen, on a real first run ─────────────────────────────
    const welcome = page.getByRole('dialog', { name: welcomeWords.title });
    await welcome.waitFor({ timeout: 15_000 });
    await page.waitForSelector('.welcome-tool');
    await shot(page, `${theme}-welcome-1-tools`);
    await welcome.getByRole('button', { name: welcomeWords.next }).click();
    await shot(page, `${theme}-welcome-2-project`);
    await welcome.getByRole('button', { name: welcomeWords.next }).click();
    await shot(page, `${theme}-welcome-3-looks`);
    // The last step has nothing left to skip: its own button ends the welcome.
    await welcome.locator('button').last().click();
    await welcome.waitFor({ state: 'detached' });

    // ── Notifications settings ─────────────────────────────────────────────
    await page.evaluate(`window.location.hash = '#/settings/notifications'`);
    await page.getByRole('dialog', { name: SETTINGS }).waitFor();
    await shot(page, `${theme}-settings-notifications`);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);

    // ── The dev page: usage, warning, limit card, palette ───────────────────
    await page.evaluate(`window.location.hash = '#/dev/services'`);
    await page.waitForSelector('[data-services-page]');
    await shot(page, `${theme}-usage-rings`, '[data-shot="usage"]');
    await page.locator('[data-usage-rings] button').first().hover();
    await page.waitForSelector('.usage-popover:not([data-static-popover])');
    await page.waitForTimeout(250);
    await shot(page, `${theme}-usage-popover-hover`);
    await page.mouse.move(5, 5);
    await shot(page, `${theme}-usage-warning`, '[data-shot="warning"]');

    await page.getByRole('button', { name: 'Start a demo thread' }).click();
    await page.waitForSelector('[data-limit-thread] .th-notice-actions');
    await shot(page, `${theme}-limit-card-offers`, '[data-shot="limit"]');
    await page.locator('[data-limit-thread] .th-notice-actions button').first().click();
    await page.waitForSelector('.limits-continuing');
    await shot(page, `${theme}-limit-card-continuing`, '[data-shot="limit"]');
    await shot(page, `${theme}-limit-card-continuing-window`);

    await page.getByRole('button', { name: 'Open the palette' }).click();
    const palette = page.getByRole('dialog', { name: PALETTE });
    await palette.waitFor();
    await page.waitForTimeout(400);
    await shot(page, `${theme}-palette-recent`);
    await page.keyboard.type('se');
    await page.waitForTimeout(600);
    await shot(page, `${theme}-palette-mixed`);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);

    // ── An update ready: About's row and the dot on the gear ────────────────
    await page.getByRole('button', { name: 'Pretend an update is ready' }).click();
    await shot(page, `${theme}-update-gear-dot`);
    await page.evaluate(`window.location.hash = '#/settings/about'`);
    await page.getByRole('dialog', { name: SETTINGS }).waitFor();
    await shot(page, `${theme}-settings-about-update`);

    await app.close();
  } finally {
    removeDir(dataDir);
  }
}

for (const theme of values.themes.split(',')) await run(theme);
