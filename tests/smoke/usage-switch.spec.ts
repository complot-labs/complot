import { mkdirSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { type ElectronApplication, expect, type Locator, type Page, test } from '@playwright/test';
import { launchApp, ROOT, removeDir } from '../../scripts/lib/app.ts';

/**
 * The usage popover shows one tool at a time, in the real built app with
 * stand-in tools (the demo tool in place of three others, `stand-ins.ts`): the
 * demo tool and Codex report usage, Cursor reports none, Grok is signed out.
 * It opens on the tool of the chat it is in, a click, a rest of the pointer
 * and the arrows each choose another, its box never changes size, the ring
 * speaks for the same tool, and a click on the ring lands on that tool's card.
 */

const STAND_INS = {
  codex: { name: 'Codex', used: 70 },
  grok: { name: 'Grok', state: 'signedOut', reason: 'Grok is signed out' },
  cursor: { name: 'Cursor', usage: false },
};
const ENV = {
  COMPLOT_PROVIDERS: 'demo,codex,grok,cursor',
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

async function box(page: Page): Promise<{ width: number; height: number }> {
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
    const ring = page.locator('.ag-room .usage-indicator');

    // The room's ring speaks for the room's tool (the demo tool: 40 % at most), not for the
    // fullest tool of all (Codex at 70 %).
    await expect(ring).toHaveAttribute('data-provider', 'demo', { timeout: 30_000 });
    await expect(ring).toHaveAttribute('aria-label', 'Demo usage 40 %');

    await openOn(page, ring);
    await expect(shown(page)).toHaveAttribute('data-provider', 'demo');
    // The row: the tools in the selector's order, the room's tool chosen.
    await expect(popover(page).getByRole('tab')).toHaveCount(4);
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
    ).toEqual(['demo', 'codex', 'grok', 'cursor']);
    await expect(tab(page, 'demo')).toHaveAttribute('aria-selected', 'true');
    await expect(shown(page)).toContainText('Weekly');
    const first = await box(page);

    // A click chooses; the box stays the same.
    await tab(page, 'codex').click();
    await expect(shown(page)).toHaveAttribute('data-provider', 'codex');
    // The popover is about usage: its title is the tool's name alone.
    await expect(shown(page).locator('.usage-tool-name')).toHaveText('Codex');
    await expect(shown(page)).toContainText('70 %');
    await expect(tab(page, 'codex')).toHaveAttribute('aria-selected', 'true');
    expect(await box(page)).toEqual(first);

    // Crossing a mark chooses nothing; resting on one chooses it.
    const grok = await tab(page, 'grok').boundingBox();
    if (grok === null) throw new Error('no Grok mark');
    await page.mouse.move(grok.x + grok.width / 2, grok.y + grok.height / 2);
    await page.mouse.move(grok.x + grok.width / 2, grok.y + grok.height + 30);
    await page.waitForTimeout(500);
    await expect(shown(page)).toHaveAttribute('data-provider', 'codex');
    await tab(page, 'cursor').hover();
    await expect(shown(page)).toHaveAttribute('data-provider', 'cursor');
    // A tool that reports nothing says its one line under its name, the name not said again,
    // and no bar.
    await expect(shown(page).locator('.usage-tool-name')).toHaveText('Cursor');
    await expect(shown(page).locator('.usage-note')).toHaveText('Does not report its usage');
    await expect(shown(page).locator('[role="meter"]')).toHaveCount(0);
    expect(await box(page)).toEqual(first);

    // The arrows walk the row and choose, and the focus goes with them.
    await tab(page, 'cursor').focus();
    await page.keyboard.press('ArrowLeft');
    await expect(shown(page)).toHaveAttribute('data-provider', 'grok');
    await expect(tab(page, 'grok')).toBeFocused();
    await expect(tab(page, 'grok')).toHaveAttribute('aria-selected', 'true');
    // A tool that is not ready reads as the selector reads it, with the one action that mends it.
    await expect(shown(page).locator('.usage-tool-name')).toHaveText('Grok');
    await expect(shown(page).locator('.usage-note')).toHaveText('Signed out');
    await expect(shown(page).getByRole('button', { name: 'Sign in' })).toBeVisible();
    await page.keyboard.press('End');
    await expect(shown(page)).toHaveAttribute('data-provider', 'cursor');
    await page.keyboard.press('ArrowRight');
    await expect(shown(page)).toHaveAttribute('data-provider', 'demo');
    expect(await box(page)).toEqual(first);

    // The choice is stored nowhere: the next time it opens on the room's tool again.
    await tab(page, 'codex').click();
    await leave(page);
    await openOn(page, ring);
    await expect(shown(page)).toHaveAttribute('data-provider', 'demo');
    await leave(page);

    // The not-ready tool's action lands on its card in Settings › Accounts.
    await openOn(page, ring);
    await tab(page, 'grok').click();
    await shown(page).getByRole('button', { name: 'Sign in' }).click();
    const dialog = page.getByRole('dialog', { name: 'Settings' });
    await expect(dialog).toBeVisible();
    await expect(page.locator('#settings-row-accounts-grok')).toBeInViewport();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);

    // A click on the ring lands on its own tool's card.
    await ring.click();
    await expect(dialog).toBeVisible();
    await expect(page.locator('#settings-row-accounts-demo')).toHaveAttribute('data-pulse', '');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);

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
    await tab(page, 'cursor').hover();
    await expect(shown(page)).toHaveAttribute('data-provider', 'cursor');
    await page.keyboard.press('Tab');
    await expect(tab(page, 'cursor')).toBeFocused();
    await expect(popover(page).locator('[role="tab"][tabindex="0"]')).toHaveCount(1);
    await page.mouse.move(4, 400);
    await page.keyboard.press('Escape');
    await expect(popover(page)).toHaveCount(0);
  } finally {
    await app?.close();
    removeDir(dataDir);
  }
});

test('in Code: it opens on the tool on screen, and a tool with no figure draws a ring that says so', async () => {
  const dataDir = dataFolder();
  let app: ElectronApplication | undefined;
  try {
    let page: Page;
    ({ app, page } = await launchApp({
      dataDir,
      env: ENV,
      settings: { 'appearance.theme': 'dark', 'code.lastProvider': 'cursor' },
    }));
    const ring = page.locator('.usage-indicator');
    await expect(page.getByRole('heading', { name: 'What are we building?' })).toBeVisible();

    // The thread not yet started will use Cursor: no figure, and another tool has one.
    await expect(ring).toHaveAttribute('data-provider', 'cursor', { timeout: 30_000 });
    await expect(ring).toHaveAttribute('data-figure', 'none');
    // Its name once, then the rest of its line.
    await expect(ring).toHaveAttribute('aria-label', 'Cursor: Does not report its usage');
    await expect(ring.locator('.usage-ring-none')).toHaveCount(1);
    await openOn(page, ring);
    await expect(shown(page)).toHaveAttribute('data-provider', 'cursor');
    await leave(page);

    // Another tool chosen in the composer: the ring follows it.
    await page.locator('.composer-model').click();
    await page.locator('.composer-rail-tool[data-provider="codex"]').click();
    await page.locator('.composer-picker-list [role="option"]').first().click();
    await expect(ring).toHaveAttribute('data-provider', 'codex');
    await expect(ring).toHaveAttribute('aria-label', 'Codex usage 70 %');
    await openOn(page, ring);
    await expect(shown(page)).toHaveAttribute('data-provider', 'codex');
    await leave(page);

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
    await expect(ring).toHaveAttribute('data-provider', 'demo');
    await page.locator('[data-thread]').first().click();
    await expect(ring).toHaveAttribute('data-provider', 'codex');

    // A click on the ring lands on that tool's card.
    await ring.click();
    await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
    await expect(page.locator('#settings-row-accounts-codex')).toHaveAttribute('data-pulse', '');
  } finally {
    await app?.close();
    removeDir(dataDir);
  }
});
