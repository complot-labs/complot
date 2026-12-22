import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { type ElectronApplication, expect, type Locator, type Page, test } from '@playwright/test';
import { launchApp, ROOT, removeDir } from '../../scripts/lib/app.ts';

/**
 * More than one account of a tool, in the real built app, with nothing real signed in to: the
 * demo tool stands in for Claude Code, Codex and Grok (`stand-ins.ts`), and the stand-in sign-in
 * program (`scripts/lib/standin-signin.mjs`) for each tool's own sign-in and sign-out, started
 * in the folder the app made for the added account. Each tool's own home is a scratch folder the
 * test makes (its variable set for the app), never a real one. The test plays the browser's part
 * by writing the program's `approve-home` file. Every address is invented.
 */

const STAND_IN = join(ROOT, 'scripts', 'lib', 'standin-signin.mjs');
const OWN = 'ana.lopez@example.com';
const ADDED = 'bruno.diaz@example.com';
const ADDED_CODEX = 'carla.ruiz@example.com';

const TOOLS = {
  claude: { name: 'Claude Code', kind: 'page', plan: 'Claude Pro', variable: 'CLAUDE_CONFIG_DIR' },
  codex: { name: 'Codex', kind: 'code', plan: 'Plus', variable: 'CODEX_HOME' },
  grok: { name: 'Grok', kind: 'page', plan: 'SuperGrok', variable: 'GROK_HOME' },
} as const;

function put(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

function setUp() {
  const base = join(ROOT, '.tmp');
  mkdirSync(base, { recursive: true });
  const root = mkdtempSync(join(base, 'accounts-homes-'));
  const dataDir = join(root, 'data');
  const folder = (id: string): string => join(root, 'signin', id);
  const own = (id: string): string => join(root, 'own', id);
  // The tools' own homes: the person's settings, instructions, servers and conversations.
  put(join(own('claude'), 'settings.json'), JSON.stringify({ model: 'own-model' }));
  put(join(own('claude'), 'CLAUDE.md'), 'Own instructions');
  put(join(own('claude'), 'skills', 'review', 'SKILL.md'), '# review');
  put(join(own('claude'), 'projects', 'C--work', 'earlier.jsonl'), '{}');
  put(
    join(own('claude'), '.claude.json'),
    JSON.stringify({ mcpServers: { docs: { command: 'docs-server' } }, theme: 'own' }),
  );
  put(join(own('codex'), 'config.toml'), 'model = "own-model"');
  put(join(own('codex'), 'AGENTS.md'), 'Own instructions');
  put(join(own('codex'), 'sessions', '2026', '12', '15', 'rollout-earlier.jsonl'), '{}');
  put(join(own('grok'), 'sessions', 'earlier.json'), '{}');
  const standIns: Record<string, object> = {};
  const signIn: Record<string, { script: string; args: string[] }> = {};
  const homes: Record<string, string> = {};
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
      // The first account's 5-hour window, apart from an added account's 33 %.
      used: 70,
    };
    signIn[id] = {
      script: STAND_IN,
      args: [tool.kind, folder(id), OWN, tool.plan, tool.variable, own(id)],
    };
    homes[tool.variable] = own(id);
  }
  const env = {
    ...homes,
    COMPLOT_PROVIDERS: ['demo', ...Object.keys(standIns)].join(','),
    COMPLOT_TEST_STAND_INS: JSON.stringify(standIns),
    COMPLOT_TEST_SIGN_IN: JSON.stringify({ tools: signIn, quietMs: 300, limitMs: 120_000 }),
  };
  return { root, dataDir, folder, own, env };
}

/** Every file under a folder with its text, by relative path (links followed). */
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (at: string) => {
    for (const name of readdirSync(at)) {
      const path = join(at, name);
      if (statSync(path).isDirectory()) walk(path);
      else out[relative(dir, path)] = readFileSync(path, 'utf8');
    }
  };
  walk(dir);
  return out;
}

function sameFile(a: string, b: string): boolean {
  const one = statSync(a, { bigint: true });
  const two = statSync(b, { bigint: true });
  return one.ino === two.ino && one.dev === two.dev;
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

const popover = (page: Page): Locator => page.locator('.usage-popover');

/** The ring's popover, opened by the pointer, on the Claude Code panel. */
async function openUsage(page: Page): Promise<Locator> {
  await page.locator('.usage-indicator[data-provider="claude"]:visible').hover();
  await expect(popover(page)).toBeVisible();
  const panel = popover(page).locator('.usage-panel[data-provider="claude"][data-shown]');
  await expect(panel).toBeVisible();
  return panel;
}

async function send(page: Page, text: string): Promise<void> {
  await page.locator('.code-main [role="textbox"]').click();
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
}

test('an added account is the same tool with another sign-in, switched where usage is seen', async () => {
  const { root, dataDir, folder, own, env } = setUp();
  let app: ElectronApplication | undefined;
  try {
    let page: Page;
    ({ app, page } = await launchApp({
      dataDir,
      settings: { 'workspace.section': 'code', 'code.lastProvider': 'claude' },
      env,
    }));

    await openAccounts(page);
    // Cursor and OpenCode are not here; the three that can are offered Add account,
    // with no line on what a new account would start without: it starts with everything.
    for (const id of Object.keys(TOOLS)) {
      await expect(card(page, id).locator(`[data-add-account="${id}"]`)).toBeVisible();
    }
    await expect(card(page, 'claude').locator('[data-add-account-block]')).toHaveText(
      'Add account',
    );

    // Claude Code: a second account, signed in by the tool's own sign-in in its own folder.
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
    // One account in use: the first one; the other's round mark is empty, Use is its word.
    await expect(claudeCard.locator('[data-in-use="own"]')).toHaveText('In use');
    await expect(claudeRow.locator(`[data-use-account="${claudeHome}"]`)).toHaveAttribute(
      'aria-checked',
      'false',
    );
    await expect(claudeRow.locator('[data-word="use"]')).toHaveText('Use');

    // Its folder keeps only the sign-in; the rest is the tool's own home, linked.
    const claudeFolder = join(dataDir, 'accounts', 'claude', claudeHome);
    expect(existsSync(join(claudeFolder, 'account.json'))).toBe(true);
    expect(existsSync(join(folder('claude'), 'account.json'))).toBe(true);
    for (const name of ['projects', 'skills']) {
      expect(lstatSync(join(claudeFolder, name)).isSymbolicLink()).toBe(true);
    }
    for (const name of ['settings.json', 'CLAUDE.md']) {
      expect(sameFile(join(claudeFolder, name), join(own('claude'), name))).toBe(true);
    }
    // The person's own MCP servers, and nothing else of the first identity file.
    expect(JSON.parse(readFileSync(join(claudeFolder, '.claude.json'), 'utf8'))).toEqual({
      mcpServers: { docs: { command: 'docs-server' } },
    });

    // Codex and Grok, the same way. Codex links; Grok's folder holds its sign-in and nothing of
    // the program.
    writeFileSync(join(folder('codex'), 'next-address'), ADDED_CODEX);
    const codexHome = await addAccount(page, 'codex', folder('codex'));
    await expect(
      card(page, 'codex').locator(`[data-account-home="${codexHome}"] .acc-address-text`),
    ).toHaveText('car…@example.com');
    const codexFolder = join(dataDir, 'accounts', 'codex', codexHome);
    expect(lstatSync(join(codexFolder, 'sessions')).isSymbolicLink()).toBe(true);
    expect(sameFile(join(codexFolder, 'config.toml'), join(own('codex'), 'config.toml'))).toBe(
      true,
    );
    const grokHome = await addAccount(page, 'grok', folder('grok'));
    const grokFolder = join(dataDir, 'accounts', 'grok', grokHome);
    expect(readdirSync(grokFolder)).toContain('account.json');
    expect(existsSync(join(grokFolder, 'bin'))).toBe(false);
    const ownClaude = snapshot(own('claude'));
    await closeSettings(page);

    // No account anywhere in the chat: no pick in the composer, no mark on a thread.
    await expect(page.locator('[data-control="account"]')).toHaveCount(0);
    await send(page, 'whichaccount');
    await expect(
      page.getByText(
        'Signed in as ana…@example.com in my own home. Turn 1 of this conversation. My settings say model own-model.',
      ),
    ).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('[data-account-mark]')).toHaveCount(0);

    // The ring's popover: each account, its plan and its own usage; Use switches at once.
    await expect(page.locator('.usage-indicator[data-provider="claude"]:visible')).toHaveAttribute(
      'aria-label',
      'Claude Code usage 70 %',
    );
    let panel = await openUsage(page);
    await expect(panel.locator('[data-account-block]')).toHaveCount(2);
    await expect(panel.locator('[data-account-block="own"]')).toContainText('ana…@example.com');
    await expect(panel.locator('[data-account-block="own"] [data-in-use="own"]')).toBeVisible();
    const added = panel.locator(`[data-account-block="${claudeHome}"]`);
    await expect(added).toContainText('bru…@example.com');
    await expect(added).toContainText('Claude Pro');
    await expect(added).toContainText('33 %');
    // The pointer travels from the ring to the button: the popover stays.
    await added.locator(`[data-use-account="${claudeHome}"]`).click();
    await expect(added.locator(`[data-in-use="${claudeHome}"]`)).toBeVisible();
    await expect(
      panel.locator('[data-account-block="own"] [data-use-account="own"]'),
    ).toBeVisible();
    // The ring reads the account in use: the added account's fullest window (its weekly 40 %),
    // no longer the first account's 70 %.
    await expect(page.locator('.usage-indicator[data-provider="claude"]:visible')).toHaveAttribute(
      'aria-label',
      'Claude Code usage 40 %',
    );
    await page.mouse.move(4, 400);
    await expect(popover(page)).toHaveCount(0);

    // The same conversation goes on, on the other sign-in, with the person's own settings.
    await send(page, 'whichaccount');
    await expect(
      page.getByText(
        'Signed in as bru…@example.com in an added home. Turn 2 of this conversation. My settings say model own-model.',
      ),
    ).toBeVisible({ timeout: 30_000 });

    // With the keyboard: the ring, the row of tools, then the choice of accounts, one stop: the
    // account in use. The arrows reach the other and use nothing; Enter uses it.
    // Reached with Tab, the ring opens as hover does (its key comes up on it).
    const ring = page.locator('.usage-indicator[data-provider="claude"]:visible');
    await ring.focus();
    await ring.dispatchEvent('keyup', { key: 'Tab' });
    panel = popover(page).locator('.usage-panel[data-provider="claude"][data-shown]');
    await expect(panel).toBeVisible();
    const useOwn = panel.locator('[data-use-account="own"]');
    const useAdded = panel.locator(`[data-use-account="${claudeHome}"]`);
    for (let step = 0; step < 8; step++) {
      await page.keyboard.press('Tab');
      if (await useAdded.evaluate((node) => node === document.activeElement)) break;
    }
    await expect(useAdded).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(useOwn).toBeFocused();
    await expect(useAdded).toBeChecked();
    await page.keyboard.press('Enter');
    await expect(panel.locator('[data-account-block="own"] [data-in-use="own"]')).toBeVisible();
    await page.keyboard.press('Escape');

    // Settings › Accounts has the same Use; the added account in use again, then removed.
    await openAccounts(page);
    await expect(card(page, 'claude').locator('[data-in-use="own"]')).toHaveText('In use');
    await card(page, 'claude').locator(`[data-use-account="${claudeHome}"]`).click();
    await expect(card(page, 'claude').locator(`[data-in-use="${claudeHome}"]`)).toHaveText(
      'In use',
    );
    await card(page, 'claude').locator(`[data-account-menu="claude:${claudeHome}"]`).click();
    await page.getByRole('menuitem', { name: 'Remove' }).click();
    const confirm = page.getByRole('alertdialog', { name: 'Remove this Claude Code account?' });
    await expect(confirm).toContainText(
      'Claude Code signs it out, and the folder made for it is deleted. Its threads stay.',
    );
    await confirm.getByRole('button', { name: 'Remove' }).click();
    await expect(card(page, 'claude').locator(`[data-account-home="${claudeHome}"]`)).toHaveCount(
      0,
      { timeout: 20_000 },
    );
    await expect(card(page, 'codex').locator(`[data-account-home="${codexHome}"]`)).toBeVisible();
    expect(readFileSync(join(folder('claude'), 'calls.txt'), 'utf8')).toContain(
      'start logout in an added home',
    );
    // Its folder is gone, links as links: every file of the tool's own home is still there.
    expect(existsSync(claudeFolder)).toBe(false);
    expect(snapshot(own('claude'))).toEqual(ownClaude);
    expect(existsSync(join(folder('claude'), 'account.json'))).toBe(true);
    // One account again: nothing to mark.
    await expect(card(page, 'claude').locator('[data-in-use]')).toHaveCount(0);
    await closeSettings(page);

    // The conversation goes on, on the account left.
    await send(page, 'whichaccount');
    await expect(
      page.getByText('Signed in as ana…@example.com in my own home. Turn 3 of this conversation.', {
        exact: false,
      }),
    ).toBeVisible({ timeout: 30_000 });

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

test('own account signed out, an added one signed in: the tool is signed in everywhere, and a new conversation sends its turn', async () => {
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
    writeFileSync(join(folder('claude'), 'next-address'), ADDED);
    const claudeHome = await addAccount(page, 'claude', folder('claude'));
    await app.close();
    app = undefined;

    // The tool's own account signs out (its stand-in keeps nobody in its own home).
    removeDir(join(folder('claude'), 'account.json'));
    ({ app, page } = await launchApp({
      dataDir,
      settings: {
        'onboarding.done': false,
        'workspace.section': 'code',
        'code.lastProvider': 'claude',
      },
      env,
    }));

    // The welcome: ready, nobody asked to sign in.
    const welcome = page.getByRole('dialog', { name: 'Welcome to Complot' });
    await expect(welcome).toBeVisible();
    const tool = welcome.locator('[data-tool="claude"]');
    await expect(tool.getByText('Ready', { exact: true })).toBeVisible({ timeout: 20_000 });
    await expect(tool.getByRole('button', { name: 'Sign in' })).toHaveCount(0);
    await expect(tool.getByText('Claude Code is not signed in')).toHaveCount(0);
    await welcome.getByRole('button', { name: 'Skip' }).click();
    await expect(welcome).toHaveCount(0);

    // Settings › Accounts still says the tool's own account is signed out, with its Sign in; the
    // added one is in use.
    await openAccounts(page);
    const claude = card(page, 'claude');
    await expect(claude.locator('[data-sign-in="claude"]')).toBeVisible();
    await expect(claude.getByText('Claude Code is not signed in')).toBeVisible();
    await expect(claude.locator(`[data-in-use="${claudeHome}"]`)).toHaveText('In use');
    await expect(claude.locator('[data-in-use="own"]')).toHaveCount(0);
    await closeSettings(page);

    // The composer: no blocked line, its models, and a new conversation sends its turn.
    const composer = page.locator('.code-main');
    await expect(composer.getByText('Claude Code is not signed in')).toHaveCount(0);
    await expect(composer.locator('[data-control="model"]')).toBeVisible();
    await expect(composer.locator('[role="textbox"]')).toBeVisible();
    await send(page, 'whichaccount');
    await expect(
      page.getByText(
        'Signed in as bru…@example.com in an added home. Turn 1 of this conversation. My settings say model own-model.',
      ),
    ).toBeVisible({ timeout: 30_000 });
  } finally {
    await app?.close();
    removeDir(root);
  }
});

test('Antigravity: one added account in the second store of the same home, used and removed', async () => {
  const base = join(ROOT, '.tmp');
  mkdirSync(base, { recursive: true });
  const root = mkdtempSync(join(base, 'accounts-store-'));
  const dataDir = join(root, 'data');
  const folder = join(root, 'signin', 'antigravity');
  // Antigravity's own home (scratch): the person's settings, a conversation, the first store's flag.
  const own = join(root, 'own', 'antigravity');
  put(join(own, 'settings.json'), JSON.stringify({ model: 'own-model' }));
  put(join(own, 'antigravity-unified-session'), '');
  put(join(own, 'antigravity-cli', 'conversations', 'earlier.pb'), 'earlier');
  // The person's own account, in the first store (the credential store, here a file).
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'account.json'), JSON.stringify({ label: OWN, plan: 'Pro' }));
  const store = join(own, 'antigravity-cli', 'antigravity-oauth-token');
  const env = {
    COMPLOT_PROVIDERS: 'demo,antigravity',
    COMPLOT_TEST_STAND_INS: JSON.stringify({
      antigravity: {
        name: 'Antigravity',
        accountFile: join(folder, 'account.json'),
        storeHome: own,
        reason: 'Antigravity is not signed in',
        used: 70,
      },
    }),
    COMPLOT_TEST_SIGN_IN: JSON.stringify({
      tools: {
        antigravity: {
          script: STAND_IN,
          args: ['antigravity', folder, OWN, 'Pro', 'AGY_CLI_FORCE_FILE_TOKEN_STORAGE', own],
        },
      },
      quietMs: 300,
      limitMs: 120_000,
    }),
  };
  let app: ElectronApplication | undefined;
  try {
    let page: Page;
    ({ app, page } = await launchApp({
      dataDir,
      settings: { 'workspace.section': 'code', 'code.lastProvider': 'antigravity' },
      env,
    }));
    const ownBefore = snapshot(own);

    await openAccounts(page);
    const tool = card(page, 'antigravity');
    await expect(tool.locator('[data-add-account="antigravity"]')).toBeVisible();
    writeFileSync(join(folder, 'next-address'), ADDED);
    const home = await addAccount(page, 'antigravity', folder);
    const row = tool.locator(`[data-account-home="${home}"]`);
    await expect(row.locator('.acc-address-text')).toHaveText('bru…@example.com');
    // Signed in to the second store, in the tool's own home: its file is the only thing added
    // there, the person's own store is untouched, and nothing is linked anywhere.
    expect(readFileSync(store, 'utf8')).toContain(ADDED);
    expect(JSON.parse(readFileSync(join(folder, 'account.json'), 'utf8')).label).toBe(OWN);
    const withStore = snapshot(own);
    delete withStore[relative(own, store)];
    expect(withStore).toEqual(ownBefore);
    expect(readdirSync(join(dataDir, 'accounts', 'antigravity', home))).toEqual([]);
    // One store, one added account: Add account is gone, with no line in its place.
    await expect(tool.locator('[data-add-account="antigravity"]')).toHaveCount(0);
    await expect(tool.locator('[data-add-account-block]')).toHaveCount(0);
    await expect(tool.locator('[data-one-account]')).toHaveCount(0);
    await closeSettings(page);

    // The own account runs first.
    await send(page, 'whichaccount');
    await expect(
      page.getByText('Signed in as ana…@example.com in my own home. Turn 1 of this conversation.', {
        exact: false,
      }),
    ).toBeVisible({ timeout: 30_000 });

    // Use, in the ring's popover: the same conversation goes on, on the added account, with the
    // own home's settings.
    await page.locator('.usage-indicator[data-provider="antigravity"]:visible').hover();
    const panel = popover(page).locator('.usage-panel[data-provider="antigravity"][data-shown]');
    await expect(panel).toBeVisible();
    await expect(panel.locator('[data-account-block]')).toHaveCount(2);
    const added = panel.locator(`[data-account-block="${home}"]`);
    await expect(added).toContainText('bru…@example.com');
    await added.locator(`[data-use-account="${home}"]`).click();
    await expect(added.locator(`[data-in-use="${home}"]`)).toBeVisible();
    await page.mouse.move(4, 400);
    await expect(popover(page)).toHaveCount(0);
    await send(page, 'whichaccount');
    await expect(
      page.getByText(
        'Signed in as bru…@example.com in an added home. Turn 2 of this conversation. My settings say model own-model.',
      ),
    ).toBeVisible({ timeout: 30_000 });

    // Remove, in Settings: its file goes, never the tool's sign-out; the home is as it was.
    await openAccounts(page);
    await expect(tool.locator(`[data-in-use="${home}"]`)).toHaveText('In use');
    await tool.locator(`[data-account-menu="antigravity:${home}"]`).click();
    await page.getByRole('menuitem', { name: 'Remove' }).click();
    const confirm = page.getByRole('alertdialog', { name: 'Remove this Antigravity account?' });
    await expect(confirm).toContainText(
      'Its sign-in is deleted from Antigravity, without signing out your own. Its threads stay.',
    );
    await confirm.getByRole('button', { name: 'Remove' }).click();
    await expect(tool.locator(`[data-account-home="${home}"]`)).toHaveCount(0, {
      timeout: 20_000,
    });
    expect(existsSync(store)).toBe(false);
    expect(snapshot(own)).toEqual(ownBefore);
    expect(readFileSync(join(folder, 'calls.txt'), 'utf8')).not.toContain('logout');
    expect(JSON.parse(readFileSync(join(folder, 'account.json'), 'utf8')).label).toBe(OWN);
    expect(existsSync(join(dataDir, 'accounts', 'antigravity', home))).toBe(false);
    // The store is free again.
    await expect(tool.locator('[data-add-account="antigravity"]')).toBeVisible();
    await closeSettings(page);

    // The conversation goes on, on the own account.
    await send(page, 'whichaccount');
    await expect(
      page.getByText('Signed in as ana…@example.com in my own home. Turn 3 of this conversation.', {
        exact: false,
      }),
    ).toBeVisible({ timeout: 30_000 });
  } finally {
    await app?.close();
    removeDir(root);
  }
});
