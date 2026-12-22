import { type ElectronApplication, expect, type Page, test } from '@playwright/test';
import { launchApp, removeDir, tempDataDir } from '../../scripts/lib/app.ts';

/**
 * The dot-matrix pieces in the real built app, on their development page: the
 * characters draw, the indicator steps, and the backdrop appears, stops for every reason it has to, and
 * leaves nothing behind after the first send.
 */

const backdrop = (page: Page) => page.locator('[data-stage] .motif-backdrop');

/** A run kept behind the person's own windows: it is never raised, and its page counts as focused. */
const LOW = process.env.COMPLOT_LOW !== undefined;

/** The window in front of the others, unless this run stays behind them. */
async function toFront(app: ElectronApplication): Promise<void> {
  if (LOW) return;
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win?.moveTop();
    win?.focus();
  });
}

/** The hidden window shown again; in a run that stays behind, off the screen and not activated. */
async function showAgain(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ BrowserWindow }, low) => {
    const win = BrowserWindow.getAllWindows()[0];
    if (!low) return win?.show();
    win?.setPosition(-20_000, 0);
    win?.showInactive();
  }, LOW);
}

/** Brings the window to the front first: the backdrop stops, by design, when it is not. */
async function running(app: ElectronApplication, page: Page): Promise<string | null> {
  await toFront(app);
  await page.evaluate("window.dispatchEvent(new Event('focus'))");
  return backdrop(page).getAttribute('data-running');
}

test('the characters draw and the backdrop appears, stops and releases everything', async () => {
  const dataDir = tempDataDir();
  let app: ElectronApplication | undefined;
  try {
    let page: Page;
    ({ app, page } = await launchApp({ dataDir }));
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.evaluate("window.location.hash = '#/dev/motif'");
    await expect(page.locator('.motif-dev')).toBeVisible({ timeout: 30_000 });

    // The mark and the wall of characters: twelve bodies in ten states, each one drawn.
    await expect(page.locator('.motif-mark').first()).toBeVisible();
    await page.click('[data-tab="faces"]');
    await expect(page.locator('[data-wall] .chr')).toHaveCount(120);
    // Each takes the whole square it was given. The one that waits stands smaller inside its ring,
    // and it is the ring that reaches the edge of the square.
    const drawn = await page.evaluate<{
      bodies: number;
      painted: number;
      states: number;
      inside: number;
    }>(`(() => {
      const all = [...document.querySelectorAll('[data-wall] .chr')];
      const wide = (one) => one.getBoundingClientRect().width;
      const square = (one) => {
        const ring = one.querySelector('.chr-ring');
        return { body: wide(one), whole: ring === null ? wide(one) : wide(ring) };
      };
      const waiting = all.filter((one) => one.dataset.state === 'waiting');
      return {
        bodies: new Set(all.map((one) => one.querySelector('path').getAttribute('d'))).size,
        painted: all.filter((one) => square(one).whole === 56).length,
        states: new Set(all.map((one) => one.dataset.state)).size,
        inside: waiting.filter((one) => square(one).body > 40 && square(one).body < 56).length,
      };
    })()`);
    expect(drawn).toEqual({ bodies: 12, painted: 120, states: 10, inside: 12 });
    // Each state shows what stands for it: the mark of a failure, the ring of a wait, the dots of a thought.
    await expect(page.locator('[data-wall] .chr[data-state="failed"] .chr-bang')).toHaveCount(12);
    await expect(page.locator('[data-wall] .chr[data-state="waiting"] .chr-ring')).toHaveCount(12);
    await expect(page.locator('[data-wall] .chr[data-state="thinking"] .chr-dots')).toHaveCount(12);
    await expect(page.locator('[data-wall] .chr[data-state="working"] .chr-orbit')).toHaveCount(12);
    // A change of state reaches the character, and its one scheduler steps the work. (Characters
    // stand still behind another window: this one comes to the front first.)
    await toFront(app);
    await page.click('[data-replay="working"]');
    const turned = (): Promise<string> =>
      page.evaluate<string>("document.querySelector('[data-play] .chr-orbit')?.style.rotate ?? ''");
    await expect.poll(turned).not.toBe('');
    const turnedAt = await turned();
    await expect.poll(turned).not.toBe(turnedAt);
    await page.click('[data-replay="failed"]');
    await expect(page.locator('[data-play] .chr[data-state="failed"] .chr-bang')).toHaveCount(5);
    // The picker: a body, a color, a whole new character.
    await page.click('[data-block="picker"] button[data-body="star"]');
    await expect(page.locator('[data-picked]')).toContainText('star:');
    await page.click('[data-block="picker"] button[data-color="pink"]');
    await expect(page.locator('[data-picked]')).toContainText('pink');
    const before = await page.locator('[data-picked]').textContent();
    await page.click('[data-block="picker"] [data-action="shuffle"]');
    await expect(page.locator('[data-picked]')).not.toHaveText(before ?? '');

    // The working indicator moves from frame to frame, and stops with the window.
    await page.click('[data-tab="indicator"]');
    const levels = (): Promise<string> =>
      page.evaluate<string>(
        "[...document.querySelector('.motif-ind').children].map((dot) => dot.style.opacity).join(' ')",
      );
    const first = await levels();
    await expect.poll(levels).not.toBe(first);

    // The backdrop is not there at first, then fades in. It is still at rest: a press on the
    // background swells its light, and only then are frames drawn.
    await page.click('[data-tab="backdrop"]');
    await expect(backdrop(page)).toHaveAttribute('data-phase', 'settled', { timeout: 15_000 });
    await expect(backdrop(page)).toHaveAttribute('data-renderer', /^(webgl|software)$/);
    await expect(page.locator('canvas.motif-backdrop-canvas')).toHaveCount(1);
    await expect.poll(() => running(app as ElectronApplication, page)).toBe('true');
    // The stage is taller than what the window leaves under the page's controls: it is brought
    // whole into view, or the press falls below the window's edge.
    await page.locator('[data-stage]').scrollIntoViewIfNeeded();
    const box = await backdrop(page).boundingBox();
    if (box === null) throw new Error('no backdrop');
    await page.mouse.click(box.x + box.width * 0.92, box.y + box.height * 0.92);
    const frames = async (): Promise<number> =>
      Number(await backdrop(page).getAttribute('data-frames'));
    await expect.poll(frames, { timeout: 10_000 }).toBeGreaterThan(0);
    // The light settles, and nothing is drawn again while it rests.
    await expect.poll(frames, { timeout: 10_000 }).toBe(0);
    await expect(backdrop(page)).toHaveAttribute('data-running', 'true');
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
    await showAgain(app);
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

    // A lost context falls back to software.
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
