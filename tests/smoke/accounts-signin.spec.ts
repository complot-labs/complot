import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { type ElectronApplication, expect, type Locator, type Page, test } from '@playwright/test';
import { launchApp, ROOT, removeDir } from '../../scripts/lib/app.ts';

/**
 * Signing in to a tool from the app, in the real built app, with nothing real signed in to: the
 * demo tool stands in for the tools (`stand-ins.ts`), signed out until a sign-in leaves an
 * account file, and the stand-in sign-in program (`scripts/lib/standin-signin.mjs`) stands in
 * for each tool's own sign-in command, in the shapes the tools print (written by hand from their
 * help and installed files). The test plays the browser's part by writing the program's
 * `approve` file. Every address is invented.
 */

const STAND_IN = join(ROOT, 'scripts', 'lib', 'standin-signin.mjs');

interface Tool {
  readonly name: string;
  /** The stand-in program's kind (`page`, `code`, `choice`, `paste`, `fail`, `hang`, …). */
  readonly kind: string;
  readonly address?: string;
  readonly plan?: string;
}

/** A data folder of its own and a folder per stand-in sign-in, inside this tree. */
function setUp(name: string, tools: Readonly<Record<string, Tool>>, more: object = {}) {
  const base = join(ROOT, '.tmp');
  mkdirSync(base, { recursive: true });
  const root = mkdtempSync(join(base, `${name}-`));
  const dataDir = join(root, 'data');
  const folder = (id: string): string => join(root, 'signin', id);
  const standIns: Record<string, object> = { ...more };
  const signIn: Record<string, { script: string; args: string[] }> = {};
  for (const [id, tool] of Object.entries(tools)) {
    mkdirSync(folder(id), { recursive: true });
    standIns[id] = {
      name: tool.name,
      accountFile: join(folder(id), 'account.json'),
      reason: `${tool.name} is not signed in`,
    };
    signIn[id] = {
      script: STAND_IN,
      args: [tool.kind, folder(id), tool.address ?? 'ana.lopez@example.com', tool.plan ?? 'Plus'],
    };
  }
  const env = {
    COMPLOT_PROVIDERS: ['demo', ...Object.keys(standIns)].join(','),
    COMPLOT_TEST_STAND_INS: JSON.stringify(standIns),
    COMPLOT_TEST_SIGN_IN: JSON.stringify({ tools: signIn, quietMs: 300, limitMs: 120_000 }),
  };
  return { root, dataDir, folder, env };
}

/** The browser's part: the person finished on the page. */
function approve(folder: string): void {
  writeFileSync(join(folder, 'approve'), '');
}

/** Every file under a folder, read as text, for what must never be in it. */
function everyText(dir: string): string {
  if (!existsSync(dir)) return '';
  let out = '';
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    out += statSync(path).isDirectory() ? everyText(path) : readFileSync(path).toString('latin1');
  }
  return out;
}

const block = (scope: Page | Locator, id: string): Locator =>
  scope.locator(`[data-sign-in-block="${id}"]`);

test('the welcome: Sign in beside a signed-out tool, its code shown, an install command kept, nobody made to sign in', async () => {
  const { root, dataDir, folder, env } = setUp('accounts-welcome', {
    codex: { name: 'Codex', kind: 'code', address: 'ana.lopez@example.com', plan: 'Plus' },
  });
  const cursor = {
    cursor: { name: 'Cursor', state: 'notInstalled', reason: 'Cursor is not installed' },
  };
  const standIns = { ...JSON.parse(env.COMPLOT_TEST_STAND_INS), ...cursor };
  let app: ElectronApplication | undefined;
  try {
    let page: Page;
    ({ app, page } = await launchApp({
      dataDir,
      settings: { 'onboarding.done': false },
      env: {
        ...env,
        COMPLOT_PROVIDERS: 'demo,codex,cursor',
        COMPLOT_TEST_STAND_INS: JSON.stringify(standIns),
      },
    }));
    const welcome = page.getByRole('dialog', { name: 'Welcome to Complot' });
    await expect(welcome).toBeVisible();
    const codex = welcome.locator('[data-tool="codex"]');
    await expect(codex.getByText('Codex is not signed in')).toBeVisible();
    // The tool's own sign-in command is not offered for a terminal: the app signs in.
    await expect(codex.locator('.welcome-command')).toHaveCount(0);
    // A tool that is not installed keeps the command that installs it.
    await expect(welcome.locator('[data-tool="cursor"] .welcome-command-text')).toHaveText(
      /cursor\.com\/install/,
    );
    // Nobody has to sign in: Continue is there all along.
    await expect(welcome.getByRole('button', { name: 'Continue' })).toBeEnabled();

    await codex.getByRole('button', { name: 'Sign in' }).click();
    const flow = block(codex, 'codex');
    await expect(flow).toHaveAttribute('data-sign-in-phase', 'waiting', { timeout: 20_000 });
    await expect(flow.locator('[data-sign-in-code]')).toHaveText('WDJB-MJHT');
    await expect(flow.locator('[data-sign-in-page]')).toHaveText('https://auth.example.com/device');
    await expect(flow.getByRole('button', { name: 'Copy code' })).toBeVisible();
    await expect(codex.getByRole('button', { name: 'Sign in' })).toHaveCount(0);
    approve(folder('codex'));
    await expect(codex.getByText('Ready', { exact: true })).toBeVisible({ timeout: 20_000 });
    await expect(flow).toHaveCount(0);
    expect(readFileSync(join(folder('codex'), 'calls.txt'), 'utf8')).toBe('start code\n');
    await welcome.getByRole('button', { name: 'Continue' }).click();
    await expect(welcome.getByText('Threads start in the folder of a project')).toBeVisible();
  } finally {
    await app?.close();
    removeDir(root);
  }
});

test('Settings › Accounts: Sign in to who is in, the tool’s question, Cancel, a failure, the terminal way, the address and the name', async () => {
  const { root, dataDir, folder, env } = setUp(
    'accounts-signin',
    {
      codex: { name: 'Codex', kind: 'page', address: 'julian.work@example.com', plan: 'Plus' },
      grok: { name: 'Grok', kind: 'choice', address: 'julian.home@example.com', plan: 'SuperGrok' },
      cursor: { name: 'Cursor', kind: 'fail' },
      antigravity: { name: 'Antigravity', kind: 'hang' },
    },
    {
      opencode: {
        name: 'OpenCode',
        state: 'signedOut',
        reason: 'OpenCode has no model it can use',
      },
    },
  );
  let app: ElectronApplication | undefined;
  try {
    let page: Page;
    ({ app, page } = await launchApp({ dataDir, env }));
    // The system browser is played by the test: what Open page asks for is kept, nothing opens.
    const stubbed = await app.evaluate(({ shell }) => {
      const opened: string[] = [];
      (globalThis as { __opened?: string[] }).__opened = opened;
      shell.openExternal = async (url: string) => {
        opened.push(url);
      };
      return shell.openExternal.toString().includes('opened.push');
    });
    expect(stubbed).toBe(true);
    await page.evaluate(`window.location.hash = '#/settings/accounts'`);
    const dialog = page.getByRole('dialog', { name: 'Settings' });
    await expect(dialog).toBeVisible();
    const card = (id: string): Locator =>
      dialog
        .locator('.ui-settings-card')
        .filter({ has: page.locator(`[id="settings-row-accounts-${id}"]`) });

    // ── Codex: the page, opened from the app, then who is in ──
    const codex = card('codex');
    await expect(codex.getByText('Codex is not signed in')).toBeVisible();
    await codex.getByRole('button', { name: 'Sign in' }).click();
    await expect(block(codex, 'codex')).toHaveAttribute('data-sign-in-phase', 'waiting', {
      timeout: 20_000,
    });
    await expect(codex.getByText('Finish in the browser')).toBeVisible();
    await codex.getByRole('button', { name: 'Open page' }).click();
    await expect
      .poll(() => app?.evaluate(() => (globalThis as { __opened?: string[] }).__opened ?? []))
      .toEqual(['https://auth.example.com/authorize?client=standin&state=7f3a']);
    approve(folder('codex'));
    await expect(codex.getByText('Plus', { exact: true })).toBeVisible({ timeout: 20_000 });
    await expect(block(codex, 'codex')).toHaveCount(0);
    await expect(codex.locator('.acc-address-text')).toHaveText('jul…@example.com');

    // ── Grok: its own question and choices, the answer typed to it ──
    const grok = card('grok');
    await grok.getByRole('button', { name: 'Sign in' }).click();
    await expect(block(grok, 'grok')).toHaveAttribute('data-sign-in-phase', 'question', {
      timeout: 20_000,
    });
    await expect(grok.getByText('Choose a method (1-2):')).toBeVisible();
    await grok.getByRole('button', { name: 'Console account' }).click();
    await expect(block(grok, 'grok')).toHaveAttribute('data-sign-in-phase', 'waiting', {
      timeout: 20_000,
    });
    approve(folder('grok'));
    // The stand-in signs in to the plan of the choice it was given: the answer reached it.
    await expect(grok.getByText('Console', { exact: true })).toBeVisible({ timeout: 20_000 });
    // Two addresses that begin alike: each shows enough to tell it from the other.
    await expect(codex.locator('.acc-address-text')).toHaveText('julian.w…@example.com');
    await expect(grok.locator('.acc-address-text')).toHaveText('julian.h…@example.com');

    // ── Show and hide the address; hidden again once the window leaves the screen ──
    const html = (): Promise<string> => page.content();
    expect(await html()).not.toContain('julian.work@example.com');
    await codex.getByRole('button', { name: 'Show address' }).click();
    await expect(codex.locator('.acc-address-text')).toHaveText('julian.work@example.com');
    expect(await html()).not.toContain('julian.home@example.com');
    await codex.getByRole('button', { name: 'Hide address' }).click();
    await expect(codex.locator('.acc-address-text')).toHaveText('julian.w…@example.com');
    await codex.getByRole('button', { name: 'Show address' }).click();
    await expect(codex.locator('.acc-address-text')).toHaveText('julian.work@example.com');
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.minimize());
    await page.waitForSelector('html[data-window="hidden"]');
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.restore());
    await page.waitForSelector('html[data-window="visible"]');
    await expect(codex.locator('.acc-address-text')).toHaveText('julian.w…@example.com');
    expect(await html()).not.toContain('julian.work@example.com');

    // ── A name of the person's own, which outlives a sign-out and a sign-in ──
    await codex.getByRole('button', { name: 'More' }).click();
    await page.getByRole('menuitem', { name: 'Rename' }).click();
    const field = codex.getByRole('textbox', { name: 'Name of the Codex account' });
    await expect(field).toBeFocused();
    await field.fill('Main');
    await field.press('Enter');
    await expect(codex.locator('[data-account-name]')).toHaveText('Main');
    await expect(codex.locator('.acc-name')).toHaveText(/^Main\s*julian\.w…@example\.com$/);
    // Escape leaves the name as it was.
    await codex.getByRole('button', { name: 'More' }).click();
    await page.getByRole('menuitem', { name: 'Rename' }).click();
    await field.fill('Other');
    await field.press('Escape');
    await expect(codex.locator('[data-account-name]')).toHaveText('Main');
    await expect(dialog).toBeVisible();
    // Signed out (the stand-in's account is gone), then in again with the same account.
    rmSync(join(folder('codex'), 'account.json'));
    rmSync(join(folder('codex'), 'approve'));
    await dialog.getByRole('button', { name: 'Check again' }).first().click();
    await expect(codex.getByRole('button', { name: 'Sign in' })).toBeVisible({ timeout: 20_000 });
    await codex.getByRole('button', { name: 'Sign in' }).click();
    await expect(block(codex, 'codex')).toHaveAttribute('data-sign-in-phase', 'waiting', {
      timeout: 20_000,
    });
    approve(folder('codex'));
    await expect(codex.locator('[data-account-name]')).toHaveText('Main', { timeout: 20_000 });

    // ── Cursor: a failure says so, with Try again and Details ──
    const cursor = card('cursor');
    await cursor.getByRole('button', { name: 'Sign in' }).click();
    await expect(block(cursor, 'cursor')).toHaveAttribute('data-sign-in-phase', 'failed', {
      timeout: 20_000,
    });
    await expect(cursor.getByText('The Cursor sign-in failed')).toBeVisible();
    await expect(cursor.getByRole('button', { name: 'Try again' })).toBeVisible();
    await cursor.getByRole('button', { name: 'Details' }).click();
    await expect(cursor.locator('.acc-exit')).toHaveText('Exit code 1');
    await expect(cursor.locator('.acc-output')).toContainText('did not answer (503)');
    await cursor.getByRole('button', { name: 'Close' }).click();
    await expect(block(cursor, 'cursor')).toHaveCount(0);
    await expect(cursor.getByRole('button', { name: 'Sign in' })).toBeVisible();

    // ── Antigravity: a sign-in that never ends is stopped by Cancel ──
    const agy = card('antigravity');
    await agy.getByRole('button', { name: 'Sign in' }).click();
    await expect(agy.getByText('Waiting for Antigravity…')).toBeVisible({ timeout: 20_000 });
    await agy.getByRole('button', { name: 'Cancel' }).click();
    await expect(block(agy, 'antigravity')).toHaveCount(0);
    await expect(agy.getByRole('button', { name: 'Sign in' })).toBeVisible();

    // ── OpenCode: its sign-in asks for a provider and a key: the command, for a terminal ──
    const opencode = card('opencode');
    await opencode.getByRole('button', { name: 'Sign in' }).click();
    await expect(
      opencode.getByText('OpenCode asks which provider to use and its key'),
    ).toBeVisible();
    await expect(opencode.locator('.acc-command')).toHaveText('opencode auth login');
    await expect(opencode.getByRole('button', { name: 'Open a terminal' })).toBeVisible();

    // No address whole in what the app wrote: its logs and its database.
    await app.close();
    app = undefined;
    const written = everyText(dataDir);
    expect(written).not.toContain('julian.work@example.com');
    expect(written).not.toContain('julian.home@example.com');
  } finally {
    await app?.close();
    removeDir(root);
  }
});

test('the composer: Sign in on its line, the tool’s question answered in place, then the field', async () => {
  const { root, dataDir, folder, env } = setUp('accounts-composer', {
    codex: { name: 'Codex', kind: 'paste' },
  });
  let app: ElectronApplication | undefined;
  try {
    let page: Page;
    ({ app, page } = await launchApp({
      dataDir,
      settings: { 'workspace.section': 'code', 'code.lastProvider': 'codex' },
      env: { ...env, COMPLOT_PROVIDERS: 'codex' },
    }));
    const composer = page.locator('.composer[data-state="blocked"]');
    await expect(composer.getByText('Codex is not signed in')).toBeVisible({ timeout: 20_000 });
    await composer.getByRole('button', { name: 'Sign in' }).click();
    const flow = block(composer, 'codex');
    await expect(flow).toHaveAttribute('data-sign-in-phase', 'question', { timeout: 20_000 });
    await expect(flow.getByText('Paste code here if prompted >')).toBeVisible();
    // The page the code comes from stays shown above the field.
    await expect(flow.locator('[data-sign-in-page]')).toHaveText(
      'https://auth.example.com/authorize?client=standin&state=7f3a',
    );
    const answer = flow.getByRole('textbox', { name: 'Answer' });
    await expect(answer).toBeFocused();
    await answer.fill('K7M2-PQ9X');
    await flow.getByRole('button', { name: 'Send' }).click();
    await expect(page.locator('.composer[data-state="blocked"]')).toHaveCount(0, {
      timeout: 20_000,
    });
    expect(readFileSync(join(folder('codex'), 'calls.txt'), 'utf8')).toBe(
      'start paste\nanswer text\n',
    );
  } finally {
    await app?.close();
    removeDir(root);
  }
});
