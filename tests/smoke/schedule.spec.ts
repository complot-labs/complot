import { mkdirSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { type ElectronApplication, expect, test } from '@playwright/test';
import { launchApp, ROOT, removeDir } from '../../scripts/lib/app.ts';

/**
 * The Schedule in the real built app, with the demo tool: it opens from its sidebar entry, a
 * routine is added in the person's words (and words it cannot read are refused), a mark is
 * dragged to another time and put back with Undo, the routine is paused and resumed from the
 * keyboard, Run now moves its row to Now and then under Before, and a mark of that run opens
 * the conversation where it ran. Every wait is for something the interface shows.
 */
test('the schedule adds, moves, pauses, runs and opens a routine', async () => {
  mkdirSync(join(ROOT, '.tmp'), { recursive: true });
  const work = mkdtempSync(join(ROOT, '.tmp', 'schedule-'));
  let app: ElectronApplication | undefined;
  try {
    const launched = await launchApp({
      dataDir: join(work, 'data'),
      settings: { 'workspace.section': 'agents', 'general.language': 'en' },
    });
    app = launched.app;
    const page = launched.page;
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const screen = page.locator('.sc-screen');

    await test.step('an agent to schedule for', async () => {
      await page.locator('[data-action="new-agent"]').click();
      const form = page.locator('[data-form="create-agent"]');
      await form.getByLabel('Name').fill('Keeper');
      await form.getByLabel('Role').fill('Keeps an eye on things');
      await form.getByLabel('Instructions').fill('Be brief.');
      await form.locator('[data-action="create"]').click();
      await expect(page.locator('.ag-head-name')).toHaveText('Keeper');
      await expect(page.locator('.ag-room[data-busy]')).toHaveCount(0, { timeout: 90_000 });
    });

    await test.step('the entry opens the schedule; with nothing on it, one line and the field', async () => {
      await page.locator('[data-action="open-schedule"]').click();
      await expect(screen).toHaveAttribute('data-ready', '');
      await expect(page.locator('.sc-empty')).toHaveText('Nothing is scheduled yet');
      await expect(page.locator('[data-field="say"]')).toBeVisible();
      // The roster shows no agent as the one on screen.
      await expect(page.locator('.ag-row[data-selected]')).toHaveCount(0);
    });

    await test.step('words it cannot read are said, and nothing can be added', async () => {
      await page.locator('[data-field="say"]').fill('every other day at 9 read the news');
      await expect(page.locator('.sc-add-reading[data-reading="unread"]')).toContainText(
        'every other day',
      );
      await expect(page.locator('[data-action="add"]')).toBeDisabled();
    });

    await test.step('a routine in the person’s words is read back, then added', async () => {
      await page.locator('[data-field="say"]').fill('every day at 9 am, slow summary of the news');
      const reading = page.locator('.sc-add-reading[data-reading="ok"]');
      await expect(reading).toContainText('Every day at 9:00 am');
      // Each moment once: the schedule names its hour, so the next run says only its day.
      await expect(reading).toContainText(/next (today|tomorrow)$/);
      await page.locator('[data-action="add"]').click();
      await expect(page.locator('.ui-toast')).toContainText('added for Keeper');
      await expect(page.locator('.sc-part[data-part="next"] .sc-row')).toHaveCount(1);
      await expect(page.locator('[data-field="say"]')).toHaveValue('');
    });

    await test.step('a mark is dragged to another time, and Undo puts it back', async () => {
      await page.locator('.sc-day[data-day="1"]').click();
      const mark = page.locator('.sc-ruler-mark').first();
      await expect(mark).toHaveAttribute('aria-label', /9:00 am/);
      const box = await mark.boundingBox();
      if (box === null) throw new Error('the mark is not on screen');
      const track = await page.locator('.sc-track').first().boundingBox();
      if (track === null) throw new Error('the ruler is not on screen');
      // Three hours to the right: an eighth of the day.
      const by = track.width / 8;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      for (let step = 1; step <= 6; step += 1) {
        await page.mouse.move(box.x + box.width / 2 + (by * step) / 6, box.y + box.height / 2);
      }
      await expect(page.locator('.sc-ruler-mark[data-moving] .sc-mark-time')).toHaveText(
        '12:00 pm',
      );
      await page.mouse.up();
      // The toast names the routine and its new schedule: it moves every day it runs.
      const toast = page.locator('.ui-toast', { hasText: 'every day at 12:00 pm' });
      await expect(toast).toBeVisible();
      await expect(page.locator('.sc-ruler-mark').first()).toHaveAttribute(
        'aria-label',
        /12:00 pm/,
      );
      await toast.getByRole('button', { name: 'Undo' }).click();
      await expect(page.locator('.sc-ruler-mark').first()).toHaveAttribute('aria-label', /9:00 am/);
    });

    await test.step('Space pauses and resumes it from the keyboard', async () => {
      const hit = page.locator('.sc-row-hit').first();
      await hit.focus();
      await page.keyboard.press('Space');
      await expect(page.locator('.sc-group[data-group="paused"] .sc-row')).toHaveCount(1);
      await page.locator('.sc-group[data-group="paused"] .sc-row-hit').focus();
      await page.keyboard.press('Space');
      await expect(page.locator('.sc-group[data-group="paused"]')).toHaveCount(0);
      await expect(page.locator('.sc-part[data-part="next"] .sc-row[data-active]')).toHaveCount(1);
    });

    await test.step('Run now moves the row to Now, and it comes back under Before', async () => {
      await page.locator('.sc-part[data-part="next"] .sc-row-hit').first().focus();
      await page.keyboard.press('Enter');
      await page.locator('[data-action="run-now"]').click();
      await expect(page.locator('.sc-part[data-part="now"] .sc-row[data-now]')).toHaveCount(1);
      await expect(page.locator('[data-entry-state="running"]')).toHaveCount(1);
      await expect(page.locator('.sc-part[data-part="next"] .sc-row')).toHaveCount(0);
      await expect(page.locator('.sc-row[data-now]')).toHaveCount(0, { timeout: 120_000 });
      await expect(page.locator('.sc-part[data-part="before"] .sc-mark[data-mark]')).toHaveCount(1);
    });

    await test.step('a mark opens the run where it happened', async () => {
      await page.locator('.sc-part[data-part="before"] .sc-mark').first().click();
      await expect(screen).toHaveCount(0);
      await expect(page.locator('.ag-head-name')).toHaveText('Keeper');
      await expect(page.locator('.ab-marker-chip').last()).toContainText(/summary of the news/i);
    });

    await test.step('the shortcut opens and closes it', async () => {
      await page.keyboard.press('Control+Shift+S');
      await expect(screen).toHaveAttribute('data-ready', '');
      await page.keyboard.press('Control+Shift+S');
      await expect(screen).toHaveCount(0);
    });

    expect(errors).toEqual([]);
  } finally {
    await app?.close().catch(() => undefined);
    removeDir(work);
  }
});
