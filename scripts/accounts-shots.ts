/**
 * Pictures of signing in to a tool from the app, for review, in the real built app with nothing
 * real signed in to: the demo tool stands in for the tools (`stand-ins.ts`) and the stand-in
 * sign-in program (`scripts/lib/standin-signin.mjs`) for their sign-in commands; the script plays
 * the browser's part. The welcome with Sign in beside each signed-out tool and a code shown;
 * Settings › Accounts with a page to open, the tool's question, a code, a failure, OpenCode's
 * command for a terminal, an account with a name of its own and its address half hidden, then
 * shown; the composer's line with Sign in, then the tool's question in place. Dark in English
 * at 1280×800 and light in Spanish at 720×600, with an `index.txt` beside them. Every address
 * is invented.
 *
 * Runs only inside a heavy-work slot this lane holds, and builds nothing: run `pnpm build` first.
 *
 *   node scripts/accounts-shots.ts --out <folder>
 */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Locator, Page } from '@playwright/test';
import { launchApp, ROOT, removeDir } from './lib/app.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  // `--only composer`: the composer's scenes alone.
  options: { out: { type: 'string' }, only: { type: 'string' } },
});
if (values.out === undefined) {
  process.stderr.write('Missing --out <folder>\n');
  process.exit(2);
}
const OUT = resolve(values.out);
const log = (text: string): void => void process.stdout.write(`${text}\n`);

// The shared machine has two heavy-work slots, taken by their queue (`heavy.queue`): this script
// runs only inside one this lane already holds, and never takes one itself.
const SLOTS = ['D:/Complot/research/tmp/heavy.lock', 'D:/Complot/research/tmp/heavy-b.lock'];
const LANES = ['accounts-in', 'signin-real'];
const slotText = (file: string): string => {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
};
if (!SLOTS.some((file) => LANES.some((lane) => slotText(file).startsWith(lane)))) {
  log('Run inside a heavy-work slot this lane holds (heavy.lock or heavy-b.lock).');
  process.exit(3);
}

mkdirSync(OUT, { recursive: true });
const STAND_IN = join(ROOT, 'scripts', 'lib', 'standin-signin.mjs');
const VARIANTS = [
  { theme: 'dark', language: 'en', width: 1280, height: 800 },
  { theme: 'light', language: 'es', width: 720, height: 600 },
] as const;
const index: string[] = [];

interface Tool {
  readonly name: string;
  readonly kind: string;
  readonly address?: string;
  readonly plan?: string;
}

function setUp(root: string, tools: Readonly<Record<string, Tool>>, more: object = {}) {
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
  return {
    folder,
    env: {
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

async function shot(page: Page, name: string, what: string): Promise<void> {
  await page.mouse.move(2, 2);
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(OUT, `${name}.png`) });
  index.push(`${name}.png  ${what}`);
  log(name);
}

/** Nothing opens: what Open page asks for is only kept. */
async function noBrowser(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ shell }) => {
    shell.openExternal = async () => undefined;
  });
}

const flow = (scope: Page | Locator, id: string): Locator =>
  scope.locator(`[data-sign-in-block="${id}"]`);

for (const variant of VARIANTS) {
  const tag = `${variant.theme}-${variant.language}-${variant.width}`;
  const settings = { 'appearance.theme': variant.theme, 'general.language': variant.language };
  const es = variant.language === 'es';
  const words = {
    signIn: es ? 'Iniciar sesión' : 'Sign in',
    skip: es ? 'Saltar' : 'Skip',
    console: 'Console account',
    more: es ? 'Más' : 'More',
    rename: es ? 'Cambiar nombre' : 'Rename',
    show: es ? 'Mostrar dirección' : 'Show address',
    details: es ? 'Detalles' : 'Details',
    cancel: es ? 'Cancelar' : 'Cancel',
  };

  // ── The welcome, then Settings › Accounts ──
  if (values.only !== 'composer') {
    const root = mkdtempSync(join(ROOT, '.tmp', 'accounts-shots-'));
    const { folder, env } = setUp(
      root,
      {
        claude: { name: 'Claude Code', kind: 'fail' },
        codex: { name: 'Codex', kind: 'page', address: 'julian.reyes@example.com', plan: 'Plus' },
        grok: { name: 'Grok', kind: 'choice' },
        antigravity: { name: 'Antigravity', kind: 'code' },
      },
      {
        opencode: {
          name: 'OpenCode',
          state: 'signedOut',
          reason: 'OpenCode has no model it can use',
        },
        cursor: { name: 'Cursor', state: 'notInstalled', reason: 'Cursor is not installed' },
      },
    );
    const { app, page } = await launchApp({
      dataDir: join(root, 'data'),
      settings: { ...settings, 'onboarding.done': false },
      env: { ...env, COMPLOT_PROVIDERS: 'demo,claude,codex,grok,antigravity,opencode,cursor' },
    });
    try {
      await noBrowser(app);
      await resize(app, variant.width, variant.height);
      const welcome = page.getByRole('dialog').first();
      await welcome.locator('[data-tool="codex"]').waitFor();
      await shot(
        page,
        `welcome-${tag}`,
        'The welcome: each signed-out tool with Sign in beside it, Cursor (not installed) keeps its install command; Continue needs no sign-in',
      );
      const agyRow = welcome.locator('[data-tool="antigravity"]');
      await agyRow.getByRole('button', { name: words.signIn }).click();
      await flow(agyRow, 'antigravity').locator('[data-sign-in-code]').waitFor();
      await agyRow.scrollIntoViewIfNeeded();
      await shot(
        page,
        `welcome-code-${tag}`,
        'Sign in on Antigravity (its stand-in prints a page and a one-time code): the code to copy, the page to open, Cancel',
      );
      await flow(agyRow, 'antigravity').getByRole('button', { name: words.cancel }).click();
      await welcome.getByRole('button', { name: words.skip }).click();
      await page.getByRole('dialog').waitFor({ state: 'detached' });

      await page.evaluate(`window.location.hash = '#/settings/accounts'`);
      const dialog = page.getByRole('dialog').first();
      const card = (id: string): Locator =>
        dialog
          .locator('.ui-settings-card')
          .filter({ has: page.locator(`[id="settings-row-accounts-${id}"]`) });
      await card('codex').waitFor();
      await shot(
        page,
        `accounts-signed-out-${tag}`,
        'Settings › Accounts: Sign in at the end of each signed-out tool’s row, in place of Check again',
      );

      const codex = card('codex');
      await codex.getByRole('button', { name: words.signIn }).click();
      await flow(codex, 'codex').locator('[data-sign-in-page]').waitFor();
      await codex.scrollIntoViewIfNeeded();
      await shot(
        page,
        `accounts-page-${tag}`,
        'Codex’s sign-in waits on a page: Finish in the browser, the page’s address on one line, Open page, Copy link, Cancel',
      );
      writeFileSync(join(folder('codex'), 'approve'), '');
      await codex.locator('.acc-address').waitFor({ timeout: 30_000 });
      await codex.getByRole('button', { name: words.more }).click();
      await page.getByRole('menuitem', { name: words.rename }).click();
      const field = codex.locator('[data-account-name-field]');
      await field.fill('Main');
      await field.press('Enter');
      await codex.locator('[data-account-name]').waitFor();
      await codex.scrollIntoViewIfNeeded();
      await shot(
        page,
        `accounts-signed-in-${tag}`,
        'Codex signed in: the name given to the account (Main) leads, its address half hidden (jul…@example.com) with the eye to show it, the plan, the menu with Rename',
      );
      await codex.getByRole('button', { name: words.show }).click();
      await shot(
        page,
        `accounts-shown-${tag}`,
        'The address shown whole after the eye was pressed (an invented one); pressed again, or once the window leaves the screen, it is half hidden again',
      );
      await codex.locator('.acc-address-toggle').click();

      const grok = card('grok');
      await grok.getByRole('button', { name: words.signIn }).click();
      await flow(grok, 'grok').locator('[data-sign-in-choices]').waitFor();
      await grok.scrollIntoViewIfNeeded();
      await shot(
        page,
        `accounts-question-${tag}`,
        'Grok’s stand-in asks a question with numbered choices: its words and its choices as buttons, as the tool wrote them, and Cancel',
      );

      const claude = card('claude');
      await claude.getByRole('button', { name: words.signIn }).click();
      await flow(claude, 'claude').locator('.acc-details').waitFor();
      await claude.getByRole('button', { name: words.details }).click();
      await claude.scrollIntoViewIfNeeded();
      await shot(
        page,
        `accounts-failed-${tag}`,
        'Claude Code’s stand-in fails: the line says so, Try again, and Details with the command, the tool’s last lines and its exit code',
      );

      const opencode = card('opencode');
      await opencode.getByRole('button', { name: words.signIn }).click();
      await flow(opencode, 'opencode').waitFor();
      await opencode.scrollIntoViewIfNeeded();
      await shot(
        page,
        `accounts-terminal-${tag}`,
        'OpenCode asks which provider and its key, which the app does not answer for it: Sign in shows its command to copy and Open a terminal',
      );
    } finally {
      await app.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
      await app.close().catch(() => undefined);
      removeDir(root);
    }
  }

  // ── The composer's line ──
  {
    const root = mkdtempSync(join(ROOT, '.tmp', 'accounts-shots-'));
    // What Claude Code's real sign-in prints (`signin-shapes.json`).
    const { env } = setUp(root, { claude: { name: 'Claude Code', kind: 'claude' } });
    const { app, page } = await launchApp({
      dataDir: join(root, 'data'),
      settings: { ...settings, 'workspace.section': 'code', 'code.lastProvider': 'claude' },
      env: { ...env, COMPLOT_PROVIDERS: 'claude' },
    });
    try {
      await noBrowser(app);
      await resize(app, variant.width, variant.height);
      const composer = page.locator('.composer[data-state="blocked"]');
      await composer.waitFor({ timeout: 30_000 });
      await shot(
        page,
        `composer-${tag}`,
        'The composer of a signed-out tool: its line and Sign in, which signs in here instead of sending to Settings',
      );
      await composer.getByRole('button', { name: words.signIn }).click();
      await flow(composer, 'claude').locator('.acc-answer').waitFor();
      await shot(
        page,
        `composer-question-${tag}`,
        'Claude Code asks for the code its page shows ("Paste code here if prompted >", its real words): its page, a field and Send, in the composer’s card',
      );
      const field = flow(composer, 'claude').locator('.acc-answer input');
      await field.fill('K7M2PQ9X');
      await field.press('Enter');
      await flow(composer, 'claude')
        .getByText("That doesn't look like the full code", { exact: false })
        .waitFor();
      await shot(
        page,
        `composer-refused-${tag}`,
        'A code Claude Code does not take: its own line, with the field again to paste the whole code',
      );
    } finally {
      await app.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
      await app.close().catch(() => undefined);
      removeDir(root);
    }
  }
}

writeFileSync(join(OUT, 'index.txt'), `${index.join('\n')}\n`);
log(`${index.length} pictures in ${OUT}`);
