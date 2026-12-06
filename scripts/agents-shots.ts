/**
 * The Agents section, walked with the demo tool, with a screenshot at each
 * step: the first-run screen, creating an agent, the conversation in bubbles,
 * work in steps, a question and an approval, a remembered fact and its undo,
 * a routine created and run, the agent's computer on a local page, taking the
 * page over and handing it back, the details panel, the roster with agents in
 * every state, narrow widths and the settings pages. Both themes. Page
 * captures only (the page a person controls is a native view and is never part
 * of one); throwaway data in `.tmp/`; local pages only.
 *
 *   node scripts/agents-shots.ts --out <folder> [--no-build] [--theme dark|light] [--until <step>] [--language en|es]
 *
 * In Spanish the pictures are named `<name>-<theme>-es.png`.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Page } from '@playwright/test';
import { buildApp, launchApp, ROOT, removeDir } from './lib/app.ts';
import { serveTestSite } from './lib/browser-site.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    out: { type: 'string' },
    theme: { type: 'string' },
    until: { type: 'string' },
    language: { type: 'string' },
    'no-build': { type: 'boolean', default: false },
  },
});
if (values.out === undefined) {
  process.stderr.write('Missing --out <folder>\n');
  process.exit(2);
}
const out = resolve(values.out);
mkdirSync(out, { recursive: true });
if (!values['no-build']) buildApp();
mkdirSync(join(ROOT, '.tmp'), { recursive: true });
const site = await serveTestSite();
const say = (text: string) => process.stdout.write(`${text}\n`);
const language = values.language === 'es' ? 'es' : 'en';
/** The few words the script finds controls by, in the app's language. */
const WORDS = {
  en: {
    name: 'Name',
    role: 'Role',
    instructions: 'Instructions',
    colors: { Blue: 'Blue', Green: 'Green', Pink: 'Pink', Violet: 'Violet' },
    steps: 'steps',
    more: 'More for',
    runNow: 'Run now',
    pause: 'Pause',
    pin: 'Pin',
    newSide: 'New side conversation',
    settings: 'Settings',
    code: 'Code',
    /** The agent the first start makes. */
    firstAgent: 'Keeper',
  },
  es: {
    name: 'Nombre',
    role: 'Rol',
    instructions: 'Instrucciones',
    colors: { Blue: 'Azul', Green: 'Verde', Pink: 'Rosa', Violet: 'Violeta' },
    steps: 'pasos',
    more: 'Más de',
    runNow: 'Ejecutar ahora',
    pause: 'Pausar',
    pin: 'Fijar',
    newSide: 'Nueva conversación aparte',
    settings: 'Configuración',
    code: 'Código',
    firstAgent: 'Guardián',
  },
}[language];

class Done extends Error {}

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
async function settle(page: Page, ms = 400): Promise<void> {
  await page.waitForTimeout(ms);
  await page.evaluate(
    () =>
      new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(null)))),
  );
}

const room = '.ag-room';

/** Types a message to the agent shown and sends it. */
async function send(page: Page, text: string): Promise<void> {
  await page.locator(`${room} .composer-editor`).click();
  await page.keyboard.insertText(text);
  await page.keyboard.press('Enter');
  await page.waitForSelector(`${room}[data-busy]`, { timeout: 15_000 });
}

/** Waits until the conversation shown is neither working nor waiting. */
async function idle(page: Page, timeout = 90_000): Promise<void> {
  await page.waitForSelector(`${room}[data-busy]`, { state: 'detached', timeout });
}

async function sendAndWait(page: Page, text: string): Promise<void> {
  await send(page, text);
  await idle(page);
}

/** Creates an agent through the dialog and waits for its first turn to end. */
async function create(
  page: Page,
  name: string,
  role: string,
  color: keyof typeof WORDS.colors,
): Promise<void> {
  await page.locator('[data-action="new-agent"]').click();
  const form = page.locator('[data-form="create-agent"]');
  await form.waitFor();
  await form.getByLabel(WORDS.name, { exact: true }).fill(name);
  await form.getByLabel(WORDS.role, { exact: true }).fill(role);
  await form.getByLabel(WORDS.instructions).fill(`You are ${name}: ${role}. Be brief.`);
  await form.getByRole('button', { name: WORDS.colors[color], exact: true }).click();
  await form.locator('[data-action="create"]').click();
  await page.waitForSelector(`.ag-head-name:text-is("${name}")`);
  await page.waitForSelector(`${room}[data-busy]`, { timeout: 15_000 }).catch(() => undefined);
  await idle(page);
}

async function rowMenu(page: Page, name: string, item: string): Promise<void> {
  await page.locator('.ag-row', { hasText: name }).first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: item, exact: true }).click();
}

async function section(page: Page, id: string): Promise<void> {
  await page
    .locator(`[data-section="${id}"]`)
    .evaluate((element) => element.scrollIntoView({ block: 'start' }));
}

for (const theme of ['dark', 'light'] as const) {
  if (values.theme !== undefined && values.theme !== theme) continue;
  const work = mkdtempSync(join(ROOT, '.tmp', 'agents-shots-'));
  const { app, page } = await launchApp({
    dataDir: join(work, 'data'),
    settings: {
      'appearance.theme': theme,
      'workspace.section': 'agents',
      'general.language': language,
    },
  });
  const suffix = language === 'es' ? `${theme}-es` : theme;
  const shot = async (name: string): Promise<void> => {
    await settle(page);
    await page.screenshot({ path: join(out, `${name}-${suffix}.png`) });
    say(`  ${name}-${suffix}.png`);
    if (values.until !== undefined && name.startsWith(values.until)) throw new Done();
  };
  /**
   * The window as the screen shows it. A page in the person's hands is a native
   * view, which a screenshot of the app's own page leaves out.
   */
  const windowShot = async (name: string): Promise<void> => {
    await settle(page);
    await page.waitForTimeout(600);
    const png = await app.evaluate(async ({ BrowserWindow, desktopCapturer }) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (win === undefined) return null;
      const [width = 0, height = 0] = win.getContentSize();
      const sources = await desktopCapturer.getSources({
        types: ['window'],
        thumbnailSize: { width, height },
      });
      const source = sources.find((entry) => entry.id === win.getMediaSourceId());
      return source === undefined || source.thumbnail.isEmpty()
        ? null
        : source.thumbnail.toPNG().toString('base64');
    });
    if (png === null) {
      say(`  ${name}: the window could not be captured; the page view is missing from the picture`);
      await shot(name);
      return;
    }
    writeFileSync(join(out, `${name}-${suffix}.png`), Buffer.from(png, 'base64'));
    say(`  ${name}-${suffix}.png (window)`);
  };
  page.on('console', (message) => {
    if (message.type() === 'error') say(`  [console] ${message.text()}`);
  });
  page.on('pageerror', (error) => say(`  [page error] ${error.message}`));
  try {
    await resize(app, 1440, 900);
    say(theme);

    // First run.
    await page.waitForSelector('.ag-starts[data-ready]');
    await shot('01-first-run');
    await resize(app, 760, 720);
    await shot('01-first-run-narrow');
    await resize(app, 1440, 900);

    // Creating an agent: the first start fills the form.
    await page.locator('.ag-start').first().click();
    await page.waitForSelector('[data-form="create-agent"]');
    await shot('02-create');
    await page.locator('[data-action="create"]').click();
    await page.waitForSelector(room);
    await page.waitForSelector('.ab-agent', { timeout: 30_000 });
    await shot('03-hello-working');
    await idle(page);
    await shot('03-hello');

    // Work in steps. The demo tool says it edited src/greet.ts: the file is put in
    // the agent's workspace, so the turn has a real file to show a card for.
    const agentId = (await page.locator(room).getAttribute('data-agent')) ?? '';
    const source = join(work, 'data', 'agents', agentId, 'workspace', 'src');
    mkdirSync(source, { recursive: true });
    writeFileSync(join(source, 'greet.ts'), 'export const greet = (name: string) => name;');
    await sendAndWait(page, 'Use your tools on this.');
    await shot('04-steps');
    await page.locator('.ab-work button', { hasText: WORDS.steps }).click();
    await shot('04-steps-open');
    await page.locator('.ab-work button', { hasText: WORDS.steps }).click();

    // A question from the tool, and an approval.
    await send(page, 'I have a question for you.');
    await page.waitForSelector('.th-request');
    await shot('05-question');
    await page.locator('.th-request').getByText('Blue', { exact: true }).click();
    await page.locator('.th-request-actions button').first().click();
    await idle(page);
    await send(page, 'Please approve this.');
    await page.waitForSelector('.th-request');
    await shot('06-approval');
    await page.locator('.th-request-actions button').first().click();
    await idle(page);
    await shot('06-approved');

    // It remembers a fact; the person undoes it; it remembers another.
    await sendAndWait(page, 'call complot-memory.remember {"text":"The deploy word is kiwi."}');
    await page.waitForSelector('[data-action="undo-remember"]');
    await shot('07-remembered');
    await page.locator('[data-action="undo-remember"]').click();
    await page.waitForSelector('[data-action="undo-remember"]', { state: 'detached' });
    await shot('07-remember-undone');
    await sendAndWait(
      page,
      'call complot-memory.remember {"text":"Standup is at 9:30 on weekdays."}',
    );

    // The agent asks the person something of its own.
    await send(
      page,
      'call complot-person.ask {"question":"Which color should the report use?","options":["Blue","Gray"]}',
    );
    await page.waitForSelector('.th-request');
    await shot('08-agent-asks');
    await page.locator('.th-request').getByText('Blue', { exact: true }).click();
    await page.locator('.th-request-actions button').first().click();
    await idle(page);
    // A question that outlives the call that asked it stays open in the conversation.
    await sendAndWait(
      page,
      'call complot-person.ask {"question":"Should I also email the report?","options":["Yes","No"]} within 300',
    );
    await page.waitForSelector('.ab-question');
    await shot('08-question-open');
    await page.locator('.ab-question button', { hasText: 'No' }).click();
    await page.waitForSelector('.ab-question', { state: 'detached' });
    await idle(page);
    await shot('08-question-answered');

    // Details.
    await page.locator('[data-control="details"]').click();
    await page.waitForSelector('[data-section="about"]');
    await shot('10-details-about');
    for (const id of ['model', 'memory', 'routines', 'computer', 'tools', 'danger']) {
      await section(page, id);
      await shot(`10-details-${id}`);
    }

    // A routine: created in the popover, run now, and its marker in the conversation.
    await section(page, 'routines');
    await page.locator('[data-action="new-routine"]').click();
    const routine = page.locator('.ag-routine-form');
    await routine.waitFor();
    await routine.locator('input').first().fill('Morning summary');
    await routine.locator('textarea').fill('Say what is open today in one line.');
    await shot('11-routine-editor');
    await routine.locator('[data-action="save-routine"]').click();
    await page.waitForSelector('.ag-routine');
    await page
      .locator('.ag-routine')
      .getByRole('button', { name: `${WORDS.more} Morning summary` })
      .click();
    await page.getByRole('menuitem', { name: WORDS.runNow }).click();
    await page.waitForSelector('.ab-marker');
    await idle(page);
    await shot('12-routine-ran');

    // The computer: free to browse (confirmed once), then a local page.
    await section(page, 'computer');
    await page.locator('[data-mode="free"]').click();
    await page.getByRole('alertdialog').waitFor();
    await shot('13-free-confirm');
    await page.getByRole('alertdialog').getByRole('button').last().click();
    await page.locator('[data-control="computer"]').click();
    await shot('14-computer-nothing');
    await sendAndWait(page, `call complot-browser.navigate {"url":"${site.origin}/forms.html"}`);
    await page.waitForSelector('.ag-screen');
    await shot('14-computer-page');
    await send(
      page,
      'call complot-browser.ask_person {"reason":"Please sign in to this page for me."}',
    );
    // The computer is open: the request stands beside the page, once.
    await page.waitForSelector('.ag-asks');
    await shot('15-asks-take-over');
    await page.locator('.ag-computer [data-action="take-over"]').click();
    await page.waitForSelector('.ag-computer[data-held]');
    await windowShot('16-in-control');
    await page.locator('[data-control="widen"]').click();
    await windowShot('16-in-control-wide');
    await page.locator('[data-control="widen"]').click();
    await page.locator('[data-action="hand-back"]').click();
    await page.waitForSelector('.ag-computer[data-held]', { state: 'detached' });
    await idle(page);
    await shot('17-handed-back');
    await page.locator('.ag-acts .ui-collapse-trigger').click();
    await shot('17-activity-list');

    // More agents, one in each state.
    await page.locator('[data-control="computer"]').click();
    await create(page, 'Scout', 'Researches on the web', 'Blue');
    await create(page, 'Guide', 'Knows the project', 'Green');
    await create(page, 'Clerk', 'Files the paperwork', 'Pink');
    await create(page, 'Night owl', 'Watches the builds', 'Violet');
    await rowMenu(page, 'Clerk', WORDS.pause);
    await rowMenu(page, 'Scout', WORDS.pin);
    await page.locator('.ag-row', { hasText: 'Guide' }).click();
    await send(page, 'I have a question for you.');
    await page.waitForSelector('.th-request');
    await page.locator('.ag-row', { hasText: 'Night owl' }).click();
    await send(page, 'This one will fail.').catch(() => undefined);
    await idle(page).catch(() => undefined);
    await page.locator('.ag-row', { hasText: 'Scout' }).click();
    await send(page, 'Take it slow.');
    await page.locator('.ag-row', { hasText: WORDS.firstAgent }).click();
    await shot('20-roster-states');
    await resize(app, 1000, 720);
    await shot('21-narrow-1000');
    await resize(app, 720, 720);
    await shot('21-narrow-720');
    await resize(app, 1440, 900);

    // An empty conversation: the agent greets with what it can do.
    await page.locator('[data-control="conversations"]').click();
    await page.getByRole('menuitem', { name: WORDS.newSide }).click();
    await page.waitForSelector('.ag-hello');
    await shot('22-empty-conversation');

    // At work for a while: the activity line arrives under the conversation.
    await send(page, 'Take it slow.');
    await page.waitForSelector('.ag-activity');
    await shot('23-activity-line');

    // Settings: the Agents and Apps pages.
    await page.getByRole('button', { name: WORDS.settings }).first().click();
    await page.locator('.settings-nav-item[data-page="agents"]').click();
    await shot('30-settings-agents');
    await page.locator('.settings-nav-item[data-page="apps"]').click();
    await shot('30-settings-apps');
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({ state: 'detached' });

    // A section this lane did not build, after its stylesheets joined the app.
    await page.getByRole('tab', { name: WORDS.code, exact: true }).click();
    await shot('40-code-section');
  } catch (error) {
    if (!(error instanceof Done)) {
      await page.screenshot({ path: join(out, `zz-failed-${suffix}.png`) }).catch(() => undefined);
      throw error;
    }
  } finally {
    // Agents may still be at work: leave without the "agents are working" question.
    await app.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
    await app.close().catch(() => undefined);
    removeDir(work);
  }
}
await site.close();
