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
  await expect(ship('quiet')).toHaveText('Up to date');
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
  await expect(action('commitPushOpen')).toHaveText('Commit, push & open pull request');
  await expect(ship('chip')).toHaveText('+2−1');
});

test('the chip opens the Changes panel on what is not committed', async () => {
  await ship('chip').click();
  await expect(changes()).toHaveAttribute('data-scope', 'uncommitted');
  await expect(changes().locator('[data-ship="files"]')).toContainText('cart.ts');
  await expect(changes().locator('[data-ship="files"]')).toContainText('tax.ts');
  await expect(changes().locator('.ship-line[data-kind="add"]').first()).toBeVisible();
  // A branch with no commit of its own has no Branch scope; the turn that just ended has one.
  await expect(changes().getByText('This turn', { exact: true })).toBeVisible();
  await expect(changes().getByText('Branch', { exact: true })).toHaveCount(0);
});

test('a note on a line becomes a chip in the message', async () => {
  await changes().locator('.ship-line[data-kind="add"] [data-num="new"]').first().click();
  await ship('note').waitFor();
  await page.keyboard.type('Round each price, not the sum.');
  await ship('note-add').click();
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
  await expect(action('view')).toHaveText('View pull request');
  await ship('fix').click();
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
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(ship('merge-state')).toContainText('Ready to merge', { timeout: 60_000 });
  await expect(action('merge')).toHaveText('Merge', { timeout: 60_000 });
});

test('merging asks once, then the thread says "Merged" and offers to archive', async () => {
  await action('merge').click();
  const dialog = page.locator('.ui-dialog');
  await expect(dialog).toContainText('main');
  await dialog.getByRole('button', { name: 'Merge', exact: true }).click();
  await expect(ship('quiet')).toHaveText('Merged', { timeout: 60_000 });
  await expect(ship('pull-request')).toHaveAttribute('data-state', 'merged', { timeout: 60_000 });
  expect(fake?.pull('acme', 'storefront', 1).merged).toBe(true);
  await ship('pull-request').locator('[data-ship="archive"]').click();
  await expect(page.locator('[data-ship="archive"]')).toHaveCount(0);
});
