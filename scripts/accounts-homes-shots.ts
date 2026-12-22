/**
 * Pictures of a tool with two accounts, for review, in the real built app with nothing real
 * signed in to: the demo tool stands in for Claude Code, Codex and Grok (`stand-ins.ts`) and the
 * stand-in sign-in program (`scripts/lib/standin-signin.mjs`) for their own sign-in in the folder
 * the app made; the script plays the browser's part. Each tool's own home is a scratch folder
 * made here (its variable set for the app), never a real one. Settings › Accounts with the two
 * Claude Code accounts (In use on one, Use on the other), and the usage popover over the ring
 * with each account, its plan and its own usage. Dark in English at 1280×800 and light in
 * Spanish at 720×600, with an `index.txt` beside them. Every address is invented.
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
const LANE = 'acc-share';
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
  claude: { name: 'Claude Code', kind: 'page', plan: 'Claude Pro', variable: 'CLAUDE_CONFIG_DIR' },
  codex: { name: 'Codex', kind: 'code', plan: 'Plus', variable: 'CODEX_HOME' },
  grok: { name: 'Grok', kind: 'page', plan: 'SuperGrok', variable: 'GROK_HOME' },
} as const;
const index: string[] = [];

function setUp(root: string) {
  const folder = (id: string): string => join(root, 'signin', id);
  const standIns: Record<string, object> = {};
  const signIn: Record<string, { script: string; args: string[] }> = {};
  const homes: Record<string, string> = {};
  for (const [id, tool] of Object.entries(TOOLS)) {
    const own = join(root, 'own', id);
    mkdirSync(own, { recursive: true });
    writeFileSync(join(own, id === 'codex' ? 'config.toml' : 'settings.json'), '{}');
    mkdirSync(folder(id), { recursive: true });
    writeFileSync(
      join(folder(id), 'account.json'),
      JSON.stringify({ label: OWN, plan: tool.plan }),
    );
    standIns[id] = {
      name: tool.name,
      accountFile: join(folder(id), 'account.json'),
      reason: `${tool.name} is not signed in`,
      used: 70,
    };
    signIn[id] = {
      script: STAND_IN,
      args: [tool.kind, folder(id), OWN, tool.plan, tool.variable, own],
    };
    homes[tool.variable] = own;
  }
  return {
    folder,
    env: {
      ...homes,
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
    writeFileSync(join(folder('claude'), 'next-address'), ADDED);
    await claude.locator('[data-add-account="claude"]').click();
    await page.waitForSelector('[data-sign-in-block="claude"][data-sign-in-phase="waiting"]', {
      timeout: 20_000,
    });
    writeFileSync(join(folder('claude'), 'approve-home'), '');
    await page.waitForSelector('[data-account-home][data-home-state="ready"]', { timeout: 20_000 });
    await claude.locator('[data-home-usage]').waitFor({ timeout: 20_000 });
    await claude.scrollIntoViewIfNeeded();
    await shot(
      page,
      `${tag}-01-accounts`,
      'Two Claude Code accounts: In use on the first, Use on the added one (its plan, its own usage); no line on what a new account starts without',
    );

    await page.keyboard.press('Escape');
    await settings(page).waitFor({ state: 'detached' });
    await page.locator('.usage-indicator[data-provider="claude"]:visible').hover();
    await page.locator('.usage-popover [data-account-block]').nth(1).waitFor();
    await page.waitForTimeout(400);
    await shot(
      page,
      `${tag}-02-popover`,
      'The ring’s popover: each Claude Code account with its name, plan and own usage; In use on one, Use on the other',
      true,
    );
  } finally {
    await app.close();
    removeDir(root);
  }
}

writeFileSync(join(OUT, 'index.txt'), `${index.join('\n')}\n`);
log(`${index.length} pictures in ${OUT}`);
