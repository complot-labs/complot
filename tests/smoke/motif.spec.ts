import { type ElectronApplication, expect, type Page, test } from '@playwright/test';
import { launchApp, removeDir, tempDataDir } from '../../scripts/lib/app.ts';

/**
 * The dot-matrix pieces in the real built app, on their development page: the
 * faces draw, the indicator steps, and the backdrop appears, stops for every reason it has to, and
 * leaves nothing behind after the first send.
 */

const backdrop = (page: Page) => page.locator('[data-stage] .motif-backdrop');

/** Brings the window to the front first: the backdrop stops, by design, when it is not. */
async function running(app: ElectronApplication, page: Page): Promise<string | null> {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.focus());
  await page.evaluate("window.dispatchEvent(new Event('focus'))");
  return backdrop(page).getAttribute('data-running');
}

test('the faces draw and the backdrop appears, stops and releases everything', async () => {
  const dataDir = tempDataDir();
  let app: ElectronApplication | undefined;
  try {
    let page: Page;
    ({ app, page } = await launchApp({ dataDir }));
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.evaluate("window.location.hash = '#/dev/motif'");
    await expect(page.locator('.motif-dev')).toBeVisible({ timeout: 30_000 });

    // The mark and the wall of faces: sixty canvases, each with something drawn on it.
    await expect(page.locator('.motif-mark').first()).toBeVisible();
    await page.click('[data-tab="faces"]');
    const wall = page.locator('[data-wall] .motif-face canvas');
    await expect(wall).toHaveCount(60);
    const drawn = await page.evaluate<number>(`(() => {
      let count = 0;
      for (const canvas of document.querySelectorAll('[data-wall] .motif-face canvas')) {
        const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
        for (let index = 3; index < data.length; index += 4) {
          if (data[index] > 0) { count++; break; }
        }
      }
      return count;
    })()`);
    expect(drawn).toBe(60);
    await page.click('[data-wall-state="waiting"]');
    await expect(page.locator('[data-wall] .motif-face[data-state="waiting"]')).toHaveCount(60);

    // The working indicator moves from frame to frame, and stops with the window.
    await page.click('[data-tab="indicator"]');
    const levels = (): Promise<string> =>
      page.evaluate<string>(
        "[...document.querySelector('.motif-ind').children].map((dot) => dot.style.opacity).join(' ')",
      );
    const first = await levels();
    await expect.poll(levels).not.toBe(first);

    // The backdrop is not there at first, then fades in and starts to move.
    await page.click('[data-tab="backdrop"]');
    await expect(backdrop(page)).toHaveAttribute('data-phase', 'settled', { timeout: 15_000 });
    await expect(backdrop(page)).toHaveAttribute('data-renderer', /^(webgl|software)$/);
    await expect(page.locator('canvas.motif-backdrop-canvas')).toHaveCount(1);
    await expect.poll(() => running(app as ElectronApplication, page)).toBe('true');
    await expect
      .poll(async () => Number(await backdrop(page).getAttribute('data-frames')), {
        timeout: 10_000,
      })
      .toBeGreaterThan(0);
    await expect(page.locator('[data-readout]')).toContainText('sessions 1');

    // It holds still while the host asks it to, and while something covers its center.
    await page.click('[data-action="pause"]');
    await expect(backdrop(page)).toHaveAttribute('data-stopped-by', /paused/);
    await expect(backdrop(page)).toHaveAttribute('data-frames', '0');
    await page.click('[data-action="pause"]');
    await expect.poll(() => running(app as ElectronApplication, page)).toBe('true');
    await page.click('[data-action="cover"]');
    await expect(backdrop(page)).toHaveAttribute('data-stopped-by', /covered/);
    await page.click('[data-cover] button');
    await expect.poll(() => running(app as ElectronApplication, page)).toBe('true');

    // It holds still while the window is hidden.
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.hide());
    await expect(backdrop(page)).toHaveAttribute('data-stopped-by', /hidden/);
    await expect(backdrop(page)).toHaveAttribute('data-running', 'false');
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.show());
    await expect.poll(() => running(app as ElectronApplication, page)).toBe('true');

    // Text in the composer calms it to sixty percent.
    const opacity = (): Promise<number> =>
      page.evaluate<number>(
        "Number(getComputedStyle(document.querySelector('[data-stage] .motif-backdrop-layer')).opacity)",
      );
    const full = await opacity();
    expect(full).toBeGreaterThan(0);
    await page.click('[data-action="typing"]');
    await expect.poll(opacity).toBeCloseTo(full * 0.6, 3);

    // The first send dissolves it and releases the canvas, the worker and the context.
    await page.click('[data-action="send-now"]');
    await expect(backdrop(page)).toHaveCount(0);
    await expect(page.locator('canvas.motif-backdrop-canvas')).toHaveCount(0);
    await expect(page.locator('[data-readout]')).toContainText('sessions 0');

    // The still variant has no canvas and no script; a lost context falls back to software.
    await page.click('[data-choice="variant:still"]');
    await page.click('[data-action="reset"]');
    await expect(backdrop(page)).toHaveAttribute('data-phase', 'shown');
    await expect(page.locator('[data-stage] canvas')).toHaveCount(0);
    await page.click('[data-choice="variant:matrix"]');
    await page.click('[data-action="reset"]');
    await expect(backdrop(page)).toHaveAttribute('data-phase', 'settled', { timeout: 15_000 });
    await page.click('[data-action="lose"]');
    await expect(backdrop(page)).toHaveAttribute('data-renderer', 'software', { timeout: 10_000 });
    await expect(page.locator('canvas.motif-backdrop-canvas')).toHaveCount(1);

    expect(errors).toEqual([]);
  } finally {
    await app?.close();
    removeDir(dataDir);
  }
});
