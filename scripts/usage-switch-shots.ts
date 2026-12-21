/**
 * Pictures of the usage popover one tool at a time, for review. Over fixtures
 * (`#/dev/usage/switch`): the popover on each kind of tool (two windows, one
 * window at its limit, a stale figure, no figure, not ready), the row with six
 * tools and with two, the chosen and the focused mark, and the ring that says
 * "no figure" beside the normal ones. In the real app with stand-in tools (the
 * demo tool in place of Codex, Grok and Cursor): an agent's room and the Code
 * foot, each with its ring and its popover. Dark in English and light in
 * Spanish, 1280×800 and 720×600, with an `index.txt` beside them.
 *
 * Runs only inside a heavy-work slot this lane holds, and builds nothing: run
 * `pnpm build` first.
 *
 *   node scripts/usage-switch-shots.ts --out <folder>
 */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus, freemem, totalmem } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Page } from '@playwright/test';
import { launchApp, ROOT, removeDir } from './lib/app.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: { out: { type: 'string' } },
});
if (values.out === undefined) {
  process.stderr.write('Missing --out <folder>\n');
  process.exit(2);
}
const OUT = resolve(values.out);
const log = (text: string): void => void process.stdout.write(`${text}\n`);

// The shared machine has two heavy-work slots, taken by their queue (`heavy.queue`): this script
// runs only inside one this lane already holds, and never takes one itself.
const SLOTS = ['D:/Complot/research/tmp/heavy.lock', 'D:/Complot/research/tmp/heavy-b.lock'];
const LANE = 'usage-real';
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

const load = (): string =>
  `${cpus().length} cores, ${Math.round(freemem() / 2 ** 20)} of ${Math.round(totalmem() / 2 ** 20)} MB free`;

mkdirSync(OUT, { recursive: true });
const SIZES = [
  { width: 1280, height: 800 },
  { width: 720, height: 600 },
] as const;
const PAIRS = [
  { theme: 'dark', language: 'en' },
  { theme: 'light', language: 'es' },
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

const popover = (page: Page) => page.locator('.usage-popover');

async function away(page: Page, width: number): Promise<void> {
  await page.mouse.move(width - 4, 4);
  await popover(page).waitFor({ state: 'detached' });
  await page.waitForTimeout(200);
}

async function boxOf(page: Page): Promise<string> {
  const box = await popover(page).boundingBox();
  return box === null ? 'none' : `${Math.round(box.width)}×${Math.round(box.height)}`;
}

/** Each kind of tool, as the six fixture tools hold them. */
const KINDS = [
  [
    'claude',
    'two-windows',
    'Claude: two windows, each with its figure, its bar and when it resets',
  ],
  ['grok', 'one-window', 'Grok: one window, at its limit, its figure in red'],
  [
    'codex',
    'stale',
    'Codex: a figure that could not be read again, its age beside the name (why on hover) and its bar faded',
  ],
  [
    'opencode',
    'no-figure',
    'OpenCode: no figure, its one line in the words Accounts uses, and no bar',
  ],
  [
    'antigravity',
    'not-ready',
    'Antigravity: signed out, read as the selector reads it, with the one action that mends it',
  ],
] as const;

// ── Over fixtures ──────────────────────────────────────────────────────────
for (const { theme, language } of PAIRS) {
  const dataDir = mkdtempSync(join(ROOT, '.tmp', 'usage-switch-shots-'));
  const started = Date.now();
  const { app, page } = await launchApp({
    dataDir,
    settings: { 'appearance.theme': theme, 'general.language': language },
  });
  try {
    for (const size of SIZES) {
      const tag = `${theme}-${language}-${size.width}`;
      await resize(app, size.width, size.height);
      await page.evaluate(`window.location.hash = '#/dev/usage/switch'`);
      await page.locator('[data-count="six"]').click();
      const rings = page.locator('[data-usage-rings] .usage-indicator');
      await rings.nth(5).waitFor();
      await page.mouse.move(size.width - 4, 4);
      await shot(
        page,
        `rings-${tag}`,
        'One ring per tool: Claude, Codex and Grok (red, at its limit) filled to their figure; OpenCode, Antigravity and Cursor in the dotted form that says no figure, which no share fills, so it never reads as 0 %',
      );

      const boxes: string[] = [];
      for (const [id, kind, what] of KINDS) {
        await page.locator(`[data-usage-rings] .usage-indicator[data-provider="${id}"]`).hover();
        await popover(page).waitFor();
        await page.waitForTimeout(500);
        boxes.push(`${id} ${await boxOf(page)}`);
        await shot(
          page,
          `popover-${kind}-${tag}`,
          `The popover opened on its ring’s tool, the row of six marks above it with that tool chosen. ${what}`,
        );
        await away(page, size.width);
      }
      log(`boxes ${tag}: ${boxes.join(', ')}`);

      // The keyboard: the ring is reached with Tab, Tab walks into the row, the arrows choose.
      await page.locator('[data-usage-rings] .usage-indicator[data-provider="claude"]').focus();
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Tab');
      await popover(page).waitFor();
      await page.keyboard.press('Tab');
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('ArrowRight');
      await page.waitForTimeout(400);
      await shot(
        page,
        `marks-${tag}`,
        'Opened from the Claude ring without a pointer; the arrows moved to Grok: its mark is filled, underlined and outlined by the focus ring, the others plain, and the popover shows Grok in a box as tall as Grok’s usage',
      );
      if (size.width === 1280) {
        await popover(page).screenshot({ path: join(OUT, `marks-close-${tag}.png`) });
        index.push(
          `marks-close-${tag}.png  The same popover alone: the chosen and focused mark (fill, underline, focus outline) beside plain marks; Antigravity’s mark carries the signed-out dot, as in the selector`,
        );
      }
      await page.keyboard.press('Escape');
      await page.mouse.move(size.width - 4, 4);
      await page.waitForTimeout(300);

      await page.locator('[data-count="two"]').click();
      await rings.nth(1).waitFor();
      await page.locator('[data-usage-rings] .usage-indicator[data-provider="claude"]').hover();
      await popover(page).waitFor();
      await page.waitForTimeout(500);
      await shot(
        page,
        `row-two-${tag}`,
        'With two tools the row holds two marks; the box is as tall as the usage of the one shown',
      );
      await away(page, size.width);
    }
  } finally {
    await app.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
    await app.close().catch(() => undefined);
    removeDir(dataDir);
  }
  log(`fixtures ${theme} ${language}: ${Math.round((Date.now() - started) / 1000)} s (${load()})`);
}

// ── The real app, with stand-in tools ───────────────────────────────────────
const STAND_INS = {
  codex: { name: 'Codex', used: 70 },
  grok: { name: 'Grok', state: 'signedOut' },
  cursor: { name: 'Cursor', usage: false },
};
for (const { theme, language } of PAIRS) {
  const dataDir = mkdtempSync(join(ROOT, '.tmp', 'usage-switch-shots-'));
  const started = Date.now();
  const { app, page } = await launchApp({
    dataDir,
    env: {
      COMPLOT_PROVIDERS: 'demo,codex,grok,cursor',
      COMPLOT_TEST_STAND_INS: JSON.stringify(STAND_INS),
    },
    settings: {
      'appearance.theme': theme,
      'general.language': language,
      'workspace.section': 'agents',
      'code.lastProvider': 'cursor',
    },
  });
  const tag = `${theme}-${language}`;
  try {
    await resize(app, 1280, 800);
    await page.waitForSelector('.ag-starts[data-ready]');
    await page.locator('[data-action="create-chief"]').click();
    await page.locator('[data-form="create-agent"] [data-action="create"]').click();
    const ring = page.locator('.ag-room .usage-indicator');
    await ring.waitFor({ timeout: 30_000 });
    await page
      .waitForSelector('.ag-room[data-busy]', { state: 'detached', timeout: 90_000 })
      .catch(() => undefined);
    for (const size of SIZES) {
      await resize(app, size.width, size.height);
      await page.mouse.move(size.width - 4, 4);
      await page.waitForTimeout(400);
      await shot(
        page,
        `room-${tag}-${size.width}`,
        'An agent’s room: its ring speaks for the agent’s tool (Demo at 40 %), not for the fullest tool (Codex at 70 %)',
      );
      await ring.hover();
      await popover(page).waitFor();
      await page.waitForTimeout(500);
      await shot(
        page,
        `room-popover-${tag}-${size.width}`,
        'Its popover opens on the agent’s tool, with the four tools’ marks in the selector’s order: Demo, Codex, Grok (signed out), Cursor',
      );
      await away(page, size.width);
    }

    await page.locator('#section-tab-code').click();
    await page.waitForTimeout(800);
    const foot = page.locator('.usage-indicator').first();
    for (const size of SIZES) {
      await resize(app, size.width, size.height);
      await page.mouse.move(size.width - 4, 4);
      await foot.waitFor();
      await shot(
        page,
        `code-${tag}-${size.width}`,
        'The Code foot: the thread not yet started will use Cursor, which has no figure while Demo and Codex have one, so the ring is the dotted form',
      );
      await foot.hover();
      await popover(page).waitFor();
      await page.waitForTimeout(500);
      await shot(
        page,
        `code-popover-${tag}-${size.width}`,
        'Its popover opens on Cursor: the one line that says it reports no usage, and no bar',
      );
      await away(page, size.width);
    }
  } finally {
    await app.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
    await app.close().catch(() => undefined);
    removeDir(dataDir);
  }
  log(`real app ${tag}: ${Math.round((Date.now() - started) / 1000)} s (${load()})`);
}

writeFileSync(join(OUT, 'index.txt'), `${index.join('\n')}\n`);
log(`${index.length} pictures in ${OUT}`);
