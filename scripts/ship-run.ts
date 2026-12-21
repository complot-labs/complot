/**
 * Drives the built app through the shipping lane and saves a screenshot at
 * every step: from an edit in a throwaway repository to "Merged", the commit
 * on the default branch, the failures, and the diff viewer under load.
 *
 * Everything is local. The remote is a bare repository in a temp folder, the
 * hosting service is the fake API server the tests use, git runs with a
 * config file of its own, the coding tool is the scripted one, and the token
 * typed into the connect dialog is made up. Nothing here reaches the network.
 *
 *   node scripts/ship-run.ts [--theme dark|light] [--out <dir>] [--no-build]
 *                            [--only main,default,failures,hands,perf,real] [--keep]
 */
import './lib/ts-hooks.ts';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { _electron, type ElectronApplication, type Page } from '@playwright/test';
import { buildApp, processMemory, ROOT, removeDir } from './lib/app.ts';

/** What the dev page (`#/dev/ship`) leaves on the window for a scripted run. */
declare global {
  interface Window {
    __shipDev?: {
      thread(): { readonly cwd: string | null } | null;
      received(): { readonly chips: readonly unknown[]; readonly sent: readonly string[] };
      setting(key: string, value: unknown): Promise<void>;
    };
    __shipMarks?: Record<string, number>;
  }
}

const { sandbox } = await import('../src/host/git/testing/sandbox.ts');
const { FakeGitHub } = await import('../src/host/hosting/testing/fake-github.ts');

const { values } = parseArgs({
  options: {
    theme: { type: 'string', default: 'dark' },
    out: { type: 'string', default: 'D:/Complot/research/shots/ship' },
    only: { type: 'string', default: 'main,default,failures,hands,perf,real' },
    'no-build': { type: 'boolean', default: false },
    keep: { type: 'boolean', default: false },
  },
});
const theme = values.theme === 'light' ? 'light' : 'dark';
const outDir = resolve(values.out, theme);
const only = new Set(values.only.split(','));
mkdirSync(outDir, { recursive: true });
if (!values['no-build']) buildApp();

const TOKEN = 'made-up-token-for-the-fake-server';
const say = (text: string): void => {
  process.stdout.write(`${text}\n`);
};

const fake = await FakeGitHub.start();
fake.addToken(TOKEN, 'pat');
const box = sandbox();
const dataDir = join(ROOT, '.tmp', `ship-run-${Date.now().toString(36)}`);
mkdirSync(dataDir, { recursive: true });

// ------------------------------------------------------------- repositories

const CART = `import { priceOf, type Item } from './catalog';

export interface Line {
  readonly item: Item;
  readonly count: number;
}

/** The total of a cart, in cents. */
export function total(lines: readonly Line[]): number {
  let sum = 0;
  for (const line of lines) {
    sum += priceOf(line.item) * line.count;
  }
  return sum;
}

export function isEmpty(lines: readonly Line[]): boolean {
  return lines.length === 0;
}
`;

const CART_EDITED = `import { priceOf, type Item } from './catalog';
import { discountFor } from './discounts';

export interface Line {
  readonly item: Item;
  readonly count: number;
}

/** The total of a cart, in cents, after the discount of each line. */
export function total(lines: readonly Line[]): number {
  let sum = 0;
  for (const line of lines) {
    const price = priceOf(line.item) * line.count;
    sum += price - discountFor(line.item, line.count, price);
  }
  return Math.round(sum);
}

export function isEmpty(lines: readonly Line[]): boolean {
  return lines.length === 0;
}
`;

const CATALOG = `export interface Item {
  readonly id: string;
  readonly name: string;
  /** In cents. */
  readonly price: number;
  readonly tags: readonly string[];
}

export function priceOf(item: Item): number {
  return item.price;
}

export function find(items: readonly Item[], id: string): Item | undefined {
  return items.find((item) => item.id === id);
}
`;

const DISCOUNTS = `import type { Item } from './catalog';

const BULK_FROM = 10;
const BULK_RATE = 0.1;

/** What a line saves, in cents: ten percent from ten units, and sale items a fifth. */
export function discountFor(item: Item, count: number, price: number): number {
  if (item.tags.includes('sale')) return price * 0.2;
  return count >= BULK_FROM ? price * BULK_RATE : 0;
}
`;

const README = `# Storefront

A small cart, for the demo.

## Develop

    pnpm install
    pnpm test
`;

function seed(name: string): { root: string; bare: string } {
  const bare = box.bare('acme', name);
  fake.addRepo('acme', name, { bare });
  const root = box.repo(name);
  box.write(root, 'README.md', README);
  box.write(root, 'src/cart.ts', CART);
  box.write(root, 'src/catalog.ts', CATALOG);
  box.write(
    root,
    'src/app.ts',
    "import { total } from './cart';\n\nexport const run = () => total([]);\n",
  );
  box.write(root, 'docs/guide/pricing.md', '# Pricing\n\nPrices are in cents.\n');
  box.git(root, 'add', '--all');
  box.git(root, 'commit', '--quiet', '-m', 'Add the cart');
  box.git(root, 'remote', 'add', 'origin', bare);
  box.git(root, 'push', '--quiet', '-u', 'origin', 'main');
  return { root, bare };
}

/** What the coding tool does in a turn: it edits files, nothing else. */
function agentEdits(root: string): void {
  box.write(root, 'src/cart.ts', CART_EDITED);
  box.write(root, 'src/discounts.ts', DISCOUNTS);
  box.write(
    root,
    'README.md',
    `${README}\n## Discounts\n\nTen percent from ten units; sale items a fifth.\n`,
  );
  box.write(
    root,
    'docs/guide/pricing.md',
    '# Pricing\n\nPrices are in cents. Discounts are applied per line.\n',
  );
}

// ------------------------------------------------------------------ the app

/**
 * Launches the built app as `launchApp` does, with one difference the shared
 * machine asks for: a launch that does not come up (something else is
 * building) is closed and tried again.
 */
async function launch(options: {
  readonly dataDir: string;
  readonly settings: Readonly<Record<string, unknown>>;
  readonly env: Readonly<Record<string, string>>;
}): Promise<{ app: ElectronApplication; page: Page }> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && key !== 'ELECTRON_RENDERER_URL' && key !== 'ELECTRON_RUN_AS_NODE') {
      env[key] = value;
    }
  }
  env.COMPLOT_DATA_DIR = options.dataDir;
  env.COMPLOT_DEMO_DRIVER = '1';
  // Desktop notifications are kept for the run to read, not shown; the welcome would cover the app.
  env.COMPLOT_TEST_NOTIFY = 'record';
  env.COMPLOT_TEST_SETTINGS = JSON.stringify({ 'onboarding.done': true, ...options.settings });
  Object.assign(env, options.env);
  for (let attempt = 1; ; attempt++) {
    let running: ElectronApplication | undefined;
    try {
      // On a busy machine the start itself can run out of time: that is tried again too.
      // `COMPLOT_APP_DIR`: another build of the app, as in scripts/lib/app.ts.
      const dir = process.env.COMPLOT_APP_DIR ?? ROOT;
      running = await _electron.launch({ args: [dir], cwd: dir, env, timeout: 90_000 });
      const window = await running.firstWindow({ timeout: 45_000 });
      await window.waitForSelector('html[data-host="connected"][data-window="visible"]', {
        timeout: 45_000,
      });
      return { app: running, page: window };
    } catch (error) {
      await running?.close().catch(() => undefined);
      if (attempt === 3) throw error;
      say(`launch ${attempt} did not come up; closed it, trying again`);
    }
  }
}

const { app, page } = await launch({
  dataDir,
  settings: {
    'appearance.theme': theme,
    'workspace.panelOpen': false,
    'workspace.panelWidth': 760,
  },
  env: {
    GIT_CONFIG_GLOBAL: box.env.GIT_CONFIG_GLOBAL ?? '',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0',
    GCM_INTERACTIVE: 'never',
    COMPLOT_TEST_GITHUB_API: fake.url,
    COMPLOT_PROVIDERS: 'demo',
  },
});

let shots = 0;
let current = 'start';
async function shot(name: string): Promise<void> {
  shots++;
  const file = join(outDir, `${name}.png`);
  // A menu or a popover that has just been asked for is in the page before it is drawn.
  await page.waitForTimeout(350);
  await page.screenshot({ path: file });
  say(`  shot  ${file}`);
}
async function step<T>(name: string, work: () => Promise<T>): Promise<T> {
  current = name;
  const started = Date.now();
  const result = await work();
  say(`ok    ${name} (${Date.now() - started} ms)`);
  return result;
}

const ship = (name: string): string => `[data-ship="${name}"]`;
const setting = (key: string, value: unknown): Promise<void> =>
  page.evaluate(([k, v]) => window.__shipDev?.setting(k as string, v), [key, value] as const);
const received = (): Promise<{ chips: unknown[]; sent: string[] }> =>
  page.evaluate(() => {
    const got = window.__shipDev?.received();
    return { chips: [...(got?.chips ?? [])], sent: [...(got?.sent ?? [])] };
  });
const actionIs = (action: string): Promise<unknown> =>
  page.waitForSelector(`${ship('action')}[data-action="${action}"]`, { timeout: 30_000 });
const quietIs = (text: string): Promise<unknown> =>
  page.waitForFunction(
    (wanted) =>
      [...document.querySelectorAll('[data-ship="quiet"]')].some((node) =>
        node.textContent?.includes(wanted),
      ),
    text,
    { timeout: 30_000 },
  );

async function size(width: number, height: number): Promise<void> {
  await app.evaluate(
    ({ BrowserWindow }, wanted) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (!win) return;
      win.unmaximize();
      win.setSize(wanted.width, wanted.height);
      win.center();
    },
    { width, height },
  );
}

async function openFolder(root: string): Promise<void> {
  await page.fill('#ship-dev-folder', root);
  await page.click(ship('dev-open'));
  await page.waitForFunction((wanted) => window.__shipDev?.thread()?.cwd === wanted, root, {
    timeout: 20_000,
  });
  await page.waitForSelector(ship('head'), { timeout: 20_000 });
}

/** The connect dialog, with the made-up token typed into its field. Never the other sources. */
async function connectWithToken(prefix: string): Promise<void> {
  await page.waitForSelector('#ship-token', { timeout: 15_000 });
  await shot(`${prefix}-connect`);
  await page.fill('#ship-token', 'not-a-token-the-server-knows');
  await page.press('#ship-token', 'Enter');
  await page.waitForSelector('.ui-dialog [role="alert"]', { timeout: 15_000 });
  await shot(`${prefix}-connect-refused`);
  await page.fill('#ship-token', TOKEN);
  await page.press('#ship-token', 'Enter');
  await page.waitForSelector('#ship-token', { state: 'detached', timeout: 20_000 });
}

/** Picks what the Changes tab compares, from its one menu. */
async function scopeTo(name: string): Promise<void> {
  await page.click(ship('scope'));
  await page.getByRole('menuitemradio', { name, exact: true }).click();
}

/** Reads the pull request again, from the menu of its tab. */
async function readAgain(): Promise<void> {
  await page.click(ship('pr-more'));
  await page.getByRole('menuitem', { name: 'Refresh' }).click();
}

async function closePanel(): Promise<void> {
  await setting('workspace.panelOpen', false);
  await page.waitForSelector('.shell-panel', { state: 'detached', timeout: 10_000 });
}

function git(root: string, ...args: string[]): string {
  return box.git(root, ...args);
}

// --------------------------------------------------------------- scenarios

/** From the tool's edit on a feature branch to a merged pull request. */
async function main(): Promise<void> {
  const { root } = seed('storefront');
  git(root, 'switch', '--quiet', '-c', 'feature/discounts');

  await step('open the thread on a clean feature branch', async () => {
    await openFolder(root);
    await quietIs('Up to date');
    await shot('01-up-to-date');
  });

  await step('the tool edits files in a turn', async () => {
    await page.click(ship('dev-turn-start'));
    await page.waitForFunction(
      () => document.querySelector('[data-ship="dev-turns"]')?.textContent?.includes('running'),
      undefined,
      { timeout: 15_000 },
    );
    agentEdits(root);
    await page.click(ship('dev-turn-end'));
    await actionIs('commitPushOpen');
    await page.waitForSelector(ship('chip'));
    await shot('02-edited-next-step');
  });

  await step('the changes chip opens the Changes panel', async () => {
    await page.click(ship('chip'));
    await page.waitForSelector(`${ship('changes')} .ship-line`, { timeout: 20_000 });
    await page.waitForFunction(
      () =>
        document.querySelectorAll('[data-ship="changes"] .syn-keyword').length > 0 &&
        document.querySelector('[data-ship="changes"] .ship-notice .ui-spinner') === null,
      undefined,
      { timeout: 15_000 },
    );
    await shot('03-changes-uncommitted');
  });

  await step('scope: this turn', async () => {
    await scopeTo('This turn');
    await page.waitForSelector(`${ship('changes')}[data-scope="turn"] .ship-line`);
    await shot('04-changes-this-turn');
  });

  await step('a review note becomes a chip in the message', async () => {
    const number = page
      .locator(`${ship('changes')} .ship-line[data-kind="add"] [data-num="new"]`)
      .nth(3);
    await number.click();
    await page.waitForSelector(ship('note'));
    await page.keyboard.type('Round each line, not the sum: totals drift by a cent.');
    await shot('05-note-being-written');
    await page.click(ship('note-add'));
    await page.waitForFunction(() => (window.__shipDev?.received().chips.length ?? 0) === 1);
    const got = await received();
    say(`      chip: ${JSON.stringify(got.chips[0])}`);
    await shot('06-note-in-message');
  });

  await step('find in the diff', async () => {
    await page.locator(ship('diff')).locator('.ship-scroll').focus();
    await page.keyboard.press('Control+f');
    await page.waitForSelector(ship('find'));
    await page.keyboard.type('discount');
    await page.waitForFunction(() =>
      document.querySelector('[data-ship="find-count"]')?.textContent?.includes(' of '),
    );
    await shot('07-find-in-diff');
    await page.keyboard.press('Escape');
    await page.waitForSelector(ship('find'), { state: 'detached' });
  });

  await step('side by side when the panel is wide', async () => {
    await setting('workspace.panelWidth', 1040);
    await setting('ship.diffSplit', true);
    await page.waitForSelector(`${ship('diff')}[data-layout="split"] .ship-pair`);
    await shot('08-changes-split');
    await setting('ship.diffSplit', false);
    await page.waitForSelector(`${ship('diff')}[data-layout="unified"] .ship-line`);
  });

  await step('the narrow panel', async () => {
    await setting('workspace.panelWidth', 340);
    await page.waitForSelector(ship('files-toggle'));
    await shot('09-changes-narrow');
    await page.click(ship('files-toggle'));
    await page.waitForSelector(`${ship('changes')} ${ship('files')}`);
    await shot('10-changes-narrow-files');
    await page.click(ship('files-toggle'));
    await setting('workspace.panelWidth', 760);
    await page.waitForSelector(`${ship('changes')}[data-wide]`);
  });

  await step('scope: uncommitted, a file marked as viewed', async () => {
    await scopeTo('Uncommitted');
    await page.waitForSelector(`${ship('changes')}[data-scope="uncommitted"] .ship-line`);
    await page
      .locator(`${ship('diff')} .ship-viewed`)
      .first()
      .click();
    await shot('11-changes-viewed');
  });

  await step('the commit dialog, from the chevron', async () => {
    await page.getByRole('button', { name: 'More git actions' }).click();
    await page.waitForSelector('[role="menu"]');
    await shot('12-more-actions');
    await page.getByRole('menuitem', { name: 'Commit', exact: true }).click();
    await page.waitForFunction(
      () =>
        (document.querySelector<HTMLTextAreaElement>('#ship-commit-text')?.value ?? '') !== '' &&
        document.querySelector('.ship-commit-message[data-writing]') === null,
      undefined,
      { timeout: 30_000 },
    );
    await shot('13-commit-dialog');
    await page.keyboard.press('Escape');
    await page.waitForSelector('#ship-commit-text', { state: 'detached' });
  });

  await step('one click: connect, then commit, push and open the pull request', async () => {
    await page.click(ship('action'));
    await connectWithToken('14');
    // The same press carries on by itself once connected.
    await page.waitForSelector(ship('run'), { timeout: 20_000 });
    await shot('15-progress');
    const phases: string[] = [];
    while ((await page.locator(ship('run')).count()) > 0) {
      const phase = await page
        .locator(ship('phase'))
        .textContent({ timeout: 500 })
        .catch(() => null);
      if (phase !== null && phases.at(-1) !== phase) phases.push(phase);
      await page.waitForTimeout(40);
    }
    say(`      phases seen: ${phases.join(' → ')}`);
    await page.waitForSelector(ship('outcome'), { timeout: 30_000 });
    // The panel was open: what came of the press takes its front.
    await page.waitForSelector(ship('pull-request'), { timeout: 20_000 });
    await shot('16-pull-request-opened');
  });

  const pull = fake.pulls('acme', 'storefront')[0];
  if (pull === undefined) throw new Error('the fake server has no pull request');
  say(`      pull request #${pull.number} "${pull.title}" ${pull.head.ref} -> ${pull.base.ref}`);
  say(`      on the remote: ${git(root, 'ls-remote', '--heads', 'origin')}`);

  await step('checks run; one fails', async () => {
    fake.addCheckRun('acme', 'storefront', pull.head.sha, {
      name: 'test',
      conclusion: 'failure',
      summary: '1 failed',
      log: 'FAIL src/cart.test.ts > total > rounds per line\nAssertionError: expected 1799 to be 1800\n at src/cart.test.ts:21:25\n',
    });
    fake.addCheckRun('acme', 'storefront', pull.head.sha, { name: 'lint' });
    fake.addCheckRun('acme', 'storefront', pull.head.sha, { name: 'build', status: 'in_progress' });
    fake.updatePull('acme', 'storefront', pull.number, {});
    await page.getByRole('tab', { name: 'Pull request' }).click();
    await page.waitForSelector(`${ship('checks')} ${ship('fix')}`, { timeout: 30_000 });
    await quietIs('#1');
    await shot('17-pull-request-check-failing');
  });

  await step('the card sends what is open to the thread', async () => {
    await page.click(ship('fix-all'));
    await page.waitForFunction(() => (window.__shipDev?.received().sent.length ?? 0) === 1);
    const got = await received();
    say(`      sent: ${got.sent[0]?.split('\n')[0]}`);
    await shot('18-fix-sent-to-agent');
  });

  await step('the tool pushes a fix; a reviewer comments and approves', async () => {
    box.write(
      root,
      'src/cart.ts',
      CART_EDITED.replace('sum += price - discountFor', 'sum += Math.round(price - discountFor')
        .replace('line.count, price);', 'line.count, price));')
        .replace('return Math.round(sum);', 'return sum;'),
    );
    git(root, 'commit', '--quiet', '-am', 'Round each line');
    git(root, 'push', '--quiet');
    const head = git(root, 'rev-parse', 'HEAD');
    for (const name of ['test', 'lint', 'build'])
      fake.addCheckRun('acme', 'storefront', head, { name });
    const comment = fake.addReviewComment(
      'acme',
      'storefront',
      pull.number,
      'riley',
      'Could `BULK_RATE` come from the catalog instead of a constant here?',
      'src/discounts.ts',
      4,
    );
    fake.addReviewComment(
      'acme',
      'storefront',
      pull.number,
      'pat',
      'It is the same for every item today.',
      'src/discounts.ts',
      4,
      comment,
    );
    fake.addIssueComment(
      'acme',
      'storefront',
      pull.number,
      'riley',
      'Nice and small. One question inline.',
    );
    fake.addReview('acme', 'storefront', pull.number, 'riley', 'APPROVED', 'Looks good.');
    fake.updatePull('acme', 'storefront', pull.number, {});
    await readAgain();
    await page.waitForFunction(
      () => document.querySelector('[data-ship="merge-state"]')?.textContent?.includes('Ready'),
      undefined,
      { timeout: 30_000 },
    );
    await page.waitForSelector(`${ship('conversation')} ${ship('reply')}`);
    await page.waitForSelector(ship('merge'));
    await shot('19-pull-request-ready');
  });

  await step('reply to the reviewer, and hand a comment to the agent', async () => {
    await page.locator(ship('conversation')).locator(ship('reply')).first().click();
    await page.waitForSelector(ship('write-reply'));
    await page.keyboard.type('Moved to the catalog in a follow-up.');
    await page.click(ship('send-reply'));
    await page.waitForFunction(
      () => document.querySelectorAll('[data-ship="conversation"] .ship-thread > li').length === 3,
      undefined,
      { timeout: 20_000 },
    );
    await page.locator(ship('conversation')).locator(ship('send-to-agent')).first().click();
    await page.waitForFunction(() => (window.__shipDev?.received().sent.length ?? 0) === 2);
    await page
      .locator(ship('pull-request'))
      .evaluate((node) => node.scrollTo(0, node.scrollHeight));
    await shot('20-pull-request-conversation');
    await page.locator(ship('pull-request')).evaluate((node) => node.scrollTo(0, 0));
  });

  await step('scope: branch and commits', async () => {
    await page.getByRole('tab', { name: 'Changes' }).click();
    await scopeTo('Branch');
    await page.waitForSelector(`${ship('changes')}[data-scope="branch"] .ship-line`, {
      timeout: 20_000,
    });
    await shot('21-changes-branch');
    await scopeTo('Commits');
    await page.waitForSelector(`${ship('commits')} button`);
    await shot('22-changes-commits');
    await page
      .locator(`${ship('commits')} button`)
      .first()
      .click();
    await page.waitForSelector(`${ship('changes')}[data-scope="commits"] .ship-line`);
    await shot('23-changes-one-commit');
  });

  await step('merge, after one confirmation', async () => {
    await page.click(`${ship('action')}[data-action="merge"]`);
    await page.waitForSelector('.ui-dialog');
    await shot('24-merge-confirm');
    await page.locator('.ui-dialog').getByRole('button', { name: 'Merge', exact: true }).click();
    await quietIs('Merged');
    await page.getByRole('tab', { name: 'Pull request' }).click();
    await page.waitForFunction(
      () =>
        document.querySelector('[data-ship="pull-request"]')?.getAttribute('data-state') ===
        'merged',
      undefined,
      { timeout: 30_000 },
    );
    await shot('25-merged');
    say(`      on the fake server: merged=${fake.pull('acme', 'storefront', pull.number).merged}`);
  });

  await step('archive the thread', async () => {
    await page.locator(ship('archive')).first().click();
    await page.waitForSelector('.ui-toast');
    await page.waitForSelector(ship('archive'), { state: 'detached' });
    await shot('26-archived');
  });
  await closePanel();
}

/**
 * Connects through a throwaway repository, for a run that skips the main
 * scenario: the others start from an app that is already signed in.
 */
async function connectFirst(): Promise<void> {
  const { root } = seed('warmup');
  git(root, 'switch', '--quiet', '-c', 'feature/warmup');
  await step('sign in with the made-up token', async () => {
    await openFolder(root);
    await quietIs('Up to date');
    box.write(root, 'README.md', `${README}\nA line.\n`);
    await actionIs('commitPushOpen');
    await page.click(ship('action'));
    await page.waitForSelector('#ship-token', { timeout: 15_000 });
    await page.fill('#ship-token', TOKEN);
    await page.press('#ship-token', 'Enter');
    await page.waitForSelector('#ship-token', { state: 'detached', timeout: 20_000 });
    await page.waitForSelector(ship('outcome'), { timeout: 40_000 });
  });
}

/** Changes on the default branch: the one question, and the remembered answer. */
async function onDefaultBranch(): Promise<void> {
  const { root } = seed('website');
  await step('changes on the default branch', async () => {
    await openFolder(root);
    await quietIs('Up to date');
    agentEdits(root);
    await actionIs('commitPushOpen');
    await shot('30-default-branch-next-step');
  });

  await step('the press asks where the commit goes', async () => {
    await page.click(ship('action'));
    await page.waitForSelector(ship('default-branch'));
    await shot('31-default-branch-dialog');
    await page.click(ship('default-branch'));
    await page.waitForSelector(ship('outcome'), { timeout: 40_000 });
    await shot('32-default-branch-new-branch');
    say(
      `      branch now: ${git(root, 'branch', '--show-current')}; pull requests: ${fake.pulls('acme', 'website').length}`,
    );
  });

  const other = seed('handbook');
  await step('"Commit to main", remembered for the project', async () => {
    await openFolder(other.root);
    await quietIs('Up to date');
    box.write(other.root, 'README.md', `${README}\nA line for the handbook.\n`);
    await actionIs('commitPushOpen');
    await page.click(ship('action'));
    await page.waitForSelector(ship('default-direct'));
    await page.click(ship('default-direct'));
    await page.waitForSelector(ship('outcome'), { timeout: 40_000 });
    await quietIs('Up to date');
    box.write(other.root, 'README.md', `${README}\nA line for the handbook.\nAnd another.\n`);
    await actionIs('commitPush');
    await shot('33-default-branch-remembered');
    say(
      `      main on the remote: ${git(other.root, 'ls-remote', '--heads', 'origin', 'main').slice(0, 7)}; pull requests: ${fake.pulls('acme', 'handbook').length}`,
    );
  });

  await step('the palette offers the step under its own label', async () => {
    await page.keyboard.press('Control+k');
    await page.waitForSelector('.ui-palette');
    await page.keyboard.type('commit');
    await page.waitForFunction(() =>
      [...document.querySelectorAll('.ui-palette [role="option"]')].some((node) =>
        node.textContent?.includes('Commit & push'),
      ),
    );
    await shot('34-palette');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.ui-palette', { state: 'detached' });
  });

  await step('the shortcut runs the step: Ctrl+Shift+Enter', async () => {
    const before = git(other.root, 'ls-remote', '--heads', 'origin', 'main').slice(0, 40);
    await page.locator(ship('head')).waitFor();
    await page.keyboard.press('Control+Shift+Enter');
    await page.waitForSelector(ship('run'), { timeout: 10_000 }).catch(() => undefined);
    await quietIs('Up to date');
    const after = git(other.root, 'ls-remote', '--heads', 'origin', 'main').slice(0, 40);
    if (after === before) throw new Error('the shortcut did not ship anything');
    say(`      main on the remote moved: ${before.slice(0, 7)} -> ${after.slice(0, 7)}`);
  });
}

/** What a failure looks like, and what it offers. */
async function failures(): Promise<void> {
  const { root, bare } = seed('billing');
  git(root, 'switch', '--quiet', '-c', 'feature/invoices');
  git(root, 'push', '--quiet', '-u', 'origin', 'feature/invoices');

  await step('a hook refuses the commit', async () => {
    writeFileSync(
      join(root, '.git', 'hooks', 'pre-commit'),
      "#!/bin/sh\necho \"lint: src/cart.ts:14:9  'price' is assigned but never used\"\necho 'lint: 1 problem'\nexit 1\n",
      { mode: 0o755 },
    );
    await openFolder(root);
    agentEdits(root);
    await actionIs('commitPushOpen');
    await page.click(ship('action'));
    await page.waitForSelector(ship('failure-body'), { timeout: 40_000 });
    await shot('40-hook-failed');
    await page.click(ship('show-output'));
    await page.waitForSelector(ship('output'));
    await shot('41-hook-output');
    await page.keyboard.press('Escape');
  });

  await step('the push is rejected: the remote moved', async () => {
    writeFileSync(join(root, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\nexit 0\n', {
      mode: 0o755,
    });
    // Someone else pushes to the same branch from another clone.
    const elsewhere = join(box.dir, 'elsewhere');
    execFileSync('git', ['clone', '--quiet', '--branch', 'feature/invoices', bare, elsewhere], {
      env: box.env,
      windowsHide: true,
    });
    box.write(elsewhere, 'NOTES.md', 'A note from a colleague.\n');
    git(elsewhere, 'add', '--all');
    git(elsewhere, 'commit', '--quiet', '-m', 'Add a note');
    git(elsewhere, 'push', '--quiet');
    await page.waitForSelector(ship('failure-body'), { state: 'detached' });
    await page.click(ship('action'));
    await page.waitForFunction(
      () => document.querySelector('[data-ship="failure-body"]')?.textContent?.includes('rejected'),
      undefined,
      { timeout: 40_000 },
    );
    await shot('42-push-rejected');
    // The app fetches after a rejection, so the header says how the remote moved.
    await quietIs('Diverged');
    await shot('43-after-rejection');
    await page.keyboard.press('Escape');
  });
}

/** The smaller actions of the Changes panel: stage a hunk, discard a file, undo a turn. */
async function hands(): Promise<void> {
  const { root } = seed('notes');
  git(root, 'switch', '--quiet', '-c', 'feature/notes');
  const dialogButton = (name: string) =>
    page.locator('.ui-dialog').getByRole('button', { name, exact: true });
  const statusLine = (): string =>
    git(root, 'status', '--porcelain').split('\n').join(' | ') || 'clean';

  await step('a turn that edits three files', async () => {
    await openFolder(root);
    await quietIs('Up to date');
    await page.click(ship('dev-turn-start'));
    await page.waitForFunction(
      () => document.querySelector('[data-ship="dev-turns"]')?.textContent?.includes('running'),
      undefined,
      { timeout: 15_000 },
    );
    // Only files that already exist: undoing a turn sends the files it created to the
    // recycle bin, and a scripted run leaves nothing outside its temp folders.
    box.write(
      root,
      'src/cart.ts',
      CART_EDITED.replace("import { discountFor } from './discounts';\n", ''),
    );
    box.write(root, 'README.md', `${README}\n## Discounts\n\nTen percent from ten units.\n`);
    box.write(
      root,
      'docs/guide/pricing.md',
      '# Pricing\n\nPrices are in cents. Discounts are applied per line.\n',
    );
    await page.click(ship('dev-turn-end'));
    await page.waitForSelector(ship('chip'));
    await page.click(ship('chip'));
    await page.waitForSelector(`${ship('changes')}[data-scope="uncommitted"] .ship-line`, {
      timeout: 20_000,
    });
  });

  await step('stage one hunk', async () => {
    await page.getByRole('button', { name: 'Actions for this hunk' }).first().click();
    await page.waitForSelector('[role="menu"]');
    await shot('60-hunk-actions');
    await page.getByRole('menuitem', { name: 'Stage hunk' }).click();
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll('[data-ship="changes"] .ship-file')].some((node) =>
          node.textContent?.includes('Staged'),
        ),
      undefined,
      { timeout: 15_000 },
    );
    await shot('61-hunk-staged');
    say(`      git status: ${statusLine()}`);
  });

  await step('discard one file, after it says what is lost', async () => {
    await page
      .locator(`${ship('changes')} .ship-file`, { hasText: 'src/cart.ts' })
      .getByRole('button', { name: 'File actions' })
      .click();
    await page.waitForSelector('[role="menu"]');
    await shot('62-file-actions');
    await page.getByRole('menuitem', { name: 'Discard changes', exact: true }).click();
    await page.waitForSelector('.ui-dialog');
    await shot('63-discard-confirm');
    await dialogButton('Discard').click();
    await page.waitForFunction(
      () =>
        ![...document.querySelectorAll('[data-ship="changes"] .ship-file')].some((node) =>
          node.textContent?.includes('src/cart.ts'),
        ),
      undefined,
      { timeout: 15_000 },
    );
    say(`      git status: ${statusLine()}`);
  });

  await step("undo this turn's changes, after it says what is lost", async () => {
    await scopeTo('This turn');
    await page.waitForSelector(`${ship('changes')}[data-scope="turn"] .ship-line`);
    await page.click(ship('undo-turn'));
    await page.waitForSelector('.ui-dialog');
    await shot('64-undo-turn-confirm');
    await dialogButton('Undo').click();
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll('.ui-toast')].some((node) =>
          node.textContent?.includes('restored'),
        ),
      undefined,
      { timeout: 15_000 },
    );
    // Nothing is left to commit: the counts leave the header and the undo is not offered twice.
    await page.waitForSelector(ship('chip'), { state: 'detached', timeout: 15_000 });
    await page.waitForSelector(ship('turn-undone'));
    // Nothing staged is left behind either: the branch is as it was before the turn.
    await quietIs('Up to date');
    await shot('65-turn-undone');
    const left = git(root, 'diff', 'HEAD', '--stat');
    say(`      working tree against HEAD after the undo: ${left === '' ? 'no difference' : left}`);
    say(`      git status: ${statusLine()}`);
  });
  await closePanel();
}

/** A 5,000-line diff: how long until it is on screen, and how it scrolls. */
async function perf(): Promise<void> {
  const { root } = seed('ledger');
  const line = (index: number, word: string): string =>
    `export const entry${index} = { id: ${index}, account: '${word}-${index % 97}', amount: ${index * 3}, note: 'row ${index}' };`;
  const before = Array.from({ length: 6000 }, (_, index) => line(index, 'cash'));
  box.write(root, 'src/ledger.ts', `${before.join('\n')}\n`);
  git(root, 'add', '--all');
  git(root, 'commit', '--quiet', '-m', 'Add the ledger');
  // 2,500 lines replaced: 5,000 changed lines in one file, in 250 hunks.
  const after = before.map((text, index) =>
    index % 24 < 10 && index < 6000 ? line(index, 'bank') : text,
  );
  box.write(root, 'src/ledger.ts', `${after.join('\n')}\n`);
  agentEdits(root);
  const stat = git(root, 'diff', '--shortstat');
  say(`      git diff --shortstat: ${stat.trim()}`);

  await openFolder(root);
  await page.waitForSelector(ship('chip'));
  await setting('workspace.panelWidth', 900);

  /**
   * Presses the changes chip and reads, inside the page, how long each stage
   * took from the press: the panel, the list of files, the first lines of the
   * diff, and every row laid out.
   */
  const openTimed = async (): Promise<Record<string, number>> => {
    await page.evaluate(() => {
      const marks: Record<string, number> = {};
      const started = performance.now();
      const observer = new MutationObserver(() => {
        const now = Math.round(performance.now() - started);
        const root = document.querySelector('[data-ship="changes"]');
        if (root === null) return;
        marks.panel ??= now;
        if (root.querySelector('.ship-file') !== null) marks.files ??= now;
        if (root.querySelector('.ship-line') !== null) marks.firstLines ??= now;
        const rows = root.querySelector<HTMLElement>('.ship-rows');
        if (rows !== null && Number.parseFloat(rows.style.height) > 5000 * 15) {
          marks.allRows ??= now;
          observer.disconnect();
        }
      });
      observer.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['style'],
      });
      window.__shipMarks = marks;
      document.querySelector<HTMLElement>('[data-ship="chip"]')?.click();
    });
    await page.waitForFunction(() => window.__shipMarks?.allRows !== undefined, undefined, {
      timeout: 60_000,
    });
    return page.evaluate(() => ({ ...window.__shipMarks }));
  };
  const cold = await step('open the large diff', openTimed);
  await closePanel();
  const again = await step('open it again', openTimed);
  const numbers = { openMs: cold, openAgainMs: again };
  await shot('50-large-diff');

  const measure = (pixelsPerSecond: number, seconds: number) =>
    page.evaluate(
      async ([speed, duration]) => {
        const scroller = document.querySelector<HTMLElement>('[data-ship="changes"] .ship-scroll');
        if (scroller === null) throw new Error('no scroller');
        scroller.scrollTop = 0;
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const limit = scroller.scrollHeight - scroller.clientHeight;
        const frames: number[] = [];
        let mounted = 0;
        const start = performance.now();
        let last = start;
        await new Promise<void>((resolve) => {
          const tick = (now: number): void => {
            frames.push(now - last);
            last = now;
            const elapsed = now - start;
            mounted = Math.max(mounted, scroller.querySelectorAll('.ship-row').length);
            if (elapsed >= (duration as number) * 1000) {
              resolve();
              return;
            }
            scroller.scrollTop = Math.min(limit, ((speed as number) * elapsed) / 1000);
            requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        });
        frames.shift();
        const sorted = [...frames].sort((a, b) => a - b);
        const at = (share: number): number =>
          sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))] ?? 0;
        const round = (value: number): number => Math.round(value * 10) / 10;
        const memory = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
        return {
          frames: frames.length,
          meanMs: round(frames.reduce((sum, value) => sum + value, 0) / frames.length),
          medianMs: round(at(0.5)),
          p95Ms: round(at(0.95)),
          p99Ms: round(at(0.99)),
          maxMs: round(sorted.at(-1) ?? 0),
          over33Ms: frames.filter((value) => value > 33.4).length,
          over50Ms: frames.filter((value) => value > 50).length,
          reached: Math.round(scroller.scrollTop),
          height: Math.round(scroller.scrollHeight),
          mountedRows: mounted,
          heapMB: memory === undefined ? null : round(memory.usedJSHeapSize / 1048576),
        };
      },
      [pixelsPerSecond, seconds] as const,
    );

  const reading = await step('scroll at reading speed (1,500 px/s, 6 s)', () => measure(1500, 6));
  const fast = await step('scroll fast (12,000 px/s, 6 s)', () => measure(12_000, 6));
  await setting('ship.diffSplit', true);
  await page.waitForSelector(`${ship('diff')}[data-layout="split"] .ship-pair`);
  const split = await step('scroll side by side (6,000 px/s, 6 s)', () => measure(6000, 6));
  await shot('51-large-diff-split');
  await setting('ship.diffSplit', false);
  const memory = (await processMemory(app)).filter((entry) => entry.type !== 'GPU');
  const report = { diff: stat.trim(), ...numbers, reading, fast, split, memory };
  writeFileSync(join(outDir, 'perf.json'), `${JSON.stringify(report, null, 2)}\n`);
  say(JSON.stringify(report, null, 2));
  await closePanel();
}

/**
 * The same pieces inside the real thread screen of the Code section: the git
 * action in its header, and the Changes and Pull request tabs inside the real
 * side panel. The app does not register that panel at its start yet, so the
 * run registers it the way its own development page does.
 */
async function real(): Promise<void> {
  const { root } = seed('checkout');

  await step('a real thread: the tool changes files in a worktree of its own', async () => {
    await page.evaluate("window.location.hash = '#/'");
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = (async () => ({
        canceled: false,
        filePaths: [path],
      })) as typeof dialog.showOpenDialog;
    }, root);
    await page
      .getByRole('navigation', { name: 'Threads' })
      .getByRole('button', { name: 'Add project' })
      .click();
    await page.getByRole('button', { name: 'Project: checkout' }).waitFor({ timeout: 20_000 });
    await page.locator('.code-main [role="textbox"]').click();
    await page.keyboard.type('Please approve the status check');
    await page.keyboard.press('Enter');
    const allow = page.getByRole('button', { name: 'Allow', exact: true });
    await allow.waitFor({ timeout: 40_000 });
    // The tool works while the turn is open: its edits land in the thread's worktree.
    const worktree =
      git(root, 'worktree', 'list', '--porcelain')
        .split('\n')
        .filter((line) => line.startsWith('worktree '))
        .map((line) => line.slice('worktree '.length).trim())
        .find((path) => resolve(path) !== resolve(root)) ?? '';
    if (worktree === '') throw new Error('the thread has no worktree');
    agentEdits(worktree);
    await allow.click();
    await page.getByText('The command ran.').waitFor({ timeout: 40_000 });
    await actionIs('commitPushOpen');
    // The counts are there; they are a button only where a side panel is registered.
    await page.waitForSelector(ship('chip'));
    say(`      worktree: ${git(worktree, 'status', '--porcelain').trim().split('\n').join(' | ')}`);
    await shot('70-real-thread-next-step');
  });

  await step(
    'with a side panel: the changes of the turn, and a note into the composer',
    async () => {
      if ((await page.locator(`button${ship('chip')}`).count()) === 0) {
        // The app does not register the side panel at its start yet: its own development
        // page does, for this window.
        await page.evaluate("window.location.hash = '#/dev/dock'");
        await page.getByPlaceholder('A project folder').waitFor({ timeout: 20_000 });
        await page.evaluate("window.location.hash = '#/'");
      }
      await page.waitForSelector(`button${ship('chip')}`, { timeout: 20_000 });
      await page.click(ship('chip'));
      await page.waitForSelector(`${ship('changes')} .ship-line`, { timeout: 20_000 });
      await scopeTo('This turn');
      await page.waitForSelector(`${ship('changes')}[data-scope="turn"] .ship-line`, {
        timeout: 20_000,
      });
      await shot('71-real-thread-this-turn');
      await page
        .locator(`${ship('changes')} .ship-line[data-kind="add"] [data-num="new"]`)
        .nth(3)
        .click();
      await page.waitForSelector(ship('note'));
      await page.keyboard.type('Round each line, not the sum.');
      await page.click(ship('note-add'));
      await page.waitForSelector('.code-extras', { timeout: 10_000 });
      await shot('72-real-thread-note-in-composer');
    },
  );

  await step('one press in the real header: commit, push, pull request', async () => {
    const before = fake.pulls('acme', 'checkout').length;
    await page.click(ship('action'));
    await page.waitForSelector(`${ship('outcome')}, #ship-token`, { timeout: 60_000 });
    if ((await page.locator('#ship-token').count()) > 0) {
      await page.fill('#ship-token', TOKEN);
      await page.press('#ship-token', 'Enter');
      await page.waitForSelector(ship('outcome'), { timeout: 60_000 });
    }
    const pulls = fake.pulls('acme', 'checkout');
    if (pulls.length !== before + 1) throw new Error('no pull request reached the fake server');
    say(`      pull request #${pulls.at(-1)?.number} from ${pulls.at(-1)?.head.ref}`);
    // The header's own menu opens the pull request in the side panel.
    await page.getByRole('button', { name: 'More git actions' }).click();
    await page.getByRole('menuitem', { name: 'View pull request' }).click();
    await page.waitForSelector(`${ship('pull-request')}[data-state="open"]`, { timeout: 30_000 });
    await shot('73-real-thread-pull-request');
  });

  await step('merge from the real header', async () => {
    await page.click(`${ship('action')}[data-action="merge"]`, { timeout: 60_000 });
    await page.waitForSelector('.ui-dialog');
    await page.locator('.ui-dialog').getByRole('button', { name: 'Merge', exact: true }).click();
    await quietIs('Merged');
    await page.waitForSelector(`${ship('pull-request')}[data-state="merged"]`, {
      timeout: 30_000,
    });
    const merged = fake.pulls('acme', 'checkout').at(-1)?.merged === true;
    if (!merged) throw new Error('the fake server does not have the pull request merged');
    await shot('74-real-thread-merged');
  });
}

// --------------------------------------------------------------------- run

let failed = false;
try {
  await size(1500, 940);
  await page.evaluate("window.location.hash = '#/dev/ship'");
  await page.waitForSelector(ship('dev'), { timeout: 20_000 });
  page.on('pageerror', (error) => say(`page error: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') say(`console error: ${message.text().slice(0, 1200)}`);
  });
  if (only.has('main')) await main();
  // The real thread screen signs in by itself when it has to.
  else if (!(only.size === 1 && only.has('real'))) await connectFirst();
  if (only.has('default')) await onDefaultBranch();
  if (only.has('failures')) await failures();
  if (only.has('hands')) await hands();
  if (only.has('perf')) await perf();
  if (only.has('real')) await real();
  say(`done: ${shots} screenshots in ${outDir}`);
} catch (error) {
  failed = true;
  say(`FAILED at "${current}": ${error instanceof Error ? error.message : String(error)}`);
  await page.screenshot({ path: join(outDir, 'FAILED.png') }).catch(() => undefined);
} finally {
  // Quitting asks first while something is still working; a scripted run answers yes.
  await app
    .evaluate(({ dialog }) => {
      dialog.showMessageBox = (async () => ({
        response: 0,
        checkboxChecked: false,
      })) as typeof dialog.showMessageBox;
    })
    .catch(() => undefined);
  // The instance this run started is never left behind, whatever state the app is in.
  const child = app.process();
  await Promise.race([
    app.close().catch(() => undefined),
    new Promise((resolveSoon) => setTimeout(resolveSoon, 20_000)),
  ]);
  if (child.exitCode === null && child.pid !== undefined) {
    try {
      // By the PID this run started, with the processes under it.
      execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore',
      });
    } catch {
      // It was already gone.
    }
  }
  await fake.close();
  if (values.keep) say(`kept ${box.dir} and ${dataDir}`);
  else {
    for (const remove of [() => box.cleanup(), () => removeDir(dataDir)]) {
      try {
        remove();
      } catch (error) {
        say(`left behind: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }
}
if (failed) process.exitCode = 1;
