/**
 * Pictures of which tools are on the usage surfaces, in the real built app:
 * over fixtures (`#/dev/usage/switch`, `#/dev/usage`), the popover's row with
 * only the tools that have something to show, Grok's new week at 0 % and
 * Antigravity's windows per model group, and Settings › Accounts with a tool's
 * reason and the sentence it refused with; with stand-in tools
 * (`stand-ins.ts`), a conversation of a tool with no figure, refused on its
 * limit, with no ring. Dark in English at 1280×800, light in Spanish at
 * 720×600. Writes an `index.txt` beside them. Takes no slot itself: it runs
 * only inside one this lane holds.
 *
 *   node scripts/usage-all-shots.ts --out <folder> [--no-build]
 */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { freemem, totalmem } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Page } from '@playwright/test';
import { buildApp, launchApp, ROOT, removeDir } from './lib/app.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: { out: { type: 'string' }, 'no-build': { type: 'boolean', default: false } },
});
if (values.out === undefined) {
  process.stderr.write('Missing --out <folder>\n');
  process.exit(2);
}
const OUT = resolve(values.out);
const log = (text: string): void => void process.stdout.write(`${text}\n`);

const SLOTS = ['D:/Complot/research/tmp/heavy.lock', 'D:/Complot/research/tmp/heavy-b.lock'];
const LANE = 'usage-all';
const slotText = (file: string): string => {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
};
if (!SLOTS.some((file) => slotText(file).startsWith(LANE))) {
  log('Run inside a heavy-work slot this lane holds (heavy.lock or heavy-b.lock).');
  process.exit(3);
}
const free = (): string =>
  `${Math.round(freemem() / 2 ** 20)} of ${Math.round(totalmem() / 2 ** 20)} MB free`;

mkdirSync(OUT, { recursive: true });
const started = Date.now();
if (!values['no-build']) buildApp();
log(`build ${Math.round((Date.now() - started) / 1000)} s (${free()})`);

const PASSES = [
  { theme: 'dark', language: 'en', width: 1280, height: 800 },
  { theme: 'light', language: 'es', width: 720, height: 600 },
] as const;
type Pass = (typeof PASSES)[number];
const WORDS = {
  en: { search: 'no project', option: 'New thread, no project' },
  es: { search: 'sin proyecto', option: 'Nuevo hilo sin proyecto' },
} as const;
const STAND_INS = {
  codex: { name: 'Codex', used: 70 },
  opencode: { name: 'OpenCode', usage: false, refuses: 'Free usage limit reached.' },
};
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
  await page.waitForTimeout(350);
  await page.screenshot({ path: join(OUT, `${name}.png`) });
  index.push(`${name}.png  ${what}`);
  log(name);
}

/** Scrolls Settings › Accounts to one tool's card. */
async function toCard(page: Page, id: string): Promise<void> {
  await page.evaluate((tool) => {
    const body = document.querySelector('.settings-page-scroll .ui-scroll-view');
    const card = document
      .getElementById(`settings-row-accounts-${tool}`)
      ?.closest('.ui-settings-card');
    if (!(body instanceof HTMLElement) || !(card instanceof HTMLElement)) return;
    body.scrollTop += card.getBoundingClientRect().top - body.getBoundingClientRect().top - 8;
  }, id);
  await page.waitForTimeout(250);
}

async function fixtures(pass: Pass): Promise<void> {
  const tag = `${pass.theme}-${pass.language}-${pass.width}`;
  const root = join(ROOT, '.tmp');
  mkdirSync(root, { recursive: true });
  const dataDir = mkdtempSync(join(root, 'usage-all-shots-'));
  const { app, page } = await launchApp({
    dataDir,
    settings: { 'appearance.theme': pass.theme, 'general.language': pass.language },
  });
  try {
    await resize(app, pass.width, pass.height);
    await page.evaluate(`window.location.hash = '#/dev/usage/switch'`);
    await page.waitForSelector('[data-usage-rings] .usage-indicator');
    await page.waitForTimeout(400);
    const rings = await page.locator('[data-usage-rings] .usage-indicator').count();
    await page.locator('[data-usage-rings] .usage-indicator[data-provider="claude"]').hover();
    const popover = page.locator('.usage-popover');
    await popover.waitFor();
    // Pictured once its opening has played.
    await popover.evaluate((element) =>
      Promise.all(element.getAnimations({ subtree: true }).map((animation) => animation.finished)),
    );
    const marks = await popover
      .getByRole('tab')
      .evaluateAll((tabs) => tabs.map((node) => node.getAttribute('data-provider')).join(', '));
    await shot(
      page,
      `switch-${tag}`,
      `The popover's row of tools: only those with something to show (${marks}); OpenCode (no figure) and Cursor (signed out) have no mark and no ring (${rings} rings for 6 tools)`,
    );
    await popover.locator('[role="tab"][data-provider="grok"]').click();
    await shot(
      page,
      `grok-${tag}`,
      'Grok at the start of a week: "Weekly", 0 %, and when it resets',
    );
    await popover.locator('[role="tab"][data-provider="antigravity"]').click();
    await shot(
      page,
      `antigravity-${tag}`,
      'Antigravity: its windows per model group, as its own usage command names them (fixture written by hand)',
    );
    await page.mouse.move(2, 2);
    await page.waitForTimeout(400);

    await page.evaluate(`window.location.hash = '#/dev/usage'`);
    await page.waitForSelector('[data-open="accounts"]');
    await page.locator('[data-open="accounts"]').click();
    await page.getByRole('dialog').first().waitFor();
    await page.mouse.move(2, 2);
    await page.waitForTimeout(500);
    await toCard(page, 'antigravity');
    await shot(
      page,
      `accounts-antigravity-${tag}`,
      'Settings › Accounts: Antigravity with its windows per model group; OpenCode and Cursor below it',
    );
    await toCard(page, 'opencode');
    await shot(
      page,
      `accounts-reason-${tag}`,
      'Settings › Accounts: OpenCode and Cursor, each with its one short reason and no usage block; OpenCode with the sentence it refused a turn with, and when it was seen',
    );
  } finally {
    await app.close();
    removeDir(dataDir);
  }
}

async function noRing(pass: Pass): Promise<void> {
  const tag = `${pass.theme}-${pass.language}-${pass.width}`;
  const root = join(ROOT, '.tmp');
  mkdirSync(root, { recursive: true });
  const dataDir = mkdtempSync(join(root, 'usage-all-shots-'));
  const { app, page } = await launchApp({
    dataDir,
    env: {
      COMPLOT_PROVIDERS: 'demo,codex,opencode',
      COMPLOT_TEST_STAND_INS: JSON.stringify(STAND_INS),
    },
    settings: {
      'appearance.theme': pass.theme,
      'general.language': pass.language,
      'code.lastProvider': 'opencode',
    },
  });
  try {
    await resize(app, pass.width, pass.height);
    const words = WORDS[pass.language];
    await page.locator('.code-main [role="textbox"]').waitFor({ timeout: 30_000 });
    await page.keyboard.press('Control+k');
    const palette = page.getByRole('dialog').last();
    await palette.getByRole('combobox').fill(words.search);
    await palette.getByRole('option', { name: words.option }).click();
    await page.locator('.code-main [role="textbox"]').click();
    await page.keyboard.type('limit reached');
    await page.keyboard.press('Enter');
    await page
      .locator('.code-main')
      .getByText('Free usage limit reached.')
      .first()
      .waitFor({ timeout: 30_000 });
    await page.mouse.move(2, 2);
    await page.waitForTimeout(800);
    const rings = await page.locator('.usage-indicator').count();
    await shot(
      page,
      `no-ring-${tag}`,
      `A conversation of OpenCode (a stand-in), refused on its limit in its own sentence: no usage ring (${rings} on screen), while Codex and the demo tool report figures`,
    );
  } finally {
    await app.close();
    removeDir(dataDir);
  }
}

for (const pass of PASSES) {
  await fixtures(pass);
  await noRing(pass);
  log(
    `${pass.theme}-${pass.language} done at ${Math.round((Date.now() - started) / 1000)} s (${free()})`,
  );
}
writeFileSync(join(OUT, 'index.txt'), `${index.join('\n')}\n`);
log(`done in ${Math.round((Date.now() - started) / 1000)} s`);
