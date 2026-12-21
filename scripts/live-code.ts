/**
 * The live check of the Code section, one installed coding tool at a time, in
 * the real built app, step by step, so a step can run again after a fix
 * without spending the ones before it. The repository and its git config are
 * throwaway, under the OS temp folder; the app's data folder is under `.tmp`.
 * Titles, branch names and commit messages are written by the scripted tool,
 * so the only requests the installed tool gets are the turns named here.
 *
 *   node scripts/live-code.ts --provider <id> --steps look
 *   node scripts/live-code.ts --provider <id> --model "<label>" [--level "<label>"] --steps 1,2
 *   node scripts/live-code.ts --provider demo --dry --steps look,1,2,3,4,extras
 *
 * Steps: `look` (no turn): the tool's lists and its Accounts card · `1` an edit in
 * the mode that asks first, allowed, its changes, undone · `2` stopped mid-way,
 * a message sent while it runs · `3` quit, start again, the tool resumes ·
 * `4` a picture, or a fork where the tool takes no pictures · `extras` (no
 * turn): the terminal opens in the worktree, a commit from the Changes tab ·
 * `sandbox` (Codex on Windows) an edit while Codex's sandbox is not set up: its
 * setup is offered once and answered "Not now", never started (`--setup
 * elevated|unelevated` runs that kind instead: only with the person's word).
 * `queue` (two turns) a message queued behind a running turn starts by itself
 * when that turn ends, and Stop ends the next one mid-way · `plan` (one turn)
 * Claude's Plan mode, then its own way out · `fork` (one turn) a fork carries
 * the conversation and answers on its own · `codex` (one turn) an edit and a
 * command, then a commit from the Changes tab · `codex-after` (one turn) the
 * tool reads that commit. No turn: `search` (a word of the fork's answer, across
 * threads) · `commands` (the slash list against what the tool reports at its
 * start) · `popover` (the usage ring's popover) · `settings` (Accounts, Models,
 * Agents, Apps; words a fixture would leave) · `screens` (every thread, again).
 * `--providers` loads other tools than `demo,<provider>`; `--theme`, `--language`
 * start the app in them; pictures carry both in their names.
 * Every turn is added to `.tmp/live-ledger.jsonl`. Spends the tool's own
 * quota: run it by hand, never from a test.
 */
import { execFileSync } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Page } from '@playwright/test';
import { encodePng } from '../src/host/sessions/drivers/demo/pictures.ts';
import { buildApp, launchApp, ROOT } from './lib/app.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    provider: { type: 'string' },
    model: { type: 'string' },
    level: { type: 'string' },
    mode: { type: 'string' },
    steps: { type: 'string', default: 'look' },
    dry: { type: 'boolean', default: false },
    fresh: { type: 'boolean', default: false },
    shots: { type: 'string' },
    'no-build': { type: 'boolean', default: false },
    /** A work folder of its own, when another run already uses the default one. */
    work: { type: 'string' },
    /** The sandbox step's message, instead of the edit it asks for by default. */
    prompt: { type: 'string' },
    /**
     * The sandbox step runs Codex's own setup instead of answering "Not now":
     * `elevated`, Codex's default kind (the person answers Windows' administrator
     * prompt themselves), or `unelevated`, its non-admin kind. Either changes the
     * person's Codex installation: only ever with their word for that kind.
     */
    setup: { type: 'string' },
    /** The tools the app loads, instead of `demo,<provider>` (a look at every installed one). */
    providers: { type: 'string' },
    theme: { type: 'string', default: 'dark' },
    language: { type: 'string', default: 'en' },
  },
});
const provider = values.provider ?? '';
if (!/^[a-z]+$/.test(provider)) {
  process.stderr.write('Give --provider <id>\n');
  process.exit(2);
}
const dry = values.dry || provider === 'demo';
const steps = values.steps.split(',').map((step) => step.trim());
const spends = steps.some((step) =>
  /^([1-4]|seen|sandbox|queue|plan|fork|codex|codex-after)$/.test(step),
);
const providers = values.providers ?? (provider === 'demo' ? 'demo' : `demo,${provider}`);
const withDemo = providers.split(',').includes('demo');
const tag = `${provider}-${values.theme}-${values.language}`;
if (spends && !dry && values.model === undefined) {
  process.stderr.write('Give --model "<label>" for steps that send (run --steps look first)\n');
  process.exit(2);
}

/** Nothing that looks like an address reaches the output: the accounts page names the person. */
/** A shortened address ("p…@host.com") is still one: anything up to the `@` goes too. */
const masked = (text: string): string => text.replace(/[^\s@"'<>]*@[\w-]+(\.[\w-]+)+/g, '<email>');
const say = (text: string): void => void process.stdout.write(`${masked(text)}\n`);
let failed = false;
const check = (what: string, ok: boolean): void => {
  say(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failed = true;
};

// ------------------------------------------------------------- the folders

const work = values.work ? resolve(values.work) : join(tmpdir(), 'complot-live', provider);
const repo = join(work, 'live-check');
const config = join(work, 'gitconfig');
/**
 * A real tool's worktrees live under the data folder. Inside this repository the
 * tool reads the repository's own instruction files on the way up from its
 * folder (recorded with the first runs): the OS temp folder, like the project.
 */
const dataDir = dry ? join(ROOT, '.tmp', `live-data-${provider}`) : join(work, 'data');
const shots = resolve(values.shots ?? join(ROOT, '.tmp', 'live-shots', provider));
const ledger = join(ROOT, '.tmp', 'live-ledger.jsonl');
const stateFile = join(work, 'state.json');
mkdirSync(shots, { recursive: true });
mkdirSync(join(ROOT, '.tmp'), { recursive: true });

const gitEnv = { GIT_CONFIG_GLOBAL: config, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };
const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, {
    cwd,
    env: { ...process.env, ...gitEnv },
    encoding: 'utf8',
    windowsHide: true,
  });

interface State {
  branch?: string;
  worktree?: string;
  /** The fork's answer, for the search step. */
  forkAnswer?: string;
}
if (values.fresh) {
  for (const folder of [work, dataDir]) {
    rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}
mkdirSync(work, { recursive: true });
const state: State =
  !values.fresh && existsSync(stateFile)
    ? (JSON.parse(readFileSync(stateFile, 'utf8')) as State)
    : {};
const saveState = (): void => writeFileSync(stateFile, JSON.stringify(state, null, 2));

if (values.fresh || !existsSync(repo)) {
  mkdirSync(repo, { recursive: true });
  writeFileSync(
    config,
    [
      '[user]\n\tname = Test Person\n\temail = person@example.invalid',
      '[init]\n\tdefaultBranch = main',
      '[core]\n\tautocrlf = false\n\tfsmonitor = false',
      '[commit]\n\tgpgsign = false',
      '[gc]\n\tauto = 0',
      '',
    ].join('\n'),
  );
  if (!existsSync(join(repo, '.git'))) {
    git(repo, 'init', '--quiet', '--initial-branch=main');
    writeFileSync(join(repo, 'README.md'), '# live-check\n');
    git(repo, 'add', '--all');
    git(repo, 'commit', '--quiet', '-m', 'Initial commit');
  }
}

// ------------------------------------------------------------------ the app

if (!values['no-build']) buildApp();

let app!: ElectronApplication;
let page!: Page;

async function start(): Promise<void> {
  ({ app, page } = await launchApp({
    dataDir,
    settings: {
      'appearance.theme': values.theme,
      'general.language': values.language,
      'code.lastProvider': provider,
      ...(withDemo ? { 'sessions.writerProvider': 'demo' } : {}),
    },
    env: {
      COMPLOT_PROVIDERS: providers,
      COMPLOT_DEMO_DRIVER: withDemo ? '1' : '0',
      ...gitEnv,
    },
  }));
  page.on('pageerror', (error) => say(`PAGE ERROR: ${error.message}`));
  await maskAddresses();
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win?.unmaximize();
    win?.setSize(1280, 800);
    win?.center();
  });
}

/** Quits the whole app; with nothing running it asks nothing. */
async function quit(): Promise<void> {
  await app
    .evaluate(({ dialog }) => {
      dialog.showMessageBox = (async () => ({
        response: 0,
        checkboxChecked: false,
      })) as typeof dialog.showMessageBox;
    })
    .catch(() => undefined);
  const closed = app.close().then(() => true);
  const late = new Promise<boolean>((done) => setTimeout(() => done(false), 20_000));
  if (!(await Promise.race([closed, late]))) app.process().kill();
}

/**
 * Every address on the page is written over, now and whenever the page draws
 * again: the Accounts page and the usage popover name the person.
 */
async function maskAddresses(): Promise<void> {
  await page.evaluate(() => {
    const pattern = /[^\s@]*@[\w-]+(\.[\w-]+)+/g;
    const fix = (node: Node): void => {
      const text = node.nodeValue ?? '';
      if (text.includes('@') && pattern.test(text)) {
        node.nodeValue = text.replace(pattern, '•••@•••');
      }
      pattern.lastIndex = 0;
    };
    const mask = (root: Node): void => {
      if (root.nodeType === Node.TEXT_NODE) {
        fix(root);
        return;
      }
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) fix(node);
      for (const field of document.querySelectorAll('input, textarea')) {
        const input = field as HTMLInputElement;
        if (pattern.test(input.value)) input.value = input.value.replace(pattern, '•••@•••');
        pattern.lastIndex = 0;
      }
    };
    mask(document.body);
    const holder = window as unknown as { __maskAddresses?: MutationObserver };
    holder.__maskAddresses?.disconnect();
    holder.__maskAddresses = new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === 'characterData') mask(record.target.parentNode ?? record.target);
        for (const added of record.addedNodes) mask(added);
      }
    });
    holder.__maskAddresses.observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
    });
  });
}

const shot = async (name: string): Promise<void> => {
  await page.waitForTimeout(400);
  await maskAddresses();
  await page.screenshot({ path: join(shots, `${tag}-${name}.png`) });
  say(`  shot ${tag}-${name}.png`);
};

const editor = () => page.locator('.code-main [role="textbox"]');
const footers = () => page.locator('.code-main .th-footer');
/** The newest row of the timeline, which is pinned to its end while a turn runs. */
const lastRow = () => page.locator('.code-main .th-item').last();
/** The key of the footer that closes the timeline, or null while something else ends it. */
async function lastFooterKey(): Promise<string | null> {
  const row = lastRow();
  if ((await row.count()) === 0) return null;
  if ((await row.getAttribute('data-kind')) !== 'footer') return null;
  return row.getAttribute('data-key');
}
/** A turn ended since `before`: a new footer closes the timeline. */
async function endedSince(before: string | null): Promise<boolean> {
  // A running turn shows its working row; until the new message is drawn, the old footer is last.
  if ((await page.locator('.code-main [data-kind="working"]').count()) > 0) return false;
  const key = await lastFooterKey().catch(() => null);
  return key !== null && key !== before;
}
const sidebar = () =>
  page.getByRole('navigation', { name: values.language === 'es' ? 'Hilos' : 'Threads' });
const threadRow = () => page.locator('[data-project] [data-thread]').first();

async function ensureProject(): Promise<void> {
  // The list is drawn once the host's projects and threads are in: never add before that.
  await sidebar().locator('.code-group').first().waitFor({ timeout: 30_000 });
  if ((await page.locator('[data-project]', { hasText: 'live-check' }).count()) > 0) return;
  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = (async () => ({
      canceled: false,
      filePaths: [folder],
    })) as typeof dialog.showOpenDialog;
  }, repo);
  await sidebar().getByRole('button', { name: 'Add project' }).first().click();
  await page.locator('[data-project]', { hasText: 'live-check' }).waitFor();
}

interface Turn {
  readonly step: string;
  readonly prompt: string;
  readonly why: string;
}

/** One line per real turn: what was asked, why, and what the tool said it used. */
function record(turn: Turn, outcome: Record<string, unknown>): void {
  if (dry) return;
  appendFileSync(
    ledger,
    `${masked(
      JSON.stringify({
        at: new Date().toISOString(),
        section: 'code',
        tool: provider,
        model: values.model ?? null,
        level: values.level ?? null,
        turns: 1,
        ...turn,
        ...outcome,
      }),
    )}\n`,
  );
}

/**
 * What the tool reported after the turn: the word on the context under the composer (its tooltip
 * holds the counts; not there while the conversation is short) and the plan ring at the foot of the sidebar (its popover).
 */
async function usage(): Promise<string> {
  const parts: string[] = [];
  const context = page.locator('.code-main [data-control="context"]');
  if ((await context.count()) > 0) {
    let said = ((await context.textContent()) ?? '').trim().toLowerCase();
    try {
      await context.hover();
      const tip = page.getByRole('tooltip');
      await tip.waitFor({ timeout: 3000 });
      said = `context ${((await tip.textContent()) ?? '').replace(/\s+/g, ' ').trim()}`;
    } catch {
      // The percent is enough.
    }
    await page.mouse.move(0, 0);
    parts.push(said);
  }
  // The plan ring opens Settings; its label is read, the windows are read on Accounts.
  const plan = page.locator('.usage-indicator:visible').first();
  if ((await plan.count()) > 0) parts.push(`plan ${(await plan.getAttribute('aria-label')) ?? ''}`);
  return parts.join(' · ');
}

/** Picks the model and the level by the tool's own words, before the first message. */
async function choose(): Promise<void> {
  if (values.model === undefined) return;
  const model = page.locator('.code-main [data-control="model"]');
  await model.waitFor({ timeout: 90_000 });
  await model.click();
  const picker = page.locator('.composer-picker');
  await picker.getByRole('option', { name: values.model, exact: true }).click();
  // The model's own levels arrive after it is chosen: the picker is opened again for them.
  await page.keyboard.press('Escape');
  await page.waitForTimeout(1500);
  if (values.level !== undefined) {
    for (let attempt = 0; ; attempt++) {
      try {
        if ((await picker.count()) === 0) await model.click();
        await picker
          .getByRole('radio', { name: values.level, exact: true })
          .click({ timeout: 5000 });
        break;
      } catch (error) {
        if (attempt >= 3) throw error;
        await page.keyboard.press('Escape');
        await page.waitForTimeout(1000);
      }
    }
    await page.keyboard.press('Escape');
  }
  say(`chosen: ${(await model.getAttribute('aria-label')) ?? ''}`);
  if (values.mode !== undefined) {
    // A mode other than the careful one, for a tool that cannot ask (its menu says so).
    const control = page.locator('.code-main [data-control="permissionMode"]');
    await control.click();
    await page.getByRole('menuitemradio', { name: values.mode, exact: true }).click();
    const confirm = page.getByRole('alertdialog');
    if (await confirm.isVisible().catch(() => false)) {
      say(`  choosing it asks: ${((await confirm.textContent()) ?? '').trim()}`);
      throw new Error('the mode asks for a confirmation; not chosen by the script');
    }
    say(`  mode: ${(await control.getAttribute('aria-label')) ?? ''}`);
  }
}

async function controlsLine(): Promise<string[]> {
  const all = page.locator('.code-main [data-control]');
  const labels: string[] = [];
  for (let index = 0; index < (await all.count()); index++) {
    labels.push((await all.nth(index).getAttribute('aria-label')) ?? '');
  }
  return labels;
}

/**
 * Sends a prompt (`null`: it was sent already, when there were `known` footers) and waits
 * for its turn to end, answering each request with `answer`.
 */
async function runTurn(
  prompt: string | null,
  answer: (card: string, choices: string[]) => string | null,
  during?: () => Promise<void>,
  known?: string | null,
): Promise<{ footer: string; requests: string[] }> {
  // Recorded: read while a reopened thread was still being drawn, the footer before the turn was
  // missing, the old footer counted as the new one and the app was quit 3.7 s into the turn.
  let before = known === undefined ? await lastFooterKey() : known;
  for (let wait = 0; known === undefined && before === null && wait < 20; wait++) {
    if ((await footers().count()) === 0) break;
    await page.waitForTimeout(500);
    before = await lastFooterKey();
  }
  const users = await page.locator('.code-main .th-item[data-kind="user"]').count();
  if (prompt !== null) {
    await editor().click();
    await page.keyboard.insertText(prompt);
    await page.keyboard.press('Enter');
    // The message is on screen before the end of anything is looked for.
    const until = Date.now() + 15_000;
    while (
      Date.now() < until &&
      (await page.locator('.code-main .th-item[data-kind="user"]').count()) <= users &&
      (await page.locator('.code-main [data-kind="working"]').count()) === 0
    ) {
      await page.waitForTimeout(200);
    }
  }
  const requests: string[] = [];
  const deadline = Date.now() + 300_000;
  while (!(await endedSince(before))) {
    if (during !== undefined) await during();
    if (Date.now() > deadline) throw new Error('the turn did not end in 300 s');
    await answerRequest(requests, answer);
    await page.waitForTimeout(400);
  }
  await page.waitForTimeout(2500);
  const footer = ((await footers().last().textContent()) ?? '').replace(/\s+/g, ' ').trim();
  return { footer, requests };
}

/**
 * Answers the request on screen, if there is one: the first of a turn is
 * pictured. Returns whether one was answered.
 */
async function answerRequest(
  requests: string[],
  answer: (card: string, choices: string[]) => string | null,
): Promise<boolean> {
  const card = page.locator('.code-main .th-request').last();
  const buttons = card.locator('.th-request-actions button:enabled');
  if ((await buttons.count()) === 0 || !(await buttons.first().isVisible())) return false;
  const text = ((await card.textContent()) ?? '').replace(/\s+/g, ' ').trim();
  const choices = (await buttons.allTextContents()).map((label) => label.trim());
  requests.push(`${text} [${choices.join(' | ')}]`);
  say(`  the tool asks: ${text}`);
  say(`  its choices: ${choices.join(' | ')}`);
  if (requests.length === 1) {
    const needs = sidebar().locator('[data-thread][data-attention="needs"]');
    check('the row of the thread says it needs the person', (await needs.count()) > 0);
    await shot(`${stepName}-request`);
  }
  const pick = answer(text, choices);
  if (pick === null || requests.length > 5) throw new Error('stopped at a request (by design)');
  await buttons.filter({ hasText: pick }).first().click();
  say(`  answered: ${pick}`);
  await page.waitForTimeout(800);
  return true;
}

/** The tool's own "allow once" in its words: the narrowest choice that lets the call run. */
function allowOnce(_card: string, choices: string[]): string | null {
  const narrow = choices.find((choice) => /^(allow|yes|approve|accept|run)\b/i.test(choice));
  const wide = /(always|session|all|don.t ask|every)/i;
  const once =
    choices.find(
      (choice) => /^(allow|yes|approve|accept|run)\b/i.test(choice) && !wide.test(choice),
    ) ??
    narrow ??
    null;
  return once;
}

function worktreeOf(branch: string): string {
  const blocks = git(repo, 'worktree', 'list', '--porcelain').split(/\r?\n\r?\n/);
  const block = blocks.find((entry) => entry.includes(`branch refs/heads/${branch}`));
  return /^worktree (.+)$/m.exec(block ?? '')?.[1]?.trim() ?? '';
}

/** The Changes tab in front stops showing its loading lines within 15 s. */
async function changesSettled(): Promise<boolean> {
  const loading = page.locator('#dock-body .ship-loading');
  const until = Date.now() + 15_000;
  while (Date.now() < until) {
    if ((await loading.count()) === 0) return true;
    await page.waitForTimeout(500);
  }
  return false;
}

async function openThread(): Promise<void> {
  if ((await page.locator('.code-title').count()) > 0) return;
  await threadRow().click();
  await page.locator('.code-title').waitFor();
}

// ------------------------------------------------------------------ steps

let stepName = '';

async function look(): Promise<void> {
  const model = page.locator('.code-main [data-control="model"]');
  await model.waitFor({ timeout: 90_000 });
  say(`controls: ${(await controlsLine()).join(' · ')}`);
  await model.click();
  const picker = page.locator('.composer-picker');
  await picker.locator('[role="option"]').first().waitFor({ timeout: 90_000 });
  const models = await picker.locator('[role="option"]').allTextContents();
  say(`models: ${models.map((text) => text.trim()).join(' | ')}`);
  const groups = picker.locator('[role="radiogroup"]');
  for (let index = 0; index < (await groups.count()); index++) {
    const group = groups.nth(index);
    const labels = await group.locator('[role="radio"]').allTextContents();
    say(
      `${(await group.getAttribute('aria-label')) ?? 'level'}: ${labels.map((text) => text.trim()).join(' | ')}`,
    );
  }
  await shot('00-model-picker');
  await page.keyboard.press('Escape');
  // The access controls, each opened once, in the tool's words.
  const access = page.locator('.code-main [data-control]:not([data-control="model"])');
  for (let index = 0; index < (await access.count()); index++) {
    const control = access.nth(index);
    const id = (await control.getAttribute('data-control')) ?? `control-${index}`;
    await control.click();
    const options = page.locator('[role="menuitemradio"], [role="option"]');
    await options
      .first()
      .waitFor({ timeout: 5000 })
      .catch(() => undefined);
    await page.waitForTimeout(300);
    const words = (await options.allTextContents()).map((text) => text.trim()).filter(Boolean);
    say(`${id}: ${words.join(' | ')}`);
    await shot(`00-control-${id}`);
    await page.keyboard.press('Escape');
  }
  await page.evaluate(`window.location.hash = '#/settings/accounts'`);
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await dialog.waitFor();
  await page.waitForTimeout(1500);
  say(
    `accounts: ${((await dialog.locator('.settings-page-scroll').textContent()) ?? '').replace(/\s+/g, ' ').trim()}`,
  );
  await shot('00-accounts');
  await page.keyboard.press('Escape');
}

async function stepOne(): Promise<void> {
  await choose();
  say(`controls: ${(await controlsLine()).join(' · ')}`);
  check(
    'a new thread in a repository gets a new worktree',
    (await page.getByRole('button', { name: 'Workspace: New worktree' }).count()) === 1,
  );
  await shot('01-before');
  const prompt = dry
    ? 'Please approve: create hello.txt containing the word hi.'
    : 'Create hello.txt containing the word hi.';
  let tree = '';
  const answer = (card: string, choices: string[]): string | null => {
    // The scripted tool writes nothing: the file appears while it asks, as a tool would write it.
    if (dry && tree !== '' && !existsSync(join(tree, 'hello.txt'))) {
      writeFileSync(join(tree, 'hello.txt'), 'hi\n');
    }
    return allowOnce(card, choices);
  };
  const turn = await runTurn(prompt, answer, async () => {
    if (
      state.branch === undefined &&
      (await page.locator('[data-control="place-branch"]').count()) > 0
    ) {
      state.branch = (
        (await page.locator('[data-control="place-branch"]').textContent()) ?? ''
      ).trim();
      tree = worktreeOf(state.branch);
      state.worktree = tree;
      saveState();
      say(`  branch ${state.branch} · worktree ${tree}`);
    }
  });
  record(
    { step: '1', prompt, why: 'ask-first edit, allow, changes, undo' },
    { footer: turn.footer, requests: turn.requests, usage: await usage() },
  );
  say(`turn 1 ends with: ${turn.footer}`);
  tree = state.worktree ?? '';
  const file = join(tree, 'hello.txt');
  check('the thread works in a worktree of its own', tree !== '' && existsSync(tree));
  check('the tool asked before it wrote', turn.requests.length > 0);
  check('hello.txt is in the worktree', existsSync(file));
  check(
    'it holds the word hi',
    existsSync(file) && readFileSync(file, 'utf8').trim().toLowerCase() === 'hi',
  );
  check('the project folder is untouched', !existsSync(join(repo, 'hello.txt')));
  // What the turn changed is measured between its snapshots once it ended: it can come later.
  const counted = await footers()
    .last()
    .getByText(/\b1 file\b/)
    .waitFor({ timeout: 20_000 })
    .then(() => true)
    .catch(() => false);
  check('the footer counts 1 file', counted);
  const row = ((await threadRow().textContent()) ?? '').replace(/\s+/g, ' ').trim();
  say(`the thread's row: ${row}`);
  await shot('01-turn');

  // The changes of the turn, in the Changes tab, then undone.
  await footers().last().locator('button', { hasText: /file/ }).click();
  const changes = page.locator('[data-ship="changes"][data-scope="turn"]');
  await changes.getByText('hello.txt').first().waitFor({ timeout: 20_000 });
  await shot('01-changes');
  await changes.getByRole('button', { name: 'Undo this turn' }).click();
  const undo = page.getByRole('alertdialog');
  say(`undo asks: ${((await undo.textContent()) ?? '').replace(/\s+/g, ' ').trim()}`);
  await undo.getByRole('button', { name: 'Undo', exact: true }).click();
  await page
    .getByText(/1 file removed/)
    .first()
    .waitFor({ timeout: 15_000 });
  check('undo removed hello.txt', !existsSync(file));
  const said = page.locator('[data-ship="turn-undone"]');
  check('the Changes tab says the turn was undone', (await said.count()) > 0);
  await shot('01-undone');
  await page.locator('.code-head').getByRole('button', { name: 'Toggle side panel' }).click();
}

async function stepTwo(): Promise<void> {
  await openThread();
  const prompt = dry
    ? 'Give me the slow answer'
    : 'Count from 1 to 40, one number per line, slowly.';
  const before = await lastFooterKey();
  await editor().click();
  await page.keyboard.insertText(prompt);
  await page.keyboard.press('Enter');
  // A model writes forty lines in a second or two: the next message goes as soon as the
  // turn runs, and Stop right after it.
  const answer = page.locator('.code-main .th-prose').last();
  const working = sidebar().locator('section', { hasText: 'Working' });
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if ((await endedSince(before)) || (await working.count()) > 0) break;
    await page.waitForTimeout(100);
  }
  check('the sidebar lists the thread under Working', (await working.count()) > 0);
  const running = !(await endedSince(before));
  check('the count is still running when the next message goes', running);
  await shot('02-streaming');
  if (running) {
    await editor().click();
    await page.keyboard.insertText('Also end with the word done.');
    await page.keyboard.press('Enter');
    const queued = page.getByText(/Queued 1/);
    await queued
      .first()
      .waitFor({ timeout: 5000 })
      .catch(() => undefined);
    const wasQueued = (await queued.count()) > 0;
    say(`  the message while it runs: ${wasQueued ? 'queued' : 'not shown as queued'}`);
    await shot('02-queued');
    if (wasQueued) {
      // The queue folds under its count; it opens to show each message.
      const sendNow = page.getByRole('button', { name: 'Send now' }).first();
      if ((await sendNow.count()) === 0) await queued.first().click();
      await shot('02-queue-open');
      await sendNow.click();
      await page.waitForTimeout(1500);
      const still = (await page.getByText(/Queued 1/).count()) > 0;
      say(
        `  Send now: ${still ? 'the tool cannot take it while it runs; it stays first' : 'joined the running turn'}`,
      );
      if (still) {
        const remove = page.getByRole('button', { name: 'Remove' }).first();
        if ((await remove.count()) === 0) await queued.first().click();
        await remove.click();
        await page
          .getByText(/Queued 1/)
          .first()
          .waitFor({ state: 'detached', timeout: 5000 });
      }
    }
  }
  if (!(await endedSince(before))) {
    if ((await page.locator('.code-main .th-request-actions button:enabled').count()) > 0) {
      say('  the tool asks during the count: stopped while it waits');
    }
    say(
      `  stopped at: ${((await answer.textContent().catch(() => '')) ?? '').replace(/\s+/g, ' ').slice(-60)}`,
    );
    // The answer may end in the moment Stop is reached: then there is nothing to stop.
    await page
      .getByRole('button', { name: 'Stop' })
      .first()
      .click({ timeout: 5000 })
      .catch(() => say('  the turn ended as Stop was pressed'));
  } else {
    say('  the turn ended before Stop could be pressed');
  }
  await page
    .getByText('Stopped', { exact: true })
    .last()
    .waitFor({ timeout: 60_000 })
    .catch(() => undefined);
  const footer = ((await footers().last().textContent()) ?? '').replace(/\s+/g, ' ').trim();
  say(`turn 2 ends with: ${footer}`);
  record(
    { step: '2', prompt, why: 'stop mid-way; a message while it runs' },
    { footer, usage: await usage() },
  );
  check('the turn says Stopped', /Stopped/.test(footer));
  const text = ((await answer.textContent().catch(() => '')) ?? '').trim();
  check('it stopped before 40', !/\b40\b/.test(text));
  check('the composer takes text again', await editor().isEditable());
  check('Working is gone from the sidebar', (await working.count()) === 0);
  await shot('02-stopped');
}

async function stepThree(): Promise<void> {
  // The thread is on screen when the app quits, as it would be after turn 2.
  await openThread();
  await quit();
  await start();
  await page.locator('.code-title').waitFor({ timeout: 30_000 });
  const title = ((await page.locator('.code-title').textContent()) ?? '').trim();
  const shown = await page.locator('.code-main .th-user').count();
  say(`  reopened: "${title}" with ${shown} of its messages drawn`);
  check('the thread is open again after a restart, with its conversation', shown > 0);
  await shot('03-restarted');
  // The scripted tool answers at once; a slow answer leaves the time to look away.
  const prompt = dry
    ? 'Which file did you create earlier? Give me the slow answer'
    : 'Which file did you create earlier?';
  // The window goes to the tray as soon as the message is sent: the end of the turn is a
  // notification.
  const before = await lastFooterKey();
  await editor().click();
  await page.keyboard.insertText(prompt);
  await page.keyboard.press('Enter');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.hide());
  type Shown = { kind: string; delivery: string; title: string };
  const shownNow = (): Promise<Shown[]> =>
    app.evaluate(
      () => (globalThis as { __complotNotify?: { shown: Shown[] } }).__complotNotify?.shown ?? [],
    );
  const until = Date.now() + 300_000;
  let recorded: Shown[] = [];
  while (Date.now() < until) {
    recorded = await shownNow();
    if (recorded.length > 0) break;
    await new Promise((done) => setTimeout(done, 1000));
  }
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.show());
  say(`notifications: ${JSON.stringify(recorded)}`);
  check('a notification fired while the window was away', recorded.length > 0);
  // A request shows as a notification too: none is answered here.
  const turn = await runTurn(null, () => null, undefined, before);
  const answer = ((await page.locator('.code-main .th-prose').last().textContent()) ?? '').trim();
  say(`turn 3 answer: ${answer.slice(0, 200)}`);
  record(
    { step: '3', prompt, why: 'resumed after a quit' },
    { footer: turn.footer, answer: answer.slice(0, 200), usage: await usage() },
  );
  check('it knows the file', dry || /hello\.txt/i.test(answer));
  // The host says whether the tool's own conversation was opened again.
  const log = join(dataDir, 'logs', 'host.log');
  const opened = existsSync(log)
    ? readFileSync(log, 'utf8')
        .split(/\r?\n/)
        .filter((line) => line.includes('session opened'))
        .at(-1)
    : undefined;
  say(`host: ${opened ?? 'no "session opened" line'}`);
  check('the session was resumed, not started anew', opened?.includes('"resumed":true') === true);
  await shot('03-resumed');
}

async function stepFour(): Promise<void> {
  await openThread();
  const images = page.locator('.code-main input[data-input="images"]');
  if ((await images.count()) > 0) {
    const png = join(work, 'red-square.png');
    writeFileSync(
      png,
      encodePng(48, 48, (x, y) =>
        x >= 12 && x < 36 && y >= 12 && y < 36 ? [220, 30, 30, 255] : [255, 255, 255, 255],
      ),
    );
    await images.setInputFiles(png);
    await page.waitForTimeout(800);
    await shot('04-attached');
    // The composer refuses a picture the tool cannot take, and says so: nothing is sent.
    const refused = page
      .locator('.code-main')
      .getByText(/cannot take images/)
      .first();
    if (await refused.isVisible().catch(() => false)) {
      say(`  the composer says: ${((await refused.textContent()) ?? '').trim()}`);
      check('the tool takes no pictures and the app says so', true);
      return;
    }
    const prompt = 'What is in this picture, in three words?';
    const turn = await runTurn(prompt, () => null);
    const answer = ((await page.locator('.code-main .th-prose').last().textContent()) ?? '').trim();
    say(`turn 4 answer: ${answer.slice(0, 200)}`);
    record(
      { step: '4', prompt, why: 'a picture' },
      { footer: turn.footer, answer: answer.slice(0, 200), usage: await usage() },
    );
    check('it saw red', dry || /red/i.test(answer));
    const thumb = page.locator('.code-main .th-user img, .code-main .md-thumb').last();
    check('the picture shows in the thread', (await thumb.count()) > 0);
    await shot('04-answered');
    if ((await thumb.count()) > 0) {
      await thumb.click();
      const viewer = page.getByRole('dialog');
      await viewer.waitFor({ timeout: 10_000 }).catch(() => undefined);
      check('it opens in the viewer', (await viewer.count()) > 0);
      await shot('04-viewer');
      await page.keyboard.press('Escape');
    }
    return;
  }
  const fork = page.getByRole('button', { name: 'Fork from here' });
  if ((await fork.count()) === 0) {
    say('no pictures and no fork for this tool: step 4 has nothing to spend on');
    await shot('04-no-picture-no-fork');
    return;
  }
  const rows = await page.locator('[data-project] [data-thread]').count();
  await fork.last().click();
  await page.waitForTimeout(1500);
  check(
    'the fork is a thread of its own',
    (await page.locator('[data-project] [data-thread]').count()) === rows + 1,
  );
  const prompt = 'Which file did you create earlier?';
  const turn = await runTurn(prompt, () => null);
  const answer = ((await page.locator('.code-main .th-prose').last().textContent()) ?? '').trim();
  record(
    { step: '4', prompt, why: 'fork keeps the conversation' },
    { footer: turn.footer, answer: answer.slice(0, 200), usage: await usage() },
  );
  check('the fork knows the file', dry || /hello\.txt/i.test(answer));
  await shot('04-fork');
}

/**
 * The picture check: the tool itself opens a picture in the thread's folder, and
 * the thumbnail shows under its steps, drawn, and opens in the viewer. One turn:
 * in the thread of step 1 when there is one, else as the first turn of a new
 * thread, the picture committed to the project so its worktree holds it.
 */
async function seen(): Promise<void> {
  const name = 'blue-square.png';
  const picture = encodePng(48, 48, (x, y) =>
    x >= 12 && x < 36 && y >= 12 && y < 36 ? [30, 60, 220, 255] : [255, 255, 255, 255],
  );
  const prompt = `Use your Read tool on ./${name}, then name its main color in one word.`;
  let turn: Awaited<ReturnType<typeof runTurn>>;
  if ((state.worktree ?? '') === '') {
    if (!existsSync(join(repo, name))) {
      writeFileSync(join(repo, name), picture);
      git(repo, 'add', name);
      git(repo, 'commit', '--quiet', '-m', 'Add a picture');
    }
    await choose();
    turn = await runTurn(prompt, allowOnce, async () => {
      if (
        state.branch === undefined &&
        (await page.locator('[data-control="place-branch"]').count()) > 0
      ) {
        state.branch = (
          (await page.locator('[data-control="place-branch"]').textContent()) ?? ''
        ).trim();
        state.worktree = worktreeOf(state.branch);
        saveState();
        say(`  branch ${state.branch} · worktree ${state.worktree}`);
      }
    });
  } else {
    await openThread();
    writeFileSync(join(state.worktree ?? '', name), picture);
    turn = await runTurn(prompt, allowOnce);
  }
  const answer = ((await page.locator('.code-main .th-prose').last().textContent()) ?? '').trim();
  say(`picture answer: ${answer.slice(0, 200)}`);
  record(
    { step: 'seen', prompt, why: 'the tool opens a picture itself' },
    { footer: turn.footer, answer: answer.slice(0, 200), requests: turn.requests },
  );
  // The file's own name says blue: only the answer without it counts.
  check('it saw blue', dry || /blue/i.test(answer.split(name.replace('.png', '')).join('')));
  const strip = page.locator('.code-main .md-strip').last();
  const thumb = strip.locator('.md-thumb').first();
  check('a thumbnail shows under the steps', (await thumb.count()) > 0);
  if ((await thumb.count()) > 0) {
    const image = thumb.locator('img');
    const width = await image
      .evaluate((element) => (element as HTMLImageElement).naturalWidth)
      .catch(() => 0);
    say(`  thumbnail: ${(await image.getAttribute('src')) ?? ''} · ${width} px wide`);
    check('the thumbnail is drawn', width > 0);
    await shot('05-seen');
    await thumb.click();
    const viewer = page.getByRole('dialog');
    await viewer.waitFor({ timeout: 10_000 }).catch(() => undefined);
    check('it opens in the viewer', (await viewer.count()) > 0);
    await shot('05-seen-viewer');
    await page.keyboard.press('Escape');
  } else {
    await shot('05-seen');
  }
}

/**
 * Codex on Windows while its sandbox is not set up: one edit asked for. Codex's
 * own setup is offered before the message goes; the answer is "Not now" (the
 * setup changes the person's Codex installation and is theirs to run). Any
 * request Codex makes after that is allowed once, at most four.
 */
async function sandboxStep(): Promise<void> {
  if (provider !== 'codex' && !dry) throw new Error('the sandbox step is for Codex');
  await choose();
  await shot('08-before');
  // `--prompt` asks for something that needs no edit and no command, once the notice is known.
  const prompt = values.prompt ?? 'Create hello.txt containing the word hi.';
  const offers: string[] = [];
  const answer = (card: string, choices: string[]): string | null => {
    if (choices.some((choice) => /administrator/i.test(choice))) {
      offers.push(card);
      // The setup itself only when the run was started with the person's word for it.
      if (values.setup === 'elevated') {
        return choices.find((choice) => /^Set up default sandbox/.test(choice)) ?? null;
      }
      if (values.setup === 'unelevated') {
        return choices.find((choice) => /^Use non-admin sandbox/.test(choice)) ?? null;
      }
      return choices.find((choice) => choice === 'Not now') ?? null;
    }
    return allowOnce(card, choices);
  };
  const turn = await runTurn(prompt, answer, async () => {
    if (
      state.branch === undefined &&
      (await page.locator('[data-control="place-branch"]').count()) > 0
    ) {
      state.branch = (
        (await page.locator('[data-control="place-branch"]').textContent()) ?? ''
      ).trim();
      state.worktree = worktreeOf(state.branch);
      saveState();
    }
  });
  // Notices are folded into one row when they come together: opened, then read.
  const folded = page.locator('.code-main .th-item button[aria-expanded="false"]', {
    hasText: /notice/,
  });
  for (let round = 0; round < 4 && (await folded.count()) > 0; round++) {
    await folded.first().click();
    await page.waitForTimeout(300);
  }
  const rows = (await page.locator('.code-main .th-item').allInnerTexts()).map((text) =>
    text.replace(/\s+/g, ' ').trim(),
  );
  const said = rows.filter((text) => /sandbox/i.test(text));
  record(
    {
      step: 'sandbox',
      prompt,
      why:
        values.setup === 'elevated' || values.setup === 'unelevated'
          ? `the sandbox setup offered and run, Codex's ${values.setup} kind`
          : 'the sandbox notice and its setup offered, Not now',
    },
    { footer: turn.footer, requests: turn.requests, notices: said, usage: await usage() },
  );
  say(`the turn ends with: ${turn.footer}`);
  check(`the setup was offered once (${offers.length})`, offers.length === 1);
  if (values.setup === 'elevated' || values.setup === 'unelevated') {
    check(
      'the thread says the sandbox is set up',
      said.some((text) => /sandbox of Codex is set up/i.test(text)),
    );
  } else {
    check(
      'the thread says what fails until the sandbox is set up',
      said.some((text) => /fail until its sandbox is set up/i.test(text)),
    );
  }
  const file = join(state.worktree ?? '', 'hello.txt');
  say(`  hello.txt ${existsSync(file) ? 'was written' : 'was not written'}`);
  await shot('08-turn');
  for (const row of rows) say(`  | ${row.slice(0, 400)}`);
}

async function extras(): Promise<void> {
  await openThread();
  const tree = state.worktree ?? '';
  // The thread's terminal opens in its worktree: Ctrl+J, the panel's own key for its terminal.
  await page.locator('.code-main .th-prose').last().click();
  await page.keyboard.press('Control+j');
  await page
    .locator('.dock-tab[aria-selected="true"][data-kind="terminal"]')
    .waitFor({ timeout: 30_000 });
  const body = page.locator('#dock-body');
  const begin = body.getByRole('button', { name: 'Start terminal' });
  if (await begin.isVisible().catch(() => false)) await begin.click();
  await body.locator('.xterm').first().waitFor({ timeout: 30_000 });
  await page.waitForTimeout(2500);
  await body.locator('.xterm').first().click();
  // The terminal draws on a canvas: the shell writes where it is to a file of the run.
  const where = join(work, 'cwd.txt').replaceAll('\\', '/');
  rmSync(where, { force: true });
  await page.keyboard.type(`(Get-Location).Path | Set-Content -Encoding ascii '${where}'`);
  await page.keyboard.press('Enter');
  const until = Date.now() + 20_000;
  while (Date.now() < until && !existsSync(where)) await page.waitForTimeout(500);
  const cwd = existsSync(where) ? readFileSync(where, 'utf8').trim() : '';
  say(`  the terminal is in: ${cwd}`);
  check(
    'the terminal opens in the worktree',
    cwd !== '' && resolve(cwd).toLowerCase() === resolve(tree).toLowerCase(),
  );
  await shot('05-terminal');

  // A file made again, committed from the Changes tab.
  writeFileSync(join(tree, 'hello.txt'), 'hi\n');
  await page.locator('.dock-tab[data-kind="changes"]').first().click();
  await page
    .locator('[data-ship="changes"]')
    .getByText('hello.txt')
    .first()
    .waitFor({ timeout: 20_000 });
  const action = page.locator('[data-ship="action"]').first();
  await action.waitFor({ timeout: 20_000 });
  say(`the git action: ${(await action.textContent()) ?? ''}`);
  await shot('05-changes-before-commit');
  await action.click();
  const confirm = page.locator('[data-ship="commit-confirm"]');
  if (
    (await confirm.count()) > 0 ||
    (await confirm
      .waitFor({ timeout: 5000 })
      .then(() => true)
      .catch(() => false))
  ) {
    await confirm.click();
  }
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline && git(tree, 'status', '--porcelain').trim() !== '') {
    await page.waitForTimeout(500);
  }
  check(
    'hello.txt is committed on the thread branch',
    git(tree, 'status', '--porcelain').trim() === '',
  );
  say(`last commit: ${git(tree, 'log', '-1', '--format=%s').trim()}`);
  check('the Changes tab settles on "nothing to commit"', await changesSettled());
  await shot('05-committed');
}

/**
 * No turn of an installed tool: the scripted one runs a slow answer while the window
 * goes to the tray, the tray lists it, and Quit asks first (answered "no").
 */
async function tray(): Promise<void> {
  if (provider !== 'demo') throw new Error('the tray step runs with --provider demo only');
  await openThread();
  await editor().click();
  await page.keyboard.insertText('Give me the slow answer');
  await page.keyboard.press('Enter');
  await sidebar().locator('section', { hasText: 'Working' }).waitFor({ timeout: 30_000 });
  // The close button of the window: hides it, the turn goes on.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close());
  await page.waitForTimeout(1500);
  const visible = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]?.isVisible(),
  );
  check('closing hides the window', visible === false);
  const view = await app.evaluate(
    () =>
      (globalThis as { __complotNotify?: { tray: { summary: string; entries: string[] } } })
        .__complotNotify?.tray,
  );
  say(`the tray: ${JSON.stringify(view)}`);
  check('the tray lists what is working', (view?.entries.length ?? 0) > 0);
  // Quit with the turn running: the question comes first; "no" keeps everything.
  await app.evaluate(({ dialog }) => {
    const asked: string[] = [];
    (globalThis as { __asked?: string[] }).__asked = asked;
    dialog.showMessageBox = (async (...args: unknown[]) => {
      const options = args.at(-1) as { message: string; buttons?: string[] };
      asked.push(`${options.message} [${(options.buttons ?? []).join(' | ')}]`);
      return { response: 1, checkboxChecked: false };
    }) as typeof dialog.showMessageBox;
  });
  await app.evaluate(({ app: electron }) => electron.quit());
  await page.waitForTimeout(1500);
  const asked = await app.evaluate(() => (globalThis as { __asked?: string[] }).__asked ?? []);
  say(`quit asked: ${JSON.stringify(asked)}`);
  check('quit asks first while a turn runs', asked.length === 1);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.show());
  await page.waitForTimeout(800);
  check('the app is still there after "no"', await page.locator('.code-title').isVisible());
  await shot('06-after-quit-no');
  // The slow answer may be over by now; if not, it is stopped so nothing runs on.
  const stop = page.getByRole('button', { name: 'Stop' });
  if (
    await stop
      .first()
      .isVisible()
      .catch(() => false)
  )
    await stop.first().click();
  const until = Date.now() + 30_000;
  while (Date.now() < until && (await lastRow().getAttribute('data-kind')) !== 'footer') {
    await page.waitForTimeout(500);
  }
}

/** No turn: the same screens in Spanish, for whatever is left in English or cut off. */
async function spanish(): Promise<void> {
  await quit();
  ({ app, page } = await launchApp({
    dataDir,
    settings: {
      'appearance.theme': 'dark',
      'code.lastProvider': provider,
      'sessions.writerProvider': 'demo',
      'general.language': 'es',
    },
    env: {
      COMPLOT_PROVIDERS: provider === 'demo' ? 'demo' : `demo,${provider}`,
      COMPLOT_DEMO_DRIVER: '1',
      ...gitEnv,
    },
  }));
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win?.unmaximize();
    win?.setSize(1280, 800);
    win?.center();
  });
  await openThread();
  await page.waitForTimeout(1500);
  say(`  the Changes tab settled: ${await changesSettled()}`);
  await shot('07-es-thread');
  await page.locator('.code-main [data-control="model"]').click();
  await shot('07-es-model-picker');
  await page.keyboard.press('Escape');
  const access = page.locator('.code-main [data-control="access"]');
  if ((await access.count()) > 0) {
    await access.click();
    await shot('07-es-access');
    await page.keyboard.press('Escape');
  }
  await page.locator('.code-head').getByRole('button').last().click();
  await page.waitForTimeout(1200);
  await shot('07-es-panel');
  for (const where of ['accounts', 'models', 'code', 'git', 'appearance', 'system']) {
    await page.evaluate(`window.location.hash = '#/settings/${where}'`);
    await page.waitForTimeout(1200);
    await shot(`07-es-settings-${where}`);
  }
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.getByRole('tab', { name: 'Agentes' }).click();
  await page.waitForTimeout(1200);
  await shot('07-es-agents');
}

// ------------------------------------------------- the walk of the close

const userRows = () => page.locator('.code-main .th-item[data-kind="user"]');
/** The status line's word for the queue ("1 queued"). */
const queuedWord = () =>
  page.locator('.code-main .th-status-line button[aria-expanded]', { hasText: /\d/ });
const flat = (text: string | null): string => (text ?? '').replace(/\s+/g, ' ').trim();

async function send(text: string): Promise<void> {
  await editor().click();
  await page.keyboard.insertText(text);
  await page.keyboard.press('Enter');
}

/** The new thread's branch and worktree, once the first send made them. */
async function captureBranch(): Promise<void> {
  if (
    state.branch !== undefined ||
    (await page.locator('[data-control="place-branch"]').count()) === 0
  )
    return;
  state.branch = flat(await page.locator('[data-control="place-branch"]').textContent());
  state.worktree = worktreeOf(state.branch);
  saveState();
  say(`  branch ${state.branch} · worktree ${state.worktree}`);
}

/** A thread on screen: the one there is, or a new one with the model chosen. */
async function threadOrNew(): Promise<void> {
  if ((await threadRow().count()) === 0) await choose();
  else await openThread();
}

/** The rows of the newest turn, as text: what the thread says after it. */
async function lastTurnRows(): Promise<string[]> {
  const rows = await page.locator('.code-main .th-item').allInnerTexts();
  const lastUser = (
    await page
      .locator('.code-main .th-item')
      .evaluateAll((items) => items.map((item) => item.getAttribute('data-kind')))
  ).lastIndexOf('user');
  return rows.slice(Math.max(0, lastUser)).map((row) => flat(row).slice(0, 300));
}

/**
 * Two turns: a command that takes a few seconds (allowed once when the tool
 * asks), a second message sent while it runs, which waits in the queue and
 * starts by itself when the first turn ends; the second one runs a long
 * command and is stopped mid-way.
 */
async function queueStep(): Promise<void> {
  await threadOrNew();
  const first = dry
    ? 'Please approve: run it'
    : 'Run the command `ping -n 8 127.0.0.1`, then reply with the single word: done.';
  const second = dry
    ? 'Give me the slow answer'
    : 'Run the command `ping -n 40 127.0.0.1`, then reply with the single word: over.';
  const usersBefore = await userRows().count();
  const footersBefore = await footers().count();
  await send(first);
  await page
    .locator('.code-main [data-kind="working"], .code-main .th-request-actions button:enabled')
    .first()
    .waitFor({ timeout: 90_000 });
  await captureBranch();
  await send(second);
  await queuedWord().waitFor({ timeout: 10_000 });
  say(`  the status line: ${flat(await page.locator('.code-main .th-status-line').textContent())}`);
  check('the second message waits in the queue', (await queuedWord().count()) === 1);
  await shot('10-queued');
  await queuedWord().click();
  await page.locator('.code-main .th-queue').waitFor({ timeout: 5000 });
  say(`  the queue: ${flat(await page.locator('.code-main .th-queue').textContent())}`);
  await shot('10-queue-open');
  await queuedWord().click();

  // The first turn runs on, its requests allowed once; the queued message then starts by itself.
  const requests: string[] = [];
  const until = Date.now() + 300_000;
  while ((await userRows().count()) < usersBefore + 2) {
    if (Date.now() > until) throw new Error('the queued message did not start in 300 s');
    await captureBranch();
    await answerRequest(requests, allowOnce);
    await page.waitForTimeout(300);
  }
  const firstFooter = flat(await footers().nth(footersBefore).textContent());
  say(`turn 1 ends with: ${firstFooter}`);
  check('the first turn ended by itself', firstFooter !== '' && !/Stopped/.test(firstFooter));
  check('the queued message started without a click', (await queuedWord().count()) === 0);
  record(
    {
      step: 'queue',
      prompt: first,
      why: 'a turn with a message queued behind it; the queued one starts when it ends',
    },
    { footer: firstFooter, requests },
  );
  await shot('10-queued-started');

  // The second turn: its command allowed once, then Stop while it runs.
  const second_requests: string[] = [];
  let since = Date.now();
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    if (await answerRequest(second_requests, allowOnce)) since = Date.now();
    if ((await footers().count()) > footersBefore + 1) break;
    if (Date.now() - since > (dry ? 1500 : 6000)) break;
    await page.waitForTimeout(300);
  }
  const running = (await footers().count()) === footersBefore + 1;
  check('the second turn still runs when Stop is pressed', running);
  await shot('10-before-stop');
  if (running) {
    // Send is Stop while a turn runs and the field is empty.
    await page
      .locator('.code-main')
      .getByRole('button', { name: 'Stop', exact: true })
      .first()
      .click();
  }
  await footers()
    .nth(footersBefore + 1)
    .waitFor({ timeout: 60_000 });
  await page.waitForTimeout(2000);
  const footer = flat(await footers().last().textContent());
  say(`turn 2 ends with: ${footer}`);
  const rows = await lastTurnRows();
  for (const row of rows) say(`  | ${row}`);
  record(
    { step: 'queue-stop', prompt: second, why: 'the queued message, stopped mid-way' },
    { footer, requests: second_requests, rows },
  );
  check('the turn says Stopped', /Stopped/.test(footer));
  check('the composer takes text again', await editor().isEditable());
  check('nothing is left in the queue', (await queuedWord().count()) === 0);
  await shot('10-stopped');
}

/** One turn in Claude's Plan mode, left by the plan's own way out (or by the mode control). */
async function planStep(): Promise<void> {
  await openThread();
  const control = page.locator('.code-main [data-control="permissionMode"]');
  const before = await control.getAttribute('aria-label');
  /** Opens the mode menu (again, when a click landed while another menu was closing). */
  const pick = async (name: string, picture?: string): Promise<void> => {
    const item = page.getByRole('menuitemradio', { name, exact: true });
    for (let attempt = 0; attempt < 3 && !(await item.isVisible()); attempt++) {
      await control.click();
      await item.waitFor({ timeout: 3000 }).catch(() => undefined);
    }
    if (picture !== undefined) await shot(picture);
    await item.click();
  };
  await pick('Plan', '11-plan-menu');
  await page.waitForTimeout(800);
  const chosen = await control.getAttribute('aria-label');
  say(`  mode: ${before} → ${chosen}`);
  check('the mode reads Plan', /Plan/.test(chosen ?? ''));
  await shot('11-plan-chosen');
  const prompt = dry
    ? 'Make a plan'
    : 'Plan how to add notes.txt containing the word hi. Two short steps.';
  let started = false;
  const answer = (card: string, choices: string[]): string | null => {
    if (choices.includes('Start')) {
      started = true;
      return 'Start';
    }
    return allowOnce(card, choices);
  };
  const turn = await runTurn(prompt, answer, captureBranch);
  const after = await control.getAttribute('aria-label');
  const rows = await lastTurnRows();
  for (const row of rows) say(`  | ${row}`);
  say(`  mode after the turn: ${after}`);
  record(
    { step: 'plan', prompt, why: "Plan mode for one turn, left by the plan's own way out" },
    { footer: turn.footer, requests: turn.requests, modeBefore: chosen, modeAfter: after, rows },
  );
  check('the plan was offered and started', started);
  check('the mode left Plan', !/Plan/.test(after ?? ''));
  const notes = join(state.worktree ?? '', 'notes.txt');
  say(`  notes.txt ${existsSync(notes) ? 'was written' : 'was not written'}`);
  await shot('11-plan-done');
  if (!started && /Plan/.test(after ?? '')) {
    // The tool did not use its way out: the mode control is the other one.
    await pick('Manual');
    await page.waitForTimeout(800);
    say(`  mode switched back: ${await control.getAttribute('aria-label')}`);
    await shot('11-plan-left');
  }
}

/** A fork of the thread: it carries the conversation and answers on its own (one turn). */
async function forkStep(): Promise<void> {
  await openThread();
  const ids = async (): Promise<string[]> =>
    page
      .locator('[data-project] [data-thread]')
      .evaluateAll((rows) => rows.map((row) => row.getAttribute('data-thread') ?? ''));
  const before = await ids();
  const original = await page
    .locator(
      '[data-project] [data-thread][aria-current="page"], [data-project] [data-thread][data-selected]',
    )
    .first()
    .getAttribute('data-thread')
    .catch(() => null);
  const originalUsers = await userRows().count();
  const fork = page.getByRole('button', { name: 'Fork from here' });
  await fork.last().click();
  const until = Date.now() + 15_000;
  while (Date.now() < until && (await ids()).length <= before.length) {
    await page.waitForTimeout(300);
  }
  const forkId = (await ids()).find((id) => !before.includes(id)) ?? null;
  check('the fork is a thread of its own', forkId !== null);
  await page.waitForTimeout(1500);
  const carried = await userRows().count();
  say(
    `  the fork draws ${carried} of the ${originalUsers} messages; title ${flat(await page.locator('.code-title').textContent())}`,
  );
  check('the fork carries the conversation', carried === originalUsers && carried > 0);
  await shot('12-fork-open');
  const prompt =
    'Which file did you create in this conversation? One line, ending with the word marigold.';
  const turn = await runTurn(prompt, () => null);
  // biome-ignore lint/performance/useDomNodeTextContent: the rendered text is what the person reads
  const answer = flat(await page.locator('.code-main .th-prose').last().innerText());
  say(`fork answer: ${answer.slice(0, 200)}`);
  record(
    { step: 'fork', prompt, why: 'the fork keeps the conversation and answers on its own' },
    { footer: turn.footer, answer: answer.slice(0, 200) },
  );
  state.forkAnswer = answer;
  saveState();
  check('the fork answers from the conversation', dry || /notes\.txt/i.test(answer));
  await shot('12-fork-answered');
  const back = before.find((id) => id === original) ?? before[0];
  if (back !== undefined) {
    await page.locator(`[data-project] [data-thread="${back}"]`).click();
    await page.waitForTimeout(1500);
    const users = await userRows().count();
    check('the original thread did not get the fork’s message', users === originalUsers);
    await shot('12-original-after-fork');
  }
}

/** No turn: a word of the fork's answer, searched across threads. */
async function searchStep(): Promise<void> {
  const answer = state.forkAnswer ?? '';
  const word = /marigold/i.test(answer)
    ? 'marigold'
    : ([...answer.matchAll(/[A-Za-z]{6,12}/g)].map((m) => m[0]).at(-1) ?? 'hello');
  const es = values.language === 'es';
  await sidebar()
    .getByText(es ? 'Buscar' : 'Search', { exact: true })
    .first()
    .click();
  const field = page.getByRole('combobox', {
    name: es ? 'Buscar hilos y proyectos' : 'Search threads and projects',
  });
  await field.waitFor({ timeout: 5000 });
  await field.fill(word);
  await page.waitForTimeout(800);
  // biome-ignore lint/performance/useDomNodeTextContent: the rendered text is what the person reads
  const results = flat(await page.locator('#code-search-results').innerText());
  say(`search "${word}": ${results}`);
  check(
    'search finds the thread whose answer says it',
    results !== '' && !/Nothing matches|Nada coincide/.test(results),
  );
  await shot('13-search');
  await field.fill('');
  await page.keyboard.press('Escape');
}

/** What the installed Claude Code reports at a session's start, read without a turn. */
async function claudeCommands(
  cwd: string,
): Promise<{ commands: string[]; terminal: string[]; models: string[] }> {
  await import('./lib/ts-hooks.ts');
  const { locateClaude } = await import('../src/host/sessions/drivers/claude/locate.ts');
  const { killTree, toolEnvironment } = await import(
    '../src/host/sessions/drivers/claude/process.ts'
  );
  const { spawn } = await import('node:child_process');
  const sdk = await import('@anthropic-ai/claude-agent-sdk');
  const located = locateClaude(null);
  if (!located.found) throw new Error('Claude Code is not installed');
  let child: import('node:child_process').ChildProcess | null = null;
  const never: AsyncIterable<never> = {
    [Symbol.asyncIterator]: () => ({ next: () => new Promise(() => undefined) }),
  };
  const query = sdk.query({
    prompt: never,
    options: {
      pathToClaudeCodeExecutable: located.path,
      cwd,
      env: toolEnvironment(),
      persistSession: false,
      // The sources a thread's session reads (src/host/sessions/drivers/claude/session.ts).
      settingSources: ['user', 'project', 'local'],
      permissionMode: 'default',
      spawnClaudeCodeProcess: (options) => {
        child = spawn(options.command, options.args, {
          cwd: options.cwd,
          env: options.env,
          windowsHide: true,
          stdio: ['pipe', 'pipe', 'pipe'],
        });
        return child as never;
      },
    },
  });
  try {
    const init = await query.initializationResult();
    const commands = init.commands.map((command) => command.name);
    const raw = init as unknown as { terminal_commands?: unknown };
    const terminal = Array.isArray(raw.terminal_commands)
      ? (raw.terminal_commands as string[])
      : [];
    // The model rows as the tool names them; its "default" row only names the one used unnamed.
    const models = init.models
      .filter((model) => model.value !== 'default')
      .map((model) => model.displayName);
    return { commands, terminal, models };
  } finally {
    query.close();
    const spawned = child as import('node:child_process').ChildProcess | null;
    if (spawned !== null) await killTree(spawned);
  }
}

/** No turn: the slash list in the composer against the tool's own commands. */
async function commandsStep(): Promise<void> {
  await openThread();
  await editor().click();
  await page.keyboard.type('/');
  const list = page.getByRole('listbox');
  await list.waitFor({ timeout: 5000 });
  await page.waitForTimeout(600);
  const entries = (await list.locator('[role="option"]').allInnerTexts()).map(flat);
  say(`the slash list (${entries.length}): ${entries.join(' | ')}`);
  await shot('14-slash');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Backspace');
  if (provider !== 'claude' || dry) return;
  const reported = await claudeCommands(state.worktree ?? repo);
  say(`Claude reports at its start (${reported.commands.length}): ${reported.commands.join(' ')}`);
  const shown = new Set(entries.map((entry) => entry.replace(/^\//, '').toLowerCase()));
  const missing = reported.commands.filter((name) => !shown.has(name.toLowerCase()));
  say(
    `  of the tool's commands, missing from the list: ${missing.length} of ${reported.commands.length}`,
  );
}

/** No turn: the usage ring's popover, every address masked. */
async function popoverStep(): Promise<void> {
  const ring = page.locator('.usage-indicator:visible').first();
  // The tools' plan usage is read after the start: the ring comes once a tool has reported.
  await ring.waitFor({ timeout: 45_000 }).catch(() => undefined);
  if ((await ring.count()) === 0) {
    say('no usage ring: no tool reports plan usage');
    await shot('15-no-ring');
    return;
  }
  say(`the ring: ${(await ring.getAttribute('aria-label')) ?? ''}`);
  await ring.hover();
  const popover = page.locator('.usage-popover');
  await popover.waitFor({ timeout: 5000 });
  await page.waitForTimeout(800);
  say(`the popover: ${flat(await popover.textContent())}`);
  await shot('15-usage-popover');
  await page.mouse.move(640, 400);
}

/** Words a fixture, a demo or a placeholder would leave on a page. */
const FIXTURE_WORDS =
  /\b(demo|fixture|example|sample|lorem|placeholder|dummy|acme|foo|test person)\b/gi;

/**
 * Each tool's Model list in Settings › Models, opened and read; Claude's against
 * what the installed Claude Code reports at its start. The first list is pictured.
 */
async function modelLists(): Promise<void> {
  const selects = page.locator('.settings-page-scroll button.ui-select');
  let pictured = false;
  for (let index = 0; index < (await selects.count()); index++) {
    const select = selects.nth(index);
    const label = await select.evaluate((element) => {
      const id = element.getAttribute('aria-labelledby');
      const named = id === null ? null : document.getElementById(id);
      const card = element.closest('.ui-settings-card');
      const head = card?.previousElementSibling;
      return `${head?.textContent ?? ''} › ${named?.textContent ?? ''}`;
    });
    if (!/› (Model|Modelo)$/.test(label.trim())) continue;
    await select.scrollIntoViewIfNeeded();
    await select.click();
    const options = page.getByRole('menuitemradio');
    await options.first().waitFor({ timeout: 5000 });
    const names = (await options.allInnerTexts()).map(flat);
    say(`  ${label.trim()}: ${names.join(' | ')}`);
    if (!pictured) {
      await shot('16-settings-models-list');
      pictured = true;
    }
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
  }
  if (providers.split(',').includes('claude')) {
    const reported = await claudeCommands(state.worktree ?? repo);
    say(`  Claude Code reports these models at its start: ${reported.models.join(' | ')}`);
  }
}

/** No turn: Settings › Accounts, Models, Agents, Apps, read and pictured, scrolled through. */
async function settingsStep(): Promise<void> {
  for (const where of ['accounts', 'models', 'agents', 'apps']) {
    await page.evaluate(`window.location.hash = '#/settings/${where}'`);
    const scroll = page.locator('.settings-page-scroll');
    await scroll.waitFor({ timeout: 10_000 });
    await page.waitForTimeout(where === 'accounts' || where === 'models' ? 5000 : 1500);
    // Words joined across rows would hide a stray word from the check: each line on its own.
    // biome-ignore lint/performance/useDomNodeTextContent: the rendered text is what the person reads
    const text = (await scroll.innerText()).replace(/[ \t]+/g, ' ');
    say(`${where}: ${flat(text)}`);
    const hits = text.match(FIXTURE_WORDS) ?? [];
    check(
      `${where}: no fixture or demo words${hits.length > 0 ? ` (${hits.join(', ')})` : ''}`,
      hits.length === 0,
    );
    await shot(`16-settings-${where}`);
    for (let part = 2; part <= 4; part++) {
      const more = await scroll.evaluate((root) => {
        // The page itself, or the viewport inside it, whichever scrolls.
        const all = [root, ...root.querySelectorAll('*')];
        const element =
          all.find(
            (node) =>
              node.scrollHeight > node.clientHeight + 4 &&
              /auto|scroll/.test(getComputedStyle(node).overflowY),
          ) ?? root;
        const before = element.scrollTop;
        element.scrollTop = before + element.clientHeight - 48;
        return element.scrollTop > before;
      });
      if (!more) break;
      await shot(`16-settings-${where}-${part}`);
    }
    if (where === 'models') await modelLists();
  }
  await page.keyboard.press('Escape');
}

/** No turn: every thread, opened and pictured (another theme or language). */
async function screensStep(): Promise<void> {
  const count = await page.locator('[data-project] [data-thread]').count();
  for (let index = 0; index < count; index++) {
    await page.locator('[data-project] [data-thread]').nth(index).click();
    await page.locator('.code-title').waitFor();
    await page.waitForTimeout(1500);
    say(`thread ${index + 1}: ${flat(await page.locator('.code-title').textContent())}`);
    await shot(`17-thread-${index + 1}`);
  }
}

/** The Changes tab in front commits the worktree's changes; true once the tree is clean. */
async function commitFromChanges(tree: string, name: string): Promise<boolean> {
  const tab = page.locator('.dock-tab[data-kind="changes"]').first();
  if ((await tab.count()) > 0) await tab.click();
  await page
    .locator('[data-ship="changes"]')
    .getByText('hello.txt')
    .first()
    .waitFor({ timeout: 20_000 });
  const action = page.locator('[data-ship="action"]').first();
  await action.waitFor({ timeout: 20_000 });
  say(`the git action: ${(await action.textContent()) ?? ''}`);
  await shot(`${name}-changes`);
  await action.click();
  const confirm = page.locator('[data-ship="commit-confirm"]');
  if (
    await confirm
      .waitFor({ timeout: 5000 })
      .then(() => true)
      .catch(() => false)
  ) {
    await shot(`${name}-commit-confirm`);
    await confirm.click();
  }
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline && git(tree, 'status', '--porcelain').trim() !== '') {
    await page.waitForTimeout(500);
  }
  const clean = git(tree, 'status', '--porcelain').trim() === '';
  say(`last commit: ${git(tree, 'log', '-1', '--format=%s').trim()}`);
  await changesSettled();
  await shot(`${name}-committed`);
  return clean;
}

/** Codex: one turn with an edit and a command, then a commit from the Changes tab. */
async function codexStep(): Promise<void> {
  if (provider !== 'codex' && !dry) throw new Error('the codex step is for Codex');
  await threadOrNew();
  await shot('18-codex-before');
  const prompt = dry
    ? 'Please approve: create hello.txt'
    : 'Create hello.txt containing the word hi, then run `git status --short` and reply with what it printed.';
  const offers: string[] = [];
  let tree = '';
  const answer = (card: string, choices: string[]): string | null => {
    if (choices.some((choice) => /administrator/i.test(choice))) {
      offers.push(card);
      return choices.find((choice) => choice === 'Not now') ?? null;
    }
    if (dry && tree !== '' && !existsSync(join(tree, 'hello.txt'))) {
      writeFileSync(join(tree, 'hello.txt'), 'hi\n');
    }
    return allowOnce(card, choices);
  };
  const turn = await runTurn(prompt, answer, async () => {
    await captureBranch();
    tree = state.worktree ?? '';
  });
  tree = state.worktree ?? '';
  const rows = await lastTurnRows();
  for (const row of rows) say(`  | ${row}`);
  record(
    { step: 'codex', prompt, why: 'an edit and a command in one turn; then a commit from Changes' },
    { footer: turn.footer, requests: turn.requests, rows },
  );
  say(`turn ends with: ${turn.footer}`);
  await shot('18-codex-turn');
  if (offers.length > 0) {
    check("Codex's sandbox setup was not offered again (answered Not now)", false);
    throw new Error('the sandbox offer appeared: the Codex part stops here');
  }
  const file = join(tree, 'hello.txt');
  if (dry && tree !== '' && !existsSync(file)) writeFileSync(file, 'hi\n');
  check('hello.txt is in the worktree', existsSync(file));
  check(
    'it holds the word hi',
    existsSync(file) && /^hi$/i.test(readFileSync(file, 'utf8').trim()),
  );
  check('the turn shows the command it ran', dry || rows.some((row) => /git status/.test(row)));
  // The command's row, opened.
  const command = page.locator('.code-main .th-item', { hasText: 'git status' }).last();
  if ((await command.count()) > 0) {
    const toggle = command.locator('button[aria-expanded="false"]').first();
    if ((await toggle.count()) > 0) await toggle.click();
    await page.waitForTimeout(500);
    await shot('18-codex-command');
  }
  await footers()
    .last()
    .locator('button', { hasText: /file/ })
    .click()
    .catch(() => say('  the footer has no files button'));
  await page.waitForTimeout(1500);
  check('hello.txt is committed from the Changes tab', await commitFromChanges(tree, '18-codex'));
}

/**
 * Codex, one turn: a new file's request draws its lines, and the tool reads the
 * commit the Changes tab made.
 */
async function codexAfter(): Promise<void> {
  await openThread();
  const subject = git(state.worktree ?? repo, 'log', '-1', '--format=%s').trim();
  const prompt =
    'Create bye.txt containing the word bye, then run `git log --oneline -1` and reply with its output only.';
  let well = '';
  const turn = await runTurn(prompt, (card, choices) => {
    if (well === '') well = card;
    return allowOnce(card, choices);
  });
  const answer = flat(await page.locator('.code-main .th-prose').last().textContent());
  say(`answer: ${answer.slice(0, 200)} · the commit: ${subject}`);
  record(
    {
      step: 'codex-after',
      prompt,
      why: "a new file's request draws its lines; the tool sees the commit made from Changes",
    },
    { footer: turn.footer, requests: turn.requests, answer: answer.slice(0, 200) },
  );
  check(
    "the new file's request shows its line",
    dry || /\+?\s*bye/.test(well.replace('bye.txt', '')),
  );
  check('the answer names the commit', dry || answer.includes(subject.slice(0, 20)));
  await shot('18-codex-after');
}

// ------------------------------------------------------------------- run

try {
  await start();
  await ensureProject();
  for (const step of steps) {
    const named: Record<string, string> = {
      look: '00',
      extras: '05',
      tray: '06',
      spanish: '07',
      sandbox: '08',
      queue: '10',
      plan: '11',
      fork: '12',
      search: '13',
      commands: '14',
      popover: '15',
      settings: '16',
      screens: '17',
      codex: '18',
      'codex-after': '18-after',
    };
    stepName = named[step] ?? `0${step}`;
    say(`— step ${step}`);
    if (step === 'look') await look();
    else if (step === '1') await stepOne();
    else if (step === '2') await stepTwo();
    else if (step === '3') await stepThree();
    else if (step === '4') await stepFour();
    else if (step === 'seen') await seen();
    else if (step === 'sandbox') await sandboxStep();
    else if (step === 'extras') await extras();
    else if (step === 'usage') {
      // No turn: what the rings say now.
      await openThread();
      say(`usage: ${await usage()}`);
      await shot('zz-thread');
    } else if (step === 'inspect') {
      // No turn: every folded group opened, and the timeline as text.
      await openThread();
      const folds = page.locator('.code-main .th-item button[aria-expanded="false"]');
      for (let round = 0; round < 6 && (await folds.count()) > 0; round++) {
        await folds.first().click();
        await page.waitForTimeout(300);
      }
      const rows = await page.locator('.code-main .th-item').allInnerTexts();
      for (const row of rows) say(`  | ${row.replace(/\s+/g, ' ').slice(0, 600)}`);
      await shot('zz-inspect');
    } else if (step === 'tray') await tray();
    else if (step === 'spanish') await spanish();
    else if (step === 'queue') await queueStep();
    else if (step === 'plan') await planStep();
    else if (step === 'fork') await forkStep();
    else if (step === 'search') await searchStep();
    else if (step === 'commands') await commandsStep();
    else if (step === 'popover') await popoverStep();
    else if (step === 'settings') await settingsStep();
    else if (step === 'screens') await screensStep();
    else if (step === 'codex') await codexStep();
    else if (step === 'codex-after') await codexAfter();
    else throw new Error(`unknown step ${step}`);
  }
} catch (error) {
  failed = true;
  say(`STOPPED: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
  await page
    ?.screenshot({ path: join(shots, `zz-stopped-${stepName}.png`) })
    .catch(() => undefined);
} finally {
  if (app !== undefined) await quit();
}
process.exit(failed ? 1 : 0);
