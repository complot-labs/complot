import { mkdirSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { type ElectronApplication, expect, type Locator, type Page, test } from '@playwright/test';
import { launchApp, ROOT, removeDir } from '../../scripts/lib/app.ts';

/** A new thread's question: it names the chosen project, or asks where to start without one. */
const NEW_THREAD = /^(What are we building in .+|Where do we start)\?$/;

/**
 * The usage popover shows one tool at a time, in the real built app with
 * stand-in tools (the demo tool in place of five others, `stand-ins.ts`): the
 * demo tool, Codex and Antigravity report usage; Cursor and OpenCode report
 * none, and Grok is signed out: those three have nothing to show and are not
 * there, neither a mark in the row nor a ring in their conversations. It opens
 * on the tool of the chat it is in, a click, a rest of the pointer and the
 * arrows each choose another, its box is as tall as what the chosen tool
 * shows (these stand-ins show two windows each, so it keeps its size), the
 * ring speaks for the same tool, and a press on the ring keeps the box open.
 * A tool
 * with no figure says its reason in Settings › Accounts only, and the sentence
 * it refused a turn with while that holds.
 */

const STAND_INS = {
  codex: { name: 'Codex', used: 70 },
  grok: { name: 'Grok', state: 'signedOut', reason: 'Grok is signed out' },
  cursor: { name: 'Cursor', usage: false },
  antigravity: { name: 'Antigravity', used: 20 },
  opencode: { name: 'OpenCode', usage: false, refuses: 'Free usage limit reached.' },
};
const ENV = {
  COMPLOT_PROVIDERS: 'demo,codex,grok,cursor,antigravity,opencode',
  COMPLOT_TEST_STAND_INS: JSON.stringify(STAND_INS),
};

/** A data folder of its own, inside this tree. */
function dataFolder(): string {
  const root = join(ROOT, '.tmp');
  mkdirSync(root, { recursive: true });
  return mkdtempSync(join(root, 'usage-switch-'));
}

const popover = (page: Page): Locator => page.locator('.usage-popover');
const shown = (page: Page): Locator => popover(page).locator('.usage-panel[data-shown]');
const tab = (page: Page, id: string): Locator =>
  popover(page).locator(`[role="tab"][data-provider="${id}"]`);
const settings = (page: Page): Locator => page.getByRole('dialog', { name: 'Settings' });
/** A tool's card in Settings › Accounts. */
const card = (page: Page, id: string): Locator =>
  settings(page)
    .locator('.ui-settings-card')
    .filter({ has: page.locator(`[id="settings-row-accounts-${id}"]`) });

async function openAccounts(page: Page): Promise<void> {
  await page.keyboard.press('Control+,');
  await expect(settings(page)).toBeVisible();
  await settings(page).locator('.settings-nav-item[data-page="accounts"]').click();
}

async function box(page: Page): Promise<{ width: number; height: number }> {
  // A popover enters a little smaller than it is and grows: a box read on the way is not its size.
  await popover(page).evaluate((element) =>
    Promise.all(element.getAnimations().map((animation) => animation.finished.catch(() => null))),
  );
  const measured = await popover(page).boundingBox();
  if (measured === null) throw new Error('the popover is not drawn');
  return { width: Math.round(measured.width), height: Math.round(measured.height) };
}

async function openOn(page: Page, ring: Locator): Promise<void> {
  await ring.hover();
  await expect(popover(page)).toBeVisible();
}

async function leave(page: Page): Promise<void> {
  await page.mouse.move(4, 400);
  await expect(popover(page)).toHaveCount(0);
}

test('in an agent’s room: it opens on the agent’s tool, and every way of choosing keeps the box', async () => {
  const dataDir = dataFolder();
  let app: ElectronApplication | undefined;
  try {
    let page: Page;
    ({ app, page } = await launchApp({
      dataDir,
      env: ENV,
      settings: { 'appearance.theme': 'dark', 'workspace.section': 'agents' },
    }));
    await page.waitForSelector('.ag-starts[data-ready]');
    await page.locator('[data-action="create-chief"]').click();
    await page.locator('[data-form="create-agent"] [data-action="create"]').click();
    const ring = page.locator('.usage-indicator:visible');

    // At the foot of the sidebar, as in Code: it speaks for the tool of the agent on screen (the
    // demo tool: 40 % at most), not for the fullest tool of all (Codex at 70 %).
    await expect(ring).toHaveAttribute('data-provider', 'demo', { timeout: 30_000 });
    await expect(ring).toHaveAttribute('aria-label', 'Demo usage 40 %');

    await openOn(page, ring);
    await expect(shown(page)).toHaveAttribute('data-provider', 'demo');
    // The row: the tools with something to show, in the order of Settings › Accounts (a tool
    // with an account before one without), the room's tool chosen.
    await expect(popover(page).getByRole('tab')).toHaveCount(3);
    // A mark is named on hover, as the selector's rail names it.
    await tab(page, 'codex').hover();
    await expect(page.locator('.ui-tip')).toHaveText('Codex');
    // Rested on, it chose Codex; the choice lasts only while the popover is open.
    await leave(page);
    await openOn(page, ring);
    // Opened again: measured once its opening has played.
    await popover(page).evaluate((element) =>
      Promise.all(element.getAnimations({ subtree: true }).map((animation) => animation.finished)),
    );
    expect(
      await popover(page)
        .getByRole('tab')
        .evaluateAll((tabs) => tabs.map((node) => node.getAttribute('data-provider'))),
    ).toEqual(['codex', 'antigravity', 'demo']);
    // Signed out, or no figure: no mark, and no panel to reach.
    for (const id of ['grok', 'cursor', 'opencode']) {
      await expect(tab(page, id)).toHaveCount(0);
      await expect(popover(page).locator(`.usage-panel[data-provider="${id}"]`)).toHaveCount(0);
    }
    await expect(popover(page)).not.toContainText('report');
    await expect(tab(page, 'demo')).toHaveAttribute('aria-selected', 'true');
    await expect(shown(page)).toContainText('Weekly');
    const first = await box(page);

    // A click chooses; a tool that shows as much as the last keeps the box as it is.
    await tab(page, 'codex').click();
    await expect(shown(page)).toHaveAttribute('data-provider', 'codex');
    // The popover is about usage: its title is the tool's name alone.
    await expect(shown(page).locator('.usage-tool-name')).toHaveText('Codex');
    await expect(shown(page)).toContainText('70 %');
    await expect(tab(page, 'codex')).toHaveAttribute('aria-selected', 'true');
    expect(await box(page)).toEqual(first);

    // Crossing a mark chooses nothing; resting on one chooses it. The row stands at the foot of the
    // box, the edge by the ring: the pointer crosses it on its way up into what the box says.
    const across = await tab(page, 'antigravity').boundingBox();
    if (across === null) throw new Error('no Antigravity mark');
    await page.mouse.move(across.x + across.width / 2, across.y + across.height / 2);
    await page.mouse.move(across.x + across.width / 2, across.y - 30);
    await page.waitForTimeout(500);
    await expect(shown(page)).toHaveAttribute('data-provider', 'codex');
    await tab(page, 'antigravity').hover();
    await expect(shown(page)).toHaveAttribute('data-provider', 'antigravity');
    await expect(shown(page).locator('.usage-tool-name')).toHaveText('Antigravity');
    await expect(shown(page).locator('[role="meter"]')).toHaveCount(2);
    expect(await box(page)).toEqual(first);

    // The arrows walk the row and choose, and the focus goes with them.
    await tab(page, 'antigravity').focus();
    await page.keyboard.press('ArrowLeft');
    await expect(shown(page)).toHaveAttribute('data-provider', 'codex');
    await expect(tab(page, 'codex')).toBeFocused();
    await expect(tab(page, 'codex')).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('End');
    await expect(shown(page)).toHaveAttribute('data-provider', 'demo');
    // Past the last mark the arrows come round to the first.
    await page.keyboard.press('ArrowRight');
    await expect(shown(page)).toHaveAttribute('data-provider', 'codex');
    expect(await box(page)).toEqual(first);

    // The choice is stored nowhere: the next time it opens on the room's tool again.
    await tab(page, 'codex').click();
    await leave(page);
    await openOn(page, ring);
    await expect(shown(page)).toHaveAttribute('data-provider', 'demo');
    await leave(page);

    // A press keeps the box while the pointer goes elsewhere, and the next one closes it: the
    // pointer that is still on the ring does not open it back. Settings is not opened.
    await ring.click();
    await expect(popover(page)).toBeVisible();
    await page.mouse.move(4, 400);
    await page.waitForTimeout(500);
    await expect(popover(page)).toBeVisible();
    await expect(settings(page)).toHaveCount(0);
    await ring.click();
    await page.waitForTimeout(500);
    await expect(popover(page)).toHaveCount(0);
    await leave(page);

    // Without a pointer: reached with Tab it opens and keeps the focus; Tab walks into the row,
    // the arrows choose, Escape closes and the focus is back on the ring, which stays closed.
    await ring.focus();
    await expect(popover(page)).toHaveCount(0);
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await expect(ring).toBeFocused();
    await expect(popover(page)).toBeVisible();
    await expect(shown(page)).toHaveAttribute('data-provider', 'demo');
    await page.keyboard.press('Tab');
    await expect(tab(page, 'demo')).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(shown(page)).toHaveAttribute('data-provider', 'codex');
    await expect(tab(page, 'codex')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(popover(page)).toHaveCount(0);
    await expect(ring).toBeFocused();
    await page.waitForTimeout(500);
    await expect(popover(page)).toHaveCount(0);

    // The focus goes back to the ring, the pointer chooses another mark meanwhile, and Tab comes
    // back into the row: one stop in it, the chosen mark's.
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await expect(ring).toBeFocused();
    await expect(popover(page)).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(tab(page, 'demo')).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(ring).toBeFocused();
    await expect(popover(page)).toBeVisible();
    await tab(page, 'antigravity').hover();
    await expect(shown(page)).toHaveAttribute('data-provider', 'antigravity');
    await page.keyboard.press('Tab');
    await expect(tab(page, 'antigravity')).toBeFocused();
    await expect(popover(page).locator('[role="tab"][tabindex="0"]')).toHaveCount(1);
    await page.mouse.move(4, 400);
    await page.keyboard.press('Escape');
    await expect(popover(page)).toHaveCount(0);
  } finally {
    await app?.close();
    removeDir(dataDir);
  }
});

test('in Code: the ring follows the tool on screen, and a tool with no figure has no ring', async () => {
  const dataDir = dataFolder();
  let app: ElectronApplication | undefined;
  try {
    let page: Page;
    ({ app, page } = await launchApp({
      dataDir,
      env: ENV,
      settings: { 'appearance.theme': 'dark', 'code.lastProvider': 'cursor' },
    }));
    const ring = page.locator('.usage-indicator:visible');
    await expect(page.getByRole('heading', { name: NEW_THREAD })).toBeVisible();

    // Another tool chosen in the composer: the ring follows it.
    const pick = async (id: string): Promise<void> => {
      await page.locator('.composer-model').click();
      await page.locator(`.composer-rail-tool[data-provider="${id}"]`).click();
      await page.locator('.composer-picker-list [role="option"]').first().click();
      // A tool with an effort keeps the picker open on its slider.
      if (await page.locator('.composer-picker').isVisible()) await page.keyboard.press('Escape');
    };
    await pick('codex');
    await expect(ring).toHaveAttribute('data-provider', 'codex', { timeout: 30_000 });
    await expect(ring).toHaveAttribute('aria-label', 'Codex usage 70 %');
    await openOn(page, ring);
    await expect(shown(page)).toHaveAttribute('data-provider', 'codex');
    await leave(page);

    // Cursor reports no usage: the thread not yet started with it has no ring at all, though
    // other tools have figures; back to Codex, the ring is back.
    await pick('cursor');
    await expect(ring).toHaveCount(0);
    await pick('codex');
    await expect(ring).toHaveAttribute('data-provider', 'codex');

    // A thread with no project, started with Codex: open, its tool is the ring's.
    await page.keyboard.press('Control+k');
    const palette = page.getByRole('dialog', { name: 'Command palette' });
    await palette.getByRole('combobox').fill('no project');
    await palette.getByRole('option', { name: 'New thread, no project' }).click();
    await page.locator('.code-main [role="textbox"]').click();
    await page.keyboard.type('hello');
    await page.keyboard.press('Enter');
    await expect(page.locator('.code-main').getByText('That is all.')).toBeVisible({
      timeout: 30_000,
    });
    // The next new thread takes the demo tool; the open thread still speaks for Codex.
    await expect(ring).toHaveAttribute('data-provider', 'codex');
    await page.keyboard.press('Control+k');
    await palette.getByRole('combobox').fill('no project');
    await palette.getByRole('option', { name: 'New thread, no project' }).click();
    await page.locator('.composer-model').click();
    await page.locator('.composer-rail-tool[data-provider="demo"]').click();
    await page.locator('.composer-picker-list [role="option"]').first().click();
    if (await page.locator('.composer-picker').isVisible()) await page.keyboard.press('Escape');
    await expect(ring).toHaveAttribute('data-provider', 'demo');
    await page.locator('[data-thread]').first().click();
    await expect(ring).toHaveAttribute('data-provider', 'codex');

    // A press on the ring opens its box, on that tool.
    await ring.click();
    await expect(popover(page)).toBeVisible();
    await expect(shown(page)).toHaveAttribute('data-provider', 'codex');
  } finally {
    await app?.close();
    removeDir(dataDir);
  }
});

test('a tool with no figure: its reason and its refusal are said on its card in Accounts, and nowhere else', async () => {
  const dataDir = dataFolder();
  let app: ElectronApplication | undefined;
  try {
    let page: Page;
    ({ app, page } = await launchApp({
      dataDir,
      env: ENV,
      settings: { 'appearance.theme': 'dark', 'code.lastProvider': 'opencode' },
    }));
    await expect(page.getByRole('heading', { name: NEW_THREAD })).toBeVisible();
    // A thread with OpenCode, refused on its limit: its own sentence in the thread.
    await page.keyboard.press('Control+k');
    const palette = page.getByRole('dialog', { name: 'Command palette' });
    await palette.getByRole('combobox').fill('no project');
    await palette.getByRole('option', { name: 'New thread, no project' }).click();
    await page.locator('.code-main [role="textbox"]').click();
    await page.keyboard.type('limit reached');
    await page.keyboard.press('Enter');
    await expect(
      page.locator('.code-main').getByText('Free usage limit reached.').first(),
    ).toBeVisible({
      timeout: 30_000,
    });

    // On OpenCode's card: the sentence it refused with and when it was seen; no usage block, and
    // no line saying that it reports none.
    await openAccounts(page);
    // The figures are in: the demo tool's card has its windows.
    await expect(card(page, 'demo').locator('.settings-usages')).toHaveCount(1, {
      timeout: 30_000,
    });
    const opencode = card(page, 'opencode');
    await expect(opencode.locator('[data-usage-reason]')).toHaveCount(0);
    await expect(opencode.locator('[data-usage-refusal]')).toContainText(
      'OpenCode said: Free usage limit reached.',
    );
    await expect(opencode.locator('[data-usage-refusal] .usage-none-seen')).toHaveText(/^Seen \S/);
    await expect(opencode.locator('.settings-usages')).toHaveCount(0);
    // Cursor, which reports none either, and signed-out Grok: no usage words at all.
    await expect(
      card(page, 'cursor').locator('[data-usage-reason], [data-usage-refusal], .settings-usages'),
    ).toHaveCount(0);
    await expect(
      card(page, 'grok').locator('[data-usage-reason], [data-usage-refusal]'),
    ).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(settings(page)).toHaveCount(0);

    // Its conversation has no ring, with the figures in.
    await expect(page.locator('.usage-indicator:visible')).toHaveCount(0);

    // A turn of OpenCode that completes: the refusal no longer holds, and is not said.
    await page.locator('.code-main [role="textbox"]').click();
    await page.keyboard.type('hello');
    await page.keyboard.press('Enter');
    await expect(page.locator('.code-main').getByText('That is all.')).toBeVisible({
      timeout: 30_000,
    });
    await openAccounts(page);
    await expect(
      card(page, 'opencode').locator('[data-usage-reason], [data-usage-refusal]'),
    ).toHaveCount(0);
  } finally {
    await app?.close();
    removeDir(dataDir);
  }
});

test('over fixtures: the box is as tall as the chosen tool’s usage, and the edge it hangs from stays', async () => {
  const dataDir = dataFolder();
  let app: ElectronApplication | undefined;
  try {
    let page: Page;
    ({ app, page } = await launchApp({
      dataDir,
      env: { COMPLOT_PROVIDERS: 'demo' },
      settings: { 'appearance.theme': 'dark' },
    }));
    // Tools of every shape: two windows, one, three (`UsageSwitchDev`).
    await page.evaluate(() => {
      window.location.hash = '#/dev/usage/switch';
    });
    const ring = page.locator('[data-usage-rings] .usage-indicator[data-provider="claude"]');
    // As the app has its ring, at the foot of the left column: the box stands above it.
    await page.locator('[data-usage-rings]').evaluate((element) => {
      const rings = element as HTMLElement;
      rings.style.position = 'fixed';
      rings.style.left = '24px';
      rings.style.bottom = '12px';
    });
    // The real pointer of whoever sits at this computer can take the hover away: ask again.
    await expect(async () => {
      await page.mouse.move(600, 300);
      await ring.hover();
      await expect(popover(page)).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 20_000 });
    await expect(popover(page)).toHaveAttribute('data-side', 'top');
    // Above its ring the row of marks is the foot of the box: the edge that stays.
    await expect(popover(page)).toHaveAttribute('data-row', 'bottom');

    /** The box once still, and how far what it holds stops from its head and its foot. */
    const read = async (): Promise<{ top: number; foot: number; height: number; gap: number }> => {
      await popover(page).evaluate((element) =>
        Promise.all(
          element
            .getAnimations({ subtree: true })
            .map((animation) => animation.finished.catch(() => null)),
        ),
      );
      return popover(page).evaluate((element) => {
        const box = element.getBoundingClientRect();
        const panel = element.querySelector('.usage-panel')?.getBoundingClientRect();
        const padding = Number.parseFloat(getComputedStyle(element).paddingTop);
        return {
          top: Math.round(box.top),
          foot: Math.round(box.bottom),
          height: Math.round(box.height),
          // The usage starts one padding under the box's head: nothing is kept empty for a taller tool.
          gap: panel === undefined ? -1 : Math.round(panel.top - box.top - padding),
        };
      });
    };

    const first = await read();
    expect(first.gap).toBeLessThanOrEqual(1);
    const heights = new Set([first.height]);
    for (const id of ['codex', 'grok', 'antigravity', 'claude']) {
      const mark = await tab(page, id).boundingBox();
      await tab(page, id).click();
      await expect(shown(page)).toHaveAttribute('data-provider', id);
      // One tool is laid out at a time.
      await expect(popover(page).locator('.usage-panel')).toHaveCount(1);
      const now = await read();
      heights.add(now.height);
      expect(now.foot, `the foot of the box on ${id}`).toBe(first.foot);
      expect(now.gap, `room kept empty over ${id}`).toBeLessThanOrEqual(1);
      // The mark pressed is still under the pointer.
      expect(await tab(page, id).boundingBox()).toEqual(mark);
    }
    // These tools show one, two and three windows: the box was not one height for all.
    expect(heights.size).toBeGreaterThan(2);
    expect((await read()).height).toBe(first.height);
  } finally {
    await app?.close();
    removeDir(dataDir);
  }
});
