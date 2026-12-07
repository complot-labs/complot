/**
 * Pictures of what the scope-leftovers lane changed, in the real built app, for review:
 *
 * - the slash menu of a Code thread before its tool ever reported a list (the app's commands
 *   alone) and after (the tool's own first, its description on hover), with the scripted tool;
 * - a fork's name in the sidebar, then the name its own first message gives it;
 * - Claude Code's plan card and its settled line, played from a recording
 *   (`COMPLOT_TEST_CLAUDE_REPLAY`, fixtures/constructed-plan.json): no tool is started;
 * - the gallery's scroll area whose list shrinks and grows, with the bar's length measured;
 * - Settings › Accounts over fixtures, walked top to bottom, with the failed update's words,
 *   its exit code on hover and its command by hand;
 * - the tool marks where they had not been pictured: the Code and Agents sidebars (which draw
 *   none) and an agent's model control (the new-agent dialog, the room's head, the details
 *   panel), each mark's fill and place measured. Claude Code is the recording above, so its
 *   mark is a real one and no tool is started.
 *
 * Dark and light, English and Spanish, 1280 × 800 and 720 × 600. Writes `index.txt` beside the
 * pictures. Data folders live in this checkout's .tmp/ and are removed afterwards.
 *
 *   node scripts/leftovers-shots.ts --out <folder> [--no-build] [--only code,plan,accounts,marks]
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Locator, Page } from '@playwright/test';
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
const out = resolve(values.out);
mkdirSync(out, { recursive: true });
const only = new Set((values.only ?? 'code,plan,accounts,marks').split(','));
if (!values['no-build']) buildApp();

const PLAN = join(ROOT, 'src/host/sessions/drivers/claude/fixtures/constructed-plan.json');
const index: string[] = [];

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

async function shot(page: Page, name: string, what: string, keepPointer = false): Promise<void> {
  if (!keepPointer) await page.mouse.move(2, 2);
  await page.waitForTimeout(350);
  const file = `${name}.png`;
  await page.screenshot({ path: join(out, file) });
  index.push(`${file}  ${what}`);
  process.stdout.write(`${file}\n`);
}

const editor = (page: Page): Locator => page.locator('.code-main [role="textbox"]');
const menu = (page: Page): Locator => page.locator('.composer-trigger');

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
    await shot(
      page,
      `slash-none-${tag}`,
      `slash menu before the tool ever reported a list: the app's commands alone (${tag})`,
    );
    await emptyComposer(page);

    await send(page, 'Just say hello');
    await page.getByText('That is all.').first().waitFor({ timeout: 30_000 });
    await editor(page).click();
    await page.keyboard.type('/');
    await menu(page).getByRole('option', { name: '/review' }).waitFor();
    await shot(
      page,
      `slash-tool-${tag}`,
      `slash menu after the scripted tool reported three: /review, /explain, /tidy first, then the app's (${tag})`,
    );
    await menu(page).getByRole('option', { name: '/review' }).hover();
    await page.locator('.ui-tip').waitFor();
    await shot(
      page,
      `slash-tip-${tag}`,
      `the tool's own description of /review on hover (${tag})`,
      true,
    );
    await emptyComposer(page);

    await palette(page, es ? 'bifurcar' : 'fork', es ? 'Bifurcar este hilo' : 'Fork this thread');
    await page
      .locator('[data-thread]')
      .filter({ hasText: es ? 'Bifurcación de «' : 'Fork of “' })
      .waitFor({ timeout: 15_000 });
    await shot(page, `fork-title-${tag}`, `a fork named after its source (${tag})`);
    await send(page, es ? 'Seguir en la bifurcación' : 'Carry on in the fork');
    await page.getByText('That is all.').nth(1).waitFor({ timeout: 30_000 });
    await page.waitForTimeout(800);
    await shot(
      page,
      `fork-named-${tag}`,
      `the fork after its first message: named by it, then by the title written from it (${tag})`,
    );

    await page.evaluate(`window.location.hash = '#/dev/gallery/lists'`);
    const box = page.locator('[data-case="scroll-shrink"]');
    await box.waitFor();
    await box.scrollIntoViewIfNeeded();
    const view = box.locator('.ui-scroll-view');
    const thumb = box.locator('.ui-scrollthumb');
    const measure = async (): Promise<string> => {
      const [viewport, content, bar] = await Promise.all([
        view.evaluate((element) => [element.clientHeight, element.scrollHeight]),
        view.evaluate((element) => element.scrollHeight),
        thumb.evaluate((element) => element.getBoundingClientRect().height),
      ]);
      const expected = (viewport[0] ?? 0) / content;
      const track = (await box.locator('.ui-scrollbar').boundingBox())?.height ?? 0;
      return `bar ${bar.toFixed(0)} px of ${track.toFixed(0)} (${((bar / track) * 100).toFixed(0)} %), content ${content} px in ${viewport[0]} px (${(expected * 100).toFixed(0)} %)`;
    };
    for (const rows of [60, 18, 6]) {
      await box.getByRole('button', { name: `${rows} rows` }).click();
      await page.waitForTimeout(300);
      await view.hover();
      await page.waitForTimeout(250);
      const reading = rows === 6 ? 'no bar: nothing to scroll' : await measure();
      await shot(
        page,
        `scroll-${rows}-${tag}`,
        `gallery scroll area with ${rows} rows: ${reading} (${tag})`,
        true,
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
    await shot(
      page,
      `plan-card-${tag}`,
      `Claude Code's plan offered: named by its own heading, Start and Keep planning (${tag})`,
    );
    await start.click();
    await page.getByText('Starting with notes.md').waitFor({ timeout: 30_000 });
    await page.waitForTimeout(600);
    await shot(
      page,
      `plan-settled-${tag}`,
      `the plan's settled line after Start, then the answer (${tag})`,
    );
  } finally {
    await app.close();
    removeDir(dir);
  }
}

// ── Settings › Accounts over fixtures, top to bottom ─────────────────────────────────────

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
    const dialog = page.getByRole('dialog', { name: es ? 'Configuración' : 'Settings' });
    await dialog.waitFor();
    // The tools that are not installed fold into one row: open, so the walk shows their line.
    await dialog.getByRole('button', { name: es ? /sin instalar/ : /not installed/ }).click();
    await page.waitForTimeout(600);
    const view = dialog.locator('.settings-page-scroll .ui-scroll-view').first();
    // Opening the row scrolled to it: the walk starts at the top.
    await view.evaluate((element) => {
      element.scrollTop = 0;
    });
    await page.waitForTimeout(300);
    let part = 1;
    for (;;) {
      await shot(
        page,
        `accounts-${part}-${tag}`,
        `Settings › Accounts over fixtures, part ${part} (${tag})`,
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
    const failed = dialog.getByRole('status').filter({ hasText: es ? 'falló' : 'failed' });
    await failed.scrollIntoViewIfNeeded();
    await failed.hover();
    await page.locator('.ui-tip').waitFor();
    await shot(
      page,
      `accounts-failed-tip-${tag}`,
      `the failed update: words first, the exit code on hover, the command by hand under it (${tag})`,
      true,
    );
  } finally {
    await app.close();
    removeDir(dir);
  }
}

// ── The tool marks in the sidebars and in an agent's model control ───────────────────────

const picker = (page: Page): Locator => page.locator('.composer-picker');

/**
 * A mark's fill and where it sits: its edge in its slot, whether it is centred there, and how
 * far the slot's middle is from its control's middle line. Read once a popover has scaled in.
 */
async function markIn(control: Locator, id: string): Promise<string> {
  await control.page().waitForTimeout(400);
  return control.evaluate((element, mark) => {
    const slot = element.querySelector(`.ui-mark[data-mark="${mark}"]`);
    const svg = slot?.querySelector('svg') ?? null;
    if (slot === null || svg === null) return `no ${mark} mark`;
    const shape = svg.querySelector('path, circle, rect, polygon, ellipse');
    const fill = shape === null ? 'none' : getComputedStyle(shape).fill;
    const middle = (box: DOMRect): [number, number] => [
      box.left + box.width / 2,
      box.top + box.height / 2,
    ];
    const drawn = svg.getBoundingClientRect();
    const place = slot.getBoundingClientRect();
    const [dx, dy] = middle(drawn).map((value, at) => value - (middle(place)[at] ?? 0));
    const line = middle(place)[1] - middle(element.getBoundingClientRect())[1];
    const centred = Math.abs(dx ?? 0) < 0.5 && Math.abs(dy ?? 0) < 0.5;
    return `${mark} mark ${drawn.width.toFixed(0)} px in its ${place.width.toFixed(0)} px slot${centred ? ', centred' : `, off by ${dx?.toFixed(1)}, ${dy?.toFixed(1)}`}, ${line.toFixed(1)} px from the control's middle line, fill ${fill}`;
  }, id);
}

async function marksInSidebar(page: Page): Promise<string> {
  const count = await page.locator('.shell-sidebar .ui-mark').count();
  return count === 0 ? 'the sidebar draws no tool mark' : `the sidebar draws ${count} marks`;
}

/** Opens a model control's picker on a tool of its rail. */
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

    // Code: a thread in the sidebar, then a new one moved to Claude Code before its first message.
    await send(page, 'Just say hello');
    await page.getByText('That is all.').first().waitFor({ timeout: 30_000 });
    await palette(
      page,
      es ? 'nuevo hilo' : 'new thread',
      es ? 'Nuevo hilo sin proyecto' : 'New thread, no project',
    );
    await editor(page).waitFor();
    const codeModel = page.locator('.code-main .composer-model');
    await railTo(page, codeModel, 'claude');
    const codeRail = picker(page).locator('.composer-rail-tool[data-provider="claude"]');
    await shot(
      page,
      `marks-code-picker-${tag}`,
      `Code: the model picker on Claude Code, its rail (${await markIn(codeRail, 'claude')}) (${tag})`,
    );
    await firstModel(page);
    await shot(
      page,
      `marks-code-sidebar-${tag}`,
      `Code: ${await marksInSidebar(page)}; the composer's model control (${await markIn(codeModel, 'claude')}) (${tag})`,
    );

    // Agents: made on the scripted tool (it says hello), then moved to Claude Code, which starts nothing.
    await page.locator('#section-tab-agents').click();
    await page.locator('[data-action="new-agent"]').first().click();
    const form = page.locator('[data-form="create-agent"]');
    await form.waitFor();
    const createModel = form.locator('.composer-model');
    await railTo(page, createModel, 'claude');
    await shot(
      page,
      `marks-agent-create-${tag}`,
      `new agent: the model picker on Claude Code (${await markIn(picker(page).locator('.composer-rail-tool[data-provider="claude"]'), 'claude')}) (${tag})`,
    );
    await picker(page).locator('.composer-rail-tool[data-provider="demo"]').click();
    await firstModel(page);
    await form.locator('[data-action="create"]').click();
    await page.locator('.ag-head-name').waitFor();
    await page.locator('.ab-agent').first().waitFor({ timeout: 30_000 });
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
    await shot(
      page,
      `marks-agents-sidebar-${tag}`,
      `Agents: ${await marksInSidebar(page)}, a row draws the agent's face; the room's head (${await markIn(headModel, 'claude')}) (${tag})`,
    );
    await headModel.click();
    await picker(page).waitFor();
    await shot(
      page,
      `marks-agent-picker-${tag}`,
      `an agent's model picker on Claude Code's models (${await markIn(picker(page).locator('.composer-rail-tool[data-provider="claude"]'), 'claude')}) (${tag})`,
    );
    await page.keyboard.press('Escape');
    await page.locator('[data-control="details"]').click();
    const section = page.locator('[data-section="model"]');
    await section.evaluate((element) => element.scrollIntoView({ block: 'start' }));
    await page.waitForTimeout(400);
    await shot(
      page,
      `marks-agent-details-${tag}`,
      `the agent's details › Model (${await markIn(section.locator('.composer-model'), 'claude')}) (${tag})`,
    );
  } finally {
    await app.close();
    removeDir(dir);
  }
}

const combos: [string, string, number, number][] = [
  ['dark', 'en', 1280, 800],
  ['light', 'en', 1280, 800],
  ['dark', 'es', 1280, 800],
  ['light', 'es', 1280, 800],
  ['dark', 'en', 720, 600],
  ['light', 'en', 720, 600],
  ['dark', 'es', 720, 600],
  ['light', 'es', 720, 600],
];
for (const combo of combos) {
  if (only.has('code')) await code(...combo);
  if (only.has('plan')) await plan(...combo);
  if (only.has('accounts')) await accounts(...combo);
  if (only.has('marks')) await marks(...combo);
}

// A run of some parts keeps the other parts' lines.
const indexFile = join(out, 'index.txt');
const fresh = new Set(index.map((line) => line.split(' ')[0]));
const kept = existsSync(indexFile)
  ? readFileSync(indexFile, 'utf8')
      .split('\n')
      .filter((line) => line.trim() !== '' && !fresh.has(line.split(' ')[0]))
  : [];
writeFileSync(indexFile, `${[...kept, ...index].sort().join('\n')}\n`);
process.stdout.write(`${index.length} pictures, index.txt\n`);
