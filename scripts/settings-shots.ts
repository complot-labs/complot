/**
 * Screenshots of the Settings dialog for review, in the real built app: every
 * page, the search, the shortcut recorder holding a conflict, the narrow rail,
 * both themes, and Spanish. Pages that need data no fresh install has
 * (accounts in every state, projects) are taken from `#/dev/settings`, where
 * the same dialog stands over fixtures.
 *
 *   node scripts/settings-shots.ts --out <folder> [--themes dark,light] [--no-build]
 *
 * The global Git config is a throwaway file (GIT_CONFIG_GLOBAL): the person's
 * own is never read or written.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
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

async function resize(app: ElectronApplication, width: number, height: number): Promise<void> {
  await app.evaluate(
    ({ BrowserWindow }, size) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (!win) return;
      win.unmaximize();
      win.setMinimumSize(320, 400);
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

async function shot(page: Page, name: string): Promise<void> {
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(out, `${name}.png`) });
  process.stdout.write(`${name}\n`);
}

/** Pages a fresh install shows by itself, and the ones that need fixtures. */
const REAL = [
  'general',
  'appearance',
  'shortcuts',
  'git',
  'browser',
  'privacy',
  'advanced',
  'about',
];
const FIXTURES = ['accounts', 'models', 'code'];

async function run(
  theme: string,
  language: string,
  tasks: (app: ElectronApplication, page: Page) => Promise<void>,
) {
  const dataDir = tempDataDir();
  const gitConfig = join(dataDir, 'gitconfig');
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(gitConfig, '[user]\n\tname = Ada Example\n\temail = ada@example.com\n');
  const { app, page } = await launchApp({
    dataDir,
    settings: { 'appearance.theme': theme, 'general.language': language },
    env: { GIT_CONFIG_GLOBAL: gitConfig, GIT_CONFIG_NOSYSTEM: '1' },
  });
  try {
    await resize(app, 1280, 860);
    await tasks(app, page);
  } finally {
    await app.close();
    removeDir(dataDir);
  }
}

async function openFixture(page: Page, id: string): Promise<void> {
  await page.keyboard.press('Escape');
  await page.waitForTimeout(250);
  await page.locator(`[data-open="${id}"]`).click();
  await page.waitForTimeout(500);
}

for (const theme of values.themes.split(',')) {
  await run(theme, 'en', async (app, page) => {
    for (const id of REAL) {
      await go(page, `#/settings/${id}`);
      await shot(page, `${id}-${theme}`);
    }
    // Appearance is long: its lower half too.
    await go(page, '#/settings/appearance/backdrop');
    await shot(page, `appearance-backdrop-${theme}`);

    // Search: results replace the navigation; the first one is preselected.
    await go(page, '#/settings/general');
    await page.locator('.settings-nav-search input').fill('color');
    await shot(page, `search-${theme}`);
    await page.locator('.settings-nav-search input').fill('ctrl b');
    await shot(page, `search-keys-${theme}`);
    await page.locator('.settings-nav-search input').fill('');

    // The recorder: listening, then holding keys another shortcut already has.
    await go(page, '#/settings/shortcuts');
    const recorder = page.locator('.settings-recorder').first();
    await recorder.click();
    await shot(page, `shortcut-recording-${theme}`);
    await page.keyboard.press('Control+K');
    await shot(page, `shortcut-conflict-${theme}`);
    await page.keyboard.press('Escape');

    // Narrow: the navigation is a rail of glyphs.
    await resize(app, 800, 720);
    await go(page, '#/settings/appearance');
    await shot(page, `rail-${theme}`);
    await page.keyboard.press('Control+f');
    await page.keyboard.type('font');
    await shot(page, `rail-search-${theme}`);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await resize(app, 1280, 860);

    // The command palette finds settings in the same index.
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);
    await page.keyboard.press('Control+k');
    await page.locator('.ui-palette input').fill('font');
    await page.waitForSelector('.ui-palette-item');
    await shot(page, `palette-${theme}`);
    await page.keyboard.press('Escape');

    await go(page, '#/dev/settings');
    await page.waitForSelector('[data-open="accounts"]');
    for (const id of FIXTURES) {
      await openFixture(page, id);
      await shot(page, `${id}-${theme}`);
    }
    await openFixture(page, 'git');
    await shot(page, `git-identity-${theme}`);
  });
}

// Spanish, three pages.
await run('dark', 'es', async (_app, page) => {
  for (const id of ['general', 'appearance', 'git']) {
    await go(page, `#/settings/${id}`);
    await shot(page, `${id}-es`);
  }
  await go(page, '#/settings/general');
  await page.locator('.settings-nav-search input').fill('tema');
  await shot(page, 'search-es');
});
