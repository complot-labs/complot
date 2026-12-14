/**
 * Pictures of the coding tools' updates in the real built app, for review. Each update is a row
 * at the foot of the left column, above Settings: the column closed with the one notice that
 * counts them, six rows (four in sight, the list scrolls), three rows, one row, a row starting
 * (a bar with no amount), with the percent, up to date, waiting for a thread (and the whole of
 * its cut line on hover), failed with Show; and the Accounts card updating (no amount, then the
 * percent), failed with its buttons, and its Details open (a quiet inset, not a terminal).
 *
 * Six tools stand in: the scripted demo tool and the recorded Claude Code and Codex (no real
 * tool starts), and three named stand-ins checked as Grok, Cursor and OpenCode (nothing else of
 * them exists). Each is replaced for the update by a stand-in script from
 * `scripts/lib/standin-tools.ts`, with a loopback feed. Nothing real is read or updated, nothing
 * is downloaded. Dark in English and light in Spanish, each at 1280 × 800 and 720 × 600; `--all`
 * adds dark in Spanish and light in English. Writes `index.txt` beside the pictures, one line
 * per picture saying what it should show.
 *
 *   node scripts/cli-update-shots.ts --out <folder> [--no-build] [--only <tag>] [--all]
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Locator, Page } from '@playwright/test';
import { buildApp, launchApp, ROOT, removeDir } from './lib/app.ts';
import {
  type Feed,
  type StandInKind,
  type StandInTool,
  startFeed,
  writeStandIn,
} from './lib/standin-tools.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    out: { type: 'string' },
    'no-build': { type: 'boolean', default: false },
    only: { type: 'string' },
    all: { type: 'boolean', default: false },
  },
});
if (values.out === undefined) {
  process.stderr.write('Missing --out <folder>\n');
  process.exit(2);
}
const out = resolve(values.out);
mkdirSync(out, { recursive: true });
if (!values['no-build']) buildApp();

const INSTALLED = '2.3.2';
const LATEST = '2.4.5';
const PLAN = join(ROOT, 'src/host/sessions/drivers/claude/fixtures/constructed-plan.json');
const CODEX = join(ROOT, 'src/host/sessions/drivers/codex/fixtures/one-word.jsonl');
/** The tools that load (no real one starts). */
const LOADED = ['demo', 'claude', 'codex'];
/** Stand-ins of tools that are not loaded, checked under these names. */
const NAMED: Readonly<Record<string, string>> = {
  grok: 'Grok',
  cursor: 'Cursor',
  opencode: 'OpenCode',
};
const TOOLS = [...LOADED, ...Object.keys(NAMED)];
const RUN = join(ROOT, '.tmp', `cli-update-shots-${process.pid}`);
const index: string[] = [];

const WORDS = {
  en: {
    settings: 'Settings',
    update: 'Update',
    searchNow: 'Search now',
    details: 'Details',
    close: 'Close',
    show: 'Show',
    stop: 'Stop',
    noProject: 'New thread, no project',
    search: 'no project',
    six: '6 tools have updates',
  },
  es: {
    settings: 'Configuración',
    update: 'Actualizar',
    searchNow: 'Buscar ahora',
    details: 'Detalles',
    close: 'Cerrar',
    show: 'Ver',
    stop: 'Detener',
    noProject: 'Nuevo hilo sin proyecto',
    search: 'sin proyecto',
    six: '6 herramientas por actualizar',
  },
} as const;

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

async function run(theme: 'dark' | 'light', language: 'en' | 'es', width: number, height: number) {
  const tag = `${theme}-${language}-${width}`;
  const w = WORDS[language];
  const folder = join(RUN, tag);
  const tools: Record<string, StandInTool> = {};
  const standIn = (id: string, kind: StandInKind): StandInTool => {
    const tool = writeStandIn(join(folder, 'tools'), kind, {
      from: INSTALLED,
      to: LATEST,
      name: id,
    });
    tools[id] = tool;
    return tool;
  };
  standIn('demo', 'steps');
  for (const id of TOOLS.slice(1)) standIn(id, 'clean');
  const feed: Feed = await startFeed(Object.fromEntries(TOOLS.map((id) => [id, LATEST])));
  const dataDir = join(folder, 'data');
  mkdirSync(dataDir, { recursive: true });
  const { app, page } = await launchApp({
    dataDir,
    settings: {
      'appearance.theme': theme,
      'general.language': language,
      'code.lastProvider': 'demo',
      // The column closed at start: the one notice says what the rows would.
      'workspace.sidebarCollapsed': true,
    },
    env: {
      COMPLOT_PROVIDERS: LOADED.join(','),
      COMPLOT_TEST_CLAUDE_REPLAY: PLAN,
      COMPLOT_TEST_CODEX_REPLAY: CODEX,
      COMPLOT_TEST_TOOL_UPDATES: JSON.stringify({
        tools: TOOLS.map((id) => ({
          providerId: id,
          tool: tools[id]?.path,
          feed: feed.url(id),
          ...(NAMED[id] === undefined ? {} : { name: NAMED[id] }),
        })),
        delayMs: 1500,
        limitMs: 15_000,
        questionMs: 1500,
      }),
    },
  });
  const dialog = (): Locator => page.getByRole('dialog', { name: w.settings });
  const card = (id: string): Locator =>
    dialog().locator('.ui-settings-card', {
      has: page.locator(`[id="settings-row-accounts-${id}"]`),
    });
  const column = (): Locator => page.locator('.shell-section:not([hidden]) .tu-rows');
  const row = (name: string): Locator =>
    column().locator('.tu-row', {
      has: page.locator('.tu-row-name').getByText(name, { exact: true }),
    });
  const show = async (id: string): Promise<void> => {
    await card(id).evaluate((element) => element.scrollIntoView({ block: 'center' }));
    await page.waitForTimeout(250);
  };
  // Settings closes with a short fade; a click on its leaving copy lands on nothing.
  const leave = async (): Promise<void> => {
    await page.keyboard.press('Escape');
    await dialog().waitFor({ state: 'detached' });
  };
  const accounts = async (): Promise<void> => {
    if ((await dialog().count()) === 0) await page.keyboard.press('Control+,');
    await dialog().waitFor();
    await dialog().locator('.settings-nav-item[data-page="accounts"]').click();
    await page.waitForTimeout(400);
  };
  const again = async (id: string, kind: StandInKind): Promise<StandInTool> => {
    const tool = standIn(id, kind);
    await accounts();
    await dialog()
      .locator('[id="settings-row-accounts-last-check"]')
      .getByRole('button', { name: w.searchNow })
      .click();
    await card(id).getByRole('button', { name: w.update, exact: true }).waitFor();
    return tool;
  };
  const closeRow = async (name: string): Promise<void> => {
    await row(name).hover();
    await row(name).getByRole('button', { name: w.close }).click();
    await row(name).waitFor({ state: 'detached' });
  };

  try {
    await resize(app, width, height);
    const notice = page.locator('.ui-toast', { hasText: w.six });
    await notice.waitFor({ timeout: 30_000 });
    await page.waitForTimeout(400);
    await shot(
      page,
      `column-closed-notice-${tag}`,
      `the column closed: one notice in the title bar counts six updates, its action Show (${tag})`,
    );

    await notice.getByRole('button', { name: w.show }).click();
    await column().locator('.tu-row').nth(5).waitFor();
    await page.waitForTimeout(500);
    await shot(
      page,
      `six-rows-${tag}`,
      `Show opened the column: one container above Settings, head "Updates" with Update all, four rows in sight and the list scrolls; mark, name, "2.3.2 → 2.4.5" in the second ink, Update; no notice (${tag})`,
    );
    await column()
      .locator('.ui-scroll-view')
      .evaluate((view) => {
        view.scrollTop = view.scrollHeight;
      });
    await page.waitForTimeout(400);
    await shot(
      page,
      `six-rows-scrolled-${tag}`,
      `the same six rows scrolled to the end: Cursor and OpenCode in sight (${tag})`,
    );

    for (const name of Object.values(NAMED)) await closeRow(name);
    await shot(
      page,
      `three-rows-${tag}`,
      `three rows after closing three: Demo, Claude Code, Codex, each with Update; the head stays (${tag})`,
    );
    await row('Codex').hover();
    await page.waitForTimeout(300);
    await shot(
      page,
      `row-hover-close-${tag}`,
      `the pointer on Codex's row: the close glyph shows at the end of its first line (${tag})`,
      true,
    );

    // A row runs its update right there.
    await row('Demo').getByRole('button', { name: w.update, exact: true }).click();
    await row('Demo').locator('.tu-bar:not([data-amount])').waitFor({ timeout: 10_000 });
    await shot(
      page,
      `starting-${tag}`,
      `Demo starting: "Updating…" and a thin bar with no amount under the row, nothing at its end (${tag})`,
    );
    await row('Demo')
      .locator('.tu-row-amount')
      .filter({ hasText: /^(37|64|88) %$/ })
      .waitFor({ timeout: 20_000 });
    await shot(
      page,
      `percent-${tag}`,
      `Demo with the percent its command printed: the bar fills, the amount at the row's end in the second ink (${tag})`,
    );
    await column().locator('.tu-row[data-state="done"]').waitFor({ timeout: 30_000 });
    await shot(
      page,
      `done-${tag}`,
      `Demo up to date: the check, "Up to date", 2.4.5 at the end; it leaves after about four seconds (${tag})`,
    );
    await row('Demo').waitFor({ state: 'detached', timeout: 15_000 });

    // A failure in a row: what failed, and Show.
    await again('claude', 'network');
    await leave();
    await row('Claude Code').getByRole('button', { name: w.update, exact: true }).click();
    await row('Claude Code').locator('.tu-row-glyph').waitFor({ timeout: 30_000 });
    await shot(
      page,
      `failed-row-${tag}`,
      `Claude Code failed: the warning glyph, "No network connection", Show; no command (${tag})`,
    );
    await row('Claude Code').getByRole('button', { name: w.show }).click();
    await dialog().waitFor();
    await page.waitForTimeout(600);
    await shot(
      page,
      `failed-show-card-${tag}`,
      `Show opened Settings › Accounts on Claude Code's card: what failed, the fix, Try again, Details closed (${tag})`,
    );
    await card('claude').locator('.tu-block').getByRole('button', { name: w.close }).click();

    // The card's face after a failure that is fixed by hand: buttons only, the rest in Details.
    await again('claude', 'elevation');
    await card('claude').getByRole('button', { name: w.update, exact: true }).click();
    await card('claude').locator('.tu-glyph[data-tone="bad"]').waitFor({ timeout: 30_000 });
    await show('claude');
    await shot(
      page,
      `card-failed-${tag}`,
      `the card failed: "Needs administrator rights", the fix, Copy command; no command text, nothing monospace, Details closed (${tag})`,
    );
    await card('claude').locator('.tu-details').getByRole('button').first().click();
    await card('claude').locator('.tu-output').filter({ hasText: /\S/ }).waitFor();
    await page.waitForTimeout(400);
    await show('claude');
    await shot(
      page,
      `card-details-${tag}`,
      `Details open: the whole command, what it printed and the exit code, in a quiet inset in the second ink, not a black box (${tag})`,
    );
    await card('claude').locator('.tu-block').getByRole('button', { name: w.close }).click();

    // The card runs an update with the same bar.
    await again('demo', 'steps');
    await card('demo').getByRole('button', { name: w.update, exact: true }).click();
    await card('demo').locator('.tu-bar:not([data-amount])').waitFor({ timeout: 10_000 });
    await show('demo');
    await shot(
      page,
      `card-starting-${tag}`,
      `the card starting: "Updating…" and the bar with no amount under its head (${tag})`,
    );
    await card('demo')
      .locator('.tu-amount')
      .filter({ hasText: /^(37|64|88) %$/ })
      .waitFor({ timeout: 20_000 });
    await show('demo');
    await shot(
      page,
      `card-percent-${tag}`,
      `the card updating: the bar fills, the percent at the line's end (${tag})`,
    );
    await card('demo').locator('.tu-glyph[data-tone="ok"]').waitFor({ timeout: 30_000 });

    // Waiting for a thread of its tool.
    await again('demo', 'clean');
    await leave();
    await page.keyboard.press('Control+k');
    const palette = page.locator('[role="dialog"]').filter({ has: page.getByRole('combobox') });
    await palette.getByRole('combobox').fill(w.search);
    await palette.getByRole('option', { name: w.noProject }).click();
    await page.locator('.code-main [role="textbox"]').click();
    await page.keyboard.type('pictures hold');
    await page.keyboard.press('Enter');
    const stop = page.locator('.code-main').getByRole('button', { name: w.stop }).first();
    await stop.waitFor({ timeout: 20_000 });
    await row('Demo').getByRole('button', { name: w.update, exact: true }).click();
    await column().locator('.tu-row[data-state="waiting"]').waitFor();
    await shot(
      page,
      `waiting-${tag}`,
      `Demo waits for its running thread: "Updates when “pictures hold” finishes", cut if long, with Cancel (${tag})`,
    );
    await row('Demo').locator('.tu-row-text').hover();
    await page.waitForTimeout(900);
    await shot(
      page,
      `waiting-whole-${tag}`,
      `the pointer on the cut wait line: the whole of it in a tooltip (when it is cut) (${tag})`,
      true,
    );
    // A thread still working, or an update running, would hold the app's quit on its question.
    await stop.click();
    await column().locator('.tu-row[data-state="done"]').waitFor({ timeout: 30_000 });
    await row('Demo').waitFor({ state: 'detached', timeout: 15_000 });

    await closeRow('Codex');
    await shot(
      page,
      `one-row-${tag}`,
      `one row left, Claude Code with Update; no head (only one can run) (${tag})`,
    );
  } finally {
    // Never left hanging on the quit question: after half a minute this run's own app is ended.
    const closed = await Promise.race([
      app.close().then(() => true),
      new Promise<boolean>((done) => setTimeout(() => done(false), 30_000)),
    ]);
    if (!closed) app.process().kill();
    await feed.close();
    removeDir(folder);
  }
}

type Combo = readonly ['dark' | 'light', 'en' | 'es', number, number];
const combos: Combo[] = [
  ['dark', 'en', 1280, 800],
  ['light', 'es', 1280, 800],
  ['dark', 'en', 720, 600],
  ['light', 'es', 720, 600],
  // The other two sets, on request.
  ...(values.all
    ? ([
        ['dark', 'es', 1280, 800],
        ['light', 'en', 1280, 800],
        ['dark', 'es', 720, 600],
        ['light', 'en', 720, 600],
      ] satisfies Combo[])
    : []),
];
try {
  for (const [theme, language, width, height] of combos) {
    if (values.only !== undefined && !`${theme}-${language}-${width}`.includes(values.only)) {
      continue;
    }
    await run(theme, language, width, height);
  }
} finally {
  writeFileSync(join(out, 'index.txt'), `${index.join('\n')}\n`);
  removeDir(RUN);
}
