import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type ElectronApplication, expect, type Locator, type Page, test } from '@playwright/test';
import { launchApp, removeDir, tempDataDir } from '../../scripts/lib/app.ts';

/**
 * The Terminals view of Code in the built app, with plain shells: one opened from the empty
 * screen, one beside it, a trip to Chat, the side panel, and after a restart both where they
 * stood, back by themselves; with the setting off, asleep until the person starts them.
 */

const view = (page: Page): Locator => page.locator('.code-view[data-view="terminals"] .desk');
const panes = (page: Page): Locator => page.locator('.desk-pane:not([data-away])');
/** Where the places on screen begin, from left to right. */
const lefts = (page: Page): Promise<number[]> =>
  panes(page).evaluateAll((all) =>
    all.map((pane) => Math.round(pane.getBoundingClientRect().left)).sort((a, b) => a - b),
  );

async function nextFolder(app: ElectronApplication, folder: string): Promise<void> {
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = (async () => ({
      canceled: false,
      filePaths: [path],
    })) as typeof dialog.showOpenDialog;
  }, folder);
}

/** A shell takes what is typed: it writes the file it was told to. */
async function writes(page: Page, file: string): Promise<void> {
  // Typed once: what comes before the prompt waits for it, and a busy machine takes a while to show one.
  await page.keyboard.type(`Set-Content -Path '${file}' -Value ok`);
  await page.keyboard.press('Enter');
  await expect.poll(() => existsSync(file), { timeout: 90_000 }).toBe(true);
}

test('terminals open, stand side by side, and are there after a restart', async () => {
  test.setTimeout(420_000);
  const dataDir = tempDataDir();
  const work = tempDataDir();
  const project = join(work, 'storefront');
  mkdirSync(project, { recursive: true });
  writeFileSync(join(project, 'package.json'), '{"name":"storefront"}');
  let app: ElectronApplication | undefined;
  try {
    let page: Page;
    ({ app, page } = await launchApp({ dataDir }));

    await test.step('Terminals asks what to run, and in which project', async () => {
      await page.getByRole('tab', { name: 'Terminals' }).click();
      await expect(view(page).getByRole('heading')).toHaveText('Where do we start?');
      await nextFolder(app as ElectronApplication, project);
      await page.locator('.desk-side').getByRole('button', { name: 'Add project' }).click();
      await expect(view(page).getByRole('heading')).toHaveText(
        'What are we running in storefront?',
      );
    });

    await test.step('one press opens a shell, with the keys in it', async () => {
      await view(page).locator('[data-tool="shell"]').click();
      await expect(panes(page)).toHaveCount(1);
      await expect(page.locator('.desk-term .xterm')).toHaveCount(1, { timeout: 30_000 });
      await writes(page, join(work, 'one.txt'));
    });

    await test.step('another beside it, from the keyboard', async () => {
      await page.keyboard.press('Control+Shift+N');
      await expect(panes(page)).toHaveCount(2);
      const choices = panes(page).last().locator('.desk-tool');
      // The shell is the last of what is offered.
      await page.keyboard.press(String(await choices.count()));
      await expect(page.locator('.desk-term .xterm')).toHaveCount(2, { timeout: 30_000 });
      await writes(page, join(work, 'two.txt'));
      await expect(page.locator('.desk-row')).toHaveCount(2);
    });

    await test.step('its row in the list brings the keys, also where one already is', async () => {
      for (const time of ['three', 'four']) {
        await page.locator('.desk-row:has([aria-current])').first().click();
        await writes(page, join(work, `${time}.txt`));
      }
    });

    await test.step('Chat and back finds both, and the keys where they were', async () => {
      const stood = await lefts(page);
      await page.getByRole('tab', { name: 'Chat' }).click();
      await expect(page.locator('.code-view[data-away] .desk')).toBeAttached();
      await page.keyboard.press('Control+Shift+T');
      await expect(view(page)).toBeVisible();
      expect(await lefts(page)).toEqual(stood);
    });

    await test.step('one is hidden, goes on, and is back where it stood', async () => {
      const stood = await lefts(page);
      const row = page.locator('.desk-row').last();
      const file = join(work, 'hidden.txt');
      await panes(page).last().hover();
      await row.getByRole('button').first().click();
      await page.waitForFunction(() => document.activeElement?.closest('.desk-body') != null);
      await page.keyboard.type(`Start-Sleep 2; Set-Content -Path '${file}' -Value ok`);
      await page.keyboard.press('Enter');
      await page.keyboard.press('Control+Shift+H');
      await expect(panes(page)).toHaveCount(1);
      await expect(row).toHaveAttribute('data-hidden', '');
      await expect.poll(() => existsSync(file), { timeout: 60_000 }).toBe(true);
      await page.locator('[data-control="hidden"]').click();
      await page.locator('.ui-menu-item').first().click();
      await expect(panes(page)).toHaveCount(2);
      await expect.poll(() => lefts(page)).toEqual(stood);
      await writes(page, join(work, 'shown.txt'));
      // Every one of them: the screen offers them back.
      for (const one of await page.locator('.desk-row').all()) {
        await one.click({ button: 'right' });
        await page.getByRole('menuitem', { name: 'Hide' }).click();
      }
      await expect(page.locator('.desk-hidden')).toBeVisible();
      await page.getByRole('button', { name: 'Show all' }).click();
      await expect(panes(page)).toHaveCount(2);
      await expect.poll(() => lefts(page)).toEqual(stood);
    });

    await test.step('the side panel takes its room from them', async () => {
      // They stand beside it: in a window of this size, one over the other.
      const end = async (): Promise<number> => {
        const box = await panes(page).last().boundingBox();
        return box === null ? 0 : Math.round(box.x + box.width);
      };
      const stood = await lefts(page);
      const wide = await end();
      await page.keyboard.press('Control+Alt+B');
      await expect(page.locator('.desk-panel')).toBeVisible();
      await expect.poll(end).toBeLessThan(wide - 300);
      await expect(page.locator('.desk-panel').getByRole('tab', { name: 'Files' })).toBeVisible();
      await expect(page.locator('.desk-panel').getByRole('tab', { name: 'Terminal' })).toHaveCount(
        0,
      );
      await page.keyboard.press('Control+Alt+B');
      await expect(page.locator('.desk-panel')).toHaveCount(0);
      await expect.poll(() => lefts(page)).toEqual(stood);
    });

    const stood = await lefts(page);
    await page.waitForTimeout(600);
    await app.close();
    app = undefined;

    await test.step('after a restart both are back where they stood, without a press', async () => {
      ({ app, page } = await launchApp({ dataDir }));
      await expect(view(page)).toBeVisible();
      await expect(panes(page)).toHaveCount(2);
      await expect(page.locator('.desk-asleep')).toHaveCount(0);
      await expect.poll(() => lefts(page)).toEqual(stood);
      // Written before there is a shell, and once it is there: one line, whole.
      const file = join(work, 'early.txt');
      await page.waitForFunction(() => document.activeElement?.closest('.desk-body') != null);
      await page.keyboard.type(`Set-Content -Path '${file}'`);
      await expect(page.locator('.desk-term .xterm')).toHaveCount(2, { timeout: 60_000 });
      await page.keyboard.type(' -Value ok');
      await page.keyboard.press('Enter');
      await expect.poll(() => existsSync(file), { timeout: 90_000 }).toBe(true);
      await expect(page.locator('.desk-asleep')).toHaveCount(0);
      await page.waitForTimeout(600);
      await app.close();
      app = undefined;
    });

    await test.step('with the setting off they are asleep until the person starts them', async () => {
      ({ app, page } = await launchApp({
        dataDir,
        settings: { 'terminal.resumeOnOpen': false },
      }));
      await expect(view(page)).toBeVisible();
      await expect(panes(page)).toHaveCount(2);
      await expect(page.locator('.desk-asleep')).toHaveCount(2);
      // The one with the keys starts with Enter.
      await page.keyboard.press('Enter');
      await expect(page.locator('.desk-asleep')).toHaveCount(1);
      await expect(page.locator('.desk-term .xterm')).toHaveCount(1, { timeout: 30_000 });
    });

    await test.step('closed, its place goes to the other one', async () => {
      await panes(page).last().hover();
      await panes(page).last().getByRole('button', { name: 'Close' }).click();
      await expect(panes(page)).toHaveCount(1);
      await expect(page.locator('.desk-row')).toHaveCount(1);
    });
  } finally {
    await app?.close();
    removeDir(dataDir);
    removeDir(work);
  }
});
