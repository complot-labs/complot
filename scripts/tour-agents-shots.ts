/**
 * The review tour of the Agents section: every screen a person meets there,
 * taken from the real built app with the scripted tool, in one theme and one
 * language per run. Each picture is taken at 1280 × 800; a screen that stays
 * (not a menu under the pointer) is also taken at every size in `--sizes`.
 * The pictures are for looking at, one by one; the run fails only when the
 * app itself reports an error.
 *
 *   node scripts/tour-agents-shots.ts --out <folder> [--theme dark|light] [--language en|es]
 *                                     [--sizes 1040x700,720x600] [--acts first,head,…] [--no-build]
 *
 * Acts, in order: first, head, team, talk, hand, offers, waits, brief, details,
 * computer, room, states, settings. They share one app and build on each
 * other; one that fails saves a picture of where it stopped and the others
 * still run.
 *
 * Everything is throwaway: the data folder and the local test site. No
 * installed coding tool starts.
 */
import './lib/ts-hooks.ts';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Locator, Page } from '@playwright/test';
import { buildApp, launchApp, ROOT, removeDir } from './lib/app.ts';
import { serveTestSite } from './lib/browser-site.ts';

const ALL_ACTS =
  'first,head,team,talk,hand,offers,waits,brief,details,computer,room,states,settings';
const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    out: { type: 'string' },
    theme: { type: 'string', default: 'dark' },
    language: { type: 'string', default: 'en' },
    sizes: { type: 'string', default: '' },
    acts: { type: 'string', default: ALL_ACTS },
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
const WIDTH = 1280;
const HEIGHT = 800;
const SIZES = values.sizes
  .split(',')
  .filter((entry) => entry !== '')
  .map((entry) => {
    const [width = WIDTH, height = HEIGHT] = entry.split('x').map(Number);
    return { width, height };
  });
const ACTS = new Set(values.acts.split(','));
const OUT = resolve(values.out, `${THEME}-${LANGUAGE}`);
mkdirSync(OUT, { recursive: true });
if (!values['no-build']) buildApp();
mkdirSync(join(ROOT, '.tmp'), { recursive: true });

// The app's own words, so the same script finds its way in either language.
const { agentsStrings } = await import('../src/renderer/features/agents/strings.ts');
const { chiefStrings } = await import('../src/renderer/features/agents/chief/strings.ts');
const a = agentsStrings[LANGUAGE];
const c = chiefStrings[LANGUAGE];

const log = (text: string): void => void process.stdout.write(`${text}\n`);
const site = await serveTestSite();
const work = mkdtempSync(join(ROOT, '.tmp', 'tour-agents-'));
let failed = false;

const launched = await launchApp({
  dataDir: join(work, 'data'),
  settings: {
    'appearance.theme': THEME,
    'workspace.section': 'agents',
    'general.language': LANGUAGE,
  },
});
const app: ElectronApplication = launched.app;
const page: Page = launched.page;
page.on('console', (message) => {
  if (message.type() === 'error') log(`  [console] ${message.text()}`);
});
page.on('pageerror', (error) => {
  failed = true;
  log(`  [page error] ${error.message}`);
});

// ── What every act uses ────────────────────────────────────────────────────

async function resize(width: number, height: number): Promise<void> {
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
  await page.waitForTimeout(500);
}

/** Lets a transition end and two frames paint. */
async function settle(ms = 450): Promise<void> {
  await page.waitForTimeout(ms);
  await page.evaluate(
    () =>
      new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(null)))),
  );
}

/** The pointer rests away from everything: a character under it looks back. */
async function away(width = WIDTH, height = HEIGHT): Promise<void> {
  await page.mouse.move(width - 6, height - 6);
}

async function shot(name: string, part?: Locator): Promise<void> {
  await settle();
  const path = join(OUT, `${name}.png`);
  if (part === undefined) await page.screenshot({ path });
  else await part.screenshot({ path });
  log(`shot ${name}`);
}

/** Back to the end of the conversation on screen. */
async function latest(): Promise<void> {
  await page.evaluate(() => {
    for (const view of document.querySelectorAll('.ag-room .th-scroll, .rm-room .th-scroll')) {
      view.scrollTop = view.scrollHeight;
    }
  });
  await page.waitForTimeout(250);
}

/** A screen that stays: the picture at the base size, then at every other size asked for. */
async function sized(name: string, end = false): Promise<void> {
  await away();
  if (end) await latest();
  await shot(name);
  for (const size of SIZES) {
    await resize(size.width, size.height);
    await away(size.width, size.height);
    if (end) await latest();
    await shot(`${name}-${size.width}`);
  }
  if (SIZES.length > 0) {
    await resize(WIDTH, HEIGHT);
    await away();
    if (end) await latest();
  }
}

/** Back to a quiet screen: nothing open, nothing focused that draws a ring, the pointer nowhere. */
async function rest(): Promise<void> {
  for (let n = 0; n < 4; n++) {
    const open = await page
      .locator(
        '[role="menu"], [role="dialog"], [role="alertdialog"], [role="listbox"], .ui-popover',
      )
      .count();
    if (open === 0) break;
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
  }
  await page.evaluate(() => {
    const active = document.activeElement;
    if (active instanceof HTMLElement) active.blur();
  });
  await away();
  await page.waitForTimeout(150);
}

/** The picture of a tooltip: the pointer rests on the thing until it shows. */
async function tip(target: Locator, name: string): Promise<void> {
  await rest();
  if ((await target.count()) === 0) {
    log(`nothing to point at for ${name}`);
    return;
  }
  await target.first().hover({ timeout: 5000 });
  const shown = await page
    .locator('.ui-tip')
    .first()
    .waitFor({ timeout: 3000 })
    .then(
      () => true,
      () => false,
    );
  if (shown) await shot(name);
  else log(`no tooltip for ${name}`);
  await rest();
}

/** The picture of what a press opens (a menu, a popover), then closed again. */
async function opened(target: Locator, name: string, wait = '[role="menu"]'): Promise<void> {
  if ((await target.count()) === 0) {
    log(`nothing to press for ${name}`);
    return;
  }
  await target.first().click({ timeout: 5000 });
  const shown = await page
    .locator(wait)
    .first()
    .waitFor({ timeout: 4000 })
    .then(
      () => true,
      () => false,
    );
  if (shown) {
    await away();
    await shot(name);
  } else log(`nothing opened for ${name}`);
  await rest();
}

/**
 * What the pill opens while it stands mid-stage under a greeting: the menu of its plus and
 * the lists its field drives, at the base size and at every other size asked for. Nothing may
 * cover the greeting, the character or the field, and a long list must fit a small window.
 */
async function pillOpens(prefix: string): Promise<void> {
  const sizes = [
    { width: WIDTH, height: HEIGHT, tag: '' },
    ...SIZES.map((size) => ({ ...size, tag: `-${size.width}` })),
  ];
  const seen = (wait: string): Promise<boolean> =>
    page
      .locator(wait)
      .first()
      .waitFor({ timeout: 4000 })
      .then(
        () => true,
        () => false,
      );
  const editor = page.locator(`${room} .composer-editor`);
  for (const size of sizes) {
    if (size.tag !== '') await resize(size.width, size.height);
    const add = page.locator(`${room} .composer-add button`).first();
    if ((await add.count()) > 0) {
      await add.click({ timeout: 5000 });
      const shown = await seen('[role="menu"]');
      await away(size.width, size.height);
      if (shown) await shot(`${prefix}-plus${size.tag}`);
      else log(`nothing opened for ${prefix}-plus${size.tag}`);
      await rest();
    }
    for (const [key, name] of [
      ['/', 'commands'],
      ['@', 'mentions'],
    ] as const) {
      await editor.click();
      await page.keyboard.insertText(key);
      const shown = await seen('.composer-trigger');
      await away(size.width, size.height);
      if (shown) await shot(`${prefix}-${name}${size.tag}`);
      else log(`nothing opened for ${prefix}-${name}${size.tag}`);
      await page.keyboard.press('Escape');
      await editor.click();
      await page.keyboard.press('Control+a');
      await page.keyboard.press('Backspace');
      await rest();
    }
  }
  if (SIZES.length > 0) {
    await resize(WIDTH, HEIGHT);
    await away();
  }
}

/** Toasts of an earlier act would stand over every later picture. */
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

const room = '.ag-room';

async function send(text: string): Promise<void> {
  await page.locator(`${room} .composer-editor`).click();
  await page.keyboard.insertText(text);
  await page.keyboard.press('Enter');
}

async function idle(timeout = 90_000): Promise<void> {
  await page.waitForSelector(`${room}[data-busy]`, { state: 'detached', timeout });
}

async function sendAndWait(text: string): Promise<void> {
  await send(text);
  await page.waitForSelector(`${room}[data-busy]`, { timeout: 15_000 }).catch(() => undefined);
  await idle();
}

const call = (tool: string, args: unknown): string => `call ${tool} ${JSON.stringify(args)}`;

/** Creates a specialist through the dialog and waits for its first turn. */
async function create(name: string, role: string, body: string, color: string): Promise<void> {
  await page.locator('[data-action="new-agent"]').click();
  const form = page.locator('[data-form="create-agent"]');
  await form.waitFor();
  await form.getByLabel(a.fieldName, { exact: true }).fill(name);
  await form.getByLabel(a.fieldRole, { exact: true }).fill(role);
  await form.getByLabel(a.fieldInstructions).fill(`You are ${name}: ${role}. Be brief.`);
  await form.locator(`button[data-body="${body}"]`).click();
  await form.locator(`button[data-color="${color}"]`).click();
  await form.locator('[data-action="create"]').click();
  await page.waitForSelector(`.ag-head-name:has-text("${name}")`);
  await page.waitForSelector(`${room}[data-busy]`, { timeout: 15_000 }).catch(() => undefined);
  await idle();
}

async function openChief(): Promise<void> {
  await page.locator('.ch-tile-hit').click();
  await page.waitForSelector('.ag-head-name .ch-mark');
  await latest();
}

const rowOf = (name: string): Locator =>
  page.locator('.ag-row[data-agent]', { hasText: name }).first();

async function openAgent(name: string): Promise<void> {
  await rowOf(name).locator('.ag-row-hit').click();
  await page.waitForSelector(`.ag-head-name:has-text("${name}")`);
  await latest();
}

async function rowMenu(name: string, item: string): Promise<void> {
  await rowOf(name).click({ button: 'right' });
  await page.getByRole('menuitem', { name: item, exact: true }).click();
}

/** Opens the details panel on one of its sections. */
async function details(section: string): Promise<void> {
  if ((await page.locator('[data-section="about"]').count()) === 0) {
    await page.locator('[data-control="details"]').click();
    await page.waitForSelector('[data-section="about"]');
  }
  await page
    .locator(`[data-section="${section}"]`)
    .evaluate((element) => element.scrollIntoView({ block: 'start' }));
}

async function closePanel(): Promise<void> {
  for (const control of ['details', 'computer']) {
    const pressed = page.locator(`[data-control="${control}"][aria-pressed="true"]`);
    if ((await pressed.count()) > 0) await pressed.click();
  }
  await page.waitForTimeout(400);
}

async function act(name: string, run: () => Promise<void>): Promise<void> {
  if (!ACTS.has(name)) return;
  log(`── ${name}`);
  try {
    // A person closes a toast once it is read: one that stays from an earlier act would
    // stand over every later picture and hide part of what the picture is about.
    await clearToasts();
    await run();
  } catch (error) {
    failed = true;
    log(`  [act ${name} stopped] ${error instanceof Error ? error.message : String(error)}`);
    await page.screenshot({ path: join(OUT, `zz-${name}-stopped.png`) }).catch(() => undefined);
  }
  await rest().catch(() => undefined);
  await resize(WIDTH, HEIGHT).catch(() => undefined);
}

/** The window as the screen shows it: a page in the person's hands is a native view. */
async function windowShot(name: string): Promise<void> {
  await settle(1000);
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
    log(`  ${name}: the window could not be captured; the page view is missing from the picture`);
    await shot(name);
    return;
  }
  writeFileSync(join(OUT, `${name}.png`), Buffer.from(png, 'base64'));
  log(`shot ${name} (window)`);
}

try {
  await resize(WIDTH, HEIGHT);
  log(`${THEME} ${LANGUAGE}`);

  // ── Before the first agent, and making one ────────────────────────────────
  await act('first', async () => {
    await page.waitForSelector('.ag-starts[data-ready]');
    await sized('a01-first-run');
    // A specialist from one of the three starts: the form comes filled.
    await page.locator('.ag-start').first().click();
    const form = page.locator('[data-form="create-agent"]');
    await form.waitFor();
    await sized('a03-create-from-start');
    await rest();
    // The form as "New agent" opens it, and what it says when it is sent without a name.
    await page.locator('[data-action="new-agent"]').click();
    await form.waitFor();
    await sized('a04-create-blank');
    await form.getByLabel(a.fieldName, { exact: true }).fill('');
    await form.locator('[data-action="create"]').click();
    await away();
    await shot('a05-create-nameless');
    await form.locator('[data-action="shuffle"]').click();
    await form.locator('button[data-body]').nth(6).hover();
    await shot('a06-picker-hover');
    await rest();
    // The chief of staff.
    await page.locator('[data-action="create-chief"]').click();
    await form.waitFor();
    await sized('a07-create-chief');
    await form.locator('[data-action="create"]').click();
    await page.waitForSelector('.ag-head-name .ch-mark');
    await page.waitForSelector('.ab-agent', { timeout: 30_000 }).catch(() => undefined);
    await away();
    await shot('a08-chief-first-turn');
    await idle();
    await sized('a09-chief-alone', true);
  });

  // ── The header of a conversation and the pill, control by control ─────────
  await act('head', async () => {
    const head = page.locator(`${room} .ag-head`);
    await opened(
      head.locator('[data-control="model"] button').first(),
      'b01-model-menu',
      '.composer-picker',
    );
    await opened(head.locator('[data-control="conversations"]'), 'b02-conversations-menu');
    await opened(head.locator('.ui-ring').first(), 'b03-usage', '.usage-popover');
    await tip(head.locator('[data-action="brief-now"]'), 'b04-brief-tip');
    await tip(head.locator('[data-control="computer"]'), 'b05-computer-tip');
    await tip(head.locator('[data-control="details"]'), 'b06-details-tip');
    await tip(head.locator('.ag-face').first(), 'b07-character-tip');
    await opened(page.locator(`${room} .composer-add button`).first(), 'b08-plus-menu');
    await page.locator(`${room} .composer-editor`).click();
    await page.keyboard.insertText('A message that has not been sent yet');
    await away();
    await shot('b09-typing');
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Backspace');
    // A side conversation: the agent greets with what it can do.
    await head.locator('[data-control="conversations"]').click();
    await page.getByRole('menuitem', { name: a.newSide }).click();
    await page.waitForSelector('.ag-hello');
    await sized('b10-empty-conversation');
    await pillOpens('b12-empty');
    await opened(head.locator('[data-control="conversations"]'), 'b11-conversations-side');
    await head.locator('[data-control="conversations"]').click();
    await page.getByRole('menuitem').first().click();
    await rest();
  });

  // ── The team under the chief ──────────────────────────────────────────────
  await act('team', async () => {
    await create('Research', 'Finds and checks sources', 'kite', 'blue');
    await create('Writer', 'Drafts and edits', 'cloud', 'green');
    await create('Clerk', 'Files the paperwork', 'tile', 'pink');
    // A new agent: its greeting, and what its pill opens over it.
    await sized('c00-new-agent');
    await pillOpens('c00-new');
    await openChief();
    await sized('c01-roster', true);
    await page.locator('.ch-tile').click({ button: 'right' });
    await page.getByRole('menuitem').first().waitFor();
    await shot('c02-chief-menu');
    await page.getByRole('menuitem', { name: c.replaceChief }).click();
    await page.locator('[data-list="lead"]').waitFor();
    await sized('c03-replace-chief');
    await rest();
    await rowOf('Research').click({ button: 'right' });
    await page.getByRole('menuitem').first().waitFor();
    await shot('c04-row-menu');
    await page.getByRole('menuitem', { name: a.rename, exact: true }).click();
    await page.getByRole('dialog').waitFor();
    await sized('c05-rename');
    await rest();
    await rowMenu('Research', a.exportAgent);
    await page.getByRole('dialog').waitFor();
    await sized('c06-export');
    await rest();
    await rowMenu('Research', a.deleteAgent);
    await page.locator('[role="dialog"], [role="alertdialog"]').first().waitFor();
    await sized('c07-delete');
    await rest();
    const search = page.locator('.ag-roster-top input');
    await search.fill('zzz');
    await away();
    await shot('c08-search-nothing');
    await search.fill('wri');
    await shot('c09-search-found');
    await search.fill('');
    await tip(rowOf('Writer').locator('.ag-face'), 'c10-row-character-tip');
    // The chief in the title bar, in both sections.
    await page.locator('[data-presence]').hover();
    await page.waitForTimeout(900);
    await shot('c11-presence-agents');
    await away();
    await page.keyboard.press('Control+1');
    await settle(700);
    await page.locator('[data-presence]').hover();
    await page.waitForTimeout(900);
    await shot('c12-presence-code');
    await page.locator('[data-presence]').click();
    await page.waitForSelector('.ag-head-name .ch-mark');
    await away();
    // With agents and no one leading: the place offers one.
    await page.locator('.ch-tile').click({ button: 'right' });
    await page.getByRole('menuitem', { name: c.replaceChief }).click();
    await page.locator('[data-list="lead"] .ch-pick-row[data-agent=""]').click();
    await page.locator('[data-action="add-chief"]').waitFor();
    await sized('c13-no-chief');
    await page.locator('[data-action="add-chief"]').click();
    await page.getByRole('menuitem').first().waitFor();
    await away();
    await shot('c14-no-chief-menu');
    // The first agent made is the chief again: the fourth row of that menu's agents.
    await page.getByRole('menuitem').nth(1).click();
    await page.locator('.ch-tile-hit').waitFor();
    await openChief();
  });

  // ── A conversation with a specialist ──────────────────────────────────────
  await act('talk', async () => {
    await openAgent('Research');
    const agentId = (await page.locator(room).getAttribute('data-agent')) ?? '';
    const source = join(work, 'data', 'agents', agentId, 'workspace', 'src');
    mkdirSync(source, { recursive: true });
    writeFileSync(join(source, 'greet.ts'), 'export const greet = (name: string) => name;');
    await sendAndWait('Use your tools on this.');
    await sized('d01-steps', true);
    // The group of steps, not the thought that stands before it.
    await page.locator('.th-row[data-group]').first().click();
    await away();
    await shot('d02-steps-open');
    await page.locator('.ab-work button').first().click();
    await send('I have a question for you.');
    await page.waitForSelector('.th-request');
    await sized('d03-question', true);
    await page.locator('.th-request').getByText('Blue', { exact: true }).click();
    await page.locator('.th-request-actions button').first().click();
    await idle();
    await send('Please approve this.');
    await page.waitForSelector('.th-request');
    await sized('d04-approval', true);
    await page.locator('.th-request-actions button').first().click();
    await idle();
    await away();
    await shot('d05-approved');
    await sendAndWait('call complot-memory.remember {"text":"The deploy word is kiwi."}');
    await page.waitForSelector('[data-action="undo-remember"]');
    await away();
    await shot('d06-remembered');
    await page.locator('[data-action="undo-remember"]').click();
    await page.waitForSelector('[data-action="undo-remember"]', { state: 'detached' });
    await shot('d07-remember-undone');
    await sendAndWait('call complot-memory.remember {"text":"Standup is at 9:30 on weekdays."}');
    await send(
      'call complot-person.ask {"question":"Which color should the report use?","options":["Blue","Gray"]}',
    );
    await page.waitForSelector('.th-request');
    await away();
    await shot('d08-agent-asks');
    await page.locator('.th-request').getByText('Blue', { exact: true }).click();
    await page.locator('.th-request-actions button').first().click();
    await idle();
    await sendAndWait(
      'call complot-person.ask {"question":"Should I also email the report?","options":["Yes","No"]} within 300',
    );
    await page.waitForSelector('.ab-question');
    await sized('d09-question-open', true);
    await page.locator('.ab-question button', { hasText: 'No' }).click();
    await page.waitForSelector('.ab-question', { state: 'detached' });
    await idle();
    await away();
    await shot('d10-question-answered');
    // The person's own message under the pointer: its time and what can be done with it.
    // An answer to a question is only what was said; a typed message carries the time and the copy.
    await page.locator('.ab-person:not(:has(.ab-caption)) .th-user-bubble').last().hover();
    await page.waitForTimeout(250);
    await shot('d11-message-hover');
    await send('Take it slow.');
    await page.waitForSelector('.ag-activity', { timeout: 20_000 }).catch(() => undefined);
    await sized('d12-working', true);
    await idle();
    await send('This one will fail.').catch(() => undefined);
    await idle().catch(() => undefined);
    await sized('d13-failed', true);
    await sendAndWait('ok');
  });

  // ── Tasks handed over, both sides, and the ones not taken ─────────────────
  await act('hand', async () => {
    await openChief();
    await sendAndWait(
      call('complot-agents.assign', {
        agent: 'Research',
        task: 'Find the three sources for the launch note',
      }),
    );
    await page.waitForSelector('[data-delegation][data-state="replied"]', { timeout: 60_000 });
    await idle();
    await sized('e01-handed-chief', true);
    await page.locator('[data-delegation] .ch-deleg-chip').first().click();
    await page.waitForSelector('.ag-head-name:has-text("Research")');
    await settle(900);
    await sized('e02-handed-specialist');
    await openChief();
    await send(
      call('complot-agents.assign', { agent: 'Writer', task: 'slow summary of the week' }),
    );
    await page.waitForSelector('[data-delegation][data-state="working"]', { timeout: 30_000 });
    await latest();
    await away();
    await shot('e03-handed-working');
    await page.waitForSelector('[data-delegation][data-state="working"]', {
      state: 'detached',
      timeout: 90_000,
    });
    await idle();
    await sendAndWait(call('complot-agents.assign', { agent: 'Clerk', task: 'fail on purpose' }));
    await page.waitForSelector('[data-delegation][data-state="failed"]', { timeout: 60_000 });
    await idle();
    await latest();
    await sized('e04-handed-failed', true);
    // A message, not a task: what the receiver reads.
    await sendAndWait(
      call('complot-agents.send_message', { to: 'Writer', text: 'The launch moved to Thursday.' }),
    );
    await settle(1500);
    await openAgent('Writer');
    await page.waitForSelector(`${room}[data-busy]`, { timeout: 5000 }).catch(() => undefined);
    await idle();
    await latest();
    await sized('e05-message-received', true);
    await openChief();
    await sendAndWait(
      call('complot-agents.send_message', { to: 'Clerk', text: 'fail on purpose' }),
    );
    await page.waitForSelector('[data-check-in]', { timeout: 60_000 });
    await idle();
    await latest();
    await sized('e06-check-in', true);
    // Refused: the specialist is paused.
    await rowMenu('Writer', a.pause);
    await openChief();
    await sendAndWait(
      call('complot-agents.assign', { agent: 'Writer', task: 'Draft the opening line' }),
    );
    await page.waitForSelector('[data-delegation][data-state="refused"]', { timeout: 60_000 });
    await latest();
    await sized('e07-refused-paused', true);
    await openAgent('Writer');
    await sized('e08-paused-conversation', true);
    await rowMenu('Writer', a.resume);
    // Refused: the specialist is at its plan limit (the demo tool is one plan for everyone).
    await openAgent('Research');
    await sendAndWait('limit reached');
    await sized('e09-limit-conversation', true);
    await openChief();
    await sendAndWait(
      call('complot-agents.assign', { agent: 'Research', task: 'Find the three sources' }),
    );
    await page.waitForFunction(
      () => document.querySelectorAll('[data-delegation][data-state="refused"]').length >= 2,
      undefined,
      { timeout: 60_000 },
    );
    await latest();
    await sized('e10-refused-limited', true);
    await openAgent('Research');
    await sendAndWait('limit');
    await openChief();
  });

  // ── What the chief offers ─────────────────────────────────────────────────
  await act('offers', async () => {
    await openChief();
    const offers = [
      call('complot-routines.suggest_routine', {
        name: 'Morning inbox',
        prompt: 'Check the inbox and tell me what needs me.',
        schedule: { kind: 'daily', time: '09:00' },
      }),
      call('complot-agents.propose_agent', {
        name: 'Editor',
        role: 'Tightens every draft',
        instructions: 'Edit for clarity and brevity. Keep the voice of the author.',
      }),
      call('complot-agents.propose_team', {
        members: [
          { name: 'Planner', role: 'Breaks work into steps', instructions: 'Plan the work.' },
          { name: 'Builder', role: 'Writes the code', instructions: 'Build what was planned.' },
          { name: 'Tester', role: 'Checks every change', instructions: 'Test what was built.' },
        ],
      }),
    ].join('\n');
    await sendAndWait(offers);
    await page.waitForSelector('[data-proposal][data-kind="team"]');
    await sized('f01-offers-open', true);
    const team = page.locator('[data-proposal][data-kind="team"][data-state="open"]').last();
    await team.locator('[data-member="2"] .ui-check, [data-member="2"] label').first().click();
    await away();
    await shot('f02-team-ticked');
    // Dismissed first, then the same three accepted: both ends of every card.
    for (const kind of ['routine', 'agent', 'team']) {
      await page
        .locator(`[data-proposal][data-kind="${kind}"][data-state="open"] [data-action="dismiss"]`)
        .click();
    }
    await page.waitForSelector('[data-proposal][data-state="open"]', { state: 'detached' });
    await sized('f03-offers-dismissed', true);
    await sendAndWait(offers);
    await page.waitForSelector('[data-proposal][data-kind="team"][data-state="open"]');
    await page
      .locator('[data-proposal][data-kind="team"][data-state="open"] [data-member="2"] label')
      .first()
      .click()
      .catch(() => undefined);
    for (const kind of ['team', 'routine', 'agent']) {
      await page
        .locator(`[data-proposal][data-kind="${kind}"][data-state="open"] [data-action="accept"]`)
        .click();
    }
    await page.waitForSelector('[data-proposal][data-state="open"]', { state: 'detached' });
    await openChief();
    await sized('f04-offers-accepted', true);
  });

  // ── What waits for the person ─────────────────────────────────────────────
  await act('waits', async () => {
    await openAgent('Research');
    await sendAndWait(
      `${call('complot-person.ask', {
        question: 'Which of the three sources should lead the note?',
        options: ['The survey', 'The interview'],
      })} within 300`,
    );
    await openChief();
    await sendAndWait(
      call('complot-agents.propose_agent', {
        name: 'Archivist',
        role: 'Keeps the records in order',
        instructions: 'File and label everything.',
      }),
    );
    await page.waitForSelector('[data-action="attention"]');
    await sized('g01-needs-you', true);
    await page.locator('[data-action="attention"]').click();
    await page.locator('[data-list="attention"]').waitFor();
    await away();
    await shot('g02-attention');
    await page.locator('[data-list="attention"] .ch-jump').first().click();
    await settle(900);
    await shot('g03-attention-jump');
    await tip(page.locator('[data-presence]'), 'g04-presence-needs');
    await openChief();
  });

  // ── The briefing ──────────────────────────────────────────────────────────
  await act('brief', async () => {
    await openChief();
    await page.locator('[data-action="brief-now"]').click();
    await page.waitForSelector('[data-briefing]', { timeout: 30_000 });
    await page
      .waitForSelector('[data-briefing][data-state="done"], [data-briefing][data-state="failed"]', {
        timeout: 90_000,
      })
      .catch(() => undefined);
    await idle();
    await sized('h01-briefing', true);
    await page.locator('[data-action="brief-now"]').click();
    await settle(2500);
    await idle();
    await latest();
    await away();
    await shot('h02-briefing-again');
    // The daily briefing, offered in the chief's routines and turned on.
    await details('routines');
    // The offer or the routine it makes: one of them is there once the panel has its list.
    await page.locator('[data-action="briefing-on"], .ag-routine[data-briefing]').first().waitFor();
    if ((await page.locator('[data-action="briefing-on"]').count()) > 0) {
      await sized('h03-briefing-offer');
      await page.locator('[data-action="briefing-on"]').click();
    }
    await page.locator('.ag-routine[data-briefing]').waitFor();
    await details('routines');
    await sized('h04-briefing-routine');
    await closePanel();
  });

  // ── The details of an agent ───────────────────────────────────────────────
  await act('details', async () => {
    await openAgent('Research');
    await details('about');
    await sized('i01-details-about');
    let n = 2;
    for (const id of ['model', 'memory', 'routines', 'computer', 'tools', 'danger']) {
      await details(id);
      await away();
      await shot(`i0${n}-details-${id}`);
      n += 1;
    }
    await details('danger');
    await sized('i08-details-end');
    await details('model');
    await opened(
      page.locator('[data-section="model"] .ui-select, [data-section="model"] [role="combobox"]'),
      'i09-details-select',
      '[role="listbox"], [role="menu"]',
    );
    await details('about');
    await opened(page.locator('[data-action="add-folder"]'), 'i10-folder-menu');
    // A routine: its editor, the row it leaves, its menu, a run.
    await details('routines');
    await page.locator('[data-action="new-routine"]').click();
    const routine = page.locator('.ag-routine-form');
    await routine.waitFor();
    await routine.locator('input').first().fill('Morning summary');
    await routine.locator('textarea').fill('Say what is open today in one line.');
    await away();
    await shot('i11-routine-editor');
    await routine.locator('[data-action="save-routine"]').click();
    await page.waitForSelector('.ag-routine');
    const more = page
      .locator('.ag-routine')
      .getByRole('button', { name: a.routineMore('Morning summary') });
    await more.click();
    await page.getByRole('menuitem').first().waitFor();
    await away();
    await shot('i12-routine-menu');
    await page.getByRole('menuitem', { name: a.routineRunNow }).click();
    await page.waitForSelector('.ab-marker');
    await idle();
    await details('routines');
    await sized('i13-routine-ran', true);
    // Memory: a fact under the pointer, and forgetting everything.
    await details('memory');
    await page.locator('[data-section="memory"] .ag-fact').first().hover();
    await shot('i14-memory-hover');
    if ((await page.locator('[data-action="forget-all"]').count()) > 0) {
      await page.locator('[data-action="forget-all"]').click();
      await page.getByRole('alertdialog').waitFor();
      await sized('i15-forget-all');
      await rest();
    }
    // The computer's access, widened: the app asks first.
    await details('computer');
    await page.locator('[data-mode="free"]').click();
    await page.getByRole('alertdialog').waitFor();
    await away();
    await shot('i16-free-confirm');
    await rest();
    await details('danger');
    await page.locator('[data-action="delete-agent"]').click();
    await page.locator('[role="dialog"], [role="alertdialog"]').first().waitFor();
    await away();
    await shot('i17-delete-from-details');
    await rest();
    await closePanel();
  });

  // ── The agent's computer ──────────────────────────────────────────────────
  await act('computer', async () => {
    await openAgent('Writer');
    await page.locator('[data-control="computer"]').click();
    await page.waitForSelector('.ag-wall svg');
    await sized('j01-computer-rest');
    for (const hour of [7, 23]) {
      await page.clock.setFixedTime(new Date(2026, 5, 15, hour, 30));
      await page.locator('[data-control="details"]').click();
      await page.locator('[data-control="computer"]').click();
      await page.waitForSelector('.ag-wall svg');
      await away();
      await shot(`j02-wallpaper-${String(hour).padStart(2, '0')}h`);
    }
    // Back to the real time, flowing: a fixed clock would date everything after this picture wrong.
    await page.clock.setSystemTime(new Date());
    await page.clock.resume();
    await details('computer');
    await page.locator('[data-mode="free"]').click();
    await page.getByRole('alertdialog').waitFor();
    await page.getByRole('alertdialog').getByRole('button').last().click();
    await page.locator('[data-control="computer"]').click();
    await sendAndWait(`call complot-browser.navigate {"url":"${site.origin}/forms.html"}`);
    await page.waitForSelector('.ag-screen');
    await sized('j03-computer-page', true);
    await send('call complot-browser.ask_person {"reason":"Please sign in to this page for me."}');
    // The computer is open: the request stands beside the page, once.
    await page.waitForSelector('.ag-asks');
    await sized('j04-asks-take-over', true);
    // With the computer closed it stands above the field.
    await page.locator('[data-control="computer"]').click();
    await page.waitForSelector('.ag-takeover');
    await sized('j04-asks-take-over-closed', true);
    await page.locator('.ag-takeover [data-action="take-over"]').click();
    await page.waitForSelector('.ag-computer[data-held]');
    await windowShot('j05-in-control');
    await page.locator('[data-action="hand-back"]').click();
    await page.waitForSelector('.ag-computer[data-held]', { state: 'detached' });
    await idle();
    await away();
    await shot('j06-handed-back');
    await page.locator('.ag-acts .ui-collapse-trigger').click();
    await shot('j07-activity-list');
    await closePanel();
  });

  // ── A room ────────────────────────────────────────────────────────────────
  await act('room', async () => {
    // A question still open from an earlier act would keep its agent waiting, not at its limit.
    await openAgent('Research');
    const asked = page.locator('.ab-question-options button').first();
    if ((await asked.count()) > 0) {
      await asked.click();
      await page.waitForSelector('.ab-question', { state: 'detached' });
      await idle();
    }
    await openChief();
    await page.locator('[data-action="new-room"]').click();
    const form = page.locator('[data-form="room"]');
    await form.waitFor();
    await form.locator('input').first().fill('Launch');
    await sized('k01-room-dialog');
    await form.locator('[data-action="save-room"]').click();
    const view = page.locator('.rm-room');
    await view.waitFor();
    await sized('k02-room-empty');
    const post = async (text: string): Promise<void> => {
      await view.locator('.composer-editor').click();
      await page.keyboard.insertText(text);
      await page.keyboard.press('Enter');
      await settle(600);
    };
    const quiet = (): Promise<unknown> =>
      page.waitForSelector('.rm-room[data-busy]', { state: 'detached', timeout: 120_000 });
    await post('Good morning. A slow walk through where the launch note stands?');
    await page.waitForSelector('.rm-room[data-busy]', { timeout: 20_000 }).catch(() => undefined);
    await away();
    await shot('k03-room-answering');
    await quiet();
    await view.locator('.composer-editor').click();
    await page.keyboard.insertText('@');
    await page.waitForSelector('.composer-trigger-name');
    await away();
    await shot('k04-room-mention');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Backspace');
    await post('@Writer can you draft the opening line?');
    await quiet();
    await post('@everyone one line each on what you need from me');
    await quiet();
    // The last message: its actions stand level with its last line, which is in view.
    const latest = page.locator('.rm-said').last();
    await latest.scrollIntoViewIfNeeded();
    await latest.hover();
    await page.waitForTimeout(250);
    await shot('k05-room-message-hover');
    await page.locator('.rm-said').first().locator('[data-action="reply"]').click();
    await page.waitForSelector('[data-replying]');
    await away();
    await shot('k06-room-replying');
    await post('Thanks. Say that again in five words.');
    await quiet();
    await post('@Research approve');
    await page.waitForSelector('.rm-notice[data-notice="request"]', { timeout: 60_000 });
    await sized('k07-room', true);
    await tip(view.locator('.ag-head .ag-face').first(), 'k08-room-member-tip');
    await page.locator('.rm-notice [data-action="open-own"]').first().click();
    await page.waitForSelector('.ag-head-name:has-text("Research")');
    await settle(900);
    await away();
    await shot('k09-room-request-own');
    await page
      .locator('.th-request-actions button')
      .first()
      .click()
      .catch(() => undefined);
    await idle().catch(() => undefined);
    // A member paused and one at its limit: the room says so.
    await rowMenu('Writer', a.pause);
    await openAgent('Research');
    await sendAndWait('limit reached');
    await page.locator('.rm-row .ag-row-hit').first().click();
    await view.waitFor();
    await post('@Writer one line on the opening');
    await page.waitForSelector('.rm-notice[data-notice="paused"]', { timeout: 60_000 });
    await post('@Research one line on the sources');
    await page.waitForSelector('.rm-notice[data-notice="limited"]', { timeout: 60_000 });
    await sized('k10-room-notices', true);
    await page.locator('.rm-row').first().click({ button: 'right' });
    await page.getByRole('menuitem').first().waitFor();
    await shot('k11-room-row-menu');
    await page.getByRole('menuitem', { name: c.editRoom }).click();
    await form.waitFor();
    await sized('k12-room-edit');
    await rest();
    await page.locator('.rm-row').first().click({ button: 'right' });
    await page.getByRole('menuitem', { name: c.deleteRoom }).click();
    await page.locator('[role="dialog"], [role="alertdialog"]').first().waitFor();
    await away();
    await shot('k13-room-delete');
    await rest();
    await openAgent('Research');
    await sendAndWait('limit');
    await rowMenu('Writer', a.resume);
  });

  // ── The roster with agents in every state ─────────────────────────────────
  await act('states', async () => {
    await rowMenu('Clerk', a.pause);
    await rowMenu('Research', a.pin);
    await openAgent('Writer');
    await send('I have a question for you.');
    await page.waitForSelector('.th-request');
    await openAgent('Clerk');
    await sized('l01-paused-agent', true);
    await openAgent('Research');
    await send('Take it slow.');
    await page.waitForSelector(`${room}[data-busy]`, { timeout: 15_000 });
    await openChief();
    await sized('l02-roster-states', true);
    await rowOf('Research').click({ button: 'right' });
    await page.getByRole('menuitem').first().waitFor();
    await shot('l03-pinned-row-menu');
    await rest();
    await tip(rowOf('Clerk').locator('.ag-face'), 'l04-paused-character-tip');
    await openAgent('Research');
    await idle();
    await openAgent('Writer');
    await page.locator('.th-request').getByText('Blue', { exact: true }).click();
    await page.locator('.th-request-actions button').first().click();
    await idle();
    await rowMenu('Clerk', a.resume);
    await openChief();
  });

  // ── Settings: Agents, Accounts, Models, Apps ──────────────────────────────
  await act('settings', async () => {
    await clearToasts();
    const go = async (id: string): Promise<void> => {
      await page.evaluate(`window.location.hash = '#/settings/${id}'`);
      await page.waitForTimeout(600);
    };
    await go('agents');
    await page.getByRole('dialog').waitFor({ timeout: 10_000 });
    for (const id of ['agents', 'accounts', 'models', 'apps']) {
      await go(id);
      await sized(`m-${id}`);
      // A page taller than the dialog: the rest of it, a screen at a time.
      const view = page.locator('.settings-page-scroll .ui-scroll-view').first();
      for (let part = 2; part <= 4; part++) {
        const more = await view
          .evaluate((element) => {
            const before = element.scrollTop;
            element.scrollTop = before + element.clientHeight - 80;
            return element.scrollTop > before + 4;
          })
          .catch(() => false);
        if (!more) break;
        await shot(`m-${id}-${part}`);
      }
    }
    // An app that cannot be saved, one added, and one that does not answer.
    await go('apps');
    const add = page.locator('.ag-app-add');
    await add.locator('button[type="submit"]').click();
    await away();
    await shot('m-apps-invalid');
    const fields = add.locator('input');
    await fields.nth(0).fill('Notes');
    await fields.nth(1).fill('http://127.0.0.1:9/mcp');
    await add.locator('button[type="submit"]').click();
    await page.locator('.ag-app').first().waitFor();
    await page.locator('.ag-app button').first().click();
    await page
      .locator('.ag-app-test')
      .waitFor({ timeout: 30_000 })
      .catch(() => undefined);
    await sized('m-apps-added');
    await page.locator('.ag-app button').nth(1).click();
    await page.getByRole('alertdialog').waitFor();
    await away();
    await shot('m-apps-remove');
    await rest();
    await go('agents');
    const number = page.locator('.settings-column[data-page="agents"] input').first();
    await number.focus().catch(() => undefined);
    await shot('m-agents-focus');
    await page.keyboard.press('Escape');
  });
} finally {
  // Agents may still be at work: leave without the "agents are working" question.
  await app.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
  await app.close().catch(() => undefined);
  await site.close();
  removeDir(work);
}
log(`Screenshots in ${OUT}`);
process.exit(failed ? 1 : 0);
