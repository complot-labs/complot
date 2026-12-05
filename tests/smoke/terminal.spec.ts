import { type ElectronApplication, expect, test } from '@playwright/test';
import { launchApp, removeDir, tempDataDir } from '../../scripts/lib/app.ts';

/**
 * A real terminal in the built app (`#/dev/terminal`): it starts, takes typed
 * input, reports the command and its exit code, copies a selection, and its
 * shell ends when the app quits.
 */

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

test('a terminal runs commands, copies, and ends with the app', async () => {
  const dataDir = tempDataDir();
  let app: ElectronApplication | undefined;
  try {
    let page: Awaited<ReturnType<typeof launchApp>>['page'];
    ({ app, page } = await launchApp({ dataDir }));
    await page.evaluate(() => {
      window.location.hash = '#/dev/terminal';
    });
    const status = page.locator('[data-dev-status]');
    await expect(status).toContainText('ready', { timeout: 30_000 });
    const pid = Number(/pid (\d+)/.exec((await status.textContent()) ?? '')?.[1]);
    expect(isAlive(pid)).toBe(true);

    const screen = page.locator('[role=tabpanel]:not([hidden]) .xterm');
    await screen.click();
    await page.keyboard.type('Write-Output smoke-ok');
    await page.keyboard.press('Enter');
    await expect(status).toContainText('last: Write-Output smoke-ok → 0', { timeout: 30_000 });

    // Select the first lines and copy: Ctrl+C with a selection copies, it does not interrupt.
    await app.evaluate(({ clipboard }) => clipboard.writeText(''));
    const box = await screen.boundingBox();
    if (box === null) throw new Error('the terminal has no box');
    await page.mouse.move(box.x + 4, box.y + 4);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width - 8, box.y + 60, { steps: 4 });
    await page.mouse.up();
    await page.keyboard.press('Control+C');
    await expect
      .poll(() => (app as ElectronApplication).evaluate(({ clipboard }) => clipboard.readText()))
      .toContain('smoke-ok');
    await expect(status).not.toContainText('running');

    await app.close();
    app = undefined;
    await expect.poll(() => isAlive(pid), { timeout: 15_000 }).toBe(false);
  } finally {
    await app?.close();
    removeDir(dataDir);
  }
});
