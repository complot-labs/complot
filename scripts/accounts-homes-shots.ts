/**
 * Pictures of more than one account of a tool, for review, in the real built app with nothing
 * real signed in to: the demo tool stands in for Claude Code, Codex and Grok (`stand-ins.ts`) and
 * the stand-in sign-in program (`scripts/lib/standin-signin.mjs`) for their own sign-in and
 * sign-out in the home the app made; the script plays the browser's part. Settings › Accounts
 * with an added account signed in by the tool's own sign-in, its own usage, Add account and what
 * a new home starts without, and Antigravity's one line; the composer's account pick on a new
 * thread; a thread that says which account it is in; the confirmation of Remove; a thread whose
 * account was removed. Dark in English at 1280×800 and light in Spanish at 720×600, with an
 * `index.txt` beside them. Every address is invented.
 *
 * Runs only inside a heavy-work slot this lane holds, and builds nothing: run `pnpm build` first.
 *
 *   node scripts/accounts-homes-shots.ts --out <folder>
 */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Locator, Page } from '@playwright/test';
import { launchApp, ROOT, removeDir } from './lib/app.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: { out: { type: 'string' } },
});
if (values.out === undefined) {
  process.stderr.write('Missing --out <folder>\n');
  process.exit(2);
}
const OUT = resolve(values.out);
const log = (text: string): void => void process.stdout.write(`${text}\n`);

// Runs only inside a heavy-work slot this lane already holds, and never takes one itself.
const SLOTS = ['D:/Complot/research/tmp/heavy.lock', 'D:/Complot/research/tmp/heavy-b.lock'];
const LANE = 'accounts-in';
const slotText = (file: string): string => {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
};
if (!SLOTS.some((file) => slotText(file).startsWith(LANE))) {
  log('Run inside a heavy-work slot this lane holds (heavy.lock or heavy-b.lock).');
  process.exit(3);
}

mkdirSync(OUT, { recursive: true });
const STAND_IN = join(ROOT, 'scripts', 'lib', 'standin-signin.mjs');
const OWN = 'ana.lopez@example.com';
const ADDED = 'bruno.diaz@example.com';
const VARIANTS = [
  { theme: 'dark', language: 'en', width: 1280, height: 800 },
  { theme: 'light', language: 'es', width: 720, height: 600 },
] as const;
const TOOLS = {
  claude: { name: 'Claude Code', kind: 'page', plan: 'Claude Pro' },
  codex: { name: 'Codex', kind: 'code', plan: 'Plus' },
  grok: { name: 'Grok', kind: 'page', plan: 'SuperGrok' },
} as const;
const index: string[] = [];

function setUp(root: string) {
  const folder = (id: string): string => join(root, 'signin', id);
  const standIns: Record<string, object> = {
    antigravity: { name: 'Antigravity', used: 20 },
  };
  const signIn: Record<string, { script: string; args: string[] }> = {};
  for (const [id, tool] of Object.entries(TOOLS)) {
    mkdirSync(folder(id), { recursive: true });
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
  return {
    folder,
    env: {
      COMPLOT_PROVIDERS: ['demo', ...Object.keys(standIns)].join(','),
      COMPLOT_TEST_STAND_INS: JSON.stringify(standIns),
      COMPLOT_TEST_SIGN_IN: JSON.stringify({ tools: signIn, quietMs: 300, limitMs: 600_000 }),
    },
  };
}

async function resize(app: ElectronApplication, width: number, height: number): Promise<void> {
  await app.evaluate(
    ({ BrowserWindow }, size) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (!win) return;
      win.unmaximize();
      win.setMinimumSize(320, 400);
      win.setContentSize(size.width, size.height);
      win.center();
    },
    { width, height },
  );
  await new Promise((done) => setTimeout(done, 400));
}

async function shot(page: Page, name: string, what: string, keepPointer = false): Promise<void> {
  if (!keepPointer) await page.mouse.move(2, 2);
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(OUT, `${name}.png`) });
  index.push(`${name}.png  ${what}`);
  log(name);
}

const settings = (page: Page): Locator => page.locator('.ui-dialog[data-size="lg"]');
const card = (page: Page, id: string): Locator =>
  settings(page)
    .locator('.ui-settings-card')
    .filter({ has: page.locator(`[id="settings-row-accounts-${id}"]`) });

async function openAccounts(page: Page): Promise<void> {
  await page.keyboard.press('Control+,');
  await settings(page).waitFor();
  await settings(page).locator('.settings-nav-item[data-page="accounts"]').click();
}

for (const variant of VARIANTS) {
  const tag = `${variant.theme}-${variant.language}-${variant.width}`;
  const base = join(ROOT, '.tmp');
  mkdirSync(base, { recursive: true });
  const root = mkdtempSync(join(base, 'accounts-homes-shots-'));
  const { folder, env } = setUp(root);
  const { app, page } = await launchApp({
    dataDir: join(root, 'data'),
    settings: {
      'appearance.theme': variant.theme,
      'general.language': variant.language,
      'workspace.section': 'code',
      'code.lastProvider': 'claude',
    },
    env,
  });
  try {
    await resize(app, variant.width, variant.height);
    await openAccounts(page);
    const claude = card(page, 'claude');
    await claude.scrollIntoViewIfNeeded();
    await shot(
      page,
      `${tag}-01-add`,
      'Claude Code: its own account, Add account and what a new home starts without',
    );

    writeFileSync(join(folder('claude'), 'next-address'), ADDED);
    await claude.locator('[data-add-account="claude"]').click();
    const block = claude.locator('[data-sign-in-block="claude"]');
    await block.waitFor();
    await page.waitForSelector('[data-sign-in-block="claude"][data-sign-in-phase="waiting"]', {
      timeout: 20_000,
    });
    await block.scrollIntoViewIfNeeded();
    await shot(
      page,
      `${tag}-02-signing-in`,
      'The added account signed in by the tool’s own sign-in, in its own home',
    );

    writeFileSync(join(folder('claude'), 'approve-home'), '');
    await page.waitForSelector('[data-account-home][data-home-state="ready"]', { timeout: 20_000 });
    await claude.locator('[data-home-usage]').waitFor({ timeout: 20_000 });
    await claude.locator('[data-account-home]').scrollIntoViewIfNeeded();
    await shot(
      page,
      `${tag}-03-added`,
      'Two Claude Code accounts: the added one with its name, half-hidden address, plan and its own usage',
    );

    const antigravity = card(page, 'antigravity');
    await antigravity.scrollIntoViewIfNeeded();
    await shot(
      page,
      `${tag}-04-one-account`,
      'Antigravity says it keeps one account at a time; no Add account',
    );

    await page.keyboard.press('Escape');
    await settings(page).waitFor({ state: 'detached' });
    const pick = page.locator('[data-control="account"]');
    await pick.click();
    await page.locator('[role="menuitemradio"]').nth(1).waitFor();
    await shot(
      page,
      `${tag}-05-pick`,
      'A new thread of a tool with two accounts: the composer’s account pick',
      true,
    );
    await page.locator('[role="menuitemradio"]').nth(1).click();
    await page.locator('.code-main [role="textbox"]').click();
    await page.keyboard.type('whichaccount');
    await page.keyboard.press('Enter');
    const mark = page.locator('[data-account-mark]').first();
    await mark.waitFor({ timeout: 30_000 });
    await page.getByText('in an added home', { exact: false }).waitFor({ timeout: 30_000 });
    await shot(page, `${tag}-06-thread`, 'A thread that has begun says which account it is in');

    await openAccounts(page);
    const homeId = await card(page, 'claude')
      .locator('[data-account-home]')
      .getAttribute('data-account-home');
    await card(page, 'claude').locator(`[data-account-menu="claude:${homeId}"]`).click();
    await page.locator('[role="menuitem"]').last().click();
    await page.locator('[role="alertdialog"]').waitFor();
    await shot(
      page,
      `${tag}-07-remove`,
      'Remove: the tool signs it out, then the folder the app made is deleted',
    );
    await page.locator('[role="alertdialog"] button').last().click();
    await card(page, 'claude')
      .locator('[data-account-home]')
      .waitFor({ state: 'detached', timeout: 20_000 });
    await page.keyboard.press('Escape');
    await settings(page).waitFor({ state: 'detached' });
    await page.locator('[data-account-mark="removed"]').waitFor();
    await page.locator('.code-main [role="textbox"]').click();
    await page.keyboard.type('hello again');
    await page.keyboard.press('Enter');
    await page.getByRole('alert').first().waitFor({ timeout: 10_000 });
    await shot(
      page,
      `${tag}-08-removed`,
      'Its account was removed: the thread stays to read and says why it cannot go on',
    );
  } finally {
    await app.close();
    removeDir(root);
  }
}

writeFileSync(join(OUT, 'index.txt'), `${index.join('\n')}\n`);
log(`${index.length} pictures in ${OUT}`);
