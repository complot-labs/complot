/**
 * The agents' characters in the real, built app, with a screenshot of each
 * thing a person judges them by: on the development page, every body in every
 * state, the size ladder, the twelve silhouettes in black on white, the
 * expressions, each gesture pose by pose and the picker; in the Agents
 * section (with the demo tool), the first-run cards, the create dialog, a
 * conversation whose steps read in plain words, a roster with agents in
 * different states, the greeting, the activity line and the details panel.
 * Both themes; throwaway data in `.tmp/`; local pages only.
 *
 *   node scripts/characters-shots.ts --out <folder> [--no-build] [--theme dark|light] [--only dev,app]
 */
import { mkdirSync, mkdtempSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Locator, Page } from '@playwright/test';
import { buildApp, launchApp, ROOT, removeDir } from './lib/app.ts';
import { serveTestSite } from './lib/browser-site.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    out: { type: 'string' },
    theme: { type: 'string' },
    only: { type: 'string', default: 'dev,app' },
    'no-build': { type: 'boolean', default: false },
  },
});
if (values.out === undefined) {
  process.stderr.write('Missing --out <folder>\n');
  process.exit(2);
}
const out = resolve(values.out);
const PARTS = new Set(values.only.split(','));
mkdirSync(out, { recursive: true });
if (!values['no-build']) buildApp();
mkdirSync(join(ROOT, '.tmp'), { recursive: true });
const site = await serveTestSite();
const say = (text: string) => process.stdout.write(`${text}\n`);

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
  await page.waitForSelector(`${room}[data-busy]`, { timeout: 15_000 });
}

async function idle(page: Page, timeout = 90_000): Promise<void> {
  await page.waitForSelector(`${room}[data-busy]`, { state: 'detached', timeout });
}

async function sendAndWait(page: Page, text: string): Promise<void> {
  await send(page, text);
  await idle(page);
}

/** Creates an agent through the dialog, with a body and a color, and waits for its first turn. */
async function create(
  page: Page,
  name: string,
  role: string,
  body: string,
  color: string,
): Promise<void> {
  await page.locator('[data-action="new-agent"]').click();
  const form = page.locator('[data-form="create-agent"]');
  await form.waitFor();
  await form.getByLabel('Name').fill(name);
  await form.getByLabel('Role').fill(role);
  await form.getByLabel('What should it do?').fill(`You are ${name}: ${role}. Be brief.`);
  await form.locator(`button[data-body="${body}"]`).click();
  await form.locator(`button[data-color="${color}"]`).click();
  await form.locator('[data-action="create"]').click();
  await page.waitForSelector(`.ag-head-name:text-is("${name}")`);
  await page.waitForSelector(`${room}[data-busy]`, { timeout: 15_000 }).catch(() => undefined);
  await idle(page);
}

async function rowMenu(page: Page, name: string, item: string): Promise<void> {
  await page.locator('.ag-row', { hasText: name }).first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: item, exact: true }).click();
}

for (const theme of ['dark', 'light'] as const) {
  if (values.theme !== undefined && values.theme !== theme) continue;
  const work = mkdtempSync(join(ROOT, '.tmp', 'characters-shots-'));
  const { app, page } = await launchApp({
    dataDir: join(work, 'data'),
    settings: { 'appearance.theme': theme, 'workspace.section': 'agents' },
  });
  const file = (name: string): string => join(out, `${name}-${theme}.png`);
  const shot = async (name: string, part?: Locator): Promise<void> => {
    await settle(page);
    if (part === undefined) await page.screenshot({ path: file(name) });
    else await part.screenshot({ path: file(name) });
    say(`  ${name}-${theme}.png`);
  };
  page.on('console', (message) => {
    if (message.type() === 'error') say(`  [console] ${message.text()}`);
  });
  page.on('pageerror', (error) => say(`  [page error] ${error.message}`));
  try {
    say(theme);
    // The pointer rests away from everything: a character under it looks back.
    const away = (): Promise<void> => page.mouse.move(1400, 880);

    if (PARTS.has('dev')) {
      await resize(app, 1440, 1040);
      await page.evaluate("window.location.hash = '#/dev/motif'");
      await page.waitForSelector('.motif-dev');
      await page.click('[data-tab="faces"]');
      // The page's own bar stays on top while it scrolls: out of the pictures. (A constructed
      // sheet: the page's policy refuses a style element.)
      await page.evaluate(() => {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync('.motif-dev > header { display: none; }');
        document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
      });
      await page.waitForSelector('[data-wall] .chr');
      await away();
      const block = (id: string): Locator => page.locator(`[data-block="${id}"]`);
      await shot('dev-wall-56', block('wall'));
      for (const size of [32, 28, 20]) {
        await page.click(`[data-wall-size="${size}"]`);
        await away();
        await shot(`dev-wall-${size}`, block('wall'));
      }
      await page.click('[data-wall-size="56"]');
      await shot('dev-ladder', block('ladder'));
      await shot('dev-silhouettes', block('silhouettes'));
      await shot('dev-looks', block('looks'));
      await shot('dev-strips-56', page.locator('[data-strips="56"]'));
      await shot('dev-strips-28', page.locator('[data-strips="28"]'));
      for (const id of [
        'blink',
        'shift',
        'listen',
        'think',
        'orbit',
        'cheer',
        'dismay',
        'ask',
        'swell',
      ]) {
        await shot(`dev-strip-${id}`, page.locator(`[data-strips="56"] [data-strip="${id}"]`));
      }
      await shot('dev-roster', block('roster'));
      await shot('dev-picker', block('picker'));
      // The preview shows the choice under the pointer before it is taken.
      await block('picker').locator('button[data-body="star"]').hover();
      await shot('dev-picker-hover', block('picker'));
      await away();
      // The eyes of the characters at rest turn to the pointer.
      await block('roster').scrollIntoViewIfNeeded();
      const list = await block('roster').boundingBox();
      if (list !== null) {
        await page.mouse.move(list.x + list.width - 40, list.y + 80, { steps: 12 });
        await page.waitForTimeout(500);
        await shot('dev-roster-pointer', block('roster'));
      }
      await away();
      await page.evaluate("window.location.hash = '#/'");
    }

    if (PARTS.has('app')) {
      await resize(app, 1440, 900);
      await page.waitForSelector('.ag-starts[data-ready]');
      await away();
      await shot('app-first-run');
      await shot('app-first-run-cards', page.locator('.ag-starts'));

      await page.locator('.ag-start').first().click();
      await page.waitForSelector('[data-form="create-agent"]');
      await away();
      await shot('app-create');
      await shot('app-create-picker', page.locator('[data-form="create-agent"] .chr-picker'));
      await page.locator('[data-action="create"]').click();
      await page.waitForSelector(room);
      await page.waitForSelector('.ab-agent', { timeout: 30_000 });
      await idle(page);

      // Steps with the app's own tools read in plain words.
      await sendAndWait(page, 'call complot-memory.remember {"text":"Standup is at 9:30."}');
      await send(
        page,
        'call complot-person.ask {"question":"Which color should the report use?","options":["Blue","Gray"]}',
      );
      await page.waitForSelector('.th-request');
      await away();
      await shot('app-asks');
      await page.locator('.th-request').getByText('Blue', { exact: true }).click();
      await page.locator('.th-request-actions button').first().click();
      await idle(page);
      await page.locator('[data-control="details"]').click();
      await page.waitForSelector('[data-section="about"]');
      await away();
      await shot('app-details');
      await shot('app-details-picker', page.locator('[data-section="about"] .chr-picker'));
      await page
        .locator('[data-section="computer"]')
        .evaluate((element) => element.scrollIntoView({ block: 'start' }));
      await page.locator('[data-mode="free"]').click();
      await page.getByRole('alertdialog').waitFor();
      await page.getByRole('alertdialog').getByRole('button').last().click();
      await page.locator('[data-control="computer"]').click();
      await sendAndWait(page, `call complot-browser.navigate {"url":"${site.origin}/forms.html"}`);
      await sendAndWait(page, 'Use your tools on this.');
      await away();
      await shot('app-conversation');
      for (const group of await page.locator('.ab-work .th-work > button').all()) {
        await group.click().catch(() => undefined);
      }
      await shot('app-conversation-steps');
      await shot('app-thread', page.locator('.ag-thread'));

      // More agents, in different states.
      await create(page, 'Scout', 'Researches on the web', 'kite', 'blue');
      await create(page, 'Guide', 'Knows the project', 'cloud', 'green');
      await create(page, 'Clerk', 'Files the paperwork', 'tile', 'pink');
      await create(page, 'Night owl', 'Watches the builds', 'star', 'violet');
      await create(page, 'Tally', 'Keeps the numbers', 'comb', 'amber');
      await create(page, 'Harbor', 'Minds the inbox', 'pill', 'teal');
      await rowMenu(page, 'Clerk', 'Pause');
      await page.locator('.ag-row', { hasText: 'Guide' }).click();
      await send(page, 'I have a question for you.');
      await page.waitForSelector('.th-request');
      await page.locator('.ag-row', { hasText: 'Night owl' }).click();
      await send(page, 'This one will fail.').catch(() => undefined);
      await idle(page).catch(() => undefined);
      // Tally finishes while another agent is shown: it has something new.
      await page.locator('.ag-row', { hasText: 'Tally' }).click();
      await send(page, 'Say hello.');
      await page.locator('.ag-row', { hasText: 'Scout' }).click();
      await send(page, 'Take it slow.');
      await page.locator('.ag-row', { hasText: 'Harbor' }).click();
      await page.waitForSelector('.ag-row[data-state="doneUnread"]', { timeout: 60_000 });
      await away();
      await shot('app-roster-states');
      await shot('app-roster', page.locator('.ag-roster'));
      // Hovering a character says what its agent is doing.
      await page.locator('.ag-row', { hasText: 'Scout' }).locator('.ag-face').hover();
      await page.waitForSelector('.ui-tip');
      await shot('app-hover-line');
      await away();

      // An empty conversation: the agent greets, large.
      await page.locator('[data-control="conversations"]').click();
      await page.getByRole('menuitem', { name: 'New side conversation' }).click();
      await page.waitForSelector('.ag-hello');
      await away();
      await shot('app-greeting');
      // At work: the activity line under the conversation, with the character.
      await send(page, 'Take it slow.');
      await page.waitForSelector('.ag-activity');
      await away();
      await shot('app-activity-line');

      // A section this lane did not build, after the characters' stylesheet joined the app.
      await page.getByRole('tab', { name: 'Code', exact: true }).click();
      await shot('app-code-section');
    }
  } catch (error) {
    await page.screenshot({ path: file('zz-failed') }).catch(() => undefined);
    throw error;
  } finally {
    // Agents may still be at work: leave without the "agents are working" question.
    await app.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
    await app.close().catch(() => undefined);
    removeDir(work);
  }
}
await site.close();
