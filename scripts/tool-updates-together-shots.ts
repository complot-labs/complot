/**
 * Pictures of the coding tools' updates running together, in the real built app, for review:
 * three updates at the same moment (each with its own bar and percent), one failed beside one
 * done on their Accounts cards (the failed one with the tool's own last line and exit code), and
 * the row of a newer major Complot has not been checked with.
 *
 * Stand-ins only: the scripted demo tool and the recorded Claude Code and Codex load (no real tool
 * starts), and two named stand-ins are checked as Grok and OpenCode (nothing else of them exists).
 * Every update is a script from `scripts/lib/standin-tools.ts` with a loopback feed: nothing real
 * is read or updated, nothing is downloaded. Dark in English at 1280 × 800; `--all` adds light in
 * Spanish at 720 × 600. Writes `index.txt` beside the pictures.
 *
 *   node scripts/tool-updates-together-shots.ts --out <folder> [--no-build] [--all]
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Locator, Page } from '@playwright/test';
import { buildApp, launchApp, ROOT, removeDir } from './lib/app.ts';
import {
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
const LOADED = ['demo', 'claude', 'codex'];
const NAMED: Record<string, string> = { grok: 'Grok', opencode: 'OpenCode' };
const TOOLS = [...LOADED, ...Object.keys(NAMED)];
const RUN = join(ROOT, '.tmp', `tool-updates-together-shots-${process.pid}`);
const index: string[] = [];

const WORDS = {
  en: { settings: 'Settings', update: 'Update' },
  es: { settings: 'Configuración', update: 'Actualizar' },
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

async function shot(page: Page, name: string, what: string): Promise<void> {
  await page.mouse.move(2, 2);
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
  const standIn = (id: string, kind: StandInKind, from = INSTALLED): void => {
    tools[id] = writeStandIn(join(folder, 'tools'), kind, { from, to: LATEST, name: id });
  };
  standIn('demo', 'steps');
  standIn('codex', 'steps');
  standIn('grok', 'steps');
  standIn('claude', 'network');
  // OpenCode at 1.19.6, nothing newer on its own feed; its maker's other feed names 2.5.1.
  standIn('opencode', 'clean', '1.19.6');
  const feed = await startFeed({
    demo: LATEST,
    codex: LATEST,
    grok: LATEST,
    claude: LATEST,
    opencode: '1.19.6',
    'opencode-next': '2.5.1',
  });
  const dataDir = join(folder, 'data');
  mkdirSync(dataDir, { recursive: true });
  const { app, page } = await launchApp({
    dataDir,
    settings: {
      'appearance.theme': theme,
      'general.language': language,
      'code.lastProvider': 'demo',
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
          ...(id === 'opencode' ? { next: feed.url('opencode-next') } : {}),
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

  try {
    await resize(app, width, height);
    await column().locator('.tu-row').nth(4).waitFor({ timeout: 30_000 });

    // Three Updates pressed one after another: each starts at once.
    for (const name of ['Demo', 'Codex', 'Grok']) {
      await row(name).getByRole('button', { name: w.update, exact: true }).click();
    }
    await column().locator('.tu-row .tu-row-amount').nth(2).waitFor({ timeout: 20_000 });
    await shot(
      page,
      `three-together-${tag}`,
      `Demo, Codex and Grok updating at the same moment: each row "Updating…" with its own bar and its own percent; Claude Code still offers Update; OpenCode's row says version 2 is out, not yet checked, with Show (${tag})`,
    );

    // They end; Claude Code's update fails while Codex's "Up to date" stands on its card.
    await row('Codex').locator('.tu-row-amount').filter({ hasText: LATEST }).waitFor({
      timeout: 30_000,
    });
    await row('Claude Code').getByRole('button', { name: w.update, exact: true }).click();
    await row('Claude Code').locator('.tu-row-glyph').waitFor({ timeout: 30_000 });
    await page.keyboard.press('Control+,');
    await dialog().waitFor();
    await dialog().locator('.settings-nav-item[data-page="accounts"]').click();
    await card('claude').locator('.tu-said').waitFor();
    await card('claude').evaluate((element) => element.scrollIntoView({ block: 'start' }));
    await page.waitForTimeout(400);
    await shot(
      page,
      `failed-beside-done-${tag}`,
      `Accounts: Claude Code's card failed ("No network connection", then the tool's own last line quoted with its exit code, then what to do and Try again), Codex's card below it "Up to date" (${tag})`,
    );
    await page.keyboard.press('Escape');
    await dialog().waitFor({ state: 'detached' });

    await row('OpenCode').waitFor();
    await page.waitForTimeout(4500);
    await shot(
      page,
      `newer-major-row-${tag}`,
      `the rows left: Claude Code failed with Show, and OpenCode "Version 2 is out, not yet checked with Complot" with Show and no Update (${tag})`,
    );
  } finally {
    await app.close();
    await feed.close();
  }
}

try {
  await run('dark', 'en', 1280, 800);
  if (values.all) await run('light', 'es', 720, 600);
  writeFileSync(join(out, 'index.txt'), `${index.join('\n')}\n`);
} finally {
  removeDir(RUN);
}
