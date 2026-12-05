/**
 * Drives the side panel of the Code section in the real built app, over a
 * throwaway project in `.tmp/`, and saves a screenshot of every tab in both
 * themes, narrow (the panel at 340 px) and wide.
 *
 *   node scripts/dock-shots.ts --out <folder> [--themes dark,light] [--no-build]
 *
 * Local pages only (the project's own script serves one on 127.0.0.1); no
 * installed coding tool starts; every shell it opens is closed through the
 * terminal domain before the app quits.
 */
import { mkdirSync, mkdtempSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Page } from '@playwright/test';
import { buildApp, launchApp, ROOT, removeDir } from './lib/app.ts';
import { makeDockProject } from './lib/dock-project.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    out: { type: 'string' },
    themes: { type: 'string', default: 'dark,light' },
    only: { type: 'string', default: '' },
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
mkdirSync(join(ROOT, '.tmp'), { recursive: true });
const only = values.only === '' ? null : new Set(values.only.split(','));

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

/** Narrow: the card is 706 px, so the docked panel is at its 340 px minimum. Wide: 44 % of a 1434 px card. */
const SIZES = { narrow: { width: 1100, height: 760 }, wide: { width: 1440, height: 900 } } as const;

async function shot(page: Page, name: string): Promise<void> {
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(out, `${name}.png`) });
  process.stdout.write(`${name}\n`);
}

const tab = (page: Page, kind: string) => page.locator(`.dock-tab[data-kind="${kind}"]`).first();

type Step = (
  app: ElectronApplication,
  page: Page,
  name: (state: string) => string,
) => Promise<void>;

const steps: Record<string, Step> = {
  strip: async (_app, page, name) => {
    await shot(page, name('strip'));
    await page.getByRole('button', { name: 'Add a tab' }).click();
    await shot(page, name('strip-add-menu'));
    await page.keyboard.press('Escape');
  },
};

for (const theme of values.themes.split(',')) {
  const work = mkdtempSync(join(ROOT, '.tmp', 'dock-shots-'));
  const project = makeDockProject(join(work, 'project'), join(work, 'home'));
  const { app, page } = await launchApp({
    dataDir: join(work, 'data'),
    settings: { 'appearance.theme': theme, 'workspace.panelOpen': true },
    env: { GIT_CONFIG_GLOBAL: join(work, 'home', 'gitconfig') },
  });
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(String(error)));
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(message.text());
  });
  try {
    for (const [size, box] of Object.entries(SIZES)) {
      await resize(app, box.width, box.height);
      await page.evaluate("window.location.hash = '#/dev/dock'");
      await page.getByLabel('Folder').fill(project);
      await page.getByRole('button', { name: 'Use', exact: true }).click();
      await tab(page, 'files').waitFor();
      for (const [id, step] of Object.entries(steps)) {
        if (only !== null && !only.has(id)) continue;
        await step(app, page, (state) => `${state}-${theme}-${size}`);
      }
    }
  } catch (error) {
    await page.screenshot({ path: join(out, 'failure.png') }).catch(() => undefined);
    throw error;
  } finally {
    if (problems.length > 0) process.stderr.write(`page problems:\n${problems.join('\n')}\n`);
    await app.close().catch(() => undefined);
    removeDir(work);
  }
}
process.stdout.write(`${out}\n`);
