/**
 * The review tour of the shell, the Code section and Settings: every screen a
 * person meets, taken from the real built app with the scripted tool, in one
 * theme, one language and one window size per run. The pictures are for
 * looking at, one by one; the run fails only when the app itself reports an
 * error.
 *
 *   node scripts/tour-shots.ts --out <folder> [--theme dark|light] [--language en|es]
 *                              [--size 1280x800] [--acts shell,new,states,…] [--no-build]
 *
 * Acts: shell, new, states, sidebar, panel, find, settings, welcome, restart.
 * Each act leaves the app as the next one expects it; one that fails saves a
 * picture of where it stopped and the others still run.
 *
 * Everything is throwaway: the data folder, the repositories and the Git
 * config. No installed coding tool starts.
 */
import './lib/ts-hooks.ts';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Locator, Page } from '@playwright/test';
import { buildApp, launchApp, removeDir, tempDataDir } from './lib/app.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    out: { type: 'string' },
    theme: { type: 'string', default: 'dark' },
    language: { type: 'string', default: 'en' },
    size: { type: 'string', default: '1280x800' },
    acts: {
      type: 'string',
      default: 'shell,new,states,sidebar,panel,find,settings,welcome,restart,limit',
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
const [WIDTH = 1280, HEIGHT = 800] = values.size.split('x').map(Number);
const ACTS = new Set(values.acts.split(','));
const OUT = resolve(values.out, `${THEME}-${LANGUAGE}-${WIDTH}`);
mkdirSync(OUT, { recursive: true });
if (!values['no-build']) buildApp();

// The app's own words, so the same script finds its way in either language.
const { codeStrings } = await import('../src/renderer/features/code/strings.ts');
const { shellStrings } = await import('../src/renderer/features/shell/strings.ts');
const code = codeStrings[LANGUAGE];
const shell = shellStrings[LANGUAGE];

const log = (text: string): void => void process.stdout.write(`${text}\n`);
let failed = false;

interface Tour {
  readonly app: ElectronApplication;
  readonly page: Page;
  readonly box: string;
  repo(name: string): string;
  git(cwd: string, ...args: string[]): string;
}

function gitBox(): {
  box: string;
  env: Record<string, string>;
  git: Tour['git'];
  repo: Tour['repo'];
} {
  const box = mkdtempSync(join(tmpdir(), 'complot-tour-'));
  const config = join(box, 'gitconfig');
  writeFileSync(
    config,
    [
      '[user]\n\tname = Test Person\n\temail = person@example.invalid',
      '[init]\n\tdefaultBranch = main',
      '[core]\n\tautocrlf = false\n\tfsmonitor = false',
      '[commit]\n\tgpgsign = false',
      '[gc]\n\tauto = 0',
      '',
    ].join('\n'),
  );
  const env = { GIT_CONFIG_GLOBAL: config, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };
  const git = (cwd: string, ...args: string[]): string =>
    execFileSync('git', args, {
      cwd,
      env: { ...process.env, ...env },
      encoding: 'utf8',
      windowsHide: true,
    });
  const repo = (name: string): string => {
    const root = join(box, name);
    mkdirSync(join(root, 'src'), { recursive: true });
    git(root, 'init', '--quiet', '--initial-branch=main');
    writeFileSync(join(root, 'README.md'), `# ${name}\n`);
    writeFileSync(join(root, 'src', 'app.ts'), 'export const answer = 42;\n');
    writeFileSync(
      join(root, 'package.json'),
      `${JSON.stringify({ name, private: true, scripts: { test: 'node -e "console.log(1)"' } }, null, 2)}\n`,
    );
    git(root, 'add', '--all');
    git(root, 'commit', '--quiet', '-m', 'Initial commit');
    return root;
  };
  return { box, env, git, repo };
}

// ── What every act uses ────────────────────────────────────────────────────

let page: Page;
let app: ElectronApplication;

async function shot(name: string): Promise<void> {
  // Menus, dialogs and sheets come to rest first.
  await page.waitForTimeout(450);
  // So does what is still being asked for: a thread's header without its Git control, a menu
  // whose list is a spinner. Under load both outlast the pause above; neither wait is fatal.
  await page
    .waitForFunction(
      () => {
        const head = document.querySelector('.code-head-tools');
        const waitingHead = head !== null && head.querySelector('[data-ship]') === null;
        const waitingList =
          document.querySelector('[role="menu"] .ui-spinner, [role="listbox"] .ui-spinner') !==
          null;
        return !waitingHead && !waitingList;
      },
      undefined,
      { timeout: 4000 },
    )
    .catch(() => undefined);
  await page.screenshot({ path: join(OUT, `${name}.png`) });
  log(`shot ${name}`);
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

/** Back to a quiet screen: nothing open, nothing focused that draws a ring, the pointer nowhere. */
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
  await page.mouse.move(Math.round(WIDTH * 0.36), 2);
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

/** The picture of what a press opens (a menu, a popover), then closed again. */
async function opened(target: Locator, name: string, wait = '[role="menu"]'): Promise<void> {
  if ((await target.count()) === 0) {
    log(`nothing to press for ${name}`);
    return;
  }
  await target.first().click({ timeout: 5000 });
  await page
    .locator(wait)
    .first()
    .waitFor({ timeout: 5000 })
    .catch(() => log(`nothing opened for ${name}`));
  await shot(name);
  await rest();
}

const editor = () => page.locator('.code-main [role="textbox"]');
const send = async (text: string, key = 'Enter'): Promise<void> => {
  await editor().click();
  await page.keyboard.type(text);
  await page.keyboard.press(key);
};
const row = (title: string | RegExp) =>
  page.locator('[data-project] [data-thread]', { hasText: title });
/**
 * Waits until the open thread is at rest. The count is how many turns have ended by then, kept
 * for the reader: the timeline draws only the rows near the screen, so footers cannot be counted.
 */
const ended = async (_count: number): Promise<void> => {
  const busy = page.locator('.code-main [data-control="stop"]');
  await busy
    .first()
    .waitFor({ timeout: 6000 })
    .catch(() => undefined);
  const deadline = Date.now() + 90_000;
  for (let quiet = 0; quiet < 3; ) {
    if (Date.now() > deadline) throw new Error('the turn did not come to rest');
    await page.waitForTimeout(400);
    quiet = (await busy.count()) === 0 ? quiet + 1 : 0;
  }
};
const toEnd = () =>
  page.locator('.code-main .th-scroll').evaluate((view) => {
    view.scrollTop = view.scrollHeight;
  });

async function addProject(path: string, name: string): Promise<void> {
  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = (async () => ({
      canceled: false,
      filePaths: [folder],
    })) as typeof dialog.showOpenDialog;
  }, path);
  await page.locator('.code-side').getByRole('button', { name: code.addProject }).first().click();
  await page.locator('[data-project]', { hasText: name }).waitFor();
}

async function act(id: string, play: () => Promise<void>): Promise<void> {
  if (!ACTS.has(id)) return;
  log(`── ${id}`);
  try {
    await play();
  } catch (error) {
    failed = true;
    log(`FAILED ${id}: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
    await page.screenshot({ path: join(OUT, `FAILED-${id}.png`) }).catch(() => undefined);
  }
  await rest().catch(() => undefined);
}

async function quit(running: ElectronApplication): Promise<void> {
  // Quitting asks first while a turn works: the script says yes.
  await running
    .evaluate(({ dialog }) => {
      dialog.showMessageBox = (async () => ({
        response: 0,
        checkboxChecked: false,
      })) as typeof dialog.showMessageBox;
    })
    .catch(() => undefined);
  const closed = running.close().then(
    () => true,
    () => true,
  );
  const late = new Promise<boolean>((done) => setTimeout(() => done(false), 20_000));
  if (!(await Promise.race([closed, late]))) {
    log('the app did not close in time: ending the process this script started');
    running.process().kill();
  }
}

function watch(target: Page): void {
  target.on('pageerror', (error) => {
    failed = true;
    log(`PAGE ERROR: ${error.message}`);
  });
  target.on('console', (message) => {
    // The terminal's own engine asks for inline styles the page refuses by policy; it works without them.
    if (message.type() === 'error' && !message.text().includes('Content Security Policy')) {
      failed = true;
      log(`console.error: ${message.text().slice(0, 300)}`);
    }
  });
}

const settings = { 'appearance.theme': THEME, 'general.language': LANGUAGE };

// ── The first run: the welcome screen, on its own data folder ───────────────

if (ACTS.has('welcome')) {
  const dataDir = tempDataDir();
  const started = await launchApp({ dataDir, settings: { ...settings, 'onboarding.done': false } });
  app = started.app;
  page = started.page;
  watch(page);
  await act('welcome', async () => {
    await size(WIDTH, HEIGHT);
    const welcome = page.locator('.welcome');
    await page.waitForSelector('.welcome-tool', { timeout: 20_000 });
    await shot('w01-welcome-tools');
    const next = () => welcome.locator('.ui-btn[data-variant="primary"]').last().click();
    await next();
    await shot('w02-welcome-project');
    await next();
    await shot('w03-welcome-looks');
  });
  await quit(app);
  removeDir(dataDir);
}

// ── The app itself ─────────────────────────────────────────────────────────

const dataDir = tempDataDir();
const kit = gitBox();
{
  const started = await launchApp({ dataDir, settings, env: kit.env });
  app = started.app;
  page = started.page;
  watch(page);
}
let web = '';

await act('shell', async () => {
  await size(WIDTH, HEIGHT);
  await page.locator('.code-side').waitFor();
  // The backdrop of the empty thread comes in after the window is shown.
  await page.waitForTimeout(2500);
  await rest();
  await shot('a01-empty-app');
  await tip(
    page.getByRole('button', { name: shell.toggleSidebar }).first(),
    'a02-tip-sidebar-toggle',
  );
  await tip(page.locator('.shell-sidebar-foot .shell-gear').first(), 'a03-tip-settings');
  await page.keyboard.press('Control+b');
  await page.waitForTimeout(500);
  await rest();
  await shot('a04-sidebar-collapsed');
  await tip(page.locator('.shell-titlebar .shell-gear').first(), 'a05-tip-gear-in-titlebar');
  await page.keyboard.press('Control+b');
  await page.waitForTimeout(500);
  // The sidebar's own rows, with nothing in it yet.
  await tip(
    page.locator('.code-side').getByRole('button', { name: code.addProject }).first(),
    'a06-tip-add-project',
  );
  await page.keyboard.press('Control+Shift+f');
  await page.keyboard.type('zz');
  await shot('a07-search-nothing');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+k');
  await page.getByRole('dialog').waitFor();
  await shot('a08-palette-empty-app');
  await page.keyboard.type('zzz');
  await shot('a09-palette-no-match');
  await rest();
});

await act('new', async () => {
  web = kit.repo('storefront');
  await addProject(web, 'storefront');
  await page.waitForTimeout(1200);
  await rest();
  await shot('b01-new-thread');
  const main = page.locator('.code-main');
  await opened(main.locator('[data-control="add"]'), 'b02-add-menu');
  await opened(main.locator('[data-control="access"]'), 'b03-access-menu');
  await opened(main.locator('[data-control="model"]'), 'b04-model-picker', '.composer-picker');
  await tip(main.locator('[data-control="context"]'), 'b05-tip-context');
  await tip(main.locator('[data-control="model"]'), 'b06-tip-model');
  await opened(main.locator('[data-control="project"]'), 'b07-project-menu');
  await opened(main.locator('[data-control="workspace"]'), 'b08-workspace-menu');
  await opened(
    main.locator('[data-control="branch"]'),
    'b09-branch-menu',
    // The branches are read when the menu opens: the picture waits for the list, not its loading mark.
    '[role="menuitemradio"]',
  );
  // The value that stops asking: its row is the warning one, and choosing it asks first.
  await main.locator('[data-control="access"]').click();
  await page.getByRole('menu').first().waitFor();
  await page.getByRole('menu').first().locator('[role^="menuitem"]').last().click();
  await page
    .getByRole('alertdialog')
    .waitFor({ timeout: 5000 })
    .catch(() => log('no confirmation for the unrestricted value'));
  await shot('b10-unrestricted-confirm');
  await rest();
  // What the editor opens by itself: commands and files.
  await editor().click();
  await page.keyboard.type('/');
  await shot('b11-slash-menu');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Backspace');
  await page.keyboard.type('@');
  await page.waitForTimeout(600);
  await shot('b12-mention-menu');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Backspace');
  await page.keyboard.type(
    'Refactor the checkout so the totals are computed in one place, keep the public API as it is, and add tests for the rounding of each line before anything else changes in that module',
  );
  await rest();
  await shot('b13-long-draft');
  await editor().click();
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Backspace');
});

await act('states', async () => {
  const main = page.locator('.code-main');
  // A request waits; a message sent meanwhile is queued.
  await send(
    LANGUAGE === 'es' ? 'Please approve the status check' : 'Please approve the status check',
  );
  await page.locator('.th-request').first().waitFor({ timeout: 30_000 });
  await rest();
  await shot('c01-waiting-request');
  await send('Then tell me what changed');
  await page.locator('.th-status-word').first().waitFor({ timeout: 10_000 });
  await page.waitForTimeout(600);
  await rest();
  await shot('c02-queued-chip');
  await page.locator('.th-status-word').first().click();
  await shot('c03-queue-open');
  await rest();
  await page.locator('.th-request .ui-btn[data-variant="primary"]').first().click();
  await ended(2);
  await page.waitForTimeout(800);
  await rest();
  await shot('c04-answered');
  // What a hover shows: the message's own tools, and the turn's.
  await page.locator('.th-user-bubble').last().hover();
  await shot('c05-hover-message');
  await rest();

  // Work, opened: the group, then one step's detail.
  await send('Use the tools first');
  await ended(3);
  await page.waitForTimeout(500);
  await rest();
  await shot('c07-steps-closed');
  await page.locator('.th-work > .th-row[data-group], .th-work .th-row[data-group]').last().click();
  await page.waitForTimeout(500);
  await rest();
  await shot('c08-steps-open');
  const steps = page.locator('.th-work').last().locator('.th-work-item > .th-row');
  // The third step is an edit: it has more to show than its own row says.
  if ((await steps.count()) > 2) {
    await steps.nth(2).click();
    await page.waitForTimeout(500);
    await toEnd();
    await rest();
    await shot('c09-step-detail');
  }

  // A turn that follows a plan while it streams: the chips of the dock.
  await send('Now follow the plan');
  await page.getByText('Line 6 of a long answer').waitFor({ timeout: 30_000 });
  await rest();
  await shot('c10-running-plan');
  await opened(main.locator('[data-control="tasks"]'), 'c11-tasks-popover', '.th-tasks-list');
  await page.locator('.code-main .th-scroll').evaluate((view) => {
    view.scrollTop = Math.max(0, view.scrollHeight - view.clientHeight - 260);
  });
  await page.waitForTimeout(500);
  await shot('c12-scrolled-up-jump');
  await ended(4);
  await toEnd();
  await rest();
  await shot('c13-answer-end');
  await send('Give me the slow answer');
  await page.getByText('Line 3 of a long answer').last().waitFor({ timeout: 30_000 });
  await page.keyboard.press('Control+.');
  await ended(5);
  await page.waitForTimeout(600);
  await toEnd();
  await rest();
  await shot('c14-stopped');

  // The header: its title being renamed.
  await page.locator('.code-title').dblclick();
  await shot('c15-rename-title');
  await page.keyboard.press('Escape');
  // The field is gone before the next key: a shortcut typed into it would go nowhere.
  await page.locator('.code-title-edit').waitFor({ state: 'detached' });
  await page.locator('.code-title').waitFor();

  // The other things a turn can stop for, each in a thread of its own.
  const fresh = async (text: string): Promise<void> => {
    await page.keyboard.press('Control+n');
    await page.locator('.th-greeting').waitFor();
    await send(text);
    await page.locator('.code-title').waitFor();
  };
  await fresh('I have a question about the database');
  await page.locator('.th-request').first().waitFor({ timeout: 30_000 });
  await rest();
  await shot('c20-waiting-question');
  await fresh('Help me decide what to install');
  await page.locator('.th-request').first().waitFor({ timeout: 30_000 });
  await rest();
  await shot('c21-waiting-decision');
  await fresh('It needs a secret to go on');
  await page.locator('.th-request').first().waitFor({ timeout: 30_000 });
  await rest();
  await shot('c22-waiting-secret');
  await fresh('Run the setup for me');
  await ended(1);
  await rest();
  await shot('c23-setup-notice');
  await fresh('You will reach the limit now');
  await ended(1);
  await rest();
  // The warning only: the limit itself stops the tool for every thread, so it is the last act.
  await shot('c24-limit-warning');
  await fresh('This one will fail');
  await ended(1);
  await rest();
  await shot('c26-failed-turn');
  await fresh('Show me the pictures');
  await ended(1);
  await page.waitForTimeout(800);
  await rest();
  await shot('c27-pictures');
});

await act('sidebar', async () => {
  await clearToasts();
  // Threads that end in the background are unread; one works; some wait.
  await page.keyboard.press('Control+n');
  await page.locator('.th-greeting').waitFor();
  await send('Explain the retry policy', 'Control+Enter');
  await row(/retry policy/).waitFor();
  const api = kit.repo('billing-api');
  await addProject(api, 'billing-api');
  await send('Write the invoice export', 'Control+Enter');
  await row(/invoice export/).waitFor();
  const notes = join(kit.box, 'field-notes');
  mkdirSync(notes, { recursive: true });
  writeFileSync(join(notes, 'notes.txt'), 'Plain files, no repository.\n');
  await addProject(notes, 'field-notes');
  await page.waitForTimeout(2500);
  await rest();
  // The toast first, then the sidebar alone: one picture of each.
  const toast = page.locator('.ui-toast').first();
  if (await toast.isVisible().catch(() => false)) await shot('d02-toast');
  await clearToasts();
  await rest();
  await shot('d01-sidebar-states');
  await row(/retry policy/).hover();
  await shot('d03-thread-row-hover');
  await row(/retry policy/).click({ button: 'right' });
  await page.getByRole('menu').waitFor();
  await shot('d04-thread-menu');
  await page.getByRole('menuitem', { name: code.rename }).click();
  await shot('d05-thread-rename');
  await page.keyboard.press('Escape');
  await row(/retry policy/).click({ button: 'right' });
  await page.getByRole('menuitem', { name: code.delete }).click();
  await page.getByRole('alertdialog').waitFor();
  await shot('d06-delete-confirm');
  await rest();
  const project = page
    .locator('[data-project]', { hasText: 'storefront' })
    .locator('.code-project-head');
  await project.hover();
  await shot('d07-project-row-hover');
  await project.click({ button: 'right' });
  await page.getByRole('menu').waitFor();
  await shot('d08-project-menu');
  await page.getByRole('menuitem', { name: code.removeProject }).click();
  await page.getByRole('alertdialog').waitFor();
  await shot('d09-remove-project-confirm');
  await rest();
  // An archived thread brings the switch that shows it.
  await row(/invoice export/).click({ button: 'right' });
  await page.getByRole('menuitem', { name: code.archive, exact: true }).click();
  await page.waitForTimeout(600);
  const archived = page.locator('.code-side').getByRole('button', { name: code.showArchived });
  await tip(archived, 'd10-tip-show-archived');
  if ((await archived.count()) > 0) {
    await archived.first().click();
    await page.waitForTimeout(400);
    await rest();
    await shot('d10-archived-shown');
  }
  // Several rows at once.
  await row(/retry policy/).click();
  await row(/approve the status check/).click({ modifiers: ['Control'] });
  await row(/approve the status check/).click({ button: 'right' });
  await page.getByRole('menu').waitFor();
  await shot('d11-several-menu');
  await rest();
  await page.keyboard.press('Control+Shift+f');
  await page.keyboard.type('re');
  await shot('d12-search');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+b');
  await page.waitForTimeout(600);
  await rest();
  await shot('d13-thread-sidebar-collapsed');
  await page.keyboard.press('Control+b');
  await page.waitForTimeout(600);
});

await act('panel', async () => {
  await clearToasts();
  await row(/approve the status check/).click();
  await page.locator('.code-title').waitFor();
  const head = page.locator('.code-head');
  await tip(head.locator('.code-title'), 'e00-tip-title');
  // The header's own tools.
  const tools = head.locator('.code-head-tools');
  await shot('e01-header');
  const buttons = tools.locator('button');
  const count = await buttons.count();
  for (let n = 0; n < count; n++) {
    await tip(buttons.nth(n), `e02-tip-header-tool-${n + 1}`);
  }
  const chevron = tools.locator('[data-ship="more"]').first();
  if ((await chevron.count()) > 0) await opened(chevron, 'e03-git-action-menu');
  if (!(await page.locator('.shell-panel').isVisible())) {
    await head.getByRole('button', { name: shell.togglePanel }).click();
  }
  await page.locator('.shell-panel .dock-strip').waitFor();
  await page.waitForTimeout(1500);
  const strip = page.locator('.shell-panel .dock-strip');
  const files = strip.locator('.dock-tab[data-kind="files"]').first();
  if ((await files.count()) > 0) {
    await files.click();
    await page.waitForTimeout(1500);
    await rest();
    await shot('e10-panel-files');
  }
  const kinds = await strip
    .locator('.dock-tab')
    .evaluateAll((tabs) => tabs.map((tab) => tab.getAttribute('data-kind') ?? ''));
  log(`tabs: ${kinds.join(', ')}`);
  for (const kind of ['changes', 'pull-request', 'terminal', 'browser']) {
    const tab = strip.locator(`.dock-tab[data-kind="${kind}"]`).first();
    if ((await tab.count()) === 0) continue;
    await tab.click();
    await page.waitForTimeout(kind === 'terminal' ? 5000 : 1500);
    await rest();
    await shot(`e11-panel-${kind}`);
  }
  await opened(strip.locator(':scope > button').last(), 'e12-panel-add-menu');
  await strip.locator('.dock-tab').first().click({ button: 'right' });
  await page
    .getByRole('menu')
    .waitFor({ timeout: 3000 })
    .catch(() => undefined);
  await shot('e13-panel-tab-menu');
  await rest();
  await head.getByRole('button', { name: shell.togglePanel }).click();
  await page.waitForTimeout(600);
});

await act('find', async () => {
  await clearToasts();
  await page.keyboard.press('Control+k');
  await page.getByRole('dialog').waitFor();
  await shot('f01-palette');
  await page.keyboard.type('re');
  await page.waitForTimeout(500);
  await shot('f02-palette-typed');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+k');
  await page.getByRole('dialog').waitFor();
  await page.keyboard.press('Control+a');
  await page.keyboard.type('demo');
  await page.waitForTimeout(500);
  await shot('f03-palette-thread-controls');
  await rest();
});

await act('settings', async () => {
  await clearToasts();
  const go = async (hash: string): Promise<void> => {
    await page.evaluate(`window.location.hash = ${JSON.stringify(hash)}`);
    await page.waitForTimeout(500);
  };
  await go('#/settings/general');
  await page.getByRole('dialog').waitFor({ timeout: 10_000 });
  const pages = await page
    .locator('.settings-nav [data-page], .settings-nav-item')
    .evaluateAll((items) => items.map((item) => item.getAttribute('data-page') ?? ''));
  log(`settings pages: ${pages.join(', ')}`);
  // The pages of this tour; Accounts, Models, Agents and Apps are looked at with the Agents section.
  const theirs = new Set(['accounts', 'models', 'agents', 'apps']);
  const ids = pages.filter((id) => id !== '' && !theirs.has(id));
  let n = 1;
  for (const id of ids) {
    await go(`#/settings/${id}`);
    await rest0();
    const label = String(n).padStart(2, '0');
    await shot(`s${label}-${id}`);
    // A page taller than the dialog: the rest of it, a screen at a time.
    const view = page.locator('.settings-page-scroll .ui-scroll-view').first();
    let part = 2;
    for (;;) {
      const more = await view
        .evaluate((element) => {
          const scroller = element;
          const before = scroller.scrollTop;
          scroller.scrollTop = before + scroller.clientHeight - 80;
          return scroller.scrollTop > before + 4;
        })
        .catch(() => false);
      if (!more || part > 5) break;
      await shot(`s${label}-${id}-${part}`);
      part += 1;
    }
    n += 1;
  }
  await go('#/settings/general');
  await page.locator('.settings-nav-search input').fill(LANGUAGE === 'es' ? 'color' : 'color');
  await shot('s20-search');
  await page.locator('.settings-nav-search input').fill('zzzz');
  await shot('s21-search-nothing');
  await page.locator('.settings-nav-search input').fill('');
  await go('#/settings/shortcuts');
  const recorder = page.locator('.settings-recorder').first();
  await recorder.click();
  await shot('s22-shortcut-recording');
  await page.keyboard.press('Control+K');
  await shot('s23-shortcut-conflict');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await rest();
});

async function rest0(): Promise<void> {
  await page.mouse.move(4, Math.round(HEIGHT / 2));
  await page.waitForTimeout(100);
}

// ── After a restart: a turn that was cut short, a thread that sleeps ─────────

if (ACTS.has('restart')) {
  await act('restart', async () => {
    await page.evaluate("window.location.hash = '#/'");
    await page.keyboard.press('Control+n');
    await page.locator('.th-greeting').waitFor();
    await send('Give me the slow answer');
    await page.getByText('Line 3 of a long answer').waitFor({ timeout: 30_000 });
    await quit(app);
    const again = await launchApp({ dataDir, settings, env: kit.env });
    app = again.app;
    page = again.page;
    watch(page);
    await size(WIDTH, HEIGHT);
    await page.locator('.code-title').waitFor({ timeout: 30_000 });
    await page.waitForTimeout(1500);
    await rest();
    await shot('r01-reopened-cut-turn');
    await row(/approve the status check/).click();
    await page
      .locator('.code-head-tools [data-ship]')
      .first()
      .waitFor({ timeout: 8000 })
      .catch(() => undefined);
    await page.waitForTimeout(1200);
    await rest();
    await shot('r02-reopened-thread');
    await send('Write a short answer');
    await page.waitForTimeout(400);
    await shot('r03-reopened-resuming');
  });
}

// ── At the plan's limit: the notice and its offers, the usage, the next thread ──
// Last on purpose: from here on the scripted tool is at its limit in every thread.

await act('limit', async () => {
  await page.evaluate("window.location.hash = '#/'");
  await page.keyboard.press('Control+n');
  await page.locator('.th-greeting').waitFor();
  await send('You have reached the limit now');
  const offers = page.locator('.code-main .th-notice-actions button');
  await offers.first().waitFor({ timeout: 30_000 });
  await ended(1);
  await rest();
  await shot('l01-limit-reached');
  const ring = page.locator('.usage-indicator:visible').first();
  if ((await ring.count()) > 0) {
    await ring.hover();
    await page
      .locator('.usage-popover')
      .first()
      .waitFor({ timeout: 4000 })
      .catch(() => log('the usage popover did not open'));
    await shot('l02-usage-popover');
    await rest();
  }
  await offers.first().click();
  await page
    .locator('.limits-continuing')
    .first()
    .waitFor({ timeout: 6000 })
    .catch(() => log('no line says when the thread continues'));
  await rest();
  await shot('l03-limit-continuing');
  // The next thread, started while the tool is at its limit.
  await page.keyboard.press('Control+n');
  await page.locator('.th-greeting').waitFor();
  await rest();
  await shot('l04-new-thread-at-limit');
  await send('Write a short answer');
  await page.waitForTimeout(2500);
  await rest();
  await shot('l05-sent-at-limit');
});

await quit(app);
removeDir(dataDir);
removeDir(kit.box);
log(OUT);
process.exit(failed ? 1 : 0);
