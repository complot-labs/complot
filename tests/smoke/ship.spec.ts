import { resolve } from 'node:path';
import { type ElectronApplication, expect, type Locator, type Page, test } from '@playwright/test';
import { launchApp, removeDir, tempDataDir } from '../../scripts/lib/app.ts';
import { type Sandbox, sandbox } from '../../src/host/git/testing/sandbox.ts';
import { FakeGitHub } from '../../src/host/hosting/testing/fake-github.ts';

/**
 * Shipping in the real built app, on its dev page (`#/dev/ship`): from a
 * change in a throwaway repository to "Merged", with the clicks a person
 * would make.
 *
 * Everything is local. The remote is a bare repository in a temp folder, the
 * hosting service is the fake API server of the hosting tests, git reads a
 * config file of its own, the coding tool is the scripted one and the token
 * typed into the connect dialog is made up. The other sign-in sources of that
 * dialog are never pressed: they would read a real credential.
 */

test.describe.configure({ mode: 'serial' });

const TOKEN = 'made-up-token-for-the-fake-server';

let app: ElectronApplication | undefined;
let page: Page;
let dataDir = '';
let box: Sandbox | undefined;
let fake: FakeGitHub | undefined;
let root = '';

const ship = (name: string): Locator => page.locator(`[data-ship="${name}"]`);
const action = (name: string): Locator =>
  page.locator(`[data-ship="action"][data-action="${name}"]`);
const changes = (): Locator => page.locator('[data-ship="changes"]');
/** The scopes the Changes tab offers, as its one menu lists them. */
async function scopes(): Promise<string[]> {
  await ship('scope').click();
  const names = await page.getByRole('menuitemradio').allInnerTexts();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  return names.map((name) => name.trim());
}

function git(...args: string[]): string {
  if (box === undefined) throw new Error('no sandbox');
  return box.git(root, ...args);
}

interface Received {
  readonly chips: readonly { readonly kind: string; readonly [key: string]: unknown }[];
  readonly sent: readonly string[];
}

const received = (): Promise<Received> =>
  page.evaluate(`(() => {
    const got = window.__shipDev.received();
    return { chips: [...got.chips], sent: [...got.sent] };
  })()`) as Promise<Received>;

test.beforeAll(async () => {
  fake = await FakeGitHub.start();
  fake.addToken(TOKEN, 'pat');
  box = sandbox();
  const bare = box.bare('acme', 'storefront');
  fake.addRepo('acme', 'storefront', { bare });
  root = box.repo('storefront');
  box.write(
    root,
    'src/cart.ts',
    'export const total = (prices: number[]) =>\n  prices.reduce((sum, price) => sum + price, 0);\n',
  );
  box.write(root, 'README.md', '# Storefront\n');
  git('add', '--all');
  git('commit', '--quiet', '-m', 'Add the cart');
  git('remote', 'add', 'origin', bare);
  git('push', '--quiet', '-u', 'origin', 'main');
  git('switch', '--quiet', '-c', 'feature/rounding');

  dataDir = tempDataDir();
  ({ app, page } = await launchApp({
    dataDir,
    settings: { 'workspace.panelOpen': false, 'workspace.panelWidth': 760 },
    env: {
      GIT_CONFIG_GLOBAL: box.env.GIT_CONFIG_GLOBAL ?? '',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_TERMINAL_PROMPT: '0',
      GCM_INTERACTIVE: 'never',
      COMPLOT_TEST_GITHUB_API: fake.url,
      COMPLOT_PROVIDERS: 'demo',
    },
  }));
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win?.unmaximize();
    win?.setSize(1500, 940);
    win?.center();
  });
  await page.evaluate(`window.location.hash = '#/dev/ship'`);
  await ship('dev').waitFor();
  await page.fill('#ship-dev-folder', root);
  await ship('dev-open').click();
  await ship('head').waitFor();
});

test.afterAll(async () => {
  await app?.close().catch(() => undefined);
  await fake?.close();
  box?.cleanup();
  if (dataDir !== '') removeDir(dataDir);
});

test('a clean branch has no button: it says "Up to date"', async () => {
  await expect(ship('quiet')).toHaveText('Up to date', { timeout: 30_000 });
  await expect(ship('action')).toHaveCount(0);
  await expect(ship('chip')).toHaveCount(0);
});

test('an edit makes the button the next step, and the chip counts the lines', async () => {
  await ship('dev-turn-start').click();
  await expect(ship('dev-turns')).toContainText('running');
  box?.write(
    root,
    'src/cart.ts',
    'export const total = (prices: number[]) =>\n  Math.round(prices.reduce((sum, price) => sum + price, 0));\n',
  );
  box?.write(root, 'src/tax.ts', 'export const TAX = 0.21;\n');
  await ship('dev-turn-end').click();
  await expect(action('commitPushOpen')).toHaveText('Open pull request', {
    timeout: 30_000,
  });
  await expect(ship('chip')).toHaveText('+2−1');
});

test('the chip opens the Changes panel on what is not committed', async () => {
  await ship('chip').click();
  await expect(changes()).toHaveAttribute('data-scope', 'uncommitted');
  // Two files are listed by their own heads; the tree beside them comes when it is asked for.
  await expect(changes().locator('.ship-file', { hasText: 'cart.ts' }).first()).toBeVisible();
  await expect(changes().locator('.ship-file', { hasText: 'tax.ts' }).first()).toBeVisible();
  await expect(changes().locator('[data-ship="files"]')).toHaveCount(0);
  await ship('files-toggle').click();
  await expect(changes().locator('[data-ship="files"]')).toContainText('tax.ts');
  await ship('files-toggle').click();
  await expect(changes().locator('[data-ship="files"]')).toHaveCount(0);
  await expect(changes().locator('.ship-line[data-kind="add"]').first()).toBeVisible();
  // A branch with no commit of its own has no Branch scope; the turn that just ended has one.
  const offered = await scopes();
  expect(offered).toContain('This turn');
  expect(offered).not.toContain('Branch');
});

test('a note on a line becomes a chip in the message', async () => {
  await changes().locator('.ship-line[data-kind="add"] [data-num="new"]').first().click();
  await ship('note').waitFor();
  await page.keyboard.type('Round each price, not the sum.');
  await ship('note-add').click();
  // Kept under its line until the person says where it goes.
  await expect(ship('kept-note')).toHaveCount(1);
  await ship('notes-add').click();
  await expect.poll(async () => (await received()).chips.length).toBe(1);
  const [chip] = (await received()).chips;
  expect(chip).toMatchObject({
    kind: 'selection',
    path: 'src/cart.ts',
    startLine: 2,
    endLine: 2,
    note: 'Round each price, not the sum.',
  });
});

test('one press connects, commits, pushes and opens the pull request', async () => {
  await action('commitPushOpen').click();
  // Not connected yet: the press asks for the sign-in, in place.
  const token = page.locator('#ship-token');
  await token.fill('not-a-token-the-server-knows');
  await token.press('Enter');
  await expect(page.locator('.ui-dialog [role="alert"]')).toBeVisible();
  await token.fill(TOKEN);
  await token.press('Enter');
  await expect(token).toHaveCount(0);
  // The same press carries on once connected, and says what it is doing.
  await expect(ship('outcome')).toContainText('Pull request #1', { timeout: 60_000 });
  const pulls = fake?.pulls('acme', 'storefront') ?? [];
  expect(pulls).toHaveLength(1);
  expect(pulls[0]?.head.ref).toBe('feature/rounding');
  expect(git('ls-remote', '--heads', 'origin', 'feature/rounding')).toContain(
    git('rev-parse', 'HEAD'),
  );
  expect(git('status', '--porcelain')).toBe('');
  // The token never reaches the page's storage or the dialog again.
  expect(
    await page.evaluate(`JSON.stringify(localStorage).includes(${JSON.stringify(TOKEN)})`),
  ).toBe(false);
});

test('the pull request has its tab; a failing check can be handed to the agent', async () => {
  const pull = fake?.pulls('acme', 'storefront')[0];
  if (pull === undefined) throw new Error('no pull request');
  const failing = fake?.addCheckRun('acme', 'storefront', pull.head.sha, {
    name: 'test',
    conclusion: 'failure',
    log: 'FAIL src/cart.test.ts\nexpected 1799 to be 1800\n',
  });
  fake?.updatePull('acme', 'storefront', pull.number, {});
  await page.getByRole('tab', { name: 'Pull request' }).click();
  await expect(ship('pull-request')).toHaveAttribute('data-state', 'open');
  await expect(ship('fix')).toBeVisible({ timeout: 60_000 });
  // What cannot be merged has no Merge button; the state line says why.
  await expect(ship('merge')).toHaveCount(0);
  await expect(ship('merge-state')).toHaveText('A check failed');
  // With the tab in front its card has the next step, and the header only its menu.
  await expect(ship('action')).toHaveCount(0);
  await expect(ship('quiet')).toHaveText('#1', { timeout: 30_000 });
  await ship('fix-all').click();
  await expect.poll(async () => (await received()).sent.length).toBe(1);
  const [sent] = (await received()).sent;
  expect(sent).toContain('“test”');
  expect(sent).toContain('expected 1799 to be 1800');

  // The check passes on a second run: the step becomes the merge.
  if (failing !== undefined) {
    fake?.setCheckRun('acme', 'storefront', pull.head.sha, failing, {
      status: 'completed',
      conclusion: 'success',
    });
  }
  fake?.updatePull('acme', 'storefront', pull.number, {});
  await ship('pr-more').click();
  await page.getByRole('menuitem', { name: 'Refresh' }).click();
  await expect(ship('merge-state')).toContainText('Ready to merge', { timeout: 60_000 });
  await expect(ship('merge')).toHaveText('Merge', { timeout: 60_000 });
});

test('merging asks once, then the thread says "Merged" and offers to archive', async () => {
  await ship('merge').click();
  const dialog = page.locator('.ui-dialog');
  await expect(dialog).toContainText('main');
  await dialog.getByRole('button', { name: 'Merge', exact: true }).click();
  await expect(ship('quiet')).toHaveText('Merged', { timeout: 60_000 });
  await expect(ship('pull-request')).toHaveAttribute('data-state', 'merged', { timeout: 60_000 });
  expect(fake?.pull('acme', 'storefront', 1).merged).toBe(true);
  // Merged, the card has nothing left to offer: the header holds the one Archive.
  await expect(ship('pull-request').locator('[data-ship="archive"]')).toHaveCount(0);
  await page.locator('[data-ship="archive"]').click();
  await expect(page.locator('[data-ship="archive"]')).toHaveCount(0);
});

test('in the real thread screen the action is in the header, and one press ships', async () => {
  if (box === undefined || fake === undefined || app === undefined) throw new Error('not set up');
  const bare = box.bare('acme', 'checkout');
  fake.addRepo('acme', 'checkout', { bare });
  const repo = box.repo('checkout');
  box.write(repo, 'src/pay.ts', 'export const pay = 1;\n');
  box.git(repo, 'add', '--all');
  box.git(repo, 'commit', '--quiet', '-m', 'Add the payment');
  box.git(repo, 'remote', 'add', 'origin', bare);
  box.git(repo, 'push', '--quiet', '-u', 'origin', 'main');

  // A project is added with the real button; the folder dialog answers with the repository.
  await page.evaluate(`window.location.hash = '#/'`);
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = (async () => ({
      canceled: false,
      filePaths: [path],
    })) as typeof dialog.showOpenDialog;
  }, repo);
  await page
    .getByRole('navigation', { name: 'Threads' })
    .getByRole('button', { name: 'Add project' })
    .click();
  await expect(page.getByRole('button', { name: 'Project: checkout' })).toBeVisible();

  // One sentence starts a thread in a worktree of its own; the tool edits while the turn is open.
  await page.locator('.code-main [role="textbox"]').click();
  await page.keyboard.type('Please approve the status check');
  await page.keyboard.press('Enter');
  const allow = page.getByRole('button', { name: 'Allow', exact: true });
  await expect(allow).toBeVisible({ timeout: 40_000 });
  const worktree = box
    .git(repo, 'worktree', 'list', '--porcelain')
    .split('\n')
    .filter((line) => line.startsWith('worktree '))
    .map((line) => line.slice('worktree '.length).trim())
    .find((path) => resolve(path) !== resolve(repo));
  if (worktree === undefined) throw new Error('the thread has no worktree');
  box.write(worktree, 'src/pay.ts', 'export const pay = 2;\nexport const fee = 0;\n');
  await allow.click();
  await expect(page.getByText('The command ran.')).toBeVisible({ timeout: 40_000 });

  // The header of the real thread holds the action and the counts. The counts are drawn
  // once: while the Changes tab is in front the panel says them, under the scope it shows,
  // and the header's own return as soon as another tab is in front.
  await expect(action('commitPushOpen')).toHaveText('Open pull request', {
    timeout: 30_000,
  });
  const panel = page.getByRole('complementary', { name: 'Side panel' });
  await expect(panel.getByRole('tab', { name: 'Changes' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(panel.getByRole('tabpanel')).toContainText('1 file+2−1');
  await expect(page.locator('[data-ship="chip"]')).toHaveCount(0);
  await panel.getByRole('tab', { name: 'Files' }).click({ position: { x: 12, y: 10 } });
  await expect(page.locator('[data-ship="chip"]')).toHaveText('+2−1');

  await action('commitPushOpen').click();
  await expect(ship('outcome')).toContainText('Pull request #', { timeout: 60_000 });
  const pulls = fake.pulls('acme', 'checkout');
  expect(pulls).toHaveLength(1);
  expect(box.git(worktree, 'status', '--porcelain').trim()).toBe('');
});

test('a hook that lacks the dependencies says so, and one press installs them and goes on', async () => {
  if (box === undefined || fake === undefined || app === undefined) throw new Error('not set up');
  const bare = box.bare('acme', 'pantry');
  fake.addRepo('acme', 'pantry', { bare });
  const repo = box.repo('pantry');
  // What the hook runs is a package of the repository itself: installing it asks nothing of the
  // network.
  box.write(repo, '.gitignore', 'node_modules/\n');
  box.write(repo, '.npmrc', 'offline=true\naudit=false\nfund=false\nupdate-notifier=false\n');
  box.write(repo, 'tools/look/package.json', '{"name":"look","version":"1.0.0"}\n');
  box.write(repo, 'tools/look/index.js', "console.log('looked');\n");
  box.write(
    repo,
    'package.json',
    '{"name":"pantry","private":true,"devDependencies":{"look":"file:./tools/look"}}\n',
  );
  box.write(repo, 'src/shelf.ts', 'export const shelf = 1;\n');
  box.git(repo, 'add', '--all');
  box.git(repo, 'commit', '--quiet', '-m', 'Add the shelf');
  box.git(repo, 'remote', 'add', 'origin', bare);
  box.git(repo, 'push', '--quiet', '-u', 'origin', 'main');
  box.write(repo, '.git/hooks/pre-commit', '#!/bin/sh\nnode -e "require(\'look\')"\n');
  // Work of the person's in the project folder: it comes with the copy.
  box.write(repo, 'notes.md', 'half an idea\n');

  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = (async () => ({
      canceled: false,
      filePaths: [path],
    })) as typeof dialog.showOpenDialog;
  }, repo);
  await page
    .getByRole('navigation', { name: 'Threads' })
    .getByRole('button', { name: 'Add project' })
    .click();
  await expect(page.getByRole('button', { name: 'Project: pantry' })).toBeVisible();
  await page.locator('.code-main [role="textbox"]').click();
  await page.keyboard.type('Please approve the status check');
  await page.keyboard.press('Enter');
  const allow = page.getByRole('button', { name: 'Allow', exact: true });
  await expect(allow).toBeVisible({ timeout: 40_000 });
  const worktree = box
    .git(repo, 'worktree', 'list', '--porcelain')
    .split('\n')
    .filter((line) => line.startsWith('worktree '))
    .map((line) => line.slice('worktree '.length).trim())
    .find((path) => resolve(path) !== resolve(repo));
  if (worktree === undefined) throw new Error('the thread has no worktree');

  // Nothing here is the thread's yet: the header says where it came from and pushes to nothing.
  await expect(ship('quiet')).toHaveText('From the project folder', { timeout: 30_000 });
  await expect(ship('action')).toHaveCount(0);

  box.write(worktree, 'src/shelf.ts', 'export const shelf = 2;\n');
  await allow.click();
  await expect(page.getByText('The command ran.')).toBeVisible({ timeout: 40_000 });
  await action('commitPushOpen').click({ timeout: 30_000 });

  const notice = ship('failure-body');
  await expect(notice).toContainText('The dependencies are not installed here', {
    timeout: 60_000,
  });
  await ship('show-output').click();
  await expect(ship('output')).toContainText('look');
  await ship('install-go-on').click();
  await expect(ship('install')).toContainText('Installing');
  const panel = page.getByRole('complementary', { name: 'Side panel' });
  await expect(panel.getByRole('tab', { name: 'Terminal' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  // What is in front is the install, and not a shell the tab started for itself.
  await panel.getByRole('tab', { name: 'Terminal' }).hover();
  await expect(page.locator('.ui-tip')).toContainText('npm install');
  // The same press goes on: committed, pushed and opened, without what the install wrote.
  await expect(ship('outcome')).toContainText('Pull request #', { timeout: 120_000 });
  expect(fake.pulls('acme', 'pantry')).toHaveLength(1);
  const committed = box.git(worktree, 'show', '--name-only', '--format=', 'HEAD').split('\n');
  expect(committed.sort()).toEqual(['notes.md', 'src/shelf.ts']);

  // Asked once, after an install that worked: every new copy of this project.
  await page.getByRole('button', { name: 'Always install' }).click();
  await expect(page.locator('.ui-toast')).toContainText('New copies install their dependencies');
});
