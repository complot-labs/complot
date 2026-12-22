import { type ElectronApplication, expect, type Page, test } from '@playwright/test';
import { launchApp, removeDir, tempDataDir } from '../../scripts/lib/app.ts';
import { ask, installThreadProbe, type RowPlace } from '../../scripts/lib/thread-page.ts';

/**
 * The conversation timeline in the real built app, on its gallery pages: where
 * the view goes while an answer streams, when the person scrolls, when earlier
 * messages load, when a thread is reopened; and the keyboard on a request.
 */

async function go(page: Page, hash: string): Promise<void> {
  await page.evaluate(`window.location.hash = ${JSON.stringify(hash)}`);
  await page.waitForTimeout(400);
}

const fromEnd = (page: Page): Promise<number> => ask<number>(page, 'fromEnd');
const height = (page: Page): Promise<number> => ask<number>(page, 'height');
const topRow = (page: Page): Promise<RowPlace> => ask<RowPlace>(page, 'topRow');

/** How far a row is from where it was. Far, when it is no longer on the page. */
async function moved(page: Page, place: RowPlace): Promise<number> {
  const offset = await ask<number | null>(page, 'offsetOf', place.key);
  return offset === null ? Number.POSITIVE_INFINITY : Math.abs(offset - place.offset);
}

async function overThread(page: Page): Promise<void> {
  const box = await page.locator('.th-scroll').boundingBox();
  if (box === null) throw new Error('no thread on the page');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
}

test('the thread follows a streaming answer, yields to the person, and keeps its place', async () => {
  const dataDir = tempDataDir();
  let app: ElectronApplication | undefined;
  try {
    let page: Page;
    ({ app, page } = await launchApp({ dataDir }));
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      win?.unmaximize();
      win?.setSize(1100, 800);
      win?.center();
    });
    await installThreadProbe(page);

    // ── Streaming: pinned to the end, until the person scrolls up ──────────
    await go(page, '#/dev/thread/stream');
    await page.click('[data-width="900"]');
    await page.click('[data-sim="reset"]');
    await page.click('[data-rate="300"]');
    await page.click('[data-sim="start"]');
    // Long enough for the answer to be taller than the view.
    await expect.poll(() => ask<number>(page, 'travel'), { timeout: 30_000 }).toBeGreaterThan(600);
    // A reading from outside can land between a commit of new text and the frame that pins the
    // view to it (the pin runs in that frame's resize step, before anything is painted): it then
    // sees a line's height that no person does. Each sample therefore waits out that one frame.
    for (let sample = 0; sample < 5; sample++) {
      await expect.poll(() => fromEnd(page), { timeout: 1_000 }).toBeLessThanOrEqual(1);
      await page.waitForTimeout(120);
    }
    await expect(page.locator('.th-jump')).toHaveAttribute('data-hidden', '');

    // Scrolling up leaves the end at once: the answer keeps growing below, and what was being
    // read does not move.
    await overThread(page);
    await page.mouse.wheel(0, -400);
    await page.waitForTimeout(300);
    const held = await topRow(page);
    const before = await height(page);
    await expect.poll(() => height(page), { timeout: 20_000 }).toBeGreaterThan(before + 60);
    expect(await moved(page, held)).toBeLessThanOrEqual(1);
    expect(await fromEnd(page)).toBeGreaterThan(400);
    await expect(page.locator('.th-jump')).not.toHaveAttribute('data-hidden', '');

    // "Jump to latest" goes back to the end and follows again.
    await page.locator('.th-jump').click();
    await expect.poll(() => fromEnd(page)).toBeLessThanOrEqual(1);
    await expect(page.locator('.th-jump')).toHaveAttribute('data-hidden', '');
    await page.waitForSelector('[data-kind="footer"]', { timeout: 60_000 });
    await expect.poll(() => fromEnd(page)).toBeLessThanOrEqual(1);

    // A selection made in the answer is still there after the rest of the turn was drawn.
    await page.click('[data-sim="reset"]');
    await page.click('[data-sim="start"]');
    await page.waitForSelector('.th-item[data-kind="text"] .th-prose p', { timeout: 30_000 });
    await page.waitForTimeout(1500);
    const selected = await ask<string>(page, 'selectFirstParagraph');
    expect(selected.length).toBeGreaterThan(10);
    await page.waitForSelector('[data-kind="footer"]', { timeout: 60_000 });
    expect(await ask<string>(page, 'selection')).toBe(selected);
    await ask(page, 'clearSelection');

    // ── A long thread: the wheel moves it wherever the pointer is ──────────
    await go(page, '#/dev/thread');
    await page.click('[data-width="900"]');
    await page.getByRole('radio', { name: 'Session' }).click();
    await page.getByRole('radio', { name: 'Done' }).click();
    await page.waitForTimeout(400);
    expect(await fromEnd(page)).toBeLessThanOrEqual(1);
    // Over a code block, which scrolls sideways by itself: the thread still moves.
    await ask(page, 'setPart', 0.3);
    await page.waitForTimeout(300);
    const code = page.locator('.th-code-body').first();
    await code.scrollIntoViewIfNeeded();
    const codeBox = await code.boundingBox();
    if (codeBox === null) throw new Error('no code block in the session fixture');
    await page.mouse.move(codeBox.x + 40, codeBox.y + Math.min(20, codeBox.height / 2));
    const startTop = await ask<number>(page, 'top');
    await page.mouse.wheel(0, 240);
    await page.waitForTimeout(400);
    expect((await ask<number>(page, 'top')) - startTop).toBeGreaterThan(200);

    // ── Reopening a thread puts the view back where it was ─────────────────
    const place = await topRow(page);
    await page.getByRole('radio', { name: '3,000 items' }).click();
    await page.waitForTimeout(500);
    expect(await fromEnd(page)).toBeLessThanOrEqual(1);
    // Thousands of items, a few dozen rows on the page.
    expect(await ask<number>(page, 'mounted')).toBeLessThan(60);
    await page.getByRole('radio', { name: 'Session' }).click();
    await page.waitForTimeout(500);
    expect(await moved(page, place)).toBeLessThanOrEqual(2);

    // ── Earlier messages loading above do not move what is being read ──────
    await page.getByRole('radio', { name: 'Paged' }).click();
    await page.waitForTimeout(500);
    const short = await height(page);
    // At the very top, where the browser keeps nothing still by itself.
    await ask(page, 'setTop', 0);
    await page.waitForTimeout(150);
    const reading = await topRow(page);
    await expect.poll(() => height(page), { timeout: 10_000 }).toBeGreaterThan(short + 2000);
    await page.waitForTimeout(300);
    expect(await moved(page, reading)).toBeLessThanOrEqual(2);
    expect(await ask<number>(page, 'top')).toBeGreaterThan(2000);
    // And away from the top, where it does. The height is read before the page is asked for.
    const taller = await height(page);
    await ask(page, 'setTop', 300);
    await page.waitForTimeout(150);
    const lower = await topRow(page);
    await expect.poll(() => height(page), { timeout: 10_000 }).toBeGreaterThan(taller + 2000);
    await page.waitForTimeout(300);
    expect(await moved(page, lower)).toBeLessThanOrEqual(2);

    // ── A request takes the keyboard ───────────────────────────────────────
    await page.getByRole('radio', { name: 'Session' }).click();
    await page.getByRole('radio', { name: 'Waiting' }).click();
    await page.waitForTimeout(500);
    const card = page.locator('.th-request');
    await expect(card).toBeVisible();
    await expect(card.getByRole('button', { name: 'Allow', exact: true })).toBeVisible();
    await page.locator('.th-scroll').focus();
    // The demo tool offers no "deny": Esc takes "Deny and stop", the choice it marked as the way out.
    await page.keyboard.press('Escape');
    // Settled, the line says it in the past tense.
    await expect(page.locator('.th-row', { hasText: 'Run npm run dev?' })).toContainText(
      'Denied and stopped',
    );
    await expect(card).toHaveCount(0);
    await page.getByRole('radio', { name: 'Done' }).click();
    await page.getByRole('radio', { name: 'Waiting' }).click();
    await page.waitForTimeout(500);
    await expect(page.locator('.th-request')).toBeVisible();
    await page.locator('.th-scroll').focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.th-row', { hasText: 'Run npm run dev?' })).toContainText('Allowed');

    // ── The empty thread: the first message sends the composer to its place ──
    await go(page, '#/dev/thread/empty');
    await page.click('[data-empty-reset]');
    const composer = page.locator('[data-composer]');
    const centred = await composer.boundingBox();
    await page.getByLabel('Message').fill('Find out why the greeting is wrong');
    await page.keyboard.press('Enter');
    await expect(page.locator('.th-item[data-kind="user"]')).toBeVisible();
    await page.waitForTimeout(600);
    const docked = await composer.boundingBox();
    if (centred === null || docked === null) throw new Error('no composer');
    expect(docked.y).toBeGreaterThan(centred.y + 100);
    await page.waitForSelector('[data-kind="footer"]', { timeout: 30_000 });
  } finally {
    await app?.close();
    removeDir(dataDir);
  }
});
