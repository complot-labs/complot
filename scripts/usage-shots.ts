/**
 * Pictures of plan usage for review, in the real built app over fixtures
 * (`#/dev/usage`): Settings › Accounts with a tool's two windows and one kept
 * for a model, a window near its limit, one at its limit, a figure that could
 * not be read again (with its age, and why on hover), the tools that report
 * nothing; the ring, its popover and the composer's warning. Dark and light,
 * English and Spanish, 1280×800 and 720×600. Then, with the demo tool in the
 * real app, everything agreeing on one limit: an agent at it, the line that
 * says when it continues, its ring and popover, its Accounts card, and the ring
 * at the Code sidebar's foot; and the kit's meter in the gallery. Writes an `index.txt` beside
 * them. Dark in English and light in Spanish. Takes a heavy-work slot; prints the
 * machine's load with the time.
 *
 *   node scripts/usage-shots.ts --out <folder> [--no-build] [--only popover,agree-agent]
 *
 * `--only` retakes the pictures whose names start with one of the prefixes and keeps the other
 * lines of the folder's `index.txt` as they were.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
    only: { type: 'string' },
  },
});
if (values.out === undefined) {
  process.stderr.write('Missing --out <folder>\n');
  process.exit(2);
}
const OUT = resolve(values.out);
const log = (text: string): void => void process.stdout.write(`${text}\n`);

/** The prefixes of the pictures to retake; none given, every picture. */
const ONLY =
  values.only === undefined
    ? null
    : values.only
        .split(',')
        .map((prefix) => prefix.trim())
        .filter((prefix) => prefix !== '');
const wanted = (name: string): boolean =>
  ONLY === null || ONLY.some((prefix) => name.startsWith(prefix));
/** Whether any picture of a scene group (named by its prefixes) is retaken. */
const anyOf = (...prefixes: string[]): boolean =>
  ONLY === null ||
  prefixes.some((group) =>
    ONLY.some((prefix) => group.startsWith(prefix) || prefix.startsWith(group)),
  );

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
/** The pairs pictured: dark in English and light in Spanish, at both sizes. */
const PAIRS = new Set(['dark-en', 'light-es']);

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
  if (!wanted(name)) return;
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
              (where === 'grok' ? /Grok/ : /OpenCode/).test(card.textContent ?? ''),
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
    if (!PAIRS.has(`${theme}-${language}`)) continue;
    if (!anyOf('accounts', 'indicator', 'popover')) continue;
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
          'Settings › Accounts: Claude Code with its 5-hour window near its limit (91 %), Weekly and Weekly · Fable (5 %: a short bar on the hairline)',
        );
        await scrollAccounts(page, 'stale');
        await shot(
          page,
          `accounts-stale-${tag}`,
          'Codex: a figure that could not be read again: its bar in the quiet ink, its age on the one line under it, no age in the title line',
        );
        await page.locator('.settings-page-scroll [data-usage-age]').first().hover();
        await page.waitForTimeout(700);
        await shot(
          page,
          `accounts-stale-why-${tag}`,
          'The same, with why on hover, beside the line (the engine’s words)',
        );
        await page.mouse.move(2, 2);
        await scrollAccounts(page, 'grok');
        await shot(
          page,
          `accounts-limit-${tag}`,
          'Grok at its limit: "Limit reached · resets …" in place of 100 %, under a full red bar; then the tools that report nothing',
        );
        await scrollAccounts(page, 'nothing');
        await shot(
          page,
          `accounts-nothing-${tag}`,
          'The three tools that report nothing (OpenCode, Antigravity, Cursor): one sentence each, the same shape, no bar, no zero',
        );
        await page.keyboard.press('Escape');
        await page.waitForTimeout(300);

        // The page's drawn copy of the popover does not fit a narrow window: there, the ring's own
        // popover (the next picture) is the one shown.
        const staticCopy = page.locator('[data-shot="popover"]');
        const narrow = size.width < 1000;
        if (narrow) {
          await staticCopy.evaluate((node) => {
            (node as HTMLElement).style.display = 'none';
          });
        }
        await shot(
          page,
          `indicator-${tag}`,
          narrow
            ? 'The rings (all tools, Claude Code, Codex, Grok) and the composer’s warnings; the popover is the next picture'
            : 'The rings (all tools, Claude Code, Codex, Grok), the popover drawn open, the composer’s warnings',
        );
        if (narrow) {
          await staticCopy.evaluate((node) => {
            (node as HTMLElement).style.display = '';
          });
        }
        // The page's drawn copy steps aside, so the ring's own popover is seen alone.
        await staticCopy.evaluate((node) => {
          (node as HTMLElement).style.visibility = 'hidden';
        });
        await page.locator('[data-usage-rings] button').first().hover();
        await page.locator('.usage-popover:not([data-static-popover])').waitFor();
        await page.waitForTimeout(500);
        await shot(
          page,
          `popover-${tag}`,
          'The ring’s own popover on hover, whole inside the window: every window of every tool; an old figure’s age after its tool’s name, whole on the line under it when the two do not fit one',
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

// ── Everything agrees, in the real app with the demo tool ─────────────────
// An agent at its plan limit, the line that says when it continues, the ring of its room with
// its popover, the same window on its Settings › Accounts card, and the ring where the Code
// section keeps it (the sidebar's foot). One moment, written one way in every place.

/** Two parts of the app, side by side on the theme's own window colour, as one picture. */
async function sideBySide(
  app: ElectronApplication,
  parts: readonly string[],
  target: string,
): Promise<void> {
  const page = join(OUT, '.side-by-side.html');
  const images = parts.map((part) => `<img src="file:///${part.split('\\').join('/')}">`).join('');
  writeFileSync(
    page,
    `<!doctype html><html><body style="margin:0;padding:24px;display:flex;gap:24px;align-items:flex-start;background:${await app
      .windows()[0]
      ?.evaluate(() => getComputedStyle(document.body).backgroundColor)}">${images}</body></html>`,
  );
  const png = await app.evaluate(async ({ BrowserWindow }, file) => {
    const win = new BrowserWindow({ show: false, width: 2400, height: 1400, frame: false });
    await win.loadFile(file);
    const size = (await win.webContents.executeJavaScript(
      '[document.body.scrollWidth, document.body.scrollHeight]',
    )) as [number, number];
    win.setContentSize(size[0], size[1]);
    await new Promise((done) => setTimeout(done, 300));
    const image = await win.webContents.capturePage();
    win.destroy();
    return image.toPNG().toString('base64');
  }, page);
  writeFileSync(target, Buffer.from(png, 'base64'));
  rmSync(page, { force: true });
}

for (const theme of ['dark', 'light']) {
  for (const language of ['en', 'es']) {
    if (!PAIRS.has(`${theme}-${language}`)) continue;
    if (!anyOf('agree', 'ring-code')) continue;
    const root = join(ROOT, '.tmp');
    const dataDir = mkdtempSync(join(root, 'usage-agree-'));
    const runStarted = Date.now();
    const { app, page } = await launchApp({
      dataDir,
      settings: {
        'appearance.theme': theme,
        'general.language': language,
        'workspace.section': 'agents',
      },
    });
    const tag = `${theme}-${language}`;
    const room = '.ag-room';
    const idle = (): Promise<unknown> =>
      page.waitForSelector(`${room}[data-busy]`, { state: 'detached', timeout: 90_000 });
    try {
      await resize(app, 1280, 800);
      await page.waitForSelector('.ag-starts[data-ready]');
      await page.locator('[data-action="create-chief"]').click();
      await page.locator('[data-form="create-agent"] [data-action="create"]').click();
      await page.waitForSelector('.ag-head-name .ch-mark');
      await page.waitForSelector(`${room}[data-busy]`, { timeout: 15_000 }).catch(() => undefined);
      await idle();
      // The demo tool reaches its limit and stays there until told otherwise.
      await page.locator(`${room} .composer-editor`).click();
      await page.keyboard.insertText('limit reached');
      await page.keyboard.press('Enter');
      await page.waitForSelector(`${room}[data-busy]`, { timeout: 15_000 }).catch(() => undefined);
      await idle();
      const offer = page.locator(`${room} .th-notice-actions button`).first();
      await offer.waitFor({ timeout: 30_000 });
      await offer.click();
      await page.locator(`${room} .limits-continuing`).waitFor();
      await page.mouse.move(2, 790);
      await page.waitForTimeout(800);
      const together = wanted(`agree-${tag}`);
      const agentPart = join(OUT, `.agree-agent-${tag}.png`);
      if (together) await page.locator(room).screenshot({ path: agentPart });
      await shot(
        page,
        `agree-agent-${tag}`,
        'An agent at its plan limit (its character limited), the notice “5-hour limit reached · resets …” in the composer’s words, “Continuing at …” for that same moment, and the red ring of its room',
      );
      const ring = page.locator('.usage-indicator').first();
      await ring.hover();
      await page.locator('.usage-popover').waitFor();
      await page.waitForTimeout(600);
      await shot(
        page,
        `agree-agent-popover-${tag}`,
        'The same room with its ring’s popover: “Limit reached”, and the reset at the same minute as the notice and the continuing line',
      );
      await ring.click();
      await page.getByRole('dialog').first().waitFor();
      await page.mouse.move(2, 790);
      await page.waitForTimeout(800);
      const card = page
        .locator('.settings-page-scroll .ui-settings-card')
        .filter({ has: page.locator('.settings-usages') })
        .first();
      await card.waitFor();
      const cardPart = join(OUT, `.agree-card-${tag}.png`);
      if (together) await card.screenshot({ path: cardPart });
      await shot(
        page,
        `agree-card-${tag}`,
        'Settings › Accounts, opened from that ring: the demo tool’s card says “Limit reached · resets …”, the same words and minute',
      );
      if (together) {
        await sideBySide(app, [agentPart, cardPart], join(OUT, `agree-${tag}.png`));
        rmSync(agentPart, { force: true });
        rmSync(cardPart, { force: true });
        index.push(
          `agree-${tag}.png  The agent’s room and the Accounts card of its tool, taken a moment apart and put side by side: the limit, the continuing line and the card’s figure agree`,
        );
        log(`agree-${tag}`);
      }
      await page.keyboard.press('Escape');
      await page.waitForTimeout(400);

      // The Code section keeps the ring in its sidebar's foot.
      await page.locator('#section-tab-code').click();
      await page.waitForTimeout(800);
      for (const size of SIZES) {
        await resize(app, size.width, size.height);
        await page.mouse.move(size.width - 4, 4);
        const foot = page.locator('.usage-indicator').first();
        await foot.waitFor();
        await shot(
          page,
          `ring-code-${tag}-${size.width}`,
          'The Code section: the ring where it lives, at the sidebar’s foot, red for the tool at its limit',
        );
        await foot.hover();
        await page.locator('.usage-popover').waitFor();
        await page.waitForTimeout(600);
        await shot(
          page,
          `ring-code-popover-${tag}-${size.width}`,
          'Its popover over the sidebar, whole inside the window: “Limit reached” and the same reset',
        );
        await page.mouse.move(size.width - 4, 4);
        await page.waitForTimeout(400);
      }
    } finally {
      await app.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
      await app.close().catch(() => undefined);
      removeDir(dataDir);
    }
    log(`agree ${tag}: ${Math.round((Date.now() - runStarted) / 1000)} s (${load()})`);
  }
}

// ── The kit's meter in one other place: the gallery's specimen ─────────────
for (const theme of ['dark', 'light']) {
  if (!anyOf('meter-gallery')) continue;
  const dataDir = mkdtempSync(join(ROOT, '.tmp', 'usage-meter-'));
  const { app, page } = await launchApp({ dataDir, settings: { 'appearance.theme': theme } });
  try {
    await resize(app, 1280, 800);
    await page.evaluate(`window.location.hash = '#/dev/gallery/controls'`);
    const meter = page.locator('[role="meter"]').first();
    await meter.waitFor();
    await meter.evaluate((node) => node.scrollIntoView({ block: 'center' }));
    await page.mouse.move(2, 790);
    await page.waitForTimeout(500);
    await shot(
      page,
      `meter-gallery-${theme}`,
      'The kit’s meter in the gallery: 46, 92 (warning), 5 (a short bar), 0 (the hairline alone) and an old 64 (the quiet ink)',
    );
  } finally {
    await app.close();
    removeDir(dataDir);
  }
}

/** A line's picture name: what comes before its two spaces. */
const nameOf = (line: string): string => line.slice(0, line.indexOf('  '));
let lines = index;
if (ONLY !== null) {
  // A partial retake: every other picture keeps its line, in its place.
  let before: string[] = [];
  try {
    before = readFileSync(join(OUT, 'index.txt'), 'utf8').split('\n').filter(Boolean);
  } catch {
    before = [];
  }
  const fresh = new Map(index.map((line) => [nameOf(line), line]));
  const known = new Set(before.map(nameOf));
  lines = [
    ...before.map((line) => fresh.get(nameOf(line)) ?? line),
    ...index.filter((line) => !known.has(nameOf(line))),
  ];
}
writeFileSync(join(OUT, 'index.txt'), `${lines.join('\n')}\n`);
log(
  `${index.length} pictures taken, ${lines.length} listed in ${OUT} (${Math.round((Date.now() - started) / 1000)} s, ${load()})`,
);
