/**
 * Pictures of what the scope-leftovers lane changed, in the real built app, for review. Each
 * line of `index.txt` says what the picture shows, what was measured, and which line of the
 * pictures' review it answers (`answers:`).
 *
 * - code: the slash menu of a new thread (no New thread), the tool's commands set apart from
 *   the app's, a command's description on hover (clear of the menu, inside the content card),
 *   a fork named by its first message with the footer complete, and the gallery's scroll area
 *   with a list that fits (no bar) and lists that do not;
 * - plan: Claude Code's plan settled after Start, played from a recording
 *   (`COMPLOT_TEST_CLAUDE_REPLAY`, fixtures/constructed-plan.json): no tool is started;
 * - accounts: Settings › Accounts over fixtures (one tool per state), walked top to bottom,
 *   with the tooltips of a failed update, a failed check and an install the app cannot update;
 * - updates: the real update flow against a stand-in tool and a loopback feed: the terminal in
 *   the card, updated, failed, and the update settings;
 * - marks: the Agents sidebar's invite card and an agent's model control (the new-agent form,
 *   the room's head, the details panel), on the scripted tool and the recording above;
 * - menus: the places a tool is named in a menu (the composer's picker with every tool's rail,
 *   Settings › Models' writer list) and the welcome's tools.
 *
 * By default four combinations that between them hold every theme, language and size with
 * every other (dark-en-1280, light-en-720, light-es-1280, dark-es-720); `--all` takes the
 * eight. Data folders live in this checkout's .tmp/ and are removed afterwards. Nothing real
 * is started, read or updated: the stand-in is a script in a temporary folder.
 *
 *   node scripts/leftovers-shots.ts --out <folder> [--no-build] [--all]
 *     [--only code,plan,accounts,updates,marks,menus] [--combos dark-en-1280,light-es-720]
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Locator, Page } from '@playwright/test';
import { panelTab } from './lib/agent-moves.ts';
import { buildApp, launchApp, ROOT, removeDir } from './lib/app.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    out: { type: 'string' },
    'no-build': { type: 'boolean', default: false },
    all: { type: 'boolean', default: false },
    only: { type: 'string' },
    combos: { type: 'string' },
  },
});
if (values.out === undefined) {
  process.stderr.write('Missing --out <folder>\n');
  process.exit(2);
}
const out = resolve(values.out);
mkdirSync(out, { recursive: true });
const only = new Set((values.only ?? 'code,plan,accounts,updates,marks,menus').split(','));
if (!values['no-build']) buildApp();

const PLAN = join(ROOT, 'src/host/sessions/drivers/claude/fixtures/constructed-plan.json');
const index: string[] = [];
const indexFile = join(out, 'index.txt');
/**
 * Written after every picture, so a run that stops keeps the lines of what it took. A run of
 * some parts keeps the other parts' lines.
 */
const earlier = existsSync(indexFile)
  ? readFileSync(indexFile, 'utf8')
      .split('\n')
      .filter((line) => line.trim() !== '')
  : [];
function writeIndex(): void {
  const fresh = new Set(index.map((line) => line.split(' ')[0]));
  const kept = earlier.filter((line) => !fresh.has(line.split(' ')[0]));
  writeFileSync(indexFile, `${[...kept, ...index].sort().join('\n')}\n`);
}

function dataDir(): string {
  mkdirSync(join(ROOT, '.tmp'), { recursive: true });
  return mkdtempSync(join(ROOT, '.tmp', 'shots-'));
}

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

interface ShotOptions {
  /** Only this element (and what floats over it inside its box). */
  readonly clip?: Locator;
  /** The pointer stays where it is: a hover is the point of the picture. */
  readonly keepPointer?: boolean;
}

async function shot(
  page: Page,
  name: string,
  what: string,
  answers: string,
  options: ShotOptions = {},
): Promise<void> {
  if (options.keepPointer !== true) await page.mouse.move(2, 2);
  await page.waitForTimeout(350);
  const file = `${name}.png`;
  if (options.clip === undefined) await page.screenshot({ path: join(out, file) });
  else await options.clip.screenshot({ path: join(out, file) });
  index.push(`${file}  ${what}  [answers: ${answers}]`);
  writeIndex();
  process.stdout.write(`${file}\n`);
}

const editor = (page: Page): Locator => page.locator('.code-main [role="textbox"]');
const menu = (page: Page): Locator => page.locator('.composer-trigger');
const picker = (page: Page): Locator => page.locator('.composer-picker');
const oneLine = (text: string | null): string =>
  (text ?? '')
    .replace(/[\r\n]+/g, ' · ')
    .replace(/\s+/g, ' ')
    .trim();
/** What a locator's pieces read, as drawn, one after another. */
const piecesOf = async (locator: Locator): Promise<string> =>
  (await locator.allInnerTexts())
    // The app's own separating dots are drawn, not read: they are put back once, here.
    .map((text) => oneLine(text).replace(/^(· ?)+/, ''))
    .filter((text) => text !== '')
    .join(' · ');

async function emptyComposer(page: Page): Promise<void> {
  await page.keyboard.press('Escape');
  await editor(page).click();
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Backspace');
}

async function send(page: Page, text: string): Promise<void> {
  await editor(page).click();
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
}

async function palette(page: Page, search: string, option: string): Promise<void> {
  await page.keyboard.press('Control+k');
  const dialog = page.getByRole('dialog').filter({ has: page.getByRole('combobox') });
  await dialog.getByRole('combobox').fill(search);
  await dialog.getByRole('option', { name: option }).click();
}

/** Every tool mark's drawn edge inside an element, e.g. "14 px × 6". */
async function markSizes(root: Locator): Promise<string> {
  const sizes = await root.evaluate((element) =>
    [...element.querySelectorAll('.ui-mark > svg')].map((svg) =>
      Math.round(svg.getBoundingClientRect().width),
    ),
  );
  if (sizes.length === 0) return 'none';
  const counts = new Map<number, number>();
  for (const size of sizes) counts.set(size, (counts.get(size) ?? 0) + 1);
  return [...counts].map(([size, count]) => `${size} px × ${count}`).join(', ');
}

type Box = { x: number; y: number; width: number; height: number };

/** The gap between two boxes (0 when they touch or overlap). */
function gapOf(a: Box, b: Box): number {
  const dx = Math.max(0, Math.max(a.x, b.x) - Math.min(a.x + a.width, b.x + b.width));
  const dy = Math.max(0, Math.max(a.y, b.y) - Math.min(a.y + a.height, b.y + b.height));
  return Math.round(Math.hypot(dx, dy) * 10) / 10;
}

const within = (inner: Box, outer: Box): boolean =>
  inner.x >= outer.x &&
  inner.y >= outer.y &&
  inner.x + inner.width <= outer.x + outer.width &&
  inner.y + inner.height <= outer.y + outer.height;

// ── The slash menu, a fork's name, the scroll area ───────────────────────────────────────

async function code(theme: string, language: string, width: number, height: number) {
  const tag = `${theme}-${language}-${width}`;
  const es = language === 'es';
  const dir = dataDir();
  const { app, page } = await launchApp({
    dataDir: dir,
    settings: { 'appearance.theme': theme, 'general.language': language },
  });
  try {
    await resize(app, width, height);
    await editor(page).waitFor();

    await editor(page).click();
    await page.keyboard.type('/');
    await menu(page).waitFor();
    const none = await menu(page).locator('[role="option"]').allInnerTexts();
    await shot(
      page,
      `slash-none-${tag}`,
      `slash menu in a new, empty thread: ${none.map((text) => text.trim()).join(' · ')} (${tag})`,
      'leftovers REAL slash-none: "New thread" offered inside a new, empty thread',
      { clip: page.locator('.code-main') },
    );
    await emptyComposer(page);

    await send(page, 'Just say hello');
    await page.getByText('That is all.').first().waitFor({ timeout: 30_000 });
    await editor(page).click();
    await page.keyboard.type('/');
    await menu(page).getByRole('option', { name: '/review' }).waitFor();
    const parts = await menu(page).evaluate((element) =>
      [...element.querySelectorAll('[role="option"], .ui-menu-sep')]
        .map((node) => (node.classList.contains('ui-menu-sep') ? '|' : 'row'))
        .join(' '),
    );
    await shot(
      page,
      `slash-tool-${tag}`,
      `slash menu after the scripted tool reported three, in order "${parts}" (${tag})`,
      'leftovers MINOR slash-tool: no hairline between the tool’s 3 commands and the app’s',
      { clip: page.locator('.code-main') },
    );
    await menu(page).getByRole('option', { name: '/review' }).hover();
    // The open one: the tooltip left a moment ago may still be closing.
    const tip = page.locator('.ui-tip[data-open]');
    await tip.waitFor();
    await page.waitForTimeout(300);
    const [tipBox, menuBox, mainBox] = await Promise.all([
      tip.boundingBox(),
      menu(page).boundingBox(),
      page.locator('.shell-main').first().boundingBox(),
    ]);
    const inside = tipBox !== null && mainBox !== null && within(tipBox, mainBox);
    const fromMenu =
      tipBox === null || menuBox === null
        ? 'not measured'
        : tipBox.x >= menuBox.x + menuBox.width
          ? `${(tipBox.x - (menuBox.x + menuBox.width)).toFixed(1)} px right of the menu`
          : 'under its row, over the menu';
    await shot(
      page,
      `slash-tip-${tag}`,
      `/review's description on hover: ${fromMenu}, ${inside ? 'inside' : 'OUTSIDE'} the content card (${tag})`,
      width < 1000
        ? 'leftovers REAL slash-tip-720: the tooltip opened over the sidebar'
        : 'leftovers MINOR slash-tip-1280: the tooltip 3 px from the menu’s edge',
      { keepPointer: true },
    );
    await emptyComposer(page);

    await palette(page, es ? 'bifurcar' : 'fork', es ? 'Bifurcar este hilo' : 'Fork this thread');
    await page
      .locator('[data-thread]')
      .filter({ hasText: es ? 'Bifurcación de «' : 'Fork of “' })
      .first()
      .waitFor({ timeout: 30_000 });
    await send(page, es ? 'Seguir en la bifurcación' : 'Carry on in the fork');
    await page.getByText('That is all.').nth(1).waitFor({ timeout: 30_000 });
    // A turn writes its duration only from one second up: under it, the footer names the model alone.
    await page.waitForFunction(
      () => {
        const footers = document.querySelectorAll('.code-main .th-footer');
        const last = footers[footers.length - 1];
        return last !== undefined && last.querySelectorAll('.th-footer-part').length >= 1;
      },
      null,
      { timeout: 30_000 },
    );
    await page.waitForTimeout(800);
    const footer = await piecesOf(
      page.locator('.code-main .th-footer').last().locator('.th-footer-part'),
    );
    await shot(
      page,
      `fork-named-${tag}`,
      `the fork after its first message, its footer "${oneLine(footer)}" (${tag})`,
      'leftovers MINOR fork-named: the footer had no duration in four pictures (a turn under 1 s writes none)',
    );

    await page.evaluate(`window.location.hash = '#/dev/gallery/lists'`);
    const box = page.locator('[data-case="scroll-shrink"]');
    await box.waitFor();
    await box.scrollIntoViewIfNeeded();
    const view = box.locator('.ui-scroll-view');
    for (const rows of ['60', '18', '4']) {
      await box.getByRole('radio', { name: `${rows} rows` }).click();
      await page.waitForTimeout(350);
      await view.hover();
      await page.waitForTimeout(300);
      const reading = await box.evaluate((element) => {
        const scroller = element.querySelector('.ui-scroll-view');
        const bar = element.querySelector('.ui-scrollbar');
        const thumb = element.querySelector('.ui-scrollthumb');
        if (scroller === null) return 'no scroll view';
        const over = scroller.scrollHeight > scroller.clientHeight;
        const drawn =
          bar !== null &&
          thumb !== null &&
          getComputedStyle(bar).opacity !== '0' &&
          thumb.getBoundingClientRect().height > 0;
        const content = `content ${scroller.scrollHeight} px in ${scroller.clientHeight} px`;
        if (!over)
          return `${content}: nothing to scroll, ${drawn ? 'a bar is STILL drawn' : 'no bar'}`;
        const track = bar?.getBoundingClientRect().height ?? 0;
        const length = thumb?.getBoundingClientRect().height ?? 0;
        const plate = element.firstElementChild?.getBoundingClientRect();
        const top = (thumb?.getBoundingClientRect().top ?? 0) - (plate?.top ?? 0);
        return `${content}: bar ${length.toFixed(0)} of ${track.toFixed(0)} px, its top ${top.toFixed(0)} px below the box's edge`;
      });
      await shot(
        page,
        `scroll-${rows}-${tag}`,
        `gallery scroll area, ${rows} rows chosen: ${reading} (${tag})`,
        rows === '4'
          ? 'leftovers REAL scroll-6: the bar was never seen to go away'
          : 'leftovers MINOR scroll-60/18: the corner clipped the thumb; the chosen count was not shown',
        { clip: box, keepPointer: true },
      );
    }
  } finally {
    await app.close();
    removeDir(dir);
  }
}

// ── Claude Code's plan card, from a recording ─────────────────────────────────────────────

async function plan(theme: string, language: string, width: number, height: number) {
  const tag = `${theme}-${language}-${width}`;
  const es = language === 'es';
  const dir = dataDir();
  const { app, page } = await launchApp({
    dataDir: dir,
    settings: { 'appearance.theme': theme, 'general.language': language },
    env: { COMPLOT_PROVIDERS: 'claude', COMPLOT_TEST_CLAUDE_REPLAY: PLAN },
  });
  try {
    await resize(app, width, height);
    await editor(page).waitFor();
    await send(page, 'Plan a notes file for this project');
    const start = page.getByRole('button', { name: es ? 'Empezar' : 'Start', exact: true });
    await start.waitFor({ timeout: 30_000 });
    await page.waitForTimeout(500);
    await start.click();
    await page.getByText('Starting with notes.md').waitFor({ timeout: 30_000 });
    await page.waitForTimeout(600);
    const row = page
      .locator('.th-row', {
        has: page.locator('.th-row-name', { hasText: es ? 'Empezado' : 'Started' }),
      })
      .first();
    await shot(
      page,
      `plan-settled-${tag}`,
      `the plan's settled line reads "${await piecesOf(row.locator('.th-row-name, .th-row-target, .th-row-said'))}" (${tag})`,
      'leftovers MINOR plan-settled: "Started Plan: …" read as one phrase',
    );
  } finally {
    await app.close();
    removeDir(dir);
  }
}

// ── Settings › Accounts over fixtures, top to bottom ─────────────────────────────────────

const settingsDialog = (page: Page, es: boolean): Locator =>
  page.getByRole('dialog', { name: es ? 'Configuración' : 'Settings' });

/** Per tool card: its name, its badges and its actions, in order. */
async function cardsSaid(dialog: Locator): Promise<string> {
  return dialog.evaluate((element) =>
    [...element.querySelectorAll('.ui-settings-card')]
      // A tool's card: its first row carries the tool's mark.
      .filter((card) => card.querySelector('.ui-settings-name > .ui-mark') !== null)
      .map((card) => {
        const nameNode = card.querySelector('.ui-settings-name');
        const title = [...(nameNode?.children ?? [])]
          .filter((node) => !node.matches('.ui-mark, .ui-settings-detail, button'))
          .map((node) => node.textContent ?? '')
          .join('')
          .trim();
        const badges = [...card.querySelectorAll('.ui-badge')].map((badge) => badge.textContent);
        const buttons = [...card.querySelectorAll('button')]
          .map((button) => button.getAttribute('aria-label') ?? button.textContent ?? '')
          .filter((text) => text.trim() !== '');
        return `${title || '?'} (badges: ${badges.join(', ') || 'none'}; actions: ${buttons.join(', ') || 'none'})`;
      })
      .join(' · '),
  );
}

async function accounts(theme: string, language: string, width: number, height: number) {
  const tag = `${theme}-${language}-${width}`;
  const es = language === 'es';
  const dir = dataDir();
  const { app, page } = await launchApp({
    dataDir: dir,
    settings: { 'appearance.theme': theme, 'general.language': language },
  });
  try {
    await resize(app, width, height);
    await page.evaluate(`window.location.hash = '#/dev/settings'`);
    await page.locator('[data-open="accounts"]').click();
    const dialog = settingsDialog(page, es);
    await dialog.waitFor();
    await dialog.getByRole('button', { name: es ? /sin instalar/ : /not installed/ }).click();
    await page.waitForTimeout(600);
    const view = dialog.locator('.settings-page-scroll .ui-scroll-view').first();
    await view.evaluate((element) => {
      element.scrollTop = 0;
    });
    await page.waitForTimeout(300);
    const said = await cardsSaid(dialog);
    const sizes = await markSizes(dialog.locator('.settings-page-scroll'));
    const head = await piecesOf(dialog.locator('.settings-page-tools').first());
    let part = 1;
    for (;;) {
      await shot(
        page,
        `accounts-${part}-${tag}`,
        part === 1
          ? `Accounts over fixtures, part 1; title line "${head}"; cards: ${said}; marks ${sizes} (${tag})`
          : `Accounts over fixtures, part ${part} (${tag})`,
        part === 1
          ? 'leftovers REAL accounts: the state said twice, two retries, the next step not concrete; marks REAL "Updated just now" beside Update; marks MINOR two mark sizes, Update far from its versions; leftovers MINOR badges off the -chip inks, a reset said twice, mixed button shapes'
          : 'leftovers REAL accounts, the rest of the page: the commands to type, the row of tools not installed, the update settings',
      );
      const moved = await view.evaluate((element) => {
        const before = element.scrollTop;
        element.scrollTop = before + element.clientHeight * 0.8;
        return element.scrollTop > before;
      });
      if (!moved || part >= 6) break;
      part++;
      await page.waitForTimeout(300);
    }

    // The open one: the tooltip left a moment ago may still be closing.
    const tip = page.locator('.ui-tip[data-open]');
    const failed = dialog.getByRole('status').filter({ hasText: es ? 'falló' : 'failed' });
    await failed.scrollIntoViewIfNeeded();
    await failed.hover();
    await tip.waitFor();
    await page.waitForTimeout(250);
    const failedCard = dialog.locator('.ui-settings-card', {
      has: page.getByRole('status').filter({ hasText: es ? 'falló' : 'failed' }),
    });
    const [tipBox, lineBox] = await Promise.all([tip.boundingBox(), failed.boundingBox()]);
    const clear = tipBox !== null && lineBox !== null ? gapOf(tipBox, lineBox) : -1;
    await shot(
      page,
      `accounts-failed-tip-${tag}`,
      `Grok's failed update: "${oneLine(await failed.textContent())}", its tooltip "${oneLine(await tip.textContent())}" beside the line (${clear} px clear); by hand "${oneLine(await failedCard.locator('.tu-command').textContent())}" (${tag})`,
      'leftovers MINOR failed-tip: the Exit code tooltip sat on the divider; marks REAL one failure line and one retry; leftovers MINOR npm.cmd',
      { clip: dialog, keepPointer: true },
    );

    const check = dialog.locator('.settings-note[data-tone="bad"]', {
      hasText: es ? 'verificación' : 'failed its check',
    });
    await check.scrollIntoViewIfNeeded();
    await check.hover();
    await tip.waitFor();
    await page.waitForTimeout(250);
    const [checkTip, checkLine] = await Promise.all([tip.boundingBox(), check.boundingBox()]);
    const checkClear = checkTip !== null && checkLine !== null ? gapOf(checkTip, checkLine) : -1;
    await shot(
      page,
      `accounts-check-tip-${tag}`,
      `Antigravity's failed check: "${oneLine(await check.textContent())}", the tool's own detail on hover "${oneLine(await tip.textContent())}" beside the line (${checkClear} px clear), its name uncovered (${tag})`,
      'leftovers REAL accounts: "Not working" + "…failed its check"; marks MINOR the failed-update card also failed its check',
      { clip: dialog, keepPointer: true },
    );

    const elsewhere = dialog.locator('span[data-update][tabindex="0"]').first();
    await elsewhere.scrollIntoViewIfNeeded();
    await elsewhere.hover();
    await tip.waitFor();
    await page.waitForTimeout(250);
    await shot(
      page,
      `accounts-elsewhere-tip-${tag}`,
      `Codex installed another way: no Update, its versions say why on hover "${oneLine(await tip.textContent())}" (${tag})`,
      'leftovers/marks REAL "Installed another way" says how or goes; leftovers MINOR Spanish gender',
      { clip: dialog, keepPointer: true },
    );
  } finally {
    await app.close();
    removeDir(dir);
  }
}

// ── The real update flow against a stand-in ──────────────────────────────────────────────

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
  'ping -n 4 127.0.0.1 >nul',
  'if exist "%~dp0fail.txt" goto fail',
  `>"%~dp0version.txt" echo ${LATEST}`,
  `echo stand-in: updated to ${LATEST}`,
  'exit /b 0',
  ':fail',
  'echo stand-in: the download failed',
  'exit /b 3',
  '',
].join('\r\n');

async function updates(theme: string, language: string, width: number, height: number) {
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
  const dir = dataDir();
  const { app, page } = await launchApp({
    dataDir: dir,
    settings: { 'appearance.theme': theme, 'general.language': language },
    env: {
      COMPLOT_TEST_TOOL_UPDATES: JSON.stringify({ providerId: 'demo', tool, feed, delayMs: 1500 }),
    },
  });
  try {
    await resize(app, width, height);
    const notice = page.locator('.ui-toast');
    await notice.first().waitFor({ timeout: 20_000 });
    await notice.getByRole('button', { name: es ? 'Ver' : 'Show' }).click();
    const dialog = settingsDialog(page, es);
    await dialog.waitFor();
    await page.waitForTimeout(500);
    const card = dialog.locator('.ui-settings-card', {
      has: page.locator('[id="settings-row-accounts-demo"]'),
    });
    const update = es ? 'Actualizar' : 'Update';
    await card.getByRole('button', { name: update, exact: true }).click();
    // The update runs in the background: its one line under the row says how it goes.
    await card.locator('.tu-block [role="status"]').waitFor({ timeout: 20_000 });
    await page.waitForTimeout(2500);
    await card.scrollIntoViewIfNeeded();
    await shot(
      page,
      `real-updating-${tag}`,
      `the stand-in's update running in its card: the terminal shows the tool's line as typed (${tag})`,
      'marks MINOR real-updating: the terminal showed the app’s wrapper "; exit $LASTEXITCODE"',
      { clip: card },
    );
    await card
      .getByRole('status')
      .filter({ hasText: es ? 'Se actualizó' : 'Updated' })
      .waitFor({ timeout: 30_000 });
    await page.waitForTimeout(400);
    await shot(
      page,
      `real-updated-${tag}`,
      `updated: the row's version "${oneLine(await card.locator('.ui-settings-detail').textContent())}", the line under it "${oneLine(await card.getByRole('status').textContent())}" (${tag})`,
      'marks REAL real-updated: "Updated to 2.4.5" under "Demo 2.4.5", said twice',
      { clip: card },
    );
    await card.getByRole('button', { name: es ? 'Cerrar' : 'Close' }).click();
    await page.waitForTimeout(300);

    writeFileSync(join(folder, 'version.txt'), '2.3.2\r\n');
    writeFileSync(join(folder, 'fail.txt'), 'fail');
    const lastCheck = dialog.locator('[id="settings-row-accounts-last-check"]');
    await lastCheck.getByRole('button', { name: es ? 'Buscar ahora' : 'Search now' }).click();
    await card.getByRole('button', { name: update, exact: true }).waitFor({ timeout: 20_000 });
    await card.getByRole('button', { name: update, exact: true }).click();
    const status = card.getByRole('status').filter({ hasText: es ? 'falló' : 'failed' });
    await status.waitFor({ timeout: 30_000 });
    await card.scrollIntoViewIfNeeded();
    await status.hover();
    await page.locator('.ui-tip').waitFor();
    await page.waitForTimeout(250);
    const actions = (await card.locator('button').allInnerTexts())
      .map((text) => text.trim())
      .filter((text) => text !== '');
    await shot(
      page,
      `real-failed-${tag}`,
      `failed: "${oneLine(await status.textContent())}", the exit code on hover, the card's actions ${actions.join(', ')} (${tag})`,
      'marks REAL the failed card: one failure line and one retry; leftovers MINOR one shape and height for a card’s actions',
      { clip: dialog, keepPointer: true },
    );
    await card.getByRole('button', { name: es ? 'Cerrar' : 'Close' }).click();

    const group = dialog.locator('.ui-settings-group', {
      has: page.locator('[id="settings-row-accounts-check-tools"]'),
    });
    await group.scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    await shot(
      page,
      `real-setting-${tag}`,
      `the update settings read "${await piecesOf(group.locator('.ui-settings-label, .ui-settings-name, .settings-value'))}" (${tag})`,
      'marks REAL update settings: "check" three times in one row, a row named like its card',
      { clip: group },
    );
  } finally {
    await app.close();
    removeDir(dir);
    await new Promise<void>((done) => server.close(() => done()));
    rmSync(folder, { recursive: true, force: true });
  }
}

// ── The Agents sidebar and an agent's model control ──────────────────────────────────────

async function railTo(page: Page, control: Locator, providerId: string): Promise<void> {
  await control.click();
  await picker(page).waitFor();
  await picker(page).locator(`.composer-rail-tool[data-provider="${providerId}"]`).click();
  await page.waitForTimeout(250);
}

async function firstModel(page: Page): Promise<void> {
  await picker(page).locator('[role="option"]:not([data-disabled])').first().click();
  await page.waitForTimeout(300);
}

async function marks(theme: string, language: string, width: number, height: number) {
  const tag = `${theme}-${language}-${width}`;
  const es = language === 'es';
  const dir = dataDir();
  const { app, page } = await launchApp({
    dataDir: dir,
    settings: {
      'appearance.theme': theme,
      'general.language': language,
      'code.lastProvider': 'demo',
    },
    env: { COMPLOT_PROVIDERS: 'demo,claude', COMPLOT_TEST_CLAUDE_REPLAY: PLAN },
  });
  try {
    await resize(app, width, height);
    await editor(page).waitFor();

    await page.locator('#section-tab-agents').click();
    await page.waitForTimeout(500);
    await page.locator('[data-action="new-agent"]').first().click();
    const form = page.locator('[data-form="create-agent"]');
    await form.waitFor();
    await form.locator('.composer-model').click();
    await picker(page).waitFor();
    await page.waitForTimeout(400);
    const [pickBox, labelBox] = await Promise.all([
      picker(page).boundingBox(),
      form
        .locator('.ag-field', { has: page.locator('.ag-form-controls') })
        .locator(':scope > span')
        .first()
        .boundingBox(),
    ]);
    const clearOfLabel = pickBox !== null && labelBox !== null && gapOf(pickBox, labelBox) > 0;
    const heading = oneLine(await picker(page).locator('.composer-picker-tool').textContent());
    await shot(
      page,
      `agent-create-picker-${tag}`,
      `new agent: the model picker opens ${clearOfLabel ? 'clear of' : 'OVER'} its field's label; the list beside the rail is headed "${heading}" (${tag})`,
      'leftovers MINOR marks-agent-create: the picker covered its own control’s label; the rail’s marks read as pairs with the model rows',
    );
    await firstModel(page);
    await form.locator('[data-action="create"]').click();
    await page.locator('.ag-head-name').waitFor();
    await page.locator('.ag-room .ag-hello-ask').waitFor({ timeout: 30_000 });
    await page.waitForFunction(() => document.querySelector('.ag-room[data-busy]') === null, null, {
      timeout: 90_000,
    });
    const headModel = page.locator('.ag-head .composer-model');
    await railTo(page, headModel, 'claude');
    await firstModel(page);
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: es ? 'Pasar' : 'Move', exact: true })
      .click();
    await page.locator('.ag-head .ui-mark[data-mark="claude"]').waitFor();
    await page.waitForTimeout(300);
    const chevron = await headModel.locator('.ui-chev-arrow').count();
    await shot(
      page,
      `agent-head-${tag}`,
      `the room's head on Claude Code: its model control ${chevron > 0 ? 'keeps its chevron' : 'has NO chevron'}; marks ${await markSizes(page.locator('.ag-head'))} (${tag})`,
      'leftovers MINOR marks-agent-picker-720: the model control shrank to a bare mark with no chevron',
    );
    // With an agent and no chief, the sidebar invites one.
    const invite = page.locator('.ch-tile-name').first();
    await invite.waitFor();
    const lines = await invite.evaluate((element) => {
      const lineHeight = Number.parseFloat(getComputedStyle(element).lineHeight);
      return Math.round(element.getBoundingClientRect().height / lineHeight);
    });
    // Under 720 px wide the sidebar is a sheet: the window itself is pictured then.
    const sidebar = page.locator('.shell-section:not([hidden]) > .shell-sidebar');
    await shot(
      page,
      `agents-invite-${tag}`,
      `the Agents sidebar's invite card: "${oneLine(await invite.textContent())}" on ${lines} line(s) (${tag})`,
      'leftovers MINOR marks-agent-*-es: "Agregar un / jefe de gabinete" broke over two lines',
      (await sidebar.isVisible()) ? { clip: sidebar } : {},
    );
    await panelTab(page, 'details');
    const section = page.locator('[data-section="model"]');
    await section.evaluate((element) => element.scrollIntoView({ block: 'start' }));
    await page.waitForTimeout(400);
    const inHead = await page.locator('.ag-head .composer-model').count();
    const inDetails = await section.locator('.composer-model').count();
    await shot(
      page,
      `agent-details-${tag}`,
      `details open: the model control in the head × ${inHead}, in Details › Model × ${inDetails} (${tag})`,
      'leftovers REAL marks-agent-details-1280: the model control on screen twice',
    );
  } finally {
    await app.close();
    removeDir(dir);
  }
}

// ── Menus where a tool is named, and the welcome ─────────────────────────────────────────

async function menus(theme: string, language: string, width: number, height: number) {
  const tag = `${theme}-${language}-${width}`;
  const es = language === 'es';
  const firstDir = dataDir();
  const first = await launchApp({
    dataDir: firstDir,
    settings: { 'appearance.theme': theme, 'general.language': language },
  });
  try {
    const { app, page } = first;
    await resize(app, width, height);
    // The composer specimen whose picker can switch tools: every tool in the rail, the ones
    // not ready with their dot.
    await page.evaluate(`window.location.hash = '#/dev/composer'`);
    const strip = page.locator('[data-specimen="strip"]');
    await strip.waitFor();
    await strip.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    await strip.locator('[data-control="model"]').click();
    await picker(page).waitFor();
    await page.waitForTimeout(400);
    const dots = await picker(page).evaluate((element) =>
      [...element.querySelectorAll('.composer-rail-tool[data-state]')].map((button) => {
        const id = button.getAttribute('data-provider');
        const svg = button.querySelector('.ui-mark > svg');
        if (svg === null) return `${id}: no mark`;
        const dot = getComputedStyle(button, '::after');
        const box = button.getBoundingClientRect();
        const size = Number.parseFloat(dot.width);
        const right = box.right - Number.parseFloat(dot.right);
        const top = box.top + Number.parseFloat(dot.top);
        const mark = svg.getBoundingClientRect();
        const dx = Math.max(0, mark.left - right, right - size - mark.right);
        const dy = Math.max(0, mark.top - (top + size), top - mark.bottom);
        return `${id} dot ${Math.hypot(dx, dy).toFixed(1)} px from its mark`;
      }),
    );
    await shot(
      page,
      `menu-picker-rail-${tag}`,
      `the composer's picker with every tool in its rail: ${dots.join('; ')}; marks ${await markSizes(picker(page))} (${tag})`,
      'marks REAL composer-picker-rail: the state dot 1–2 px from the Antigravity mark; marks MINOR rail marks at 16 px',
      { clip: picker(page) },
    );
    await page.keyboard.press('Escape');

    await page.evaluate(`window.location.hash = '#/dev/settings'`);
    await page.locator('[data-open="models"]').click();
    const dialog = settingsDialog(page, es);
    await dialog.waitFor();
    const writer = dialog.locator('[id="settings-row-models-writer"]');
    await writer.scrollIntoViewIfNeeded();
    await writer.locator('button').first().click();
    const list = page.locator('[role="menu"]').last();
    await list.waitFor();
    await page.waitForTimeout(400);
    await shot(
      page,
      `menu-writer-${tag}`,
      `Settings › Models, the writer's list: each tool by its mark and name, marks ${await markSizes(list)}; the page's marks ${await markSizes(dialog)} (${tag})`,
      'marks REAL the set: menus where a tool is named were not pictured; marks MINOR models-* marks at 16 px',
    );
  } finally {
    await first.app.close();
    removeDir(firstDir);
  }

  // The welcome, on a real first run: the scripted tool and Claude Code from the recording.
  const dir = dataDir();
  const second = await launchApp({
    dataDir: dir,
    settings: {
      'appearance.theme': theme,
      'general.language': language,
      'onboarding.done': false,
    },
    env: { COMPLOT_PROVIDERS: 'demo,claude', COMPLOT_TEST_CLAUDE_REPLAY: PLAN },
  });
  try {
    const { app, page } = second;
    await resize(app, width, height);
    await page.waitForSelector('.welcome-tool', { timeout: 20_000 });
    await page.waitForTimeout(600);
    const tools = page.locator('.welcome-tools');
    await shot(
      page,
      `welcome-tools-${tag}`,
      `the welcome's tools: marks ${await markSizes(tools)}, ${await tools.locator('.ui-badge').count()} badge(s) (${tag})`,
      'marks REAL the set: the welcome, where a tool is named, was not pictured',
    );
  } finally {
    await second.app.close();
    removeDir(dir);
  }
}

const cover: [string, string, number, number][] = [
  ['dark', 'en', 1280, 800],
  ['light', 'en', 720, 600],
  ['light', 'es', 1280, 800],
  ['dark', 'es', 720, 600],
];
const every: [string, string, number, number][] = [
  ['dark', 'en', 1280, 800],
  ['light', 'en', 1280, 800],
  ['dark', 'es', 1280, 800],
  ['light', 'es', 1280, 800],
  ['dark', 'en', 720, 600],
  ['light', 'en', 720, 600],
  ['dark', 'es', 720, 600],
  ['light', 'es', 720, 600],
];
const picked = values.combos?.split(',');
for (const combo of values.all ? every : cover) {
  if (picked !== undefined && !picked.includes(`${combo[0]}-${combo[1]}-${combo[2]}`)) continue;
  if (only.has('code')) await code(...combo);
  if (only.has('plan')) await plan(...combo);
  if (only.has('accounts')) await accounts(...combo);
  if (only.has('updates')) await updates(...combo);
  if (only.has('marks')) await marks(...combo);
  if (only.has('menus')) await menus(...combo);
}

process.stdout.write(`${index.length} pictures, index.txt\n`);
