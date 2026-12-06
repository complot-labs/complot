/**
 * Drives the side panel of the Code section in the real built app, over a
 * throwaway project in `.tmp/`, and saves a screenshot of every tab in both
 * themes, narrow (the panel at its 340 px minimum) and wide.
 *
 *   node scripts/dock-shots.ts --out <folder> [--themes dark,light] [--sizes narrow,wide]
 *                              [--only strip,files,viewer,terminal,browser] [--no-build]
 *
 * Local pages only (served here on 127.0.0.1, and by the project's own
 * script); no installed coding tool starts; every shell it opens ends with
 * the app, through the terminal domain.
 */
import { mkdirSync, mkdtempSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Page } from '@playwright/test';
import { buildApp, launchApp, ROOT, removeDir } from './lib/app.ts';
import { serveTestSite, type TestSite } from './lib/browser-site.ts';
import { quitDockApp } from './lib/dock-app.ts';
import { makeDockProject } from './lib/dock-project.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    out: { type: 'string' },
    themes: { type: 'string', default: 'dark,light' },
    sizes: { type: 'string', default: 'narrow,wide' },
    only: { type: 'string', default: '' },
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
const only = values.only === '' ? null : new Set(values.only.split(','));

/**
 * Narrow: the person dragged the panel to its minimum, 340 px.
 * Wide: the default share (44 %) of a 1440 px window.
 */
const SIZES = {
  narrow: { width: 1100, height: 760, panel: 340 },
  wide: { width: 1440, height: 900, panel: 0 },
} as const;
type Size = keyof typeof SIZES;

async function resize(app: ElectronApplication, width: number, height: number): Promise<void> {
  await app.evaluate(
    ({ BrowserWindow }, size) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (!win) return;
      win.unmaximize();
      win.setMinimumSize(320, 400);
      win.setSize(size.width, size.height);
      win.center();
    },
    { width, height },
  );
}

interface Run {
  readonly app: ElectronApplication;
  readonly page: Page;
  readonly site: TestSite;
  readonly project: string;
  /** Saves the window. `still` swaps the web pages for their stills first (they are native views). */
  shot(state: string, options?: { readonly still?: boolean }): Promise<void>;
}

const tab = (page: Page, kind: string, nth = 0) =>
  page.locator(`.dock-tab[data-kind="${kind}"]`).nth(nth);
const body = (page: Page) => page.locator('#dock-body');
const settle = (page: Page, ms = 400): Promise<void> => page.waitForTimeout(ms);
const dialog = (page: Page) => page.getByRole('alertdialog').or(page.getByRole('dialog')).first();

/** Types into the shell in front and waits until the command ended (the tab's sign goes). */
async function inShell(page: Page, command: string): Promise<void> {
  await body(page).locator('.xterm').first().click();
  // The first prompt: the shell reports where it is once it is ready.
  await page.waitForTimeout(2500);
  await page.keyboard.type(command);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(500);
  await page
    .locator('.dock-tab[aria-selected="true"]:not([data-mark="busy"])')
    .waitFor({ timeout: 30_000 });
}

/** The real thread screen of the Code section, with the dock the dev page registered for this window. */
async function realThread(page: Page): Promise<void> {
  await page.evaluate("window.location.hash = '#/'");
  // The folder is a project already (the dev page added it): a thread in the project folder itself.
  await page.getByRole('button', { name: 'Workspace: New worktree' }).click();
  await page.getByRole('menuitemradio', { name: 'Project folder' }).click();
  await page.locator('.code-main [role="textbox"]').click();
  await page.keyboard.type('Describe the project');
  await page.keyboard.press('Enter');
  await page.getByText('That is all.').waitFor({ timeout: 60_000 });
  if (!(await page.locator('.shell-panel').isVisible())) {
    await page.locator('.code-head').getByRole('button', { name: 'Toggle side panel' }).click();
  }
  await tab(page, 'files').waitFor({ timeout: 30_000 });
}

const steps: Record<string, (run: Run) => Promise<void>> = {
  strip: async ({ page, shot }) => {
    await shot('strip');
    await page.getByRole('button', { name: 'Add a tab' }).click();
    await shot('strip-add-menu');
    await page.keyboard.press('Escape');
    await tab(page, 'files').click({ button: 'right' });
    await shot('strip-tab-menu');
    await page.keyboard.press('Escape');
  },

  files: async ({ page, shot }) => {
    await tab(page, 'files').click();
    const tree = body(page).getByRole('tree');
    await tree.waitFor();
    await tree.getByRole('treeitem', { name: /^src/ }).first().click();
    await tree
      .getByRole('treeitem', { name: /^app\.ts/ })
      .first()
      .waitFor();
    await settle(page, 900);
    await shot('files');
    await tree
      .getByRole('treeitem', { name: /^app\.ts/ })
      .first()
      .click({ button: 'right' });
    await shot('files-menu');
    await page.keyboard.press('Escape');
    // A press on a file opens it, so the rest goes through the row's menu, as a person would.
    const row = (name: RegExp) => tree.getByRole('treeitem', { name }).first();
    await row(/^README[.]md/).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Rename' }).click();
    await settle(page, 700);
    await shot('files-rename');
    await page.keyboard.press('Escape');
    await row(/^docs/).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'New file' }).click();
    await settle(page, 700);
    await page.keyboard.type('notes?.md');
    await settle(page, 300);
    await shot('files-new-file');
    // A name Windows refuses: what the field says when it is entered.
    await page.keyboard.press('Enter');
    await settle(page, 500);
    await shot('files-name-refused');
    await page.keyboard.press('Escape');
    await row(/^debug[.]log/).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Move to recycle bin' }).click();
    await dialog(page).waitFor();
    await shot('files-trash-confirm');
    await page.keyboard.press('Escape');
    await settle(page);
    // The keyboard: type-ahead jumps to a name, the arrows walk.
    await tree.focus();
    await page.keyboard.type('pa');
    await settle(page, 300);
    await shot('files-typeahead');
  },

  viewer: async ({ page, shot }) => {
    const open = async (request: string): Promise<void> => {
      await page.getByLabel('File request').fill(request);
      await page.getByRole('button', { name: 'Open file', exact: true }).click();
      await tab(page, 'file').first().waitFor();
    };
    await open('src/app.ts:9');
    await body(page).getByText('Says hello').first().waitFor();
    await settle(page, 900);
    await shot('viewer');
    await page.keyboard.press('Control+F');
    await page.keyboard.type('name');
    await settle(page, 600);
    await shot('viewer-find');
    await page.keyboard.press('Escape');
    // Lines 9 to 12, by their numbers.
    const numbers = body(page).locator('.dv-num');
    await numbers.filter({ hasText: /^9$/ }).first().click();
    await numbers
      .filter({ hasText: /^12$/ })
      .first()
      .click({ modifiers: ['Shift'] });
    await settle(page);
    await shot('viewer-selection');
    await page.getByRole('button', { name: 'Add to message' }).click();
    // Adding ends the selection: the note is about another one.
    await numbers.filter({ hasText: /^14$/ }).first().click();
    await numbers
      .filter({ hasText: /^16$/ })
      .first()
      .click({ modifiers: ['Shift'] });
    await page.getByRole('button', { name: 'Add a note' }).click();
    await settle(page);
    await shot('viewer-note');
    await page.keyboard.type('Why the mark here?');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');
    await open('data/large.ts:25000');
    await body(page).getByText('value25000', { exact: false }).first().waitFor();
    await settle(page, 900);
    await shot('viewer-large');
    await open('README.md');
    await body(page).getByText('Dock demo').first().waitFor();
    // A glyph when there is room, a row of the More menu when there is not.
    const preview = body(page).getByRole('button', { name: 'Preview', exact: true });
    if (await preview.isVisible()) await preview.click();
    else {
      await body(page).getByRole('button', { name: 'More' }).click();
      await page.getByRole('menu').getByText('Preview', { exact: true }).click();
    }
    await settle(page, 600);
    await shot('viewer-markdown');
    await open('assets/logo.png');
    await body(page).locator('img').first().waitFor();
    await settle(page);
    await shot('viewer-image');
    // A file that is not there: the one line that says so and the one thing to do.
    await open('src/gone.ts');
    await body(page).locator('.dv-trouble').first().waitFor({ timeout: 8000 });
    await settle(page);
    await shot('viewer-missing');
    await open('src/util/math.ts');
    await body(page).getByText('export function add').first().waitFor();
    await body(page).locator('.dv-scroll').click();
    await page.keyboard.press('Control+E');
    await settle(page, 500);
    await page.keyboard.type('// edited here\n');
    await settle(page);
    await shot('viewer-edit-dirty');
    // The middle button closes a tab; an edited file asks first.
    await page.locator('.dock-tab[data-kind="file"]').last().click({ button: 'middle' });
    await dialog(page).waitFor();
    await shot('viewer-discard-confirm');
    await page.keyboard.press('Escape');
  },

  terminal: async ({ page, shot }) => {
    await tab(page, 'terminal').click();
    await body(page).locator('.xterm').first().waitFor({ timeout: 30_000 });
    await inShell(page, 'git status --short');
    await settle(page, 600);
    await shot('terminal');

    await page.getByRole('button', { name: 'Find in terminal' }).click();
    await page.keyboard.type('app');
    await settle(page, 500);
    await shot('terminal-find');
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: 'Split', exact: true }).click();
    await shot('terminal-split-menu');
    await page.getByRole('menuitem', { name: 'Split down' }).click();
    await body(page).locator('.xterm').nth(1).waitFor({ timeout: 30_000 });
    await settle(page, 2500);
    await shot('terminal-split');
    await page.getByRole('button', { name: 'Close pane' }).click();
    await settle(page);

    await page.getByRole('button', { name: 'Run a script' }).click();
    await shot('terminal-run-menu');
    await page.getByRole('menuitem', { name: 'dev' }).click();
    // Words when there is room, a glyph when there is not: the same name either way.
    await body(page)
      .getByRole('button', { name: 'Open in the browser' })
      .locator('visible=true')
      .first()
      .waitFor({ timeout: 30_000 });
    await settle(page, 500);
    await shot('terminal-script-address');
    await page.getByRole('button', { name: 'Run a script' }).click();
    await settle(page);
    await shot('terminal-run-menu-running');
    await page.getByRole('menuitem', { name: 'lint' }).click();
    await page
      .locator('.dock-tab[aria-selected="true"][data-mark="bad"]')
      .waitFor({ timeout: 30_000 });
    await settle(page, 500);
    await shot('terminal-script-failed');
    // The shell itself ends: the tab says with what, and offers to start again.
    await body(page).locator('.xterm').first().click();
    await page.keyboard.type('exit 3');
    await page.keyboard.press('Enter');
    await body(page).getByText('Exited with code 3').first().waitFor({ timeout: 30_000 });
    await settle(page, 500);
    await shot('terminal-exited');

    // Closing the tab whose script still runs asks first, and names it.
    await tab(page, 'terminal', 1).click();
    await tab(page, 'terminal', 1).locator('.dock-tab-close').click({ force: true });
    await dialog(page).waitFor();
    await shot('terminal-close-confirm');
    await page.keyboard.press('Escape');
  },

  browser: async ({ page, site, shot }) => {
    await tab(page, 'browser').click();
    const address = body(page).getByLabel('Address');
    await address.waitFor();
    await settle(page);
    await shot('browser-new');

    const go = async (url: string, title: string): Promise<void> => {
      await address.click();
      await address.fill(url);
      await page.keyboard.press('Enter');
      await page.waitForFunction(
        (wanted) =>
          [...document.querySelectorAll('.dock-tab[data-kind="browser"]')].some((element) =>
            (element.textContent ?? '').includes(wanted),
          ),
        title,
        { timeout: 30_000 },
      );
      await settle(page, 700);
    };
    await go(`${site.origin}/table.html`, 'Table');
    await go(`${site.origin}/long.html`, 'Long');
    await go(`${site.origin}/forms.html`, 'Forms');
    await shot('browser-page', { still: true });

    await address.click();
    await address.fill('tab');
    await page.getByRole('listbox').waitFor();
    await settle(page, 900);
    await shot('browser-suggestions');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');

    const more = body(page).getByRole('button', { name: 'More' });
    await more.click();
    await settle(page, 900);
    await shot('browser-menu');
    await page.getByRole('menuitem', { name: 'Find in page' }).click();
    await page.keyboard.type('Plan');
    await settle(page, 900);
    await shot('browser-find', { still: true });
    await page.keyboard.press('Escape');

    const narrow = !(await body(page).getByRole('button', { name: 'Device width' }).isVisible());
    if (narrow) {
      await more.click();
      await page.getByRole('menuitem', { name: 'Device width' }).click();
      await settle(page, 500);
      await shot('browser-device-menu');
    } else {
      await body(page).getByRole('button', { name: 'Device width' }).click();
      await settle(page, 700);
      await shot('browser-device-menu');
    }
    await page
      .getByRole('menuitemradio', { name: 'Phone' })
      .or(page.getByRole('menuitem', { name: 'Phone' }))
      .first()
      .click();
    await page.keyboard.press('Escape');
    await settle(page, 900);
    await shot('browser-phone', { still: true });

    if (narrow) {
      await more.click();
      await page.getByRole('menuitem', { name: 'Add screenshot to message' }).click();
    } else {
      await body(page).getByRole('button', { name: 'Add screenshot to message' }).click();
    }
    const layer = body(page).getByLabel('Choose what to capture');
    await layer.waitFor();
    await settle(page, 900);
    const box = await layer.boundingBox();
    if (box === null) throw new Error('the capture layer has no box');
    // Below the hint, which is not part of the surface to drag on.
    await page.mouse.move(box.x + 24, box.y + 84);
    await page.mouse.down();
    await page.mouse.move(box.x + Math.min(260, box.width - 24), box.y + 230, { steps: 6 });
    await shot('browser-capture');
    await page.mouse.up();
    await page.getByTestId('received').getByText('image', { exact: false }).first().waitFor();
    await settle(page, 600);
    await shot('browser-captured');

    // A page that cannot load is a designed state.
    await settle(page, 4500);
    await address.click();
    await address.fill('http://127.0.0.1:9/');
    await page.keyboard.press('Enter');
    await settle(page, 2500);
    await shot('browser-error');
  },

  // The same panel inside the real thread screen: the thread's own folder, and its composer.
  real: async ({ page, shot }) => {
    await realThread(page);
    const tree = body(page).getByRole('tree');
    await tab(page, 'files').click();
    await tree.waitFor();
    await settle(page, 900);
    // With the sidebar open a narrow window has no room beside the thread: the panel lies over it.
    await shot('real-with-sidebar');
    await page.getByRole('button', { name: 'Toggle sidebar' }).first().click();
    await settle(page, 900);
    await shot('real-files');
    await tree.getByRole('treeitem', { name: /^src/ }).first().click();
    await tree
      .getByRole('treeitem', { name: /^app[.]ts/ })
      .first()
      .dblclick();
    await body(page).getByText('export function greet').first().waitFor();
    const numbers = body(page).locator('.dv-num');
    await numbers.filter({ hasText: /^9$/ }).first().click();
    await numbers
      .filter({ hasText: /^12$/ })
      .first()
      .click({ modifiers: ['Shift'] });
    await page.getByRole('button', { name: 'Add to message' }).click();
    await settle(page, 700);
    await shot('real-selection-in-composer');
    await tab(page, 'terminal').click();
    await body(page).locator('.xterm').first().waitFor({ timeout: 30_000 });
    await settle(page, 3000);
    await shot('real-terminal');
    // Back where the run ends its shells before it quits.
    await page.evaluate("window.location.hash = '#/dev/dock'");
    await page.getByRole('button', { name: 'End shells' }).waitFor();
  },
};

const site = await serveTestSite();
try {
  for (const theme of values.themes.split(',')) {
    for (const size of values.sizes.split(',') as Size[]) {
      const box = SIZES[size];
      const work = mkdtempSync(join(ROOT, '.tmp', 'dock-shots-'));
      const project = makeDockProject(join(work, 'project'), join(work, 'home'));
      const { app, page } = await launchApp({
        dataDir: join(work, 'data'),
        settings: {
          'appearance.theme': theme,
          'workspace.panelOpen': true,
          'workspace.panelWidth': box.panel,
        },
        env: { GIT_CONFIG_GLOBAL: join(work, 'home', 'gitconfig') },
      });
      const problems: string[] = [];
      page.on('pageerror', (error) => problems.push(String(error)));
      page.on('console', (message) => {
        // The terminal's own engine asks for inline styles the page refuses by policy; it works without them.
        if (message.type() === 'error' && !message.text().includes('Content Security Policy')) {
          problems.push(message.text());
        }
      });
      const name = (state: string): string => `${state}-${theme}-${size}`;
      const shot: Run['shot'] = async (state, options = {}) => {
        const still = page.getByLabel('Still');
        if (options.still === true) {
          await still.check();
          await page.waitForTimeout(1000);
        }
        await page.waitForTimeout(300);
        await page.screenshot({ path: join(out, `${name(state)}.png`) });
        if (options.still === true) await still.uncheck();
        process.stdout.write(`${name(state)}\n`);
      };
      try {
        await resize(app, box.width, box.height);
        await page.evaluate("window.location.hash = '#/dev/dock'");
        await page.getByLabel('Folder').fill(project);
        await page.getByRole('button', { name: 'Use', exact: true }).click();
        await tab(page, 'files').waitFor();
        for (const [id, step] of Object.entries(steps)) {
          if (only !== null && !only.has(id)) continue;
          try {
            await step({ app, page, site, project, shot });
          } catch (error) {
            // One step that fails does not hide the others: the picture of where it stopped says why.
            await page.screenshot({ path: join(out, `${name(`${id}-FAILED`)}.png`) });
            process.stderr.write(`${name(id)} failed: ${String(error).split('\n')[0]}\n`);
            process.exitCode = 1;
            await page.keyboard.press('Escape');
            await page.keyboard.press('Escape');
          }
        }
      } finally {
        if (problems.length > 0) {
          process.stderr.write(`page problems (${name('run')}):\n${problems.join('\n')}\n`);
        }
        await quitDockApp(app, page, join(work, 'data'));
        removeDir(work);
      }
    }
  }
} finally {
  await site.close();
}
process.stdout.write(`${out}\n`);
