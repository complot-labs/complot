import { mkdirSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { type ElectronApplication, expect, type Locator, type Page, test } from '@playwright/test';
import { launchApp, ROOT, removeDir } from '../../scripts/lib/app.ts';

/**
 * Plan usage read live from the demo tool (`#/dev/usage/live`), in the built
 * app with a throwaway data folder: the ring, its popover, the composer's
 * warning and Settings › Accounts read one record and say the same thing; a
 * limit is reached, and comes back by itself at its reset.
 */

test.describe.configure({ mode: 'serial' });

let app: ElectronApplication;
let page: Page;
let dataDir: string;

const ring = (): Locator => page.locator('[data-usage-rings] button').first();
const warning = (): Locator => page.locator('[data-usage-warning-slot] .usage-warning');
const dialog = (): Locator => page.getByRole('dialog', { name: 'Settings' });

/** What Settings › Accounts says of the demo tool's 5-hour window: its line, its bar's tone, its note. */
async function card(): Promise<{ line: string; tone: string | null; note: string | null }> {
  await page.locator('[data-open="accounts"]').click();
  await expect(dialog()).toBeVisible();
  const row = dialog()
    .locator('.settings-usage')
    .filter({ has: page.locator('.settings-usage-name', { hasText: /^5-hour$/ }) });
  await expect(row).toHaveCount(1);
  const result = {
    line: (await row.locator('.settings-usage-line').textContent()) ?? '',
    tone: await row.locator('[role="meter"]').getAttribute('data-tone'),
    note:
      (await row.locator('.settings-note').count()) === 0
        ? null
        : await row.locator('.settings-note').textContent(),
  };
  await page.keyboard.press('Escape');
  await expect(dialog()).toHaveCount(0);
  return result;
}

/** The popover's 5-hour row, read while the pointer is on the ring. */
async function popoverRow(): Promise<string> {
  const row = page.locator('.usage-popover .usage-row').filter({ hasText: '5-hour' });
  // The ring opens under the pointer, and the real pointer of whoever sits at this computer can
  // take the hover away: ask again until the row is drawn.
  await expect(async () => {
    await page.mouse.move(4, 4);
    await ring().hover();
    await expect(row).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  const text = (await row.locator('.usage-row-percent').textContent()) ?? '';
  await page.mouse.move(4, 4);
  await expect(page.locator('.usage-popover')).toHaveCount(0);
  return text;
}

test.beforeAll(async () => {
  const root = join(ROOT, '.tmp');
  mkdirSync(root, { recursive: true });
  dataDir = mkdtempSync(join(root, 'usage-smoke-'));
  ({ app, page } = await launchApp({ dataDir, settings: { 'appearance.theme': 'dark' } }));
  await page.evaluate(`window.location.hash = '#/dev/usage/live'`);
  await page.waitForSelector('[data-usage-live]');
  await page.getByRole('button', { name: 'Start a demo thread' }).click();
  await expect(page.getByRole('button', { name: 'Near the limit' })).toBeEnabled();
});

test.afterAll(async () => {
  await app?.close();
  removeDir(dataDir);
});

test('near the limit, the ring, the popover, the warning and the card say one thing', async () => {
  await page.getByRole('button', { name: 'Near the limit' }).click();
  // The app's first turn: its tool starts with it.
  await expect(ring()).toHaveAttribute('aria-label', /85 %/, { timeout: 20_000 });
  // 85 % is under the warning share (90 % unless changed): neutral everywhere, no warning.
  await expect(ring()).toHaveAttribute('data-tone', 'neutral');
  await expect(warning()).toHaveCount(0);
  expect(await popoverRow()).toBe('85 %');
  const seen = await card();
  expect(seen.line).toMatch(/^85 % · resets /);
  expect(seen.tone).toBe('neutral');
  expect(seen.note).toBeNull();
});

test('a limit reached is said everywhere, and lifts by itself at its reset', async () => {
  await page.getByRole('button', { name: 'At the limit for 8 seconds' }).click();
  await expect(ring()).toHaveAttribute('aria-label', /100 %/);
  await expect(ring()).toHaveAttribute('data-tone', 'bad');
  await expect(warning()).toHaveAttribute('data-tone', 'bad');
  // A full window is said in the same words in all three places, in place of its percent.
  await expect(warning()).toContainText('5-hour limit reached');
  expect(await popoverRow()).toBe('Limit reached');
  const reached = await card();
  expect(reached.line).toMatch(/^Limit reached · resets /);
  expect(reached.tone).toBe('bad');
  expect(reached.note).toBeNull();

  // The reset passes: no turn and no click, the limit is gone from every place.
  await expect(ring()).not.toHaveAttribute('aria-label', /100 %/, { timeout: 30_000 });
  await expect(ring()).toHaveAttribute('data-tone', 'neutral');
  await expect(warning()).toHaveCount(0);
  const lifted = await card();
  expect(lifted.tone).toBe('neutral');
  expect(lifted.note).toBeNull();
  expect(lifted.line).toBe(`${await popoverRow()} · resets ${lifted.line.split(' · resets ')[1]}`);
});
