import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type ElectronApplication, expect, type Page, test } from '@playwright/test';
import { launchApp, ROOT, removeDir } from '../../scripts/lib/app.ts';
import { quitDockApp } from '../../scripts/lib/dock-app.ts';
import { makeDockProject } from '../../scripts/lib/dock-project.ts';

/**
 * The side panel of the Code section in the built app (`#/dev/dock`), over a
 * throwaway project: its tabs and what each thread remembers of them, the
 * tree, a 50,000-line file, an edited file, and a shell that outlives the
 * panel. No installed coding tool runs and nothing leaves this computer.
 */

const tab = (page: Page, kind: string) => page.locator(`.dock-tab[data-kind="${kind}"]`);
/** The tabs of the panel's own kinds. Other features add theirs: a thread's changes, its pull request. */
const own = (page: Page) =>
  page.locator(
    '.dock-tab:is([data-kind="files"], [data-kind="file"], [data-kind="terminal"], [data-kind="browser"])',
  );
const front = (page: Page) => page.locator('.dock-tab[aria-selected="true"]');
const body = (page: Page) => page.locator('#dock-body');
const dialog = (page: Page) => page.getByRole('alertdialog').or(page.getByRole('dialog')).first();

/**
 * The app's processes let go of their folder a moment after the app is gone;
 * a folder that stays is said, not thrown, so it never hides why a test failed.
 */
async function removeWhenFree(dir: string): Promise<void> {
  for (let attempt = 0; attempt < 30; attempt++) {
    try {
      removeDir(dir);
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  process.stderr.write(`could not remove ${dir}\n`);
}

async function openDevPage(page: Page, project: string): Promise<void> {
  await page.evaluate(() => {
    window.location.hash = '#/dev/dock';
  });
  await page.getByLabel('Folder').fill(project);
  await page.getByRole('button', { name: 'Use', exact: true }).click();
  // The panel's code arrives when the panel is first shown; on a busy machine that takes a while.
  await expect(tab(page, 'files')).toHaveCount(1, { timeout: 20_000 });
}

async function request(page: Page, file: string): Promise<void> {
  await page.getByLabel('File request').fill(file);
  await page.getByRole('button', { name: 'Open file', exact: true }).click();
}

test('the side panel keeps its tabs per thread and shows files, a large file, edits and a shell', async () => {
  test.setTimeout(240_000);
  mkdirSync(join(ROOT, '.tmp'), { recursive: true });
  const work = mkdtempSync(join(ROOT, '.tmp', 'dock-smoke-'));
  const project = makeDockProject(join(work, 'project'), join(work, 'home'));
  const launch = () =>
    launchApp({
      dataDir: join(work, 'data'),
      settings: { 'workspace.panelOpen': true },
      env: { GIT_CONFIG_GLOBAL: join(work, 'home', 'gitconfig') },
    });
  let app: ElectronApplication | undefined;
  let page: Page | undefined;
  try {
    ({ app, page } = await launch());
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(String(error)));
    await openDevPage(page, project);

    await test.step('a thread starts with its three tabs and nothing running', async () => {
      const p = page as Page;
      await expect(own(p)).toHaveCount(3);
      // Another feature's tab can come before these and be the one in front: the files are asked for.
      await tab(p, 'files').click();
      await expect(front(p)).toHaveAttribute('data-kind', 'files');
      await expect(body(p).getByRole('tree')).toBeVisible();
      await expect(body(p).getByRole('treeitem', { name: /^src/ }).first()).toBeVisible();
      // Stepping with the keyboard only looks: the terminal waits to be asked for.
      await body(p).getByRole('tree').focus();
      await p.keyboard.press('Control+PageDown');
      await expect(front(p)).toHaveAttribute('data-kind', 'terminal');
      await expect(body(p).getByRole('button', { name: 'Start terminal' })).toBeVisible();
      await expect(body(p).locator('.xterm')).toHaveCount(0);
      await p.keyboard.press('Control+PageDown');
      await expect(front(p)).toHaveAttribute('data-kind', 'browser');
      await p.keyboard.press('Control+PageUp');
      await p.keyboard.press('Control+PageUp');
      await expect(front(p)).toHaveAttribute('data-kind', 'files');
    });

    await test.step('a tab is dragged to a new place and the order stays', async () => {
      const p = page as Page;
      const from = await tab(p, 'files').boundingBox();
      const to = await tab(p, 'browser').boundingBox();
      if (from === null || to === null) throw new Error('the tabs have no box');
      const y = from.y + from.height / 2;
      await p.mouse.move(from.x + from.width / 2, y);
      await p.mouse.down();
      await p.mouse.move(to.x + to.width - 2, y, { steps: 10 });
      await p.mouse.up();
      await expect(own(p).last()).toHaveAttribute('data-kind', 'files');
      await expect(own(p).first()).toHaveAttribute('data-kind', 'terminal');
      // The press that ended the drag did not start anything, and the tab in front is the same.
      await expect(front(p)).toHaveAttribute('data-kind', 'files');
      await expect(body(p).getByRole('tree')).toBeVisible();
    });

    await test.step('the tree opens folders and marks what git reports', async () => {
      const p = page as Page;
      const tree = body(p).getByRole('tree');
      await tree.getByRole('treeitem', { name: /^src/ }).first().click();
      await expect(tree.getByRole('treeitem', { name: /^app[.]ts/ }).first()).toBeVisible();
      await expect(tree.getByRole('treeitem', { name: /^new-file[.]ts/ }).first()).toBeVisible();
      // The repository's own folder is not part of the project to look at.
      await expect(tree.getByRole('treeitem', { name: /^[.]git$/ })).toHaveCount(0);
    });

    await test.step('a 50,000-line file opens at a line and draws only what is seen', async () => {
      const p = page as Page;
      await request(p, 'data/large.ts:25000');
      await expect(front(p)).toHaveAttribute('data-kind', 'file');
      await expect(body(p).getByText('value25000', { exact: false }).first()).toBeVisible();
      const drawn = await body(p).locator('.dv-line').count();
      expect(drawn).toBeGreaterThan(10);
      expect(drawn).toBeLessThan(1500);
    });

    await test.step('each thread has its own tabs and its own open panel', async () => {
      const p = page as Page;
      await p.getByText('Thread B', { exact: true }).click();
      await expect(own(p)).toHaveCount(3);
      await expect(tab(p, 'file')).toHaveCount(0);
      // Closed with the pointer here: the panel slides away and stays away for this thread only.
      await p.locator('.shell-panel').getByRole('button', { name: 'Close' }).last().click();
      await expect(body(p)).toHaveCount(0);
      await p.getByText('Thread A', { exact: true }).click();
      await expect(tab(p, 'file')).toHaveCount(1);
      await expect(front(p)).toHaveAttribute('data-kind', 'file');
      await expect(body(p).getByText('value25000', { exact: false }).first()).toBeVisible();
      await p.getByText('Thread B', { exact: true }).click();
      await expect(body(p)).toHaveCount(0);
      await p.getByText('Thread A', { exact: true }).click();
      await expect(body(p)).toHaveCount(1);
    });

    await test.step('an edited file shows it, asks before it is closed, and saves', async () => {
      const p = page as Page;
      await request(p, 'src/util/math.ts');
      await expect(body(p).getByText('export function add').first()).toBeVisible();
      await body(p).locator('.dv-scroll').click();
      await p.keyboard.press('Control+E');
      await expect(body(p).locator('textarea')).toBeFocused();
      await p.keyboard.type('// smoke ');
      await expect(front(p)).toHaveAttribute('data-mark', 'dirty');
      // The middle button closes a tab; unsaved edits ask first and say what is lost.
      await front(p).click({ button: 'middle' });
      await expect(dialog(p)).toContainText('math.ts');
      await expect(dialog(p)).toContainText('not saved');
      await p.keyboard.press('Escape');
      await expect(dialog(p)).toHaveCount(0);
      await expect(front(p)).toHaveAttribute('data-mark', 'dirty');
      await body(p).locator('textarea').focus();
      await p.keyboard.press('Control+S');
      await expect(front(p)).not.toHaveAttribute('data-mark', 'dirty');
      const file = join(project, 'src', 'util', 'math.ts');
      expect(readFileSync(file, 'utf8')).toContain('// smoke ');
      // Changed on disk while nothing is unsaved here: the tab shows the new text by itself.
      await p.keyboard.press('Control+E');
      writeFileSync(file, 'export const changedOutside = true;');
      await expect(body(p).getByText('changedOutside').first()).toBeVisible({ timeout: 15_000 });
    });

    await test.step('a shell keeps running while the panel is closed and asks before it is closed', async () => {
      const p = page as Page;
      await p.getByRole('button', { name: 'Open terminal' }).click();
      await expect(front(p)).toHaveAttribute('data-kind', 'terminal');
      await expect(body(p).locator('.xterm').first()).toBeVisible({ timeout: 30_000 });
      await body(p).locator('.xterm').first().click();
      // The first prompt: the shell says where it is once it is ready.
      await p.waitForTimeout(2500);
      await p.keyboard.type('Start-Sleep -Seconds 120');
      await p.keyboard.press('Enter');
      await expect(front(p)).toHaveAttribute('data-mark', 'busy', { timeout: 30_000 });
      // Its find counts what it matched, in the words of the file viewer's.
      await p.getByRole('button', { name: 'Find in terminal' }).click();
      await p.keyboard.type('Sleep');
      await expect(p.locator('.dock-find-count')).toHaveText(/^1 of \d+$/);
      await p.keyboard.press('Control+a');
      await p.keyboard.type('nowhere-to-be-found');
      await expect(p.locator('.dock-find-count')).toHaveText('No matches');
      await p.keyboard.press('Escape');
      await expect(p.locator('.dock-find')).toHaveCount(0);
      await p.locator('.shell-panel').getByRole('button', { name: 'Close' }).last().click();
      await expect(body(p)).toHaveCount(0);
      await p.getByRole('button', { name: 'Open terminal' }).click();
      await expect(front(p)).toHaveAttribute('data-kind', 'terminal');
      await expect(front(p)).toHaveAttribute('data-mark', 'busy');
      await front(p).click({ button: 'middle' });
      // Named when the shell told which command runs; either way it says what stops.
      await expect(dialog(p)).toContainText(/still running.*will be stopped/);
      await p.keyboard.press('Escape');
      await expect(tab(p, 'terminal')).toHaveCount(1);
    });

    expect(errors).toEqual([]);
    await quitDockApp(app, page, join(work, 'data'));
    app = undefined;

    await test.step('after a restart the thread has the tabs it had, and nothing started', async () => {
      ({ app, page } = await launch());
      const p = page;
      await openDevPage(p, project);
      await expect(tab(p, 'file')).toHaveCount(2);
      await expect(tab(p, 'terminal')).toHaveCount(1);
      await expect(front(p)).toHaveAttribute('data-kind', 'terminal');
      // The shell ended with the app: the tab says so and waits to be asked.
      await expect(body(p).getByRole('button', { name: 'Start terminal' })).toBeVisible();
      await expect(body(p).locator('.xterm')).toHaveCount(0);
    });
  } finally {
    if (app !== undefined && page !== undefined) await quitDockApp(app, page, join(work, 'data'));
    await removeWhenFree(work);
  }
});

test('the panel in the real thread screen: the thread folder, a selection in its composer, a command typed for the person', async () => {
  test.setTimeout(240_000);
  mkdirSync(join(ROOT, '.tmp'), { recursive: true });
  const work = mkdtempSync(join(ROOT, '.tmp', 'dock-smoke-'));
  const project = makeDockProject(join(work, 'project'), join(work, 'home'));
  let app: ElectronApplication | undefined;
  let page: Page | undefined;
  try {
    ({ app, page } = await launchApp({
      dataDir: join(work, 'data'),
      settings: { 'workspace.panelOpen': true, 'dock.followAgent': true },
      env: { GIT_CONFIG_GLOBAL: join(work, 'home', 'gitconfig') },
    }));
    const p = page;
    // The file the scripted tool says it edits.
    writeFileSync(
      join(project, 'src', 'greet.ts'),
      ['export function greet(name: string): string {', '  return name;', '}', ''].join(
        String.fromCharCode(10),
      ),
    );
    // The dev page registers the dock for this window and adds the folder as a project.
    await openDevPage(p, project);

    // A command asked for through the panel is typed at the prompt and left for the person to run.
    const made = join(project, 'typed-by-request.txt');
    await p.getByLabel('Command request').fill('New-Item typed-by-request.txt');
    await p.getByRole('button', { name: 'Open terminal' }).click();
    await expect(front(p)).toHaveAttribute('data-kind', 'terminal');
    await expect(body(p).locator('.xterm').first()).toBeVisible({ timeout: 30_000 });
    // It is there once the shell is, however long that one takes, and nothing runs it by itself.
    await p.getByRole('button', { name: 'Find in terminal' }).click();
    const find = p.locator('.dock-find input');
    await expect(async () => {
      await find.fill('');
      await find.fill('typed-by-request.txt');
      await expect(p.locator('.dock-find-count')).toHaveText(/^1 of \d+$/, { timeout: 1000 });
    }).toPass({ timeout: 60_000 });
    await find.press('Escape');
    await p.waitForTimeout(1000);
    expect(existsSync(made)).toBe(false);
    await body(p).locator('.xterm').first().click();
    await p.keyboard.press('Enter');
    await expect.poll(() => existsSync(made), { timeout: 30_000 }).toBe(true);

    // The real thread screen: a thread in the project folder, started with the scripted tool.
    await p.evaluate(() => {
      window.location.hash = '#/';
    });
    await p.getByRole('button', { name: 'Workspace: New worktree' }).click();
    await p.getByRole('menuitemradio', { name: 'Project folder' }).click();
    await p.locator('.code-main [role="textbox"]').click();
    await p.keyboard.type('Describe the project');
    await p.keyboard.press('Enter');
    await expect(p.getByText('That is all.')).toBeVisible({ timeout: 60_000 });
    if (!(await p.locator('.shell-panel').isVisible())) {
      await p.locator('.code-head').getByRole('button', { name: 'Toggle side panel' }).click();
    }
    // A new thread: its own three tabs, the tree of its folder.
    await expect(own(p)).toHaveCount(3, { timeout: 20_000 });
    await tab(p, 'files').click();
    const tree = body(p).getByRole('tree');
    await tree.getByRole('treeitem', { name: /^src/ }).first().click();
    await tree
      .getByRole('treeitem', { name: /^app[.]ts/ })
      .first()
      .dblclick();
    await expect(body(p).getByText('export function greet').first()).toBeVisible();
    const numbers = body(p).locator('.dv-num');
    await numbers.filter({ hasText: /^9$/ }).first().click();
    await numbers
      .filter({ hasText: /^12$/ })
      .first()
      .click({ modifiers: ['Shift'] });
    await p.getByRole('button', { name: 'Add to message' }).click();
    await expect(p.locator('.code-main').getByText('app.ts:9–12')).toBeVisible();

    // A second real thread has its own tabs; the first one gets its file tab back.
    await p.keyboard.press('Control+n');
    await expect(p.locator('.shell-panel')).toHaveCount(0);
    // The project remembers the choice made for the first thread.
    await expect(p.getByRole('button', { name: 'Workspace: Project folder' })).toBeVisible();
    await p.locator('.code-main [role="textbox"]').click();
    await p.keyboard.type('List the routes');
    await p.keyboard.press('Enter');
    await expect(p.getByText('That is all.')).toBeVisible({ timeout: 60_000 });
    await expect(own(p)).toHaveCount(3, { timeout: 20_000 });
    await expect(p.locator('.dock-tab[data-kind="file"]')).toHaveCount(0);

    // "Follow the agent" is on: the file the tool edits comes to the front, the typing place keeps the focus.
    await p.locator('.code-main [role="textbox"]').click();
    await p.keyboard.type('Use the tools');
    await p.keyboard.press('Enter');
    await expect(p.locator('.dock-tab[data-kind="file"]')).toContainText('greet.ts', {
      timeout: 60_000,
    });
    await expect(front(p)).toHaveAttribute('data-kind', 'file');
    await expect(body(p).getByText('export function greet').first()).toBeVisible();
    expect(await p.evaluate(() => document.activeElement?.closest('.shell-panel') === null)).toBe(
      true,
    );
    await p.locator('[data-project] [data-thread]', { hasText: /Describe the project/ }).click();
    await expect(p.locator('.code-title')).toHaveText(/Describe the project/);
    await expect(p.locator('.dock-tab[data-kind="file"]')).toHaveCount(1, { timeout: 20_000 });
    await expect(p.locator('.dock-tab[data-kind="file"]')).toContainText('app.ts');
    await expect(front(p)).toHaveAttribute('data-kind', 'file');

    await p.evaluate(() => {
      window.location.hash = '#/dev/dock';
    });
    await p.getByRole('button', { name: 'End shells' }).waitFor();
  } finally {
    if (app !== undefined && page !== undefined) {
      await quitDockApp(app, page, join(work, 'data'));
    }
    await removeWhenFree(work);
  }
});
