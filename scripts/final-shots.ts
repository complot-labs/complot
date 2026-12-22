/**
 * Pictures of the states the final reading found nobody had pictured: the recorder strip at
 * each moment of a take, every state of the app's own update (the row of Settings › About and
 * the mark on the gear), a tool's one-time setup in the thread, the model picker with six
 * tools, the picker of Agents saying why a tool is not offered, Settings › Accounts and Models
 * over fixtures in the run's language, and a toast in a window 560 and 420 px wide.
 *
 *   node scripts/final-shots.ts --out <folder> [--theme dark|light] [--language en|es]
 *                               [--acts voice,setup,updates,picker,agents,accounts,toast,
 *                                       voicekeys,request]
 *                               [--no-build]
 *
 * `voicekeys` pictures Settings › Voice with the shortcut outside Complot held by another
 * program, then with other keys chosen; the system is never asked: the run answers for it.
 * `request` pictures a request card that carries a path.
 *
 * Everything is throwaway: the data folder is temporary and only the scripted tool runs. The
 * states come from `#/dev/states`, `#/dev/composer`, `#/dev/settings` and the gallery: nothing
 * opens the microphone, looks for an update or starts an installed tool.
 */
import './lib/ts-hooks.ts';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Page } from '@playwright/test';
import { openRuns } from './lib/agent-moves.ts';
import { buildApp, launchApp, removeDir, tempDataDir } from './lib/app.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    out: { type: 'string' },
    theme: { type: 'string', default: 'dark' },
    language: { type: 'string', default: 'en' },
    acts: {
      type: 'string',
      default: 'voice,setup,updates,picker,agents,accounts,toast,voicekeys,request',
    },
    'no-build': { type: 'boolean', default: false },
  },
});
if (values.out === undefined) {
  process.stderr.write('Missing --out <folder>\n');
  process.exit(2);
}
if (values.language !== 'en' && values.language !== 'es') {
  process.stderr.write('--language is en or es\n');
  process.exit(2);
}
const THEME = values.theme === 'light' ? 'light' : 'dark';
const LANGUAGE = values.language;
const ACTS = new Set(values.acts.split(','));
const OUT = resolve(values.out);
mkdirSync(OUT, { recursive: true });
if (!values['no-build']) buildApp();

const tag = `${THEME}-${LANGUAGE}`;
const log = (text: string): void => void process.stdout.write(`${text}\n`);
let failed = false;

let app: ElectronApplication;
let page: Page;

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

async function shot(name: string, clip?: Box): Promise<void> {
  await page.waitForTimeout(450);
  await page.screenshot({
    path: join(OUT, `${tag}-${name}.png`),
    ...(clip === undefined ? {} : { clip }),
  });
  log(`shot ${tag}-${name}`);
}

/** The box of an element, grown by a margin, kept inside the page. */
async function around(selector: string, margin = 16): Promise<Box | undefined> {
  const target = page.locator(selector).first();
  await target.scrollIntoViewIfNeeded();
  await page.waitForTimeout(200);
  const box = await target.boundingBox();
  if (box === null) return undefined;
  const view = (await page.evaluate('({ width: innerWidth, height: innerHeight })')) as {
    width: number;
    height: number;
  };
  const x = Math.max(0, box.x - margin);
  const y = Math.max(0, box.y - margin);
  return {
    x,
    y,
    width: Math.min(view.width - x, box.width + 2 * margin),
    height: Math.min(view.height - y, box.height + 2 * margin),
  };
}

async function size(width: number, height: number): Promise<void> {
  await app.evaluate(
    ({ BrowserWindow }, s) => {
      const win = BrowserWindow.getAllWindows()[0];
      win?.unmaximize();
      win?.setMinimumSize(320, 400);
      win?.setSize(s.width, s.height);
      win?.center();
    },
    { width, height },
  );
  await page.waitForTimeout(500);
}

async function go(hash: string): Promise<void> {
  await page.evaluate(`window.location.hash = ${JSON.stringify(hash)}`);
  await page.waitForTimeout(600);
}

async function rest(): Promise<void> {
  for (let n = 0; n < 3; n++) {
    const open = await page
      .locator('[role="menu"], [role="dialog"], [role="alertdialog"], [role="listbox"]')
      .count();
    if (open === 0) break;
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);
  }
  await page.evaluate('document.activeElement && document.activeElement.blur()');
  await page.mouse.move(360, 2);
  await page.waitForTimeout(150);
}

async function clearToasts(): Promise<void> {
  // One is on screen at a time: closing it brings the next that waited, until none is left.
  const close = page.locator('.ui-toast-close');
  for (let turn = 0; turn < 40 && (await close.count()) > 0; turn++) {
    await close
      .first()
      .click({ timeout: 2000 })
      .catch(() => undefined);
    await page.waitForTimeout(350);
  }
  await page.waitForTimeout(300);
}

async function act(id: string, play: () => Promise<void>): Promise<void> {
  if (!ACTS.has(id)) return;
  log(`── ${id}`);
  try {
    await play();
  } catch (error) {
    failed = true;
    log(`FAILED ${id}: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
    await page.screenshot({ path: join(OUT, `${tag}-FAILED-${id}.png`) }).catch(() => undefined);
  }
  await rest().catch(() => undefined);
}

async function quit(running: ElectronApplication): Promise<void> {
  const pid = await running.evaluate(() => process.pid).catch(() => 0);
  const closed = running.close().then(
    () => true,
    () => true,
  );
  const late = new Promise<boolean>((done) => setTimeout(() => done(false), 20_000));
  if (!(await Promise.race([closed, late]))) {
    log('the app did not close in time: ending the process this script started');
    running.process().kill();
    if (pid > 0) {
      try {
        process.kill(pid);
      } catch {
        // Already gone.
      }
    }
  }
}

const dataDir = tempDataDir();
({ app, page } = await launchApp({
  dataDir,
  settings: { 'appearance.theme': THEME, 'general.language': LANGUAGE },
}));
page.on('pageerror', (error) => {
  failed = true;
  log(`PAGE ERROR: ${error.message}`);
});

try {
  log(`${THEME} ${LANGUAGE}`);

  // ── The recorder strip, at each moment of a take ──────────────────────────
  await act('voice', async () => {
    await size(1100, 820);
    await go('#/dev/states');
    await page.waitForSelector('[data-specimen="voice-recording"]');
    const takes = await page
      .locator('[data-specimen^="voice-"]')
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-specimen') ?? ''));
    for (const take of takes) {
      await shot(take, await around(`[data-specimen="${take}"]`));
    }
  });

  // ── A tool's one-time setup: the notice, the question, how it ends ────────
  await act('setup', async () => {
    await size(1100, 820);
    await go('#/dev/states');
    await page.waitForSelector('[data-specimen="codex-sandbox"]');
    await shot('setup-codex-sandbox', await around('[data-specimen="codex-sandbox"]'));
  });

  // ── Every state of the app's own update ───────────────────────────────────
  await act('updates', async () => {
    await size(1100, 820);
    await go('#/dev/states');
    await page.waitForSelector('[data-update-state]');
    const states = await page
      .locator('[data-update-state]')
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-update-state') ?? ''));
    for (const state of states) {
      await go('#/dev/states');
      await page.locator(`[data-update-state="${state}"]`).click();
      await page.waitForTimeout(300);
      await go('#/settings/about');
      const dialog = page.getByRole('dialog').first();
      await dialog.waitFor({ timeout: 10_000 });
      await page.waitForTimeout(500);
      await shot(`update-${state}-about`);
      await rest();
      // What the rest of the window says about it: the gear, the title bar.
      await go('#/');
      await page.waitForTimeout(400);
      await shot(`update-${state}-window`);
    }
    await go('#/dev/states');
    await page.locator('[data-update-state="none"]').click();
  });

  // ── The model picker with six tools ───────────────────────────────────────
  await act('picker', async () => {
    await size(1100, 820);
    await go('#/dev/composer');
    const model = page.locator('[data-control="model"]').first();
    await model.waitFor();
    await model.scrollIntoViewIfNeeded();
    await model.click();
    await page.locator('.composer-picker').waitFor();
    await page.mouse.move(360, 2);
    await shot('picker-six-tools');
    const tools = page.locator('.composer-rail-tool');
    const count = await tools.count();
    log(`tools in the rail: ${count}`);
    for (let index = 0; index < count; index++) {
      const tool = tools.nth(index);
      const id = (await tool.getAttribute('data-provider')) ?? String(index);
      await tool.hover();
      await page.waitForTimeout(700);
      await shot(`picker-tool-${id}`);
    }
    await rest();
  });

  // ── The picker of Agents: why a tool is not offered ───────────────────────
  await act('agents', async () => {
    await size(1280, 800);
    // The section first, so its list of tools is loaded before the page adds to it.
    await go('#/');
    await page.keyboard.press('Control+2');
    await page.waitForSelector('.ag-starts[data-ready]');
    await go('#/dev/states');
    await page.locator('[data-seed-agent-tools]').click();
    await page.waitForSelector('[data-agent-tools-seeded]:not(:empty)');
    await go('#/');
    await page.locator('[data-action="new-agent"]').first().click();
    const form = page.locator('[data-form="create-agent"]');
    await form.waitFor();
    await openRuns(form);
    await form.locator('[data-control="model"]').click();
    await page.locator('.composer-picker').waitFor();
    await page.mouse.move(360, 2);
    await shot('agents-picker');
    const tools = page.locator('.composer-rail-tool');
    const count = await tools.count();
    log(`tools in the rail of Agents: ${count}`);
    for (let index = 0; index < count; index++) {
      const tool = tools.nth(index);
      const id = (await tool.getAttribute('data-provider')) ?? String(index);
      await tool.hover();
      await page.waitForTimeout(700);
      await shot(`agents-picker-tool-${id}`);
    }
    await rest();
  });

  // ── Settings over fixtures, in the run's language ─────────────────────────
  await act('accounts', async () => {
    await size(1280, 860);
    for (const fixture of ['accounts', 'models']) {
      await go('#/dev/settings');
      await page.waitForSelector(`[data-open="${fixture}"]`);
      await page.locator(`[data-open="${fixture}"]`).click();
      const dialog = page.getByRole('dialog').first();
      await dialog.waitFor({ timeout: 10_000 });
      await page.waitForTimeout(700);
      await page.mouse.move(360, 2);
      await shot(`settings-${fixture}`);
      await rest();
    }
  });

  // ── Settings › Voice: the shortcut outside Complot, taken, then other keys chosen ──
  await act('voicekeys', async () => {
    await size(1280, 860);
    // The run answers for the system: every chord is held by another program.
    await app.evaluate(({ globalShortcut }) => {
      const keys = globalShortcut as unknown as Record<string, unknown>;
      keys.register = () => false;
      keys.unregister = () => undefined;
    });
    await go('#/settings/voice');
    const row = page.locator('[id="settings-row-voice-global-shortcut"]');
    await row.waitFor({ timeout: 10_000 });
    await row.getByRole('switch').click();
    await row.getByRole('status').waitFor({ timeout: 10_000 });
    await page.mouse.move(360, 2);
    await shot('settings-voice-taken');
    // Now the system takes any chord: other keys are recorded and registered at once.
    await app.evaluate(({ globalShortcut }) => {
      (globalShortcut as unknown as Record<string, unknown>).register = () => true;
    });
    await row.locator('.settings-recorder').click();
    await page.keyboard.press('Control+Alt+Shift+F9');
    await row.getByRole('status').waitFor({ state: 'detached', timeout: 10_000 });
    await page.mouse.move(360, 2);
    await shot('settings-voice-chosen');
    await row.getByRole('switch').click();
    await rest();
  });

  // ── A request card that carries a path ────────────────────────────────────
  await act('request', async () => {
    await size(1100, 820);
    await go('#/dev/thread/requests');
    const card = page.locator('.th-request').nth(2);
    await card.waitFor({ timeout: 10_000 });
    await shot('request-with-path', await around('.th-request >> nth=2'));
  });

  // ── A toast in a narrow window ────────────────────────────────────────────
  await act('toast', async () => {
    for (const width of [560, 420]) {
      await size(width, 600);
      await go('#/dev/gallery/floating');
      for (const kind of ['Toast', 'Error']) {
        await clearToasts();
        await page.evaluate(`(() => {
          const button = [...document.querySelectorAll('button')].find(
            (item) => item.textContent.trim() === ${JSON.stringify(kind)},
          );
          button.scrollIntoView({ block: 'center' });
          button.click();
        })()`);
        await page.locator('.ui-toasts .ui-toast').first().waitFor();
        await page.mouse.move(Math.round(width / 2), 400);
        await page.waitForTimeout(500);
        await shot(`toast-${width}-${kind.toLowerCase()}`, { x: 0, y: 0, width, height: 120 });
      }
      await clearToasts();
    }
  });
} finally {
  await quit(app);
  removeDir(dataDir);
}

if (failed) {
  log('Some acts failed: see the FAILED pictures and the lines above');
  process.exit(1);
}
log('done');
