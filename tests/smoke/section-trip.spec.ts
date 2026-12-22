import { mkdirSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { type ElectronApplication, expect, type Page, test } from '@playwright/test';
import { launchApp, ROOT, removeDir } from '../../scripts/lib/app.ts';
import { serveTestSite } from '../../scripts/lib/browser-site.ts';

/**
 * A conversation is still drawn after a trip to the other section. Recorded in
 * the real app: an agent's conversation of twelve rows came back from Code with
 * none, and stayed empty until another one was opened. The hidden section had
 * measured every row at zero height and the timeline kept those heights.
 */

const room = '.ag-room';

async function idle(page: Page): Promise<void> {
  await expect(page.locator(`${room}[data-busy]`)).toHaveCount(0, { timeout: 90_000 });
}

test('a conversation is drawn again after a trip to the other section', async () => {
  mkdirSync(join(ROOT, '.tmp'), { recursive: true });
  const work = mkdtempSync(join(ROOT, '.tmp', 'trip-'));
  let app: ElectronApplication | undefined;
  try {
    const launched = await launchApp({
      dataDir: join(work, 'data'),
      settings: { 'workspace.section': 'agents' },
    });
    app = launched.app;
    const page = launched.page;
    const rows = page.locator(`${room} .th-item`);

    await test.step('a chief with a conversation taller than the view', async () => {
      await page.locator('[data-action="create-chief"]').click();
      await page.locator('[data-form="create-agent"] [data-action="create"]').click();
      await expect(page.locator('.ch-tile[data-chief]')).toHaveCount(1);
      await idle(page);
      const scroller = page.locator(`${room} .th-scroll`);
      // A new chief's room has no conversation until the first message.
      const tall = async (): Promise<boolean> =>
        (await scroller.count()) > 0 &&
        (await scroller.evaluate((view) => view.scrollHeight > view.clientHeight * 2));
      for (let message = 1; message <= 8 && !(await tall()); message++) {
        await page.locator(`${room} .composer-editor`).click();
        await page.keyboard.insertText(`Hello ${message}`);
        await page.keyboard.press('Enter');
        await expect(page.getByText(`Hello ${message}`)).toBeVisible({ timeout: 30_000 });
        await idle(page);
      }
      expect(await tall()).toBe(true);
    });

    await test.step('Code and back: every row is drawn again', async () => {
      const before = await rows.count();
      await page.getByRole('tab', { name: 'Code' }).click();
      await expect(page.locator('#section-code:not([hidden])')).toBeAttached();
      // Back only once the conversation is really hidden: a quick return during the
      // section's own transition never hides it.
      await expect(page.locator('#section-agents[hidden]')).toBeAttached();
      await page.getByRole('tab', { name: 'Agents' }).click();
      await expect(page.locator(room)).toBeVisible();
      await expect.poll(() => rows.count(), { timeout: 10_000 }).toBe(before);
      await expect(page.locator(`${room} [data-kind="text"]`).last()).toBeInViewport();
    });
  } finally {
    await app?.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
    await app?.close().catch(() => undefined);
    for (let attempt = 0; attempt < 20; attempt++) {
      try {
        removeDir(work);
        break;
      } catch {
        await new Promise((done) => setTimeout(done, 1000));
      }
    }
  }
});

interface PageView {
  readonly url: string;
  /** Drawn over the window, with everything it is in. */
  readonly shown: boolean;
}

/** The pages main has in the window now. They are native views: they cover whatever the app draws. */
function pageViews(app: ElectronApplication, origin: string): Promise<PageView[]> {
  return app.evaluate(({ BrowserWindow }, from) => {
    const found: { url: string; shown: boolean }[] = [];
    const walk = (view: Electron.View, shown: boolean): void => {
      for (const child of view.children) {
        const on = shown && child.getVisible();
        const url = (child as Electron.WebContentsView).webContents?.getURL() ?? '';
        if (url.startsWith(from)) found.push({ url, shown: on });
        walk(child, on);
      }
    };
    const window = BrowserWindow.getAllWindows()[0];
    if (window !== undefined) walk(window.contentView, true);
    return found;
  }, origin);
}

test('a page open in the side panel goes with its section and comes back with it', async () => {
  // A section put away keeps its boxes, and the page is placed by the box it is drawn in: were
  // the box still taken for one on screen, the page would stand over the other section.
  mkdirSync(join(ROOT, '.tmp'), { recursive: true });
  const work = mkdtempSync(join(ROOT, '.tmp', 'trip-page-'));
  const site = await serveTestSite();
  let app: ElectronApplication | undefined;
  try {
    const folder = join(work, 'project');
    mkdirSync(folder);
    const launched = await launchApp({ dataDir: join(work, 'data') });
    app = launched.app;
    const page = launched.page;
    const shown = async (): Promise<number> =>
      (await pageViews(app as ElectronApplication, site.origin)).filter((view) => view.shown)
        .length;

    await test.step('a thread with a page in its side panel', async () => {
      await app?.evaluate(({ dialog }, path) => {
        dialog.showOpenDialog = (async () => ({
          canceled: false,
          filePaths: [path],
        })) as typeof dialog.showOpenDialog;
      }, folder);
      await page.getByRole('button', { name: 'Add project' }).first().click();
      await page.locator('.code-main [role="textbox"]').click();
      await page.keyboard.insertText('Hello');
      await page.keyboard.press('Enter');
      await expect(page.locator('.code-main .th-item[data-kind="footer"]')).toBeVisible({
        timeout: 60_000,
      });
      const panel = page.locator('[data-section="code"] .shell-panel');
      if ((await panel.count()) === 0) {
        await page
          .locator('[data-section="code"]')
          .getByRole('button', { name: 'Toggle side panel' })
          .first()
          .click();
      }
      await panel.locator('.dock-tab[data-kind="browser"]').click();
      await page.getByLabel('Address').fill(`${site.origin}/table.html`);
      await page.keyboard.press('Enter');
      await expect.poll(shown, { timeout: 30_000 }).toBe(1);
    });

    for (const way of ['pointer', 'key'] as const) {
      await test.step(`Agents and back, by ${way}`, async () => {
        const go = async (section: 'Code' | 'Agents'): Promise<void> => {
          if (way === 'pointer') await page.getByRole('tab', { name: section }).click();
          else await page.keyboard.press(section === 'Code' ? 'Control+1' : 'Control+2');
          await expect(
            page.locator(`#section-${section.toLowerCase()}:not([hidden])`),
          ).toBeAttached();
        };
        await go('Agents');
        await expect.poll(shown, { timeout: 5000 }).toBe(0);
        // And it stays away: nothing that happens in the hidden section brings it back.
        await page.waitForTimeout(1200);
        expect(await shown()).toBe(0);
        await go('Code');
        await expect.poll(shown, { timeout: 5000 }).toBe(1);
      });
    }

    await test.step('a menu open over the page when the section changes', async () => {
      await page
        .locator('[data-section="code"] .dock-tab[data-kind="browser"]')
        .click({ button: 'right' });
      await expect(page.locator('[role="menu"]')).toBeVisible();
      await expect.poll(shown, { timeout: 5000 }).toBe(0);
      await page.keyboard.press('Control+2');
      await expect(page.locator('#section-agents:not([hidden])')).toBeAttached();
      await page.keyboard.press('Escape');
      await expect(page.locator('[role="menu"]')).toHaveCount(0);
      await page.waitForTimeout(1200);
      expect(await shown()).toBe(0);
    });
  } finally {
    await app?.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
    await app?.close().catch(() => undefined);
    await site.close();
    removeDir(work);
  }
});
