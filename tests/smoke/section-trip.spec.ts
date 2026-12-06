import { mkdirSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { type ElectronApplication, expect, type Page, test } from '@playwright/test';
import { launchApp, ROOT, removeDir } from '../../scripts/lib/app.ts';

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
      const tall = (): Promise<boolean> =>
        scroller.evaluate((view) => view.scrollHeight > view.clientHeight * 2);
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
      await expect(page.locator('[data-section="code"]')).toBeVisible();
      // Back only once the conversation is really hidden: a quick return during the
      // section's own transition never hides it.
      await expect(page.locator('[data-section="agents"]')).toBeHidden();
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
