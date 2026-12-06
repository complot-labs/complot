import { type ElectronApplication, expect, type Page, test } from '@playwright/test';
import { launchApp, removeDir, tempDataDir } from '../../scripts/lib/app.ts';

/**
 * A toast about a named thing, in the real built app on the kit's gallery page, at every
 * width step of the title bar: the capsule ends where its last word does. A name cut to its
 * half of the line once left the capsule as wide as the whole name, with a gap after what
 * happened ("Write the invoice exp…  Merged          ").
 */

interface Fit {
  readonly toast: number;
  /** From the end of the last word drawn to the capsule's inner edge. */
  readonly gap: number;
  /** Whether each part is cut short. */
  readonly cut: readonly boolean[];
}

function measureFit(page: Page): Promise<Fit | null> {
  return page.evaluate(() => {
    const toast = document.querySelector<HTMLElement>('.ui-toasts .ui-toast');
    if (toast === null) return null;
    const box = toast.getBoundingClientRect();
    const parts = [...toast.querySelectorAll<HTMLElement>('.ui-toast-text > span')].filter(
      (part) => getComputedStyle(part).display !== 'none',
    );
    const ends = parts.map((part) => {
      const range = document.createRange();
      range.selectNodeContents(part);
      return Math.min(range.getBoundingClientRect().right, part.getBoundingClientRect().right);
    });
    return {
      toast: box.width,
      gap: box.right - Number.parseFloat(getComputedStyle(toast).paddingRight) - Math.max(...ends),
      cut: parts.map((part) => part.scrollWidth > part.clientWidth + 0.5),
    };
  });
}

test('a toast about a named thing fits its words at every width of the title bar', async () => {
  const dataDir = tempDataDir();
  let app: ElectronApplication | undefined;
  try {
    let page: Page;
    ({ app, page } = await launchApp({ dataDir }));
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.evaluate("window.location.hash = '#/dev/gallery/floating'");
    await expect(page.locator('[data-toast="about"]')).toBeVisible({ timeout: 30_000 });
    // Its clock stands still in a background window: each toast stays to be measured.
    await page.evaluate("window.dispatchEvent(new Event('blur'))");
    const toasts = page.locator('.ui-toasts .ui-toast');

    // From the window's full width to where only the name is left (the slot under 240 px).
    for (const width of [1280, 1040, 900, 800, 720, 640]) {
      await app.evaluate(({ BrowserWindow }, w) => {
        const win = BrowserWindow.getAllWindows()[0];
        win?.unmaximize();
        win?.setSize(w, 640);
      }, width);
      for (const which of ['about', 'about-short']) {
        await page.locator(`[data-toast="${which}"]`).click();
        await expect(toasts).toHaveCount(1);
        // The toast's entrance and the slot's length a frame after the window's size.
        await page.waitForTimeout(400);
        const measured = await measureFit(page);
        if (measured === null) throw new Error(`no toast at ${width}`);
        const where = `${which} at ${width}: ${JSON.stringify(measured)}`;
        expect(measured.gap, where).toBeLessThanOrEqual(1);
        // A short name is never cut while the line has room for it.
        if (which === 'about-short') expect(measured.cut, where).toEqual([false, false]);
        await toasts.getByRole('button', { name: 'Close' }).click();
        await expect(toasts).toHaveCount(0);
      }
    }
    expect(errors).toEqual([]);
  } finally {
    await app?.close().catch(() => undefined);
    removeDir(dataDir);
  }
});
