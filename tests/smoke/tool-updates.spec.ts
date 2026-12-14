import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type ElectronApplication, expect, type Locator, type Page, test } from '@playwright/test';
import { launchApp, ROOT, removeDir } from '../../scripts/lib/app.ts';
import {
  type Feed,
  holdFile,
  type StandInKind,
  type StandInTool,
  startFeed,
  writeStandIn,
} from '../../scripts/lib/standin-tools.ts';

/**
 * The coding tools' updates in the real built app, against stand-ins: scripts in a folder of
 * this tree that print their version for `--version` and update for `update` the way a real
 * tool can (cleanly, in steps, refused, locked, asking, hanging), and a feed served here, on
 * loopback, that names a newer version. Three tools stand in (the scripted demo tool and the
 * recorded Claude Code and Codex, so no real tool starts): no real tool is read or updated and
 * nothing leaves this computer. Update runs in the background: no terminal in the page.
 */

test.describe.configure({ mode: 'serial' });

const INSTALLED = '2.3.2';
const LATEST = '2.4.5';
const PLAN = join(ROOT, 'src/host/sessions/drivers/claude/fixtures/constructed-plan.json');
const CODEX = join(ROOT, 'src/host/sessions/drivers/codex/fixtures/one-word.jsonl');
const RUN = join(ROOT, '.tmp', `tool-updates-${process.pid}`);
const TOOLS = ['demo', 'claude', 'codex'];

let feed: Feed;
let app: ElectronApplication | undefined;
let page: Page;
/** The stand-in in place of each tool, rewritten as the tests go. */
const tools: Record<string, StandInTool> = {};

/** Puts a stand-in of this kind in place of the tool, at the older version. */
function standIn(providerId: string, kind: StandInKind): StandInTool {
  const tool = writeStandIn(join(RUN, 'tools'), kind, {
    from: INSTALLED,
    to: LATEST,
    name: providerId,
  });
  tools[providerId] = tool;
  return tool;
}

async function launch(providers: readonly string[], dataDir: string): Promise<void> {
  mkdirSync(dataDir, { recursive: true });
  ({ app, page } = await launchApp({
    dataDir,
    settings: { 'appearance.theme': 'dark' },
    env: {
      COMPLOT_PROVIDERS: providers.join(','),
      COMPLOT_TEST_CLAUDE_REPLAY: PLAN,
      COMPLOT_TEST_CODEX_REPLAY: CODEX,
      COMPLOT_TEST_TOOL_UPDATES: JSON.stringify({
        tools: providers.map((id) => ({
          providerId: id,
          tool: tools[id]?.path,
          feed: feed.url(id),
        })),
        delayMs: 500,
        limitMs: 10_000,
        questionMs: 1500,
      }),
    },
  }));
}

test.beforeAll(async () => {
  feed = await startFeed({ demo: LATEST, claude: LATEST, codex: LATEST });
  standIn('demo', 'steps');
  standIn('claude', 'clean');
  standIn('codex', 'clean');
  await launch(TOOLS, join(RUN, 'data'));
});

test.afterAll(async () => {
  await app?.close();
  await feed?.close();
  removeDir(RUN);
});

const dialog = (): Locator => page.getByRole('dialog', { name: 'Settings' });
const card = (id: string): Locator =>
  dialog().locator('.ui-settings-card', {
    has: page.locator(`[id="settings-row-accounts-${id}"]`),
  });
const line = (id: string): Locator => card(id).locator('.tu-block [role="status"]');
const toasts = (): Locator => page.locator('.ui-toast');
/** How a stand-in was called, in order. */
const calls = (id: string): string[] => {
  try {
    return readFileSync(tools[id]?.callsFile ?? '', 'utf8')
      .split(/\r?\n/)
      .map((entry) => entry.trim())
      .filter((entry) => entry !== '');
  } catch {
    return [];
  }
};
/** Back to the older version, so the check finds an update again. */
async function again(id: string, kind: StandInKind): Promise<StandInTool> {
  const tool = standIn(id, kind);
  await dialog()
    .locator('[id="settings-row-accounts-last-check"]')
    .getByRole('button', { name: 'Search now' })
    .click();
  await expect(card(id).locator('[data-update]')).toHaveText(`${INSTALLED} → ${LATEST}`);
  return tool;
}

/** Nothing of a terminal anywhere in the window. */
async function noTerminal(): Promise<void> {
  await expect(page.locator('.xterm, .tu-terminal')).toHaveCount(0);
}

test('one notice counts the updates and offers to update them all', async () => {
  const notice = toasts().filter({ hasText: '3 tools have updates' });
  await expect(notice).toHaveCount(1, { timeout: 30_000 });
  expect([...feed.requests].sort()).toEqual(['/claude', '/codex', '/demo']);
  await expect(notice.getByRole('button', { name: 'Update all' })).toBeVisible();
  // Only `--version` ran: nothing was updated before it was asked for.
  for (const id of TOOLS) expect(calls(id)).toEqual(['--version']);
});

test('Update all runs them one after another, each with its own line, no terminal', async () => {
  await toasts().getByRole('button', { name: 'Update all' }).click();
  // Accounts is not on screen: one notice says how they went.
  const ended = toasts().filter({ hasText: '3 tools updated' });
  await expect(ended).toHaveCount(1, { timeout: 60_000 });
  await noTerminal();
  // Each ran its own command once, then was read again.
  for (const id of TOOLS) expect(calls(id)).toEqual(['--version', 'update', '--version']);
  await ended.getByRole('button', { name: 'Show' }).click();
  await expect(dialog()).toBeVisible();
  // The head carries the new version; the line under it only says it went well.
  for (const id of TOOLS) {
    await expect(line(id)).toHaveText('Updated');
    await expect(card(id).locator('.ui-settings-detail').first()).toHaveText(LATEST);
  }
});

test('leaving Accounts puts the updated lines away', async () => {
  await page.keyboard.press('Escape');
  await expect(dialog()).toHaveCount(0);
  await page.keyboard.press('Control+,');
  await expect(dialog()).toBeVisible();
  for (const id of TOOLS) await expect(card(id).locator('.tu-block')).toHaveCount(0);
});

test('Update shows the percent the tool reports, then the new version', async () => {
  await again('demo', 'steps');
  await card('demo').getByRole('button', { name: 'Update', exact: true }).click();
  await expect(line('demo')).toHaveText(/^Updating…/);
  await expect(line('demo')).toHaveText(/^Updating… \d+ %$/, { timeout: 20_000 });
  await noTerminal();
  await expect(line('demo')).toHaveText('Updated', { timeout: 30_000 });
  await expect(card('demo').locator('.ui-settings-detail').first()).toHaveText(LATEST);
  // A quiet line: nothing to press, it goes when Accounts is left.
  await expect(card('demo').locator('.tu-block').getByRole('button')).toHaveCount(0);
});

/** Each failure: what failed, the one thing to do, Try again or not, the command or not. */
const failures: [
  StandInKind,
  string,
  string,
  { retry: boolean; command: boolean; code: boolean },
][] = [
  [
    'elevation',
    'Needs administrator rights',
    'Copy the command and run it in PowerShell as administrator',
    { retry: false, command: true, code: true },
  ],
  [
    'locked',
    'In use by another program',
    'Close Claude Code where it is open, then try again',
    { retry: true, command: true, code: true },
  ],
  [
    'network',
    'No network connection',
    'Check the connection, then try again',
    { retry: true, command: true, code: true },
  ],
  [
    'missing',
    'Could not find npm',
    'Install Node.js, which includes npm, then restart Complot',
    { retry: false, command: false, code: false },
  ],
  [
    'question',
    'It asked a question',
    'Run it in PowerShell to answer it',
    { retry: false, command: true, code: false },
  ],
  [
    'hang',
    'Took more than 10 s',
    'Try again, or run it in PowerShell',
    { retry: true, command: true, code: false },
  ],
];

for (const [kind, words, fix, offers] of failures) {
  test(`a failure is words and one action: ${kind}`, async () => {
    const tool = await again('claude', kind);
    const release = kind === 'locked' ? await holdFile(tool.target) : () => undefined;
    try {
      await card('claude').getByRole('button', { name: 'Update', exact: true }).click();
      await expect(line('claude')).toHaveText(words, { timeout: 30_000 });
      const block = card('claude').locator('.tu-block');
      // What to do, with its verb.
      await expect(block.locator('.tu-fix')).toHaveText(fix);
      await expect(block.getByRole('button', { name: 'Try again' })).toHaveCount(
        offers.retry ? 1 : 0,
      );
      // The tool's own command on one line, to copy for PowerShell; none when it would fail
      // the same way.
      const command = block.locator('.tu-command');
      await expect(command).toHaveCount(offers.command ? 1 : 0);
      await expect(block.getByRole('button', { name: 'Copy the PowerShell command' })).toHaveCount(
        offers.command ? 1 : 0,
      );
      if (offers.command) {
        await expect(command).toHaveText(/^& '.+claude\.cmd' update$/);
        const height = await command.evaluate((element) => element.getBoundingClientRect().height);
        const line = await command.evaluate((element) =>
          parseFloat(getComputedStyle(element).lineHeight),
        );
        expect(height).toBeLessThanOrEqual(line + 1);
      }
      // No exit code on the card: it is in Details, with the whole command and the output.
      await expect(block.getByText(/Exit code/)).toHaveCount(0);
      const details = block.locator('.tu-details');
      await expect(details.locator('.tu-output')).toBeHidden();
      await details.getByRole('button', { name: 'Details' }).click();
      await expect(details.locator('.tu-full-command')).toHaveText(/^& '.+claude\.cmd' update$/);
      await expect(details.locator('.tu-output')).toBeVisible();
      await expect(details.locator('.tu-output')).not.toHaveText('');
      await expect(details.locator('.tu-exit')).toHaveCount(offers.code ? 1 : 0);
      await noTerminal();
      await block.getByRole('button', { name: 'Close' }).click();
      await expect(block).toHaveCount(0);
      // Still the older version: Update is back.
      await expect(
        card('claude').getByRole('button', { name: 'Update', exact: true }),
      ).toBeVisible();
    } finally {
      release();
    }
  });
}

test('with the switch off nothing is read and the card says nothing about updates', async () => {
  const asked = feed.requests.length;
  await again('codex', 'clean');
  const toggle = dialog().locator('[id="settings-row-accounts-check-tools"]').getByRole('switch');
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await expect(card('codex').getByRole('button', { name: 'Update', exact: true })).toHaveCount(0);
  await expect(dialog().locator('[id="settings-row-accounts-last-check"]')).toHaveCount(0);
  await page.waitForTimeout(1500);
  expect(feed.requests.length).toBe(asked + 3);
});

test('an update waits for a running thread of its tool, says so, and runs once it ends', async () => {
  await app?.close();
  app = undefined;
  standIn('demo', 'clean');
  await launch(['demo'], join(RUN, 'data-demo'));
  await expect(toasts().filter({ hasText: '1 tool has an update' })).toHaveCount(1, {
    timeout: 30_000,
  });
  // A thread of the demo tool that keeps working until it is stopped.
  await page.keyboard.press('Control+k');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await palette.getByRole('combobox').fill('no project');
  await palette.getByRole('option', { name: 'New thread, no project' }).click();
  await page.locator('.code-main [role="textbox"]').click();
  await page.keyboard.type('pictures hold');
  await page.keyboard.press('Enter');
  const stop = page.locator('.code-main').getByRole('button', { name: 'Stop' }).first();
  await expect(stop).toBeVisible({ timeout: 20_000 });
  try {
    // Accounts on screen says what the notice counted, each card with its Update: the notice
    // is put away, not left repeating them.
    await page.keyboard.press('Control+,');
    await dialog().locator('.settings-nav-item[data-page="accounts"]').click();
    await expect(toasts().filter({ hasText: '1 tool has an update' })).toHaveCount(0);
    // Asked for while the tool is working: it waits, and says for what, by the thread's title.
    await card('demo').getByRole('button', { name: 'Update', exact: true }).click();
    await expect(line('demo')).toHaveText('Updates when “pictures hold” finishes');
    await expect(card('demo').getByRole('button', { name: 'Cancel' })).toBeVisible();
    await page.waitForTimeout(1000);
    expect(calls('demo')).toEqual(['--version']);

    // The thread ends: the update runs, then says the new version.
    await page.keyboard.press('Escape');
    await stop.click();
    await page.keyboard.press('Control+,');
    await expect(line('demo')).toHaveText('Updated', { timeout: 30_000 });
    expect(calls('demo')).toEqual(['--version', 'update', '--version']);
  } finally {
    // A thread still working would hold the app's quit on its question.
    await page.keyboard.press('Escape');
    if (await stop.isVisible()) await stop.click();
  }
});
