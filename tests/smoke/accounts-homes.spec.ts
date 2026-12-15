import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { type ElectronApplication, expect, type Locator, type Page, test } from '@playwright/test';
import { launchApp, ROOT, removeDir } from '../../scripts/lib/app.ts';

/**
 * More than one account of a tool, in the real built app, with nothing real signed in to: the
 * demo tool stands in for Claude Code, Codex and Grok (`stand-ins.ts`), and the stand-in sign-in
 * program (`scripts/lib/standin-signin.mjs`) for each tool's own sign-in and sign-out, started
 * in the home the app made for the added account (the variable each maker documents). The test
 * plays the browser's part by writing the program's `approve-home` file. Every address is
 * invented.
 */

const STAND_IN = join(ROOT, 'scripts', 'lib', 'standin-signin.mjs');
const OWN = 'ana.lopez@example.com';
const ADDED = 'bruno.diaz@example.com';
const ADDED_CODEX = 'carla.ruiz@example.com';

const TOOLS = {
  claude: { name: 'Claude Code', kind: 'page', plan: 'Claude Pro' },
  codex: { name: 'Codex', kind: 'code', plan: 'Plus' },
  grok: { name: 'Grok', kind: 'page', plan: 'SuperGrok' },
} as const;

function setUp() {
  const base = join(ROOT, '.tmp');
  mkdirSync(base, { recursive: true });
  const root = mkdtempSync(join(base, 'accounts-homes-'));
  const dataDir = join(root, 'data');
  const folder = (id: string): string => join(root, 'signin', id);
  const standIns: Record<string, object> = {};
  const signIn: Record<string, { script: string; args: string[] }> = {};
  for (const [id, tool] of Object.entries(TOOLS)) {
    mkdirSync(folder(id), { recursive: true });
    // The tool's own account is signed in already, in its own home.
    writeFileSync(
      join(folder(id), 'account.json'),
      JSON.stringify({ label: OWN, plan: tool.plan }),
    );
    standIns[id] = {
      name: tool.name,
      accountFile: join(folder(id), 'account.json'),
      reason: `${tool.name} is not signed in`,
    };
    signIn[id] = { script: STAND_IN, args: [tool.kind, folder(id), OWN, tool.plan] };
  }
  const env = {
    COMPLOT_PROVIDERS: ['demo', ...Object.keys(standIns)].join(','),
    COMPLOT_TEST_STAND_INS: JSON.stringify(standIns),
    COMPLOT_TEST_SIGN_IN: JSON.stringify({ tools: signIn, quietMs: 300, limitMs: 120_000 }),
  };
  return { root, dataDir, folder, env };
}

/** Every file under a folder, read as text, for what must never be in it. */
function everyText(dir: string, skip: (path: string) => boolean = () => false): string {
  if (!existsSync(dir)) return '';
  let out = '';
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (skip(path)) continue;
    out += statSync(path).isDirectory()
      ? everyText(path, skip)
      : readFileSync(path).toString('latin1');
  }
  return out;
}

const settings = (page: Page): Locator => page.getByRole('dialog', { name: 'Settings' });
const card = (page: Page, id: string): Locator =>
  settings(page)
    .locator('.ui-settings-card')
    .filter({ has: page.locator(`[id="settings-row-accounts-${id}"]`) });

async function openAccounts(page: Page): Promise<void> {
  await page.keyboard.press('Control+,');
  await expect(settings(page)).toBeVisible();
  await settings(page).locator('.settings-nav-item[data-page="accounts"]').click();
}

async function closeSettings(page: Page): Promise<void> {
  await page.keyboard.press('Escape');
  await expect(settings(page)).toHaveCount(0);
}

/** Add account on a tool's card, through its own sign-in in the new home; the home's id. */
async function addAccount(page: Page, id: string, folder: string): Promise<string> {
  const tool = card(page, id);
  const before = await tool.locator('[data-account-home]').count();
  await tool.locator(`[data-add-account="${id}"]`).click();
  const row = tool.locator('[data-account-home]').nth(before);
  await expect(row).toBeVisible();
  const flow = tool.locator(`[data-sign-in-block="${id}"]`);
  await expect(flow).toHaveAttribute('data-sign-in-phase', 'waiting', { timeout: 20_000 });
  // The browser's part, for the added account only.
  writeFileSync(join(folder, 'approve-home'), '');
  await expect(row).toHaveAttribute('data-home-state', 'ready', { timeout: 20_000 });
  const home = await row.getAttribute('data-account-home');
  if (home === null) throw new Error('no home id');
  return home;
}

test('add an account, start a thread in it, its own usage, then remove it', async () => {
  const { root, dataDir, folder, env } = setUp();
  let app: ElectronApplication | undefined;
  try {
    let page: Page;
    ({ app, page } = await launchApp({
      dataDir,
      settings: { 'workspace.section': 'code', 'code.lastProvider': 'claude' },
      env,
    }));

    await openAccounts(page);
    // Antigravity, Cursor and OpenCode are not here; the three that can are offered Add account,
    // with what a new home starts without said once, beside it.
    for (const id of Object.keys(TOOLS)) {
      await expect(card(page, id).locator(`[data-add-account="${id}"]`)).toBeVisible();
    }
    await expect(card(page, 'claude').locator('[data-add-account-block]')).toContainText(
      "Starts with none of the first account's settings, instructions or history.",
    );

    // Claude Code: a second account, signed in by the tool's own sign-in in its own home.
    writeFileSync(join(folder('claude'), 'next-address'), ADDED);
    const claudeHome = await addAccount(page, 'claude', folder('claude'));
    const claudeRow = card(page, 'claude').locator(`[data-account-home="${claudeHome}"]`);
    await expect(claudeRow.locator('.acc-address-text')).toHaveText('bru…@example.com');
    await expect(claudeRow).toContainText('Claude Pro');
    // Its usage is its own (the stand-in's added account reads 33 %), never the first account's.
    const claudeCard = card(page, 'claude');
    await expect(claudeCard.locator('[data-home-usage]')).toContainText('33 %', {
      timeout: 20_000,
    });
    await expect(claudeCard.locator('.settings-usages:not([data-home-usage])')).not.toContainText(
      '33 %',
    );
    expect(readFileSync(join(folder('claude'), 'calls.txt'), 'utf8')).toContain(
      'start page in an added home',
    );
    // The first account is the tool's own home, never moved: its file is where it was.
    expect(JSON.parse(readFileSync(join(folder('claude'), 'account.json'), 'utf8')).label).toBe(
      OWN,
    );
    const claudeFolder = join(dataDir, 'accounts', 'claude', claudeHome);
    expect(existsSync(join(claudeFolder, 'account.json'))).toBe(true);

    // Codex and Grok, the same way. Grok's home never holds a program of its own.
    writeFileSync(join(folder('codex'), 'next-address'), ADDED_CODEX);
    const codexHome = await addAccount(page, 'codex', folder('codex'));
    await expect(
      card(page, 'codex').locator(`[data-account-home="${codexHome}"] .acc-address-text`),
    ).toHaveText('car…@example.com');
    const grokHome = await addAccount(page, 'grok', folder('grok'));
    const grokFolder = join(dataDir, 'accounts', 'grok', grokHome);
    expect(readdirSync(grokFolder)).toEqual(['account.json']);
    expect(existsSync(join(grokFolder, 'bin'))).toBe(false);
    await closeSettings(page);

    // A new thread: its tool has two accounts now, so the composer offers the pick.
    const pick = page.locator('[data-control="account"]');
    await expect(pick).toBeVisible();
    await expect(pick).toContainText('ana…@example.com');
    await pick.click();
    await page.getByRole('menuitemradio', { name: 'bru…@example.com' }).click();
    await expect(pick).toContainText('bru…@example.com');
    await page.locator('.code-main [role="textbox"]').click();
    await page.keyboard.type('whichaccount');
    await page.keyboard.press('Enter');
    await expect(page.getByText('Signed in as bru…@example.com in an added home.')).toBeVisible({
      timeout: 30_000,
    });
    // A thread that has begun says which account it is in.
    await expect(page.locator(`[data-account-mark="${claudeHome}"]`)).toContainText(
      'bru…@example.com',
    );

    // A fork goes on with the conversation, which lives in that account's home: it stays there.
    const said = page.getByText('Signed in as bru…@example.com in an added home.');
    await page.locator('.code-main').getByRole('button', { name: 'Fork from here' }).last().click();
    await expect(
      page
        .locator('.code-main')
        .getByText(/^Fork of/)
        .first(),
    ).toBeVisible();
    await expect(page.locator(`[data-account-mark="${claudeHome}"]`)).toContainText(
      'bru…@example.com',
    );
    await page.locator('.code-main [role="textbox"]').click();
    await page.keyboard.type('whichaccount');
    await page.keyboard.press('Enter');
    await expect(page.getByText(/^Signed in as .+ in (an added|my own) home\.$/)).toHaveCount(2, {
      timeout: 30_000,
    });
    await expect(said).toHaveCount(2);

    // Remove: the tool signs it out in that home, then the folder the app made goes.
    await openAccounts(page);
    await card(page, 'claude').locator(`[data-account-menu="claude:${claudeHome}"]`).click();
    await page.getByRole('menuitem', { name: 'Remove' }).click();
    const confirm = page.getByRole('alertdialog', { name: 'Remove this Claude Code account?' });
    await expect(confirm).toContainText('Claude Code signs it out, and the folder made for it');
    await confirm.getByRole('button', { name: 'Remove' }).click();
    // Settings stays open over it: the row goes once the tool has signed it out.
    await expect(card(page, 'claude')).toBeVisible();
    await expect(card(page, 'claude').locator(`[data-account-home="${claudeHome}"]`)).toHaveCount(
      0,
      { timeout: 20_000 },
    );
    await expect(card(page, 'codex').locator(`[data-account-home="${codexHome}"]`)).toBeVisible();
    expect(readFileSync(join(folder('claude'), 'calls.txt'), 'utf8')).toContain(
      'start logout in an added home',
    );
    expect(existsSync(claudeFolder)).toBe(false);
    // The first account is untouched.
    expect(existsSync(join(folder('claude'), 'account.json'))).toBe(true);
    await closeSettings(page);

    // The thread stays to read, and says why it cannot go on.
    await expect(said.first()).toBeVisible();
    await expect(page.locator('[data-account-mark="removed"]')).toHaveText(
      'Its Claude Code account was removed, so it can only be read',
    );
    await page.locator('.code-main [role="textbox"]').click();
    await page.keyboard.type('hello again');
    await page.keyboard.press('Enter');
    // The host refuses the message with the reason, and it is not sent to any account.
    await expect(
      page.getByRole('alert').filter({ hasText: 'The message was not sent' }),
    ).toContainText('This conversation used a Claude Code account that was removed.', {
      timeout: 10_000,
    });

    // No whole address outside the tools' own homes: not in the app's database, logs or settings.
    await app.close();
    app = undefined;
    const ours = everyText(dataDir, (path) => path === join(dataDir, 'accounts'));
    for (const address of [OWN, ADDED, ADDED_CODEX]) expect(ours).not.toContain(address);
  } finally {
    await app?.close();
    removeDir(root);
  }
});
