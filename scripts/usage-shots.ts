/**
 * Pictures of plan usage for review, in the real built app over fixtures
 * (`#/dev/usage`): Settings › Accounts with a tool's two windows and one kept
 * for a model, a window near its limit, one at its limit, a figure that could
 * not be read again (with its age, and why on hover), the tools that report
 * nothing; the ring, its popover and the composer's warning. Dark and light,
 * English and Spanish, 1280×800 and 720×600. Writes an `index.txt` beside
 * them. Takes the heavy-work lock; prints the machine's load with the time.
 *
 *   node scripts/usage-shots.ts --out <folder> [--no-build]
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { cpus, freemem, loadavg, totalmem } from 'node:os';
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
  },
});
if (values.out === undefined) {
  process.stderr.write('Missing --out <folder>\n');
  process.exit(2);
}
const OUT = resolve(values.out);
const log = (text: string): void => void process.stdout.write(`${text}\n`);

const LOCK = 'D:/Complot/research/tmp/heavy.lock';
const LANE = 'usage-real';
const lockText = (): string => {
  try {
    return readFileSync(LOCK, 'utf8');
  } catch {
    return '';
  }
};
const held = lockText().startsWith(LANE);
if (!held && existsSync(LOCK) && Date.now() - statSync(LOCK).mtimeMs < 30 * 60_000) {
  log(`The heavy-work lock is taken: ${lockText().trim()}`);
  process.exit(3);
}
if (!held) {
  mkdirSync('D:/Complot/research/tmp', { recursive: true });
  writeFileSync(LOCK, `${LANE}, usage pictures, ${new Date().toISOString()}\n`);
  process.on('exit', () => {
    if (lockText().startsWith(LANE)) rmSync(LOCK, { force: true });
  });
}

/** The machine's load beside a time: free memory and, where the system keeps it, the run queue. */
function load(): string {
  const free = Math.round(freemem() / 2 ** 20);
  const total = Math.round(totalmem() / 2 ** 20);
  const queue = loadavg()[0] ?? 0;
  return `${cpus().length} cores, ${free} of ${total} MB free${queue > 0 ? `, load ${queue.toFixed(2)}` : ''}`;
}

mkdirSync(OUT, { recursive: true });
const started = Date.now();
if (!values['no-build']) buildApp();
log(`build ${Math.round((Date.now() - started) / 1000)} s (${load()})`);

const SIZES = [
  { width: 1280, height: 800 },
  { width: 720, height: 600 },
] as const;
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
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(OUT, `${name}.png`) });
  index.push(`${name}.png  ${what}`);
  log(name);
}

async function openAccounts(page: Page): Promise<void> {
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  await page.locator('[data-open="accounts"]').click();
  await page.getByRole('dialog').first().waitFor();
  await page.waitForTimeout(500);
}

async function scrollAccounts(page: Page, to: 'top' | 'stale' | 'grok' | 'nothing'): Promise<void> {
  await page.evaluate((where) => {
    // The scroll area's own view is what scrolls; its root only frames it.
    const body = document.querySelector('.settings-page-scroll .ui-scroll-view');
    if (!(body instanceof HTMLElement)) return;
    if (where === 'top') body.scrollTop = 0;
    else {
      const age = document.querySelector('.settings-page-scroll [data-usage-age]');
      const target =
        where === 'stale'
          ? age?.closest('.ui-settings-card')
          : [...document.querySelectorAll('.settings-page-scroll .ui-settings-card')].find((card) =>
              (where === 'grok' ? /Grok/ : /Antigravity/).test(card.textContent ?? ''),
            );
      if (target instanceof HTMLElement) {
        body.scrollTop += target.getBoundingClientRect().top - body.getBoundingClientRect().top - 8;
      }
    }
  }, to);
  await page.waitForTimeout(250);
}

for (const theme of ['dark', 'light']) {
  for (const language of ['en', 'es']) {
    const root = join(ROOT, '.tmp');
    mkdirSync(root, { recursive: true });
    const dataDir = mkdtempSync(join(root, 'usage-shots-'));
    const runStarted = Date.now();
    const { app, page } = await launchApp({
      dataDir,
      settings: { 'appearance.theme': theme, 'general.language': language },
    });
    try {
      for (const size of SIZES) {
        const tag = `${theme}-${language}-${size.width}`;
        await resize(app, size.width, size.height);
        await page.evaluate(`window.location.hash = '#/dev/usage'`);
        await page.waitForSelector('[data-usage-rings]');
        await page.waitForTimeout(400);

        await openAccounts(page);
        // The pointer stays where the button was, which in a narrow window is over the rail.
        await page.mouse.move(2, 2);
        await scrollAccounts(page, 'top');
        await shot(
          page,
          `accounts-${tag}`,
          'Settings › Accounts: Claude Code with its 5-hour window near its limit (91 %), Weekly and Weekly · Fable',
        );
        await scrollAccounts(page, 'stale');
        await shot(
          page,
          `accounts-stale-${tag}`,
          'Codex: a figure that could not be read again, with its age ("As of 2 h ago")',
        );
        await page.locator('.settings-page-scroll [data-usage-age]').first().hover();
        await page.waitForTimeout(700);
        await shot(
          page,
          `accounts-stale-why-${tag}`,
          'The same, with why on hover (the engine’s words)',
        );
        await page.mouse.move(2, 2);
        await scrollAccounts(page, 'grok');
        await shot(
          page,
          `accounts-limit-${tag}`,
          'Grok at its limit (Weekly credits, 100 %), then the tools that report nothing, each with its reason',
        );
        await scrollAccounts(page, 'nothing');
        await shot(
          page,
          `accounts-nothing-${tag}`,
          'The tools that report nothing: one line each, no bar, no zero',
        );
        await page.keyboard.press('Escape');
        await page.waitForTimeout(300);

        await shot(
          page,
          `indicator-${tag}`,
          'The rings (all tools, Claude Code, Codex, Grok), the popover drawn open, the composer’s warnings',
        );
        // The page's drawn copy steps aside, so the ring's own popover is seen alone.
        const staticCopy = page.locator('[data-shot="popover"]');
        await staticCopy.evaluate((node) => {
          (node as HTMLElement).style.visibility = 'hidden';
        });
        await page.locator('[data-usage-rings] button').first().hover();
        await page.locator('.usage-popover:not([data-static-popover])').waitFor();
        await page.waitForTimeout(500);
        await shot(
          page,
          `popover-${tag}`,
          'The ring’s own popover on hover: every window of every tool, ages under the old ones',
        );
        await page.mouse.move(2, 2);
        await staticCopy.evaluate((node) => {
          (node as HTMLElement).style.visibility = '';
        });
        await page.waitForTimeout(300);
      }
    } finally {
      await app.close();
      removeDir(dataDir);
    }
    log(`${theme} ${language}: ${Math.round((Date.now() - runStarted) / 1000)} s (${load()})`);
  }
}

writeFileSync(join(OUT, 'index.txt'), `${index.join('\n')}\n`);
log(
  `${index.length} pictures in ${OUT} (${Math.round((Date.now() - started) / 1000)} s, ${load()})`,
);
