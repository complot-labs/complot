import { type ElectronApplication, expect, type Locator, type Page, test } from '@playwright/test';
import { launchApp, removeDir, tempDataDir } from '../../scripts/lib/app.ts';

/** A new thread's question: it names the chosen project, or asks where to start without one. */
const NEW_THREAD = /^(What are we building in .+|Where do we start)\?$/;

/**
 * The material and the dock in the real built app, with the scripted tool:
 * one switch turns the blur on and off without moving anything; the header is
 * one plain surface with the top of the window in both; the thread runs under
 * it and under the pill, keeps its end in view while an
 * answer streams and while the pill grows; a plan under way is a chip above
 * the pill; and the pill holds its field row and its foot.
 */

interface Edges {
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
}

const edges = (page: Page, selector: string): Promise<Edges> =>
  page
    .locator(selector)
    .last()
    .evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right };
    });

/** What an element does to what is behind it. */
const behind = (page: Page, selector: string): Promise<string> =>
  page
    .locator(selector)
    .first()
    .evaluate((element) => getComputedStyle(element).backdropFilter);

/** What a bar is painted with, beside the surface it stands on: the same, opaque, and no filter. */
const barOf = (page: Page, selector: string) =>
  page
    .locator(selector)
    .first()
    .evaluate((element) => {
      const probe = document.createElement('div');
      probe.style.background = 'var(--bg-surface)';
      element.append(probe);
      const surface = getComputedStyle(probe).backgroundColor;
      probe.remove();
      // Drawn once over nothing, a color says how much of what is behind it shows.
      const canvas = document.createElement('canvas');
      canvas.width = 1;
      canvas.height = 1;
      const ink = canvas.getContext('2d');
      const { backgroundColor, backgroundImage, backdropFilter } = getComputedStyle(element);
      if (ink === null) throw new Error('no canvas');
      ink.fillStyle = backgroundColor;
      ink.fillRect(0, 0, 1, 1);
      return {
        filter: backdropFilter,
        picture: backgroundImage,
        ofTheSurface: backgroundColor === surface,
        alpha: ink.getImageData(0, 0, 1, 1).data[3],
      };
    });

/** The top of the window is one plain surface: what scrolls under the header is hidden cleanly. */
const PLAIN_BAR = { filter: 'none', picture: 'none', ofTheSurface: true, alpha: 255 };

/** How far the thread is from its end, in pixels. */
const fromEnd = (page: Page): Promise<number> =>
  page
    .locator('.code-main .th-scroll')
    .evaluate((view) => view.scrollHeight - view.clientHeight - view.scrollTop);

const PILL = '.code-main .composer-card';
const editor = (page: Page) => page.locator('.code-main [role="textbox"]');

async function send(page: Page, text: string): Promise<void> {
  await editor(page).click();
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
}

/** Opens Settings on the Glass row, hands its switch to `use`, and comes back. */
async function withGlassSwitch(page: Page, use: (toggle: Locator) => Promise<void>): Promise<void> {
  await page.keyboard.press('Control+,');
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await dialog.getByRole('combobox', { name: 'Search settings' }).fill('glass');
  await dialog.getByRole('option').filter({ hasText: 'Glass' }).first().click();
  await use(dialog.locator('[id="settings-row-appearance-glass"]').getByRole('switch'));
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
}

/** Presses the Glass switch of Settings and comes back. */
const pressGlass = (page: Page): Promise<void> => withGlassSwitch(page, (toggle) => toggle.click());

test('glass is one switch, the thread runs under the pill, and a plan under way is a chip above it', async () => {
  const dataDir = tempDataDir();
  let app: ElectronApplication | undefined;
  try {
    let page: Page;
    ({ app, page } = await launchApp({ dataDir }));
    const root = page.locator('html');
    await expect(root).toHaveAttribute('data-glass', 'on');

    // A thread without a project: the scripted tool answers in a folder of the data folder.
    await page.keyboard.press('Control+k');
    const palette = page.getByRole('dialog', { name: 'Command palette' });
    await palette.getByRole('combobox').fill('no project');
    await palette.getByRole('option', { name: 'New thread, no project' }).click();
    await expect(page.getByRole('heading', { name: NEW_THREAD })).toBeVisible();

    await test.step('the pill: in Code the text on its own line, every control in one row under it', async () => {
      const pill = page.locator(PILL);
      await expect(pill).toHaveClass(/ui-glass/);
      // The row, in reading order: attach and add, the access mode, the model, then Send.
      const text = await edges(page, `${PILL} .composer-editor`);
      const add = await edges(page, `${PILL} [data-control="add"]`);
      const foot = await edges(page, `${PILL} .composer-foot`);
      const sendButton = await edges(page, `${PILL} .composer-send`);
      const whole = await edges(page, PILL);
      for (const piece of [add, foot, sendButton]) {
        expect(piece.top).toBeGreaterThanOrEqual(text.bottom - 1);
        expect(piece.bottom).toBeLessThanOrEqual(whole.bottom);
      }
      expect(add.right).toBeLessThanOrEqual(foot.left + 1);
      const model = await edges(page, `${PILL} .composer-foot [data-control="model"]`);
      const access = await edges(page, `${PILL} .composer-foot .composer-left`);
      expect(access.right).toBeLessThanOrEqual(model.left);
      expect(model.right).toBeLessThanOrEqual(sendButton.left + 1);
      // Before the first message the pill has nothing moving to blur: the field behind it is still.
      expect(await behind(page, PILL)).toBe('none');
    });
    await send(page, 'Write a short answer');
    await expect(page.locator('.code-main').getByText('That is all.')).toBeVisible({
      timeout: 60_000,
    });
    await expect(page.locator('.code-main .th-footer')).toHaveCount(1, { timeout: 30_000 });
    // The one toast stands in the free middle of the title bar, over nothing that is pressed:
    // its layer is inside the bar, a gap away from the section switch and from what stands at
    // the other end (a tool of the bar, else the caption buttons).
    const stack = await edges(page, '.ui-toasts');
    const bar = await page.evaluate(() => {
      const header = document.querySelector('.shell-titlebar');
      const seg = header?.querySelector('.ui-seg');
      if (header == null || seg == null) throw new Error('no title bar');
      const whole = header.getBoundingClientRect();
      const tool = header.querySelector('.shell-tools')?.firstElementChild;
      return {
        bottom: whole.bottom,
        switchEnd: seg.getBoundingClientRect().right,
        endStart:
          tool == null
            ? whole.right - Number.parseFloat(getComputedStyle(header).paddingRight)
            : tool.getBoundingClientRect().left,
      };
    });
    expect(stack.top).toBeGreaterThanOrEqual(0);
    expect(stack.bottom).toBeLessThanOrEqual(bar.bottom);
    expect(stack.left).toBeGreaterThanOrEqual(bar.switchEnd + 8 - 0.5);
    expect(stack.right).toBeLessThanOrEqual(bar.endStart - 8 + 0.5);
    expect(stack.right - stack.left).toBeGreaterThan(200);

    await test.step('on blurs what floats, off is solid and declares no filter, and nothing moves', async () => {
      expect(await behind(page, PILL)).toContain('blur(');
      expect(await barOf(page, '.code-head')).toEqual(PLAIN_BAR);
      const before = await edges(page, PILL);
      const headBefore = await edges(page, '.code-head');

      await pressGlass(page);
      await expect(root).toHaveAttribute('data-glass', 'off');
      expect(await behind(page, PILL)).toBe('none');
      expect(await barOf(page, '.code-head')).toEqual(PLAIN_BAR);
      expect(await edges(page, PILL)).toEqual(before);
      expect(await edges(page, '.code-head')).toEqual(headBefore);
      // A menu too: the thick weight is as solid as the rest.
      await page.locator(`${PILL} [data-control="add"]`).click();
      await expect(page.getByRole('menu')).toBeVisible();
      expect(await behind(page, '.ui-menu')).toBe('none');
      await page.keyboard.press('Escape');
      await expect(page.getByRole('menu')).toHaveCount(0);

      await pressGlass(page);
      await expect(root).toHaveAttribute('data-glass', 'on');
      expect(await behind(page, PILL)).toContain('blur(');
      await page.locator(`${PILL} [data-control="add"]`).click();
      await expect(page.getByRole('menu')).toBeVisible();
      expect(await behind(page, '.ui-menu')).toContain('blur(');
      await page.keyboard.press('Escape');
      await expect(page.getByRole('menu')).toHaveCount(0);
    });

    await test.step('the system asking for less transparency turns it off, and the setting stays as it was', async () => {
      // What Windows reports when "Transparency effects" is off, said to the page directly.
      const session = await page.context().newCDPSession(page);
      await session.send('Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }],
      });
      await expect(root).toHaveAttribute('data-glass', 'off');
      expect(await behind(page, PILL)).toBe('none');
      await withGlassSwitch(page, async (toggle) => {
        await expect(toggle).toHaveAttribute('aria-checked', 'true');
      });
      await session.send('Emulation.setEmulatedMedia', { features: [] });
      await expect(root).toHaveAttribute('data-glass', 'on');
      expect(await behind(page, PILL)).toContain('blur(');
      await session.detach();
    });

    await test.step('the thread reaches the edges of its card, and its last message clears the pill', async () => {
      const view = await edges(page, '.code-main .th-scroll');
      const head = await edges(page, '.code-head');
      const pill = await edges(page, PILL);
      // The scroller starts where the header starts and ends below the pill.
      expect(view.top).toBeLessThanOrEqual(head.top + 1);
      expect(view.bottom).toBeGreaterThanOrEqual(pill.bottom);
      // No mask on the scroller: the fade is a layer of its own.
      const mask = await page
        .locator('.code-main .th-scroll')
        .evaluate((element) => getComputedStyle(element).maskImage);
      expect(mask).toBe('none');
      expect(await fromEnd(page)).toBeLessThanOrEqual(1);
      const last = await edges(page, '.code-main .th-item');
      expect(last.bottom).toBeLessThanOrEqual(pill.top);
    });

    await test.step('a plan under way: the chip above the pill opens the list, and the end stays in view', async () => {
      await send(page, 'Now follow the plan');
      const chip = page.locator('.code-main [data-control="tasks"]');
      await expect(chip).toBeVisible({ timeout: 30_000 });
      await expect(chip).toContainText('1/3 tasks');
      // Above the pill, from its left edge.
      const pill = await edges(page, PILL);
      const where = await edges(page, '.code-main [data-control="tasks"]');
      expect(where.bottom).toBeLessThanOrEqual(pill.top);
      expect(Math.abs(where.left - pill.left)).toBeLessThanOrEqual(1);

      await chip.click();
      const list = page.locator('.th-tasks-list');
      await expect(list).toBeVisible();
      await expect(list.locator('.th-plan-steps > li')).toHaveCount(3);
      // The chip already says how far the plan is: its list does not say it again.
      await expect(list).not.toContainText('1 of 3 tasks');
      await page.keyboard.press('Escape');
      await expect(list).toHaveCount(0);

      // The answer streams under the chips and the pill, and the view follows it.
      await expect(page.locator('.code-main').getByText('Line 12 of a long answer')).toBeVisible({
        timeout: 60_000,
      });
      await expect.poll(() => fromEnd(page)).toBeLessThanOrEqual(1);
      await expect(page.locator('.code-main .th-jump')).toHaveAttribute('data-hidden', '');

      // The plan is complete and the turn ends: the chip leaves, the end is still in view.
      await expect(page.locator('.code-main .th-footer')).toHaveCount(2, { timeout: 60_000 });
      await expect(chip).toHaveCount(0);
      await expect.poll(() => fromEnd(page)).toBeLessThanOrEqual(1);
      const after = await edges(page, PILL);
      const last = await edges(page, '.code-main .th-item');
      expect(last.bottom).toBeLessThanOrEqual(after.top);
    });

    await test.step('the pill grows with its text and the thread follows; scrolled away, a chip brings it back', async () => {
      const one = await edges(page, PILL);
      await editor(page).click();
      for (const line of ['one', 'two', 'three', 'four']) {
        await page.keyboard.type(line);
        await page.keyboard.press('Shift+Enter');
      }
      await expect.poll(async () => (await edges(page, PILL)).top).toBeLessThan(one.top - 40);
      const grown = await edges(page, PILL);
      // It grows upward: its lower edge does not move.
      expect(Math.abs(grown.bottom - one.bottom)).toBeLessThanOrEqual(1);
      await expect.poll(() => fromEnd(page)).toBeLessThanOrEqual(1);
      await expect
        .poll(async () => (await edges(page, '.code-main .th-item')).bottom)
        .toBeLessThanOrEqual(grown.top);
      await page.keyboard.press('Control+a');
      await page.keyboard.press('Delete');
      await expect
        .poll(async () => Math.abs((await edges(page, PILL)).top - one.top))
        .toBeLessThanOrEqual(1);

      // Scrolled away from the end: "Jump to latest" stands beside the pill, or over it where the
      // window leaves no room there; never on it.
      await page.locator('.code-main .th-scroll').hover();
      await page.mouse.wheel(0, -600);
      const jump = page.locator('.code-main .th-jump');
      await expect(jump).not.toHaveAttribute('data-hidden', '');
      const chipEdges = await edges(page, '.code-main .th-jump');
      const pill = await edges(page, PILL);
      expect(chipEdges.bottom <= pill.top || chipEdges.left >= pill.right).toBe(true);
      await jump.click();
      await expect.poll(() => fromEnd(page)).toBeLessThanOrEqual(1);
      await expect(jump).toHaveAttribute('data-hidden', '');
    });
  } finally {
    await app?.close();
    removeDir(dataDir);
  }
});
