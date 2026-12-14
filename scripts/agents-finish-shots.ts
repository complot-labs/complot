/**
 * What the Agents section shows of the engine that had no place on screen
 * before, in the real built app with the demo tool: a task the chief could not
 * hand over (a specialist paused, one at its plan limit, with when it comes
 * back), a room's notice for each, a proposal that expired, the daily briefing
 * turned on after the chief exists with its mark and a run that found nothing
 * new, and the rows in Settings › Agents. One theme and one language per run
 * (both themes by default); throwaway data in `.tmp/`.
 *
 *   node scripts/agents-finish-shots.ts --out <folder> [--no-build] [--theme dark|light] [--language en|es]
 */
import { mkdirSync, mkdtempSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Locator, Page } from '@playwright/test';
import { buildApp, launchApp, ROOT, removeDir } from './lib/app.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    out: { type: 'string' },
    theme: { type: 'string' },
    language: { type: 'string' },
    'no-build': { type: 'boolean', default: false },
  },
});
if (values.out === undefined) {
  process.stderr.write('Missing --out <folder>\n');
  process.exit(2);
}
const language = values.language === 'es' ? 'es' : 'en';
const out = resolve(values.out);
mkdirSync(out, { recursive: true });
if (!values['no-build']) buildApp();
mkdirSync(join(ROOT, '.tmp'), { recursive: true });
const say = (text: string) => process.stdout.write(`${text}\n`);

/** The few words the script finds controls by, in the app's language. */
const WORDS = {
  en: {
    name: 'Name',
    role: 'Role',
    instructions: 'Instructions',
    pause: 'Pause',
    more: 'More for',
    runNow: 'Run now',
  },
  es: {
    name: 'Nombre',
    role: 'Rol',
    instructions: 'Instrucciones',
    pause: 'Pausar',
    more: 'Más de',
    runNow: 'Ejecutar ahora',
  },
}[language];

async function resize(app: ElectronApplication, width: number, height: number): Promise<void> {
  await app.evaluate(
    ({ BrowserWindow }, size) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (!win) return;
      win.unmaximize();
      win.setSize(size.width, size.height);
      win.center();
    },
    { width, height },
  );
}

/** Lets a transition end and two frames paint. */
async function settle(page: Page, ms = 500): Promise<void> {
  await page.waitForTimeout(ms);
  await page.evaluate(
    () =>
      new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(null)))),
  );
}

const room = '.ag-room';

async function send(page: Page, text: string): Promise<void> {
  await page.locator(`${room} .composer-editor`).click();
  await page.keyboard.insertText(text);
  await page.keyboard.press('Enter');
}

async function idle(page: Page, timeout = 90_000): Promise<void> {
  await page.waitForSelector(`${room}[data-busy]`, { state: 'detached', timeout });
}

async function sendAndWait(page: Page, text: string): Promise<void> {
  await send(page, text);
  await page.waitForSelector(`${room}[data-busy]`, { timeout: 15_000 }).catch(() => undefined);
  await idle(page);
}

const call = (tool: string, args: unknown): string => `call ${tool} ${JSON.stringify(args)}`;

/** Creates a specialist through the dialog and waits for its first turn. */
async function create(page: Page, name: string, role: string): Promise<void> {
  await page.locator('[data-action="new-agent"]').click();
  const form = page.locator('[data-form="create-agent"]');
  await form.waitFor();
  await form.getByLabel(WORDS.name, { exact: true }).fill(name);
  await form.getByLabel(WORDS.role, { exact: true }).fill(role);
  await form.getByLabel(WORDS.instructions).fill(`You are ${name}: ${role}. Be brief.`);
  await form.locator('[data-action="create"]').click();
  await page.waitForSelector(`.ag-head-name:has-text("${name}")`);
  await page.waitForSelector(`${room}[data-busy]`, { timeout: 15_000 }).catch(() => undefined);
  await idle(page);
}

/** Back to the end of the conversation on screen. */
async function latest(page: Page): Promise<void> {
  await page.evaluate(() => {
    const view = document.querySelector('.ag-room .th-scroll');
    if (view !== null) view.scrollTop = view.scrollHeight;
  });
  await page.waitForTimeout(300);
}

async function openChief(page: Page): Promise<void> {
  await page.locator('.ch-tile-hit').click();
  await page.waitForSelector('.ag-head-name .ch-mark');
  await idle(page);
  await latest(page);
}

async function openAgent(page: Page, name: string): Promise<void> {
  await page
    .locator('.ag-row[data-agent]', { hasText: name })
    .first()
    .locator('.ag-row-hit')
    .click();
  await page.waitForSelector(`.ag-head-name:has-text("${name}")`);
}

for (const theme of ['dark', 'light'] as const) {
  if (values.theme !== undefined && values.theme !== theme) continue;
  const work = mkdtempSync(join(ROOT, '.tmp', 'agents-finish-shots-'));
  const dataDir = join(work, 'data');
  const settings = {
    'appearance.theme': theme,
    'workspace.section': 'agents',
    'general.language': language,
    // These pictures show the offer the person accepts: the chief asks first.
    'agents.chiefCreates': 'ask',
  };
  const suffix = language === 'es' ? `${theme}-es` : theme;
  let { app, page } = await launchApp({ dataDir, settings }).catch((error: unknown) => {
    removeDir(work);
    throw error;
  });
  const shot = async (name: string, part?: Locator): Promise<void> => {
    await settle(page);
    const path = join(out, `${name}-${suffix}.png`);
    if (part === undefined) await page.screenshot({ path });
    else await part.screenshot({ path });
    say(`  ${name}-${suffix}.png`);
  };
  const watch = (target: Page): void => {
    target.on('console', (message) => {
      if (message.type() === 'error') say(`  [console] ${message.text()}`);
    });
    target.on('pageerror', (error) => say(`  [page error] ${error.message}`));
  };
  watch(page);
  // The pointer rests away from everything: a character under it looks back.
  const away = (): Promise<void> => page.mouse.move(1400, 880);
  const leave = async (): Promise<void> => {
    // Agents may still be at work: leave without the "agents are working" question.
    await app.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
    await app.close().catch(() => undefined);
  };
  try {
    say(`${theme} ${language}`);
    await resize(app, 1440, 900);

    // ── A chief without a briefing, and a team under it ─────────────────
    await page.waitForSelector('.ag-starts[data-ready]');
    await page.locator('[data-action="create-chief"]').click();
    const form = page.locator('[data-form="create-agent"]');
    await form.waitFor();
    await form.locator('[data-action="create"]').click();
    await page.waitForSelector('.ag-head-name .ch-mark');
    await page.waitForSelector(`${room}[data-busy]`, { timeout: 15_000 }).catch(() => undefined);
    await idle(page);
    await create(page, 'Research', 'Finds and checks sources');
    await create(page, 'Writer', 'Drafts and edits');
    await openChief(page);

    // ── The daily briefing, turned on after the chief exists ────────────
    await page.locator('[data-control="details"]').click();
    const routines = page.locator('[data-section="routines"]');
    await routines.waitFor();
    await routines.evaluate((element) => element.scrollIntoView({ block: 'start' }));
    await page.locator('[data-action="briefing-on"]').waitFor();
    await away();
    await shot('briefing-offer');
    await shot('briefing-offer-panel', routines);
    await page.locator('[data-action="briefing-on"]').click();
    const briefing = page.locator('.ag-routine[data-briefing]');
    await briefing.waitFor();
    await away();
    await shot('briefing-mark', routines);
    // Run twice: the second finds nothing new since the first and says so quietly.
    for (let run = 0; run < 2; run += 1) {
      await briefing.getByRole('button', { name: WORDS.more }).click();
      await page.getByRole('menuitem', { name: WORDS.runNow }).click();
      await page
        .waitForSelector('.ag-routine[data-briefing][data-running]', { timeout: 10_000 })
        .catch(() => undefined);
      await page.waitForSelector('.ag-routine[data-briefing][data-running]', {
        state: 'detached',
        timeout: 90_000,
      });
      await idle(page);
    }
    await page.locator('.ag-routine[data-briefing] [data-outcome="nothingNew"]').waitFor();
    await away();
    await shot('briefing-quiet', routines);
    await shot('briefing-quiet-window');
    await page.locator('[data-control="details"]').click();
    await latest(page);

    // ── An offer left open (it expires at the end) ──────────────────────
    await sendAndWait(
      page,
      call('complot-agents.propose_agent', {
        name: 'Editor',
        role: 'Tightens every draft',
        instructions: 'Edit for clarity and brevity.',
      }),
    );
    await page.waitForSelector('[data-proposal][data-kind="agent"][data-state="open"]');

    // ── A task refused: the specialist is paused ────────────────────────
    await page
      .locator('.ag-row[data-agent]', { hasText: 'Writer' })
      .first()
      .click({ button: 'right' });
    await page.getByRole('menuitem', { name: WORDS.pause, exact: true }).click();
    await openChief(page);
    await sendAndWait(
      page,
      call('complot-agents.assign', { agent: 'Writer', task: 'Draft the opening line' }),
    );
    await page.waitForSelector('[data-delegation][data-state="refused"]', { timeout: 60_000 });
    await latest(page);
    await away();
    await shot('refused-paused');

    // ── A task refused: the specialist is at its plan limit ─────────────
    // The demo tool is one plan: every agent on it reaches the limit together.
    await openAgent(page, 'Research');
    await sendAndWait(page, 'limit reached');
    await openChief(page);
    await sendAndWait(
      page,
      call('complot-agents.assign', { agent: 'Research', task: 'Find the three sources' }),
    );
    await page.waitForFunction(
      () => document.querySelectorAll('[data-delegation][data-state="refused"]').length >= 2,
      undefined,
      { timeout: 60_000 },
    );
    await latest(page);
    await away();
    await shot('refused-limited');
    await shot('refused-roster', page.locator('.ag-roster'));

    // ── A room: one member paused, one at its limit ─────────────────────
    await page.locator('[data-action="new-room"]').click();
    const roomForm = page.locator('[data-form="room"]');
    await roomForm.waitFor();
    await roomForm.locator('input').first().fill('Launch');
    await roomForm.locator('[data-action="save-room"]').click();
    const view = page.locator('.rm-room');
    await view.waitFor();
    const post = async (text: string): Promise<void> => {
      await view.locator('.composer-editor').click();
      await page.keyboard.insertText(text);
      await page.keyboard.press('Enter');
    };
    await post('@Writer one line on the opening');
    await page.waitForSelector('.rm-notice[data-notice="paused"]', { timeout: 60_000 });
    await away();
    await shot('room-paused');
    await post('@Research one line on the sources');
    await page.waitForSelector('.rm-notice[data-notice="limited"]', { timeout: 60_000 });
    await away();
    await shot('room-limited');
    await shot('room-notices', view);

    // The limit lifts again.
    await openAgent(page, 'Research');
    await sendAndWait(page, 'limit');

    // ── Settings › Agents ───────────────────────────────────────────────
    await page.keyboard.press('Control+Comma');
    await page.locator('.settings-nav-item[data-page="agents"]').click();
    const tasks = page.locator('#settings-row-agents-tasks-per-agent');
    await tasks.waitFor();
    await tasks.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    await away();
    await shot('settings-agents');
    await page.keyboard.press('Escape');

    // ── The offer, seven days later ─────────────────────────────────────
    await leave();
    const db = new DatabaseSync(join(dataDir, 'complot.db'));
    try {
      db.prepare("UPDATE agents_proposals SET expires_at = ? WHERE state = 'open'").run(
        Date.now() - 60_000,
      );
    } finally {
      db.close();
    }
    ({ app, page } = await launchApp({ dataDir, settings }));
    watch(page);
    await resize(app, 1440, 900);
    await page.waitForSelector('.ch-tile-hit');
    await openChief(page);
    const expired = page.locator('[data-proposal][data-kind="agent"][data-state="expired"]');
    await expired.waitFor({ timeout: 30_000 });
    await expired.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    await away();
    await shot('proposal-expired');
    await shot('proposal-expired-card', expired);
  } catch (error) {
    await page.screenshot({ path: join(out, `zz-failed-${suffix}.png`) }).catch(() => undefined);
    throw error;
  } finally {
    await leave();
    removeDir(work);
  }
}
say(`Screenshots in ${out}`);
