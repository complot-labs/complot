import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type ElectronApplication, expect, type Locator, type Page, test } from '@playwright/test';
import { launchApp, ROOT, removeDir } from '../../scripts/lib/app.ts';
import { type StandInNpm, writeStandInNpm } from '../../scripts/lib/standin-npm.ts';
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
 * nothing leaves this computer.
 *
 * Each update is a row at the foot of the left column, above Settings; Update runs it right
 * there, in the background, with a bar: no terminal anywhere, and no command outside Details.
 */

test.describe.configure({ mode: 'serial' });

const INSTALLED = '2.3.2';
const LATEST = '2.4.5';
const PLAN = join(ROOT, 'src/host/sessions/drivers/claude/fixtures/constructed-plan.json');
const CODEX = join(ROOT, 'src/host/sessions/drivers/codex/fixtures/one-word.jsonl');
const RUN = join(ROOT, '.tmp', `tool-updates-${process.pid}`);
const DATA = join(RUN, 'data');
const TOOLS = ['demo', 'claude', 'codex'];

let feed: Feed;
/** What the feed answers, per address: read at every request, so a test may change it. */
const VERSIONS: Record<string, string> = { demo: LATEST, claude: LATEST, codex: LATEST };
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

async function launch(
  providers: readonly string[],
  dataDir: string,
  settings: Readonly<Record<string, unknown>> = {},
  next: Readonly<Record<string, string>> = {},
  extra: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {},
): Promise<void> {
  mkdirSync(dataDir, { recursive: true });
  ({ app, page } = await launchApp({
    dataDir,
    settings: { 'appearance.theme': 'dark', ...settings },
    env: {
      COMPLOT_PROVIDERS: providers.join(','),
      COMPLOT_TEST_CLAUDE_REPLAY: PLAN,
      COMPLOT_TEST_CODEX_REPLAY: CODEX,
      COMPLOT_TEST_TOOL_UPDATES: JSON.stringify({
        tools: providers.map((id) => ({
          providerId: id,
          tool: tools[id]?.path,
          feed: feed.url(id),
          ...(next[id] === undefined ? {} : { next: next[id] }),
          ...extra[id],
        })),
        delayMs: 500,
        limitMs: 15_000,
        questionMs: 1500,
      }),
    },
  }));
}

test.beforeAll(async () => {
  feed = await startFeed(VERSIONS);
  standIn('demo', 'steps');
  standIn('claude', 'clean');
  standIn('codex', 'clean');
  await launch(TOOLS, DATA);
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
/** The rows' container at the foot of the left column of the section on screen. */
const column = (): Locator => page.locator('.shell-section:not([hidden]) .tu-rows');
const row = (name: string): Locator =>
  column().locator('.tu-row', {
    has: page.locator('.tu-row-name').getByText(name, { exact: true }),
  });
const rowLine = (name: string): Locator => row(name).locator('.tu-row-line');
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

async function openAccounts(): Promise<void> {
  if (!(await dialog().isVisible())) await page.keyboard.press('Control+,');
  await dialog().locator('.settings-nav-item[data-page="accounts"]').click();
}

async function closeSettings(): Promise<void> {
  await page.keyboard.press('Escape');
  await expect(dialog()).toHaveCount(0);
}

/** Back to the older version, so the check finds an update again (from Accounts). */
async function again(id: string, kind: StandInKind): Promise<StandInTool> {
  const tool = standIn(id, kind);
  await openAccounts();
  const asked = feed.requests.length;
  await dialog()
    .locator('[id="settings-row-accounts-last-check"]')
    .getByRole('button', { name: 'Search now' })
    .click();
  // The search has read every feed: what the card says now is what it found.
  await expect.poll(() => feed.requests.length).toBeGreaterThanOrEqual(asked + TOOLS.length);
  await expect(card(id).locator('[data-update]')).toHaveText(`${INSTALLED} → ${LATEST}`);
  return tool;
}

/** Nothing of a terminal anywhere in the window. */
async function noTerminal(): Promise<void> {
  await expect(page.locator('.xterm, .tu-terminal')).toHaveCount(0);
}

/**
 * No command outside Details, and nothing monospace on a row or a card's face: every piece of
 * text in them is in the interface's own face.
 */
async function calmFaces(): Promise<void> {
  const found = await page.evaluate(() => {
    const mono = getComputedStyle(document.documentElement)
      .getPropertyValue('--font-mono')
      .split(',')[0]
      ?.trim()
      .replace(/["']/g, '');
    const out: string[] = [];
    for (const root of document.querySelectorAll('.tu-rows, .tu-block')) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        const parent = node.parentElement;
        const text = node.textContent?.trim() ?? '';
        if (parent === null || text === '' || parent.closest('.tu-details-body') !== null) continue;
        if (/\.cmd\b|\bupdate$|@latest/.test(text)) out.push(`command: ${text}`);
        const face = getComputedStyle(parent).fontFamily.split(',')[0]?.trim().replace(/["']/g, '');
        if (mono !== undefined && mono !== '' && face === mono) out.push(`monospace: ${text}`);
      }
    }
    return out;
  });
  expect(found).toEqual([]);
}

test('at start each update is a row above Settings; the column in sight, no notice repeats it', async () => {
  await expect(column().locator('.tu-row')).toHaveCount(3, { timeout: 30_000 });
  expect([...feed.requests].sort()).toEqual(['/claude', '/codex', '/demo']);
  for (const name of ['Demo', 'Claude Code', 'Codex']) {
    await expect(rowLine(name)).toHaveText(`${INSTALLED} → ${LATEST}`);
    await expect(row(name).getByRole('button', { name: 'Update', exact: true })).toBeVisible();
  }
  // Two or more that can run: the container has its head, with Update all.
  const head = column().locator('.tu-rows-head');
  await expect(head).toContainText('Updates');
  await expect(head.getByRole('button', { name: 'Update all' })).toBeVisible();
  // The rows say it: the title bar does not say it again.
  await page.waitForTimeout(500);
  await expect(toasts().filter({ hasText: /have updates|has an update/ })).toHaveCount(0);
  // The rows sit in the column's foot, right above Settings.
  const rows = await column().boundingBox();
  const gear = await page.locator('.shell-section:not([hidden]) .shell-gear').boundingBox();
  expect(rows !== null && gear !== null && rows.y + rows.height <= gear.y + 1).toBe(true);
  // Only `--version` ran: nothing was updated before it was asked for.
  for (const id of TOOLS) expect(calls(id)).toEqual(['--version']);
  await calmFaces();
});

test('Update on a row runs right there: no amount, then the percent, then up to date, then it leaves', async () => {
  const demo = row('Demo');
  await demo.getByRole('button', { name: 'Update', exact: true }).click();
  const bar = demo.getByRole('progressbar');
  await expect(rowLine('Demo')).toHaveText('Updating…');
  await expect(bar).toBeVisible();
  await expect(bar).not.toHaveAttribute('aria-valuenow');
  await expect(demo.locator('.tu-row-amount')).toHaveCount(0);
  // The tool reports a percent: the bar fills, the amount stands at the row's end.
  await expect(demo.locator('.tu-row-amount')).toHaveText(/^\d+ %$/, { timeout: 20_000 });
  await expect(bar).toHaveAttribute('aria-valuenow', /^\d+$/);
  await noTerminal();
  await calmFaces();
  await expect(rowLine('Demo')).toHaveText('Up to date', { timeout: 30_000 });
  const done = Date.now();
  await expect(demo.locator('.tu-row-amount')).toHaveText(LATEST);
  await expect(bar).toHaveCount(0);
  // About four seconds, then the row leaves; the others stay.
  await expect(demo).toHaveCount(0, { timeout: 15_000 });
  const stayed = Date.now() - done;
  expect(stayed).toBeGreaterThan(2500);
  expect(stayed).toBeLessThan(10_000);
  await expect(column().locator('.tu-row')).toHaveCount(2);
  expect(calls('demo')).toEqual(['--version', 'update', '--version']);
  // The rows said it: no notice sums it up.
  await expect(toasts().filter({ hasText: /updated/ })).toHaveCount(0);
});

test('Update all starts every row at once, each with its own bar; the container goes with its last row', async () => {
  // Updates that take a while, so both are seen running at the same moment.
  standIn('claude', 'steps');
  standIn('codex', 'steps');
  await column().locator('.tu-rows-head').getByRole('button', { name: 'Update all' }).click();
  // Neither waits for the other: both say Updating with their own bar, then their own percent.
  for (const name of ['Claude Code', 'Codex']) {
    await expect(rowLine(name)).toHaveText('Updating…');
    await expect(row(name).getByRole('progressbar')).toBeVisible();
  }
  await expect(column().locator('.tu-row .tu-row-amount')).toHaveCount(2, { timeout: 20_000 });
  for (const name of ['Claude Code', 'Codex']) {
    await expect(row(name).getByRole('progressbar')).toBeVisible();
  }
  await calmFaces();
  for (const name of ['Claude Code', 'Codex']) {
    await expect(rowLine(name)).toHaveText('Up to date', { timeout: 30_000 });
  }
  await noTerminal();
  await expect(column()).toHaveCount(0, { timeout: 15_000 });
  for (const id of ['claude', 'codex']) {
    expect(calls(id)).toEqual(['update', '--version']);
  }
  // The card says the new version; the updated lines went with the rows.
  await openAccounts();
  for (const id of ['claude', 'codex']) {
    await expect(card(id).locator('.ui-settings-detail').first()).toHaveText(LATEST);
    await expect(card(id).locator('.tu-block')).toHaveCount(0);
  }
  await closeSettings();
});

test('the close glyph puts a row away for this start; Accounts still offers it', async () => {
  await again('codex', 'clean');
  await closeSettings();
  const codex = row('Codex');
  await expect(codex).toBeVisible();
  await page.mouse.move(700, 300);
  // Nothing to press until the row is reached: the glyph shows on hover and on focus.
  const close = codex.getByRole('button', { name: 'Close' });
  await expect(close).toHaveCSS('opacity', '0');
  await codex.hover();
  await expect(close).toHaveCSS('opacity', '1');
  await close.click();
  await expect(column()).toHaveCount(0);
  // Searched again in the same start: it stays away. Accounts offers it.
  await again('codex', 'clean');
  await expect(card('codex').getByRole('button', { name: 'Update', exact: true })).toBeVisible();
  await closeSettings();
  await expect(column()).toHaveCount(0);
  expect(calls('codex')).toEqual(['--version']);
});

test('a failed row says what failed; Show opens its card in Accounts', async () => {
  await again('claude', 'network');
  await closeSettings();
  const claude = row('Claude Code');
  await claude.getByRole('button', { name: 'Update', exact: true }).click();
  await expect(rowLine('Claude Code')).toHaveText('No network connection', { timeout: 30_000 });
  await expect(claude.locator('.tu-row-glyph')).toBeVisible();
  // One action, Show; the close glyph puts it away.
  await expect(claude.getByRole('button')).toHaveCount(2);
  await expect(claude.getByRole('button', { name: 'Close' })).toHaveCount(1);
  await calmFaces();
  // The row said it: no notice says it again.
  await expect(toasts().filter({ hasText: /failed/ })).toHaveCount(0);
  await claude.getByRole('button', { name: 'Show' }).click();
  await expect(dialog()).toBeVisible();
  await expect(dialog().locator('[id="settings-row-accounts-claude"]')).toBeInViewport();
  await expect(line('claude')).toHaveText('No network connection');
  await expect(card('claude').locator('.tu-fix')).toHaveText(
    'Check the connection, then try again',
  );
  // Closed on the card, the update is offered again, in the row too.
  await card('claude').locator('.tu-block').getByRole('button', { name: 'Close' }).click();
  await expect(card('claude').locator('.tu-block')).toHaveCount(0);
  await closeSettings();
  await expect(
    row('Claude Code').getByRole('button', { name: 'Update', exact: true }),
  ).toBeVisible();
});

/** Each failure on the card: what failed, the one thing to do, and buttons; the rest in Details. */
const failures: [StandInKind, string, string, { retry: boolean; copy: boolean; code: boolean }][] =
  [
    [
      'elevation',
      'Needs administrator rights',
      'Copy the command and run it in PowerShell as administrator',
      { retry: false, copy: true, code: true },
    ],
    [
      'locked',
      'In use by another program',
      'Close Claude Code where it is open, then try again',
      { retry: true, copy: false, code: true },
    ],
    [
      'network',
      'No network connection',
      'Check the connection, then try again',
      { retry: true, copy: false, code: true },
    ],
    [
      'missing',
      'Could not find npm',
      'Install Node.js, which includes npm, then restart Complot',
      { retry: false, copy: false, code: false },
    ],
    [
      'question',
      'It asked a question',
      'Run it in PowerShell to answer it',
      { retry: false, copy: true, code: false },
    ],
    [
      'hang',
      'Took more than 15 s',
      'Try again, or run it in PowerShell',
      { retry: true, copy: true, code: false },
    ],
  ];

for (const [kind, words, fix, offers] of failures) {
  test(`a failure on the card is words and buttons, the command only in Details: ${kind}`, async () => {
    const tool = await again('claude', kind);
    const release = kind === 'locked' ? await holdFile(tool.target) : () => undefined;
    try {
      await card('claude').getByRole('button', { name: 'Update', exact: true }).click();
      await expect(line('claude')).toHaveText(words, { timeout: 30_000 });
      const block = card('claude').locator('.tu-block');
      // The tool's own last line, quoted, with its exit code when it has one: on the face.
      if (offers.code) await expect(block.locator('.tu-said')).toHaveText(/^“.+” · Exit code \d+$/);
      // What to do, with its verb, then buttons only.
      await expect(block.locator('.tu-fix')).toHaveText(fix);
      await expect(block.getByRole('button', { name: 'Try again' })).toHaveCount(
        offers.retry ? 1 : 0,
      );
      const copy = block.getByRole('button', { name: 'Copy command' });
      await expect(copy).toHaveCount(offers.copy ? 1 : 0);
      if (offers.copy) {
        // What would be copied, caught in the page: the computer's clipboard is not touched.
        await page.evaluate(() => {
          const held = window as unknown as { copied: string[] };
          held.copied = [];
          navigator.clipboard.writeText = async (text: string) => {
            held.copied.push(text);
          };
        });
        await copy.click();
        const copied = await page.evaluate(
          () => (window as unknown as { copied: string[] }).copied,
        );
        expect(copied).toHaveLength(1);
        expect(copied[0]).toMatch(/^& '.+claude\.cmd' update$/);
      }
      // The command, what it printed and the exit code: only behind Details, closed at first.
      const details = block.locator('.tu-details');
      await expect(details.locator('.tu-details-body')).toBeHidden();
      await calmFaces();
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

test('the card runs an update with the same bar as the row', async () => {
  await again('demo', 'steps');
  await card('demo').getByRole('button', { name: 'Update', exact: true }).click();
  const block = card('demo').locator('.tu-block');
  const bar = block.getByRole('progressbar');
  await expect(line('demo')).toHaveText('Updating…');
  await expect(bar).not.toHaveAttribute('aria-valuenow');
  await expect(block.locator('.tu-amount')).toHaveText(/^\d+ %$/, { timeout: 20_000 });
  await expect(bar).toHaveAttribute('aria-valuenow', /^\d+$/);
  await calmFaces();
  await expect(line('demo')).toHaveText('Up to date', { timeout: 30_000 });
  await expect(card('demo').locator('.ui-settings-detail').first()).toHaveText(LATEST);
  await noTerminal();
});

test('with the switch off nothing is read, the card says nothing about updates, no row', async () => {
  const asked = feed.requests.length;
  await again('codex', 'clean');
  const toggle = dialog().locator('[id="settings-row-accounts-check-tools"]').getByRole('switch');
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await expect(card('codex').getByRole('button', { name: 'Update', exact: true })).toHaveCount(0);
  await expect(dialog().locator('[id="settings-row-accounts-last-check"]')).toHaveCount(0);
  const read = feed.requests.length;
  await page.waitForTimeout(1500);
  expect(read).toBe(asked + 3);
  expect(feed.requests.length).toBe(read);
  await closeSettings();
  await expect(column()).toHaveCount(0);
});

test('the next start shows every update again; with the column closed one notice says it, and Show opens the column', async () => {
  await app?.close();
  app = undefined;
  for (const id of TOOLS) standIn(id, 'clean');
  // The same data as before: a new start of the same app, the column closed.
  await launch(TOOLS, DATA, {
    'toolUpdates.check': true,
    'workspace.sidebarCollapsed': true,
  });
  const notice = toasts().filter({ hasText: '3 tools have updates' });
  await expect(notice).toHaveCount(1, { timeout: 30_000 });
  await expect(column()).not.toBeVisible();
  await notice.getByRole('button', { name: 'Show' }).click();
  // The column comes with its rows, Codex among them: put away only until this start.
  await expect(column().locator('.tu-row')).toHaveCount(3);
  await expect(row('Codex')).toBeVisible();
  await expect(notice).toHaveCount(0);
});

test('an update waits for a running thread of its tool, can be cancelled, and runs once it ends', async () => {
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
    const demo = row('Demo');
    // Asked for while the tool is working: it waits, and says for what, by the thread's title.
    await demo.getByRole('button', { name: 'Update', exact: true }).click();
    await expect(rowLine('Demo')).toHaveText('Waits for “pictures hold”');
    // Cancelled, it offers Update again; nothing ran.
    await demo.getByRole('button', { name: 'Cancel' }).click();
    await expect(rowLine('Demo')).toHaveText(`${INSTALLED} → ${LATEST}`);
    await demo.getByRole('button', { name: 'Update', exact: true }).click();
    await expect(demo.getByRole('button', { name: 'Cancel' })).toBeVisible();
    await page.waitForTimeout(1000);
    expect(calls('demo')).toEqual(['--version']);

    // The thread ends: the update runs there, says it is up to date, and leaves.
    await stop.click();
    await expect(rowLine('Demo')).toHaveText('Up to date', { timeout: 30_000 });
    await expect(demo).toHaveCount(0, { timeout: 15_000 });
    expect(calls('demo')).toEqual(['--version', 'update', '--version']);
    await noTerminal();
  } finally {
    // A thread still working would hold the app's quit on its question.
    if (await stop.isVisible()) await stop.click();
  }
});

test('a newer major is told on its row and its card, with no Update and the maker’s command to copy', async () => {
  await app?.close();
  app = undefined;
  for (const id of TOOLS) standIn(id, 'clean');
  // Nothing newer in the install's own feed; its maker's other feed names major 3, and the
  // stand-in is checked with major 1 (it runs 2).
  for (const id of TOOLS) VERSIONS[id] = INSTALLED;
  VERSIONS['demo-next'] = '3.0.0';
  await launch(TOOLS, join(RUN, 'data-major'), {}, { demo: feed.url('demo-next') });
  const demo = row('Demo');
  await expect(rowLine('Demo')).toHaveText('Version 3 is out, not yet checked with Complot', {
    timeout: 30_000,
  });
  await expect(column().locator('.tu-row')).toHaveCount(1);
  await expect(demo.getByRole('button', { name: 'Update', exact: true })).toHaveCount(0);
  await expect(column().locator('.tu-rows-head')).toHaveCount(0);
  await calmFaces();
  await demo.getByRole('button', { name: 'Show' }).click();
  await expect(dialog()).toBeVisible();
  const block = card('demo').locator('.tu-block');
  await expect(block.locator('[role="status"]')).toHaveText(
    'Demo 3 is out. Complot has not been checked with it yet.',
  );
  await expect(block.locator('.tu-fix')).toHaveText(
    'Its first start converts Demo’s saved data for Demo 3',
  );
  await expect(block.getByRole('button', { name: 'Copy command' })).toBeVisible();
  await expect(card('demo').getByRole('button', { name: 'Update', exact: true })).toHaveCount(0);
  await calmFaces();
  // Told, never run.
  expect(calls('demo')).toEqual(['--version']);
  await closeSettings();
});

/**
 * The move to a newer major Complot was checked with (OpenCode 1 to 2), against a stand-in npm
 * (`writeStandInNpm`): the demo tool at 1.19.6, its maker's other feed at 2.5.1, checked with
 * major 2. With `TOOL_UPDATES_SHOTS=<folder>` the steps also leave their pictures there (dark,
 * English, 1280 × 800) with an `index.txt`.
 */
const SHOTS = process.env.TOOL_UPDATES_SHOTS;
const shotIndex: string[] = [];
let npm: StandInNpm;

async function moveLaunch(data: string): Promise<void> {
  await app?.close();
  app = undefined;
  for (const id of TOOLS) standIn(id, 'clean');
  tools.demo = writeStandIn(join(RUN, 'tools'), 'clean', {
    from: '1.19.6',
    to: '2.5.1',
    name: 'demo',
  });
  for (const id of TOOLS) VERSIONS[id] = INSTALLED;
  VERSIONS.demo = '1.19.6';
  VERSIONS['demo-next'] = '2.5.1';
  npm = writeStandInNpm(join(RUN, `npm-${data}`), tools.demo.versionFile);
  const move = {
    npm: npm.path,
    prefix: join(RUN, 'prefix'),
    from: 'standin-old',
    to: '@standin/cli',
  };
  await launch(
    TOOLS,
    join(RUN, data),
    {},
    { demo: feed.url('demo-next') },
    { demo: { checked: 2, move } },
  );
  // `launch` set it again: read it as such, not as the `undefined` written above.
  const started = app as ElectronApplication | undefined;
  if (SHOTS !== undefined) {
    await started?.evaluate(
      ({ BrowserWindow }, size) => {
        const win = BrowserWindow.getAllWindows()[0];
        win?.unmaximize();
        win?.setContentSize(size.width, size.height);
        win?.center();
      },
      { width: 1280, height: 800 },
    );
  }
}

async function shot(name: string, what: string): Promise<void> {
  if (SHOTS === undefined) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.mouse.move(2, 2);
  await page.waitForTimeout(350);
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
  shotIndex.push(`${name}.png  ${what}`);
  writeFileSync(join(SHOTS, 'index.txt'), `${shotIndex.join('\n')}\n`);
}

const confirmBox = (): Locator => page.getByRole('alertdialog', { name: 'Update Demo to 2.5.1?' });
const majorBlock = (): Locator => card('demo').locator('.tu-block');
const versionOf = (): string => readFileSync(tools.demo?.versionFile ?? '', 'utf8').trim();

async function openMove(): Promise<void> {
  await expect(rowLine('Demo')).toHaveText('Version 2 is out', { timeout: 30_000 });
  await row('Demo').getByRole('button', { name: 'Show' }).click();
  await expect(dialog()).toBeVisible();
  await expect(majorBlock().locator('[role="status"]')).toHaveText('Demo 2 is out');
  await expect(majorBlock().locator('.tu-fix')).toHaveText(
    'Its first start converts Demo’s saved data for Demo 2',
  );
}

async function confirmMove(): Promise<void> {
  await majorBlock().getByRole('button', { name: 'Update', exact: true }).click();
  await expect(confirmBox()).toBeVisible();
  await confirmBox().getByRole('button', { name: 'Update', exact: true }).click();
  await expect(confirmBox()).toHaveCount(0);
}

test('a newer major Complot was checked with asks first; Cancel changes nothing; the move runs its steps', async () => {
  await moveLaunch('data-move');
  await openMove();
  await expect(majorBlock().getByRole('button', { name: 'Copy command' })).toHaveCount(0);
  await calmFaces();
  await shot(
    'major-update',
    'The Accounts card of a tool with a newer major Complot was checked with (the demo tool at 1.19.6, its next major 2.5.1): "Demo 2 is out", what its first start does to the saved data, and Update',
  );

  await majorBlock().getByRole('button', { name: 'Update', exact: true }).click();
  await expect(confirmBox()).toBeVisible();
  await expect(confirmBox().locator('.ui-dialog-text')).toHaveText(
    'Its first start converts Demo’s saved data, and your conversations are kept. This cannot be undone: Demo 1 does not open what Demo 2 saves.',
  );
  await shot(
    'major-confirm',
    'The confirmation before the move: its title, that the data is converted and the conversations kept, and that it cannot be undone; Cancel and Update',
  );
  await confirmBox().getByRole('button', { name: 'Cancel' }).click();
  await expect(confirmBox()).toHaveCount(0);
  // Cancel leaves the row, the card and the install exactly as they were.
  await expect(majorBlock().locator('[role="status"]')).toHaveText('Demo 2 is out');
  await expect(rowLine('Demo')).toHaveText('Version 2 is out');
  expect(npm.calls()).toEqual([]);
  expect(versionOf()).toBe('1.19.6');

  const asked = calls('demo').filter((call) => call === '--version').length;
  await confirmMove();
  await expect(card('demo').locator('.tu-block [role="status"]')).toHaveText('Up to date', {
    timeout: 30_000,
  });
  const prefix = join(RUN, 'prefix');
  expect(npm.calls()).toEqual([
    `uninstall -g --prefix ${prefix} standin-old`,
    `install -g --prefix ${prefix} @standin/cli@2.5.1`,
  ]);
  expect(versionOf()).toBe('2.5.1');
  await expect(row('Demo').locator('.tu-row-amount')).toHaveText('2.5.1');
  // The tool was asked again after the steps: its version, the way its probe reads it.
  expect(calls('demo').filter((call) => call === '--version').length).toBeGreaterThan(asked);
  await closeSettings();
});

test('a move whose install fails puts the old version back and says so; when that fails too, the line that does it', async () => {
  await moveLaunch('data-move-failed');
  npm.fail({ install: true });
  await openMove();
  await confirmMove();
  const block = card('demo').locator('.tu-block');
  await expect(block.locator('[role="status"]')).toHaveText('No network connection', {
    timeout: 30_000,
  });
  await expect(block.locator('.tu-said')).toHaveText('“npm error network aborted” · Exit code 1');
  await expect(block.locator('.tu-fix')).toHaveText([
    'Demo 1.19.6 was put back',
    'Check the connection, then try again',
  ]);
  const prefix = join(RUN, 'prefix');
  expect(npm.calls()).toEqual([
    `uninstall -g --prefix ${prefix} standin-old`,
    `install -g --prefix ${prefix} @standin/cli@2.5.1`,
    `install -g --prefix ${prefix} --prefer-offline standin-old@1.19.6`,
  ]);
  expect(versionOf()).toBe('1.19.6');
  await calmFaces();
  await shot(
    'major-put-back',
    'The card after the install of the newer major failed: no network, the failed step’s own last line and exit code, and "Demo 1.19.6 was put back"',
  );

  // Closed, the newer major's Update is back; this time the old version cannot come back either.
  await block.getByRole('button', { name: 'Close' }).click();
  npm.fail({ install: true, restore: true });
  await confirmMove();
  await expect(block.locator('.tu-fix')).toHaveText(
    ['Demo 1.19.6 could not be put back', 'Run this in PowerShell to put Demo back'],
    { timeout: 30_000 },
  );
  await expect(block.getByRole('button', { name: 'Copy command' })).toBeVisible();
  await expect(block.getByRole('button', { name: 'Try again' })).toHaveCount(0);
  await closeSettings();
});
