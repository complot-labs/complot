/**
 * Pictures of the coding tools' updates running in the background, in the real built app, for
 * review: the notice that counts three updates, a card before its update, updating (with the
 * percent the tool reports) while another waits its turn, updated, each failure with its words
 * and its one action, Details open, and an update waiting for an agent at work and for a running
 * thread.
 *
 * Three tools stand in (the scripted demo tool and the recorded Claude Code and Codex: no real
 * tool starts), each replaced for the update by a stand-in script from
 * `scripts/lib/standin-tools.ts`, with a loopback feed. Nothing real is read or updated, nothing
 * is downloaded. Dark in English and light in Spanish, each at 1280 × 800 and 720 × 600. Writes
 * `index.txt` beside the pictures, one line per picture saying what it should show.
 *
 *   node scripts/cli-update-shots.ts --out <folder> [--no-build]
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Locator, Page } from '@playwright/test';
import { buildApp, launchApp, ROOT, removeDir } from './lib/app.ts';
import {
  type Feed,
  holdFile,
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
const TOOLS = ['demo', 'claude', 'codex'];
const RUN = join(ROOT, '.tmp', `cli-update-shots-${process.pid}`);
const index: string[] = [];

const WORDS = {
  en: {
    settings: 'Settings',
    update: 'Update',
    searchNow: 'Search now',
    details: 'Details',
    close: 'Close',
    cancel: 'Cancel',
    stop: 'Stop',
    noProject: 'New thread, no project',
    three: '3 tools have updates',
    agentsTab: 'Agents',
    agentRole: 'Keeps the release notes',
    agentDo: 'Write the release notes as work lands.',
  },
  es: {
    settings: 'Configuración',
    update: 'Actualizar',
    searchNow: 'Buscar ahora',
    details: 'Detalles',
    close: 'Cerrar',
    cancel: 'Cancelar',
    stop: 'Detener',
    noProject: 'Nuevo hilo sin proyecto',
    three: '3 herramientas por actualizar',
    agentsTab: 'Agentes',
    agentRole: 'Lleva las notas de versión',
    agentDo: 'Escribir las notas de versión a medida que llega el trabajo.',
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
  standIn('claude', 'clean');
  standIn('codex', 'clean');
  const feed: Feed = await startFeed({ demo: LATEST, claude: LATEST, codex: LATEST });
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
      COMPLOT_PROVIDERS: TOOLS.join(','),
      COMPLOT_TEST_CLAUDE_REPLAY: PLAN,
      COMPLOT_TEST_CODEX_REPLAY: CODEX,
      COMPLOT_TEST_TOOL_UPDATES: JSON.stringify({
        tools: TOOLS.map((id) => ({ providerId: id, tool: tools[id]?.path, feed: feed.url(id) })),
        delayMs: 1500,
        limitMs: 12_000,
        questionMs: 1500,
      }),
    },
  });
  const dialog = (): Locator => page.getByRole('dialog', { name: w.settings });
  const card = (id: string): Locator =>
    dialog().locator('.ui-settings-card', {
      has: page.locator(`[id="settings-row-accounts-${id}"]`),
    });
  const line = (id: string): Locator => card(id).locator('.tu-block [role="status"]');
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
    await dialog()
      .locator('[id="settings-row-accounts-last-check"]')
      .getByRole('button', { name: w.searchNow })
      .click();
    await card(id).getByRole('button', { name: w.update, exact: true }).waitFor();
    return tool;
  };

  try {
    await resize(app, width, height);
    const notice = page.locator('.ui-toast', { hasText: w.three });
    await notice.waitFor({ timeout: 30_000 });
    await page.waitForTimeout(400);
    await shot(
      page,
      `notice-three-${tag}`,
      `the one notice that counts three updates, with Update all as its one action (${tag})`,
    );
    await page.keyboard.press('Escape');

    await accounts();
    await show('demo');
    await shot(
      page,
      `before-${tag}`,
      `Accounts: each card's version reads 2.3.2 → 2.4.5 with Update right after it (${tag})`,
    );

    await card('demo').getByRole('button', { name: w.update, exact: true }).click();
    await card('claude').getByRole('button', { name: w.update, exact: true }).click();
    // A percent the usage meters below do not show (12 % and 40 %): it is the command's own.
    await line('demo')
      .filter({ hasText: /\b(37|64|88) %/ })
      .waitFor({ timeout: 20_000 });
    await show('demo');
    await shot(
      page,
      `updating-${tag}`,
      `Demo updating with the percent its command printed (working glyph, no terminal); Claude Code below waits its turn: "updates after Demo" with Cancel (${tag})`,
    );
    await card('demo').locator('.tu-glyph[data-tone="ok"]').waitFor({ timeout: 30_000 });
    await card('claude').locator('.tu-glyph[data-tone="ok"]').waitFor({ timeout: 30_000 });
    await show('demo');
    await shot(
      page,
      `updated-${tag}`,
      `updated: the head carries the new version, the line under it is a quiet "Updated" with the check and nothing to press; it goes when Accounts is left (${tag})`,
    );
    // Leaving Accounts puts the updated lines away.
    await leave();
    await accounts();

    const failures: [StandInKind, string][] = [
      [
        'elevation',
        'needs administrator rights: "copy the command and run it in PowerShell as administrator", the command on one line with Copy, no Try again',
      ],
      [
        'locked',
        'in use by another program (its file held open): "close Claude Code where it is open, then try again", Try again, the command with Copy',
      ],
      [
        'network',
        'no network connection: "check the connection, then try again", Try again, the command with Copy',
      ],
      [
        'missing',
        'npm missing: "install Node.js, which includes npm, then restart Complot", no command (it would fail the same way), no Try again',
      ],
      [
        'question',
        'it asked a question nobody can answer in the background: "run it in PowerShell to answer it", the command with Copy',
      ],
      [
        'hang',
        'it took too long (12 s in this run): "took more than 12 s", "try again, or run it in PowerShell", Try again, the command with Copy',
      ],
    ];
    for (const [kind, what] of failures) {
      const tool = await again('claude', kind);
      const release = kind === 'locked' ? await holdFile(tool.target) : () => undefined;
      try {
        await card('claude').getByRole('button', { name: w.update, exact: true }).click();
        await card('claude').locator('.tu-glyph[data-tone="bad"]').waitFor({ timeout: 30_000 });
        await show('claude');
        await shot(page, `failed-${kind}-${tag}`, `${what}; Details closed, no exit code (${tag})`);
        if (kind === 'locked') {
          await card('claude').locator('.tu-details').getByRole('button').first().click();
          await card('claude').locator('.tu-output').filter({ hasText: /\S/ }).waitFor();
          await page.waitForTimeout(400);
          await show('claude');
          await shot(
            page,
            `details-open-${tag}`,
            `Details open: the whole command, what it printed in a plain block, and the exit code under it (${tag})`,
          );
        }
        await card('claude').getByRole('button', { name: w.close }).click();
      } finally {
        release();
      }
    }

    // The owner's case: an agent of the demo tool at work.
    await leave();
    await page.getByRole('tab', { name: w.agentsTab }).click();
    await page.locator('[data-action="new-agent"]').first().click();
    const form = page.locator('[data-form="create-agent"]');
    await form.locator('input[id$="name"]').fill('Atlas');
    await form.locator('input[id$="role"]').fill(w.agentRole);
    await form.locator('textarea[id$="do"]').fill(w.agentDo);
    // At 720 × 600 the form runs past the window and its Create button cannot be scrolled to.
    await form
      .locator('[data-action="create"]')
      .evaluate((button) => (button as HTMLButtonElement).click());
    const room = page.locator('.ag-room');
    await page.locator('.ab-agent').first().waitFor({ timeout: 30_000 });
    await page.locator('.ag-room[data-busy]').waitFor({ state: 'detached', timeout: 90_000 });
    await room.locator('.composer-editor').click();
    await page.keyboard.insertText('pictures hold');
    await page.keyboard.press('Enter');
    await page.locator('.ag-room[data-busy]').waitFor({ timeout: 15_000 });
    await accounts();
    await again('demo', 'clean');
    await card('demo').getByRole('button', { name: w.update, exact: true }).click();
    await card('demo').getByRole('button', { name: w.cancel }).waitFor();
    await show('demo');
    await shot(
      page,
      `waiting-agent-${tag}`,
      `Demo waits for the agent at work, by its name: "updates when Atlas finishes" with Cancel; nothing ran yet (${tag})`,
    );
    await card('demo').getByRole('button', { name: w.cancel }).click();
    await leave();
    await room.getByRole('button', { name: w.stop }).first().click();
    await page.locator('.ag-room[data-busy]').waitFor({ state: 'detached', timeout: 30_000 });

    // A thread of the demo tool that keeps working until it is stopped.
    await page.keyboard.press('Control+k');
    const palette = page.locator('[role="dialog"]').filter({ has: page.getByRole('combobox') });
    await palette.getByRole('combobox').fill(language === 'en' ? 'no project' : 'sin proyecto');
    await palette.getByRole('option', { name: w.noProject }).click();
    await page.locator('.code-main [role="textbox"]').click();
    await page.keyboard.type('pictures hold');
    await page.keyboard.press('Enter');
    const stop = page.locator('.code-main').getByRole('button', { name: w.stop }).first();
    await stop.waitFor({ timeout: 20_000 });
    await accounts();
    await card('demo').getByRole('button', { name: w.update, exact: true }).click();
    await card('demo').getByRole('button', { name: w.cancel }).waitFor();
    await show('demo');
    await shot(
      page,
      `waiting-thread-${tag}`,
      `Demo waits for its running thread, by its title: "updates when “pictures hold” finishes" with Cancel; nothing ran yet (${tag})`,
    );
    // A thread still working, or an update running, would hold the app's quit on its question:
    // the thread is stopped and the update it held is let run to its end.
    await leave();
    await stop.click();
    await accounts();
    await card('demo').locator('.tu-glyph[data-tone="ok"]').waitFor({ timeout: 30_000 });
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

const combos: ['dark' | 'light', 'en' | 'es', number, number][] = [
  ['dark', 'en', 1280, 800],
  ['light', 'es', 1280, 800],
  ['dark', 'en', 720, 600],
  ['light', 'es', 720, 600],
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
