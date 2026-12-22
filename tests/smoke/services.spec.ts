import { type ElectronApplication, expect, type Page, test } from '@playwright/test';
import { launchApp, removeDir, tempDataDir } from '../../scripts/lib/app.ts';

/**
 * The app services in the real built app (run `pnpm smoke`, which builds
 * first), with the demo tool only and a throwaway data folder. Desktop
 * notifications, the badge and the flash are recorded by main, never shown
 * (`COMPLOT_TEST_NOTIFY=record`, the default of `launchApp`); sounds play
 * muted; nothing installs, signs in, or scans the disk.
 */

test.describe.configure({ mode: 'serial' });

let app: ElectronApplication;
let page: Page;
let dataDir: string;

interface Recorded {
  readonly shown: { readonly kind: string; readonly delivery: string; readonly title: string }[];
  readonly badges: { readonly count: number }[];
  readonly flashes: number;
  readonly tray: { readonly attention: boolean; readonly summary: string };
}

const recorded = (): Promise<Recorded | undefined> =>
  app.evaluate(() => (globalThis as { __complotNotify?: Recorded }).__complotNotify);

async function devPage(): Promise<void> {
  await page.evaluate(`window.location.hash = '#/dev/services'`);
  await page.waitForSelector('[data-services-page]');
}

test.beforeAll(async () => {
  dataDir = tempDataDir();
  ({ app, page } = await launchApp({
    dataDir,
    settings: { 'appearance.theme': 'dark', 'onboarding.done': false },
  }));
});

test.afterAll(async () => {
  await app?.close();
  removeDir(dataDir);
});

test('the first run shows the welcome screen, once', async () => {
  const welcome = page.getByRole('dialog', { name: 'Welcome to Complot' });
  await expect(welcome).toBeVisible();
  await expect(welcome.locator('.welcome-tool').first()).toContainText('Demo');
  await welcome.getByRole('button', { name: 'Skip' }).click();
  await expect(welcome).toHaveCount(0);

  await app.close();
  // No test setting this time: what the first run stored decides.
  ({ app, page } = await launchApp({
    dataDir,
    settings: { 'appearance.theme': 'dark', 'onboarding.done': undefined },
  }));
  await page.waitForTimeout(1500);
  await expect(page.getByRole('dialog', { name: 'Welcome to Complot' })).toHaveCount(0);
});

test('a limit notice offers to continue at the reset, and the continuation survives a restart', async () => {
  await devPage();
  await page.getByRole('button', { name: 'Start a demo thread' }).click();
  const card = page.locator('[data-limit-thread]');
  const offers = card.locator('.th-notice-actions button');
  // The notice writes when the limit resets, once; the offer beside it does not write a time.
  await expect(offers).toHaveText([
    'Continue then',
    'Switch to Demo Swift',
    // The thread goes on in place with another tool: nothing is handed anywhere.
    'Go on with Other demo',
  ]);
  const reset = ((await card.locator('.th-notice').first().textContent()) ?? '').match(
    /resets (\d{1,2}:\d{2} [ap]m)/,
  )?.[1];
  expect(reset, 'the notice writes its reset as the app writes a clock').toBeDefined();
  const threadId = await card.getAttribute('data-limit-thread');
  const place = async (name: string): Promise<number> =>
    Math.round((await offers.filter({ hasText: name }).boundingBox())?.x ?? -1);
  const before = await place('Switch to Demo Swift');
  await offers.first().click();
  // The scheduled line writes the same moment the notice does: one time, one way.
  await expect(card.locator('.limits-continuing')).toContainText(`Continuing at ${reset}`);
  // The offer that was taken left; the next one did not slide under the pointer that pressed.
  await expect(offers).toHaveText(['Switch to Demo Swift', 'Go on with Other demo']);
  expect(await place('Switch to Demo Swift')).toBe(before);
  expect(
    await page.evaluate(() => [...document.querySelectorAll(':hover')].pop()?.closest('button')),
    'nothing to press under the pointer',
  ).toBeNull();
  // Once the pointer leaves the notice the row closes up.
  await page.mouse.move(8, 8);
  await expect.poll(() => place('Switch to Demo Swift')).toBeLessThan(before);

  await app.close();
  ({ app, page } = await launchApp({
    dataDir,
    settings: { 'appearance.theme': 'dark', 'onboarding.done': undefined },
  }));
  await devPage();
  await expect(page.locator('[data-continuations]')).toContainText(threadId ?? 'missing');
});

test('the demo tool’s limit keyword fills the usage ring from the host', async () => {
  await page.getByRole('button', { name: 'Fixture usage' }).click();
  await page.getByRole('button', { name: 'Start a demo thread' }).click();
  await page.getByRole('button', { name: 'Send “limit” to the demo tool' }).click();
  await expect(page.locator('[data-usage-rings] button').first()).toHaveAttribute(
    'aria-label',
    /85 %/,
  );
});

test('a request while the window is minimized raises a notification, the badge and one flash', async () => {
  await page.getByRole('button', { name: 'Ask once the window is away' }).click();
  await page.waitForSelector('[data-armed]');
  // Minimized, so the taskbar button that carries the badge and the flash is there.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.minimize());
  await expect
    .poll(async () => (await recorded())?.shown.find((entry) => entry.kind === 'needsYou'), {
      timeout: 20_000,
    })
    .toMatchObject({ delivery: 'desktop', title: 'Request demo' });
  const after = await recorded();
  expect(after?.badges.at(-1)?.count).toBeGreaterThanOrEqual(1);
  expect(after?.flashes).toBeGreaterThanOrEqual(1);
  expect(after?.tray.attention).toBe(true);
  expect(after?.tray.summary).toContain('needs you');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.restore());
  await page.waitForSelector('html[data-window="visible"]');
  // A request still waiting would make quitting ask first.
  const stop = page.getByRole('button', { name: 'Stop the demo request' });
  await stop.click();
  await expect(stop).toHaveCount(0);
});

test('the palette finds a thread by name and opens it; it starts with the latest threads, and remembers what was opened', async () => {
  await devPage();
  await page.getByRole('button', { name: 'Open the palette' }).click();
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await expect(palette).toBeVisible();
  await page.keyboard.type('login');
  await expect(palette.getByRole('option').first()).toHaveText(/Fix the login form/);
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-opened]')).toHaveText(/^thread /);

  await page.getByRole('button', { name: 'Open the palette' }).click();
  // Nothing typed: the threads worked in last come first, and the one just opened is there, once.
  await expect(palette.locator('.ui-menu-label').first()).toHaveText('Latest threads');
  await expect(palette.getByRole('option', { name: /Fix the login form/ })).toHaveCount(1);
  // Something typed: what was opened from here goes ahead of the rest, under its own heading.
  await page.keyboard.type('login');
  await expect(palette.locator('.ui-menu-label').first()).toHaveText('Recent');
  await expect(palette.getByRole('option').first()).toHaveText(/Fix the login form/);
  await expect(palette.getByRole('option', { name: /Fix the login form/ })).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(palette).toHaveCount(0);
});

test('a sound runs through the audio graph and leaves it suspended', async () => {
  const probe = async (): Promise<{ context: string; played: number; ringing: number }> => {
    await page.getByRole('button', { name: 'Read the audio graph' }).click();
    return JSON.parse((await page.locator('[data-sound-probe]').textContent()) ?? '{}');
  };
  // The notification above played its sound muted, through the same graph.
  const before = await probe();
  expect(before.played).toBeGreaterThanOrEqual(1);
  await page.getByRole('button', { name: 'Play muted' }).click();
  await expect
    .poll(probe, { timeout: 5000 })
    .toEqual({ context: 'suspended', played: before.played + 1, last: 'finished', ringing: 0 });
});
