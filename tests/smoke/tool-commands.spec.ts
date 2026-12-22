import { mkdirSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { type ElectronApplication, expect, type Locator, type Page, test } from '@playwright/test';
import { launchApp, ROOT, removeDir } from '../../scripts/lib/app.ts';

/** A new thread's question: it names the chosen project, or asks where to start without one. */
const NEW_THREAD = /^(What are we building in .+|Where do we start)\?$/;

/**
 * The tool's own commands in the slash menu of a Code thread, with the scripted
 * tool, which reports three when a session starts (one without a description).
 * Before the tool ever reported, the menu holds the app's commands alone; after,
 * the tool's come first, as it wrote them, its description on hover; a new
 * thread offers the tool's last list, after a restart too. A fork is named
 * after its source until its own first message names it.
 */

const main = (page: Page): Locator => page.locator('.code-main');
const editor = (page: Page): Locator => page.locator('.code-main [role="textbox"]');
const rows = (page: Page): Locator => page.locator('.composer-trigger').getByRole('option');
const threads = (page: Page): Locator => page.locator('[data-thread]');

async function send(page: Page, text: string): Promise<void> {
  await editor(page).click();
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
}

/** Types a slash in the empty composer and reads the menu's rows. */
async function slashRows(page: Page): Promise<string[]> {
  await editor(page).click();
  await page.keyboard.type('/');
  await expect(page.locator('.composer-trigger')).toBeVisible();
  return (await rows(page).allInnerTexts()).map((text) => text.trim());
}

/** Notes, frame by frame, where the menu's first row stands, from before the menu is there. */
async function watchFirstRow(page: Page): Promise<void> {
  await page.evaluate(() => {
    const seen: number[] = [];
    (window as unknown as { firstRowTops: number[] }).firstRowTops = seen;
    const until = performance.now() + 10_000;
    const look = (): void => {
      const row = document.querySelector('.composer-trigger [role="option"]');
      if (row !== null) {
        const top = Math.round(row.getBoundingClientRect().top);
        if (seen.at(-1) !== top) seen.push(top);
      }
      if (performance.now() < until) requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
}

const firstRowTops = (page: Page): Promise<number[]> =>
  page.evaluate(() => (window as unknown as { firstRowTops: number[] }).firstRowTops);

async function closeMenu(page: Page): Promise<void> {
  await page.keyboard.press('Escape');
  // Escape with no menu open leaves the composer: come back to it before emptying it.
  await editor(page).click();
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Backspace');
  await expect(editor(page)).toHaveText('');
}

async function newThread(page: Page): Promise<void> {
  await page.keyboard.press('Control+k');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await palette.getByRole('combobox').fill('no project');
  await palette.getByRole('option', { name: 'New thread, no project' }).click();
  await expect(page.getByRole('heading', { name: NEW_THREAD })).toBeVisible();
}

test('the slash menu offers the tool’s own commands once it reported them, and a fork has a name of its own', async () => {
  mkdirSync(join(ROOT, '.tmp'), { recursive: true });
  const dataDir = mkdtempSync(join(ROOT, '.tmp', 'smoke-commands-'));
  let app: ElectronApplication | undefined;
  try {
    let page: Page;
    ({ app, page } = await launchApp({ dataDir }));
    await expect(page.getByRole('heading', { name: NEW_THREAD })).toBeVisible();

    // The tool never reported a list: none of its commands, only the app's.
    const before = await slashRows(page);
    expect(before.length).toBeGreaterThan(0);
    expect(before.some((row) => row.startsWith('/'))).toBe(false);
    // A new thread that has not started is one already: no New thread in it.
    expect(before).not.toContain('New thread');
    await closeMenu(page);

    await send(page, 'Just say hello');
    await expect(main(page).getByText('That is all.')).toBeVisible({ timeout: 30_000 });

    // Its session reported three: they come first, named as the tool named them.
    await expect
      .poll(async () => (await slashRows(page).finally(() => closeMenu(page))).slice(0, 3))
      .toEqual(['/review', '/explain', '/tidy']);
    await watchFirstRow(page);
    const after = await slashRows(page);
    expect(after.slice(3).some((row) => row.startsWith('/'))).toBe(false);
    expect(after.length).toBeGreaterThan(3);
    // One hairline parts the tool's commands from the app's.
    await expect(page.locator('.composer-trigger .ui-menu-sep')).toHaveCount(1);
    // The description is the tool's, on hover; a command without one has no tooltip.
    await rows(page).nth(0).hover();
    await expect(page.locator('.ui-tip')).toHaveText('Review the changes in this folder');
    // The menu opened where it stays: a row that moves takes itself from under the pointer.
    expect(await firstRowTops(page)).toHaveLength(1);
    await rows(page).nth(2).hover();
    await expect(page.locator('.ui-tip')).toHaveCount(0);
    // Typing filters; accepting writes the command into the message.
    await page.keyboard.type('ex');
    await expect(rows(page).first()).toHaveText('/explain');
    await page.keyboard.press('Enter');
    await expect(editor(page)).toHaveText(/^\/explain\s$/);
    await closeMenu(page);

    // A fork is named after its source; its own first message names it next.
    const source = (
      (await threads(page).first().locator('.ui-row-title').textContent()) ?? ''
    ).trim();
    expect(source).not.toBe('');
    await page.keyboard.press('Control+k');
    const palette = page.getByRole('dialog', { name: 'Command palette' });
    await palette.getByRole('combobox').fill('fork');
    await palette.getByRole('option', { name: 'Fork this thread' }).click();
    await expect(threads(page)).toHaveCount(2);
    await expect(threads(page).filter({ hasText: `Fork of “${source}”` })).toHaveCount(1);
    await send(page, 'Carry on in the fork');
    await expect(threads(page).filter({ hasText: 'Carry on in the fork' })).toHaveCount(1, {
      timeout: 30_000,
    });
    // The fork holds its source's answer and its own.
    await expect(main(page).getByText('That is all.')).toHaveCount(2, { timeout: 30_000 });

    // A new thread offers the tool's last list before its session starts, after a restart too.
    await app.close();
    ({ app, page } = await launchApp({ dataDir }));
    await newThread(page);
    // Read from the host as the thread opens: a menu that is open already takes them as they come.
    await slashRows(page);
    await expect
      .poll(async () => (await rows(page).allInnerTexts()).map((text) => text.trim()).slice(0, 3))
      .toEqual(['/review', '/explain', '/tidy']);
    await closeMenu(page);
  } finally {
    await app?.close();
    removeDir(dataDir);
  }
});
