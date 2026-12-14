import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type ElectronApplication, expect, type Locator, type Page, test } from '@playwright/test';
import { launchApp, ROOT, removeDir } from '../../scripts/lib/app.ts';
import { type KeyStandIn, startKeyStandIn } from '../../scripts/lib/standin-key.ts';
import { type StandIn, startStandIn } from '../../scripts/lib/standin-mail.ts';

/**
 * Settings › Apps in the real built app: the catalogue (groups, search, a
 * search that finds nothing, a group's "See all", the "Any server" entry),
 * connecting a listed service with its own sign-in (the sign-in page the app
 * would open in the browser is written to a file, and the test plays the
 * person there; then it lapses and Reconnect brings it back), and connecting
 * one with a key: found by search, a wrong key said in words, the right one
 * kept, switched on for an agent, used by that agent, and removed. Every
 * service is a local stand-in on 127.0.0.1 and every key is invented.
 */

let app: ElectronApplication | undefined;
let page: Page;
let mail: StandIn | undefined;
let keyed: KeyStandIn | undefined;
let work = '';
let signIns = '';

const KEY = 'invented-smoke-key-3c9e';
const dialog = (): Locator => page.getByRole('dialog', { name: 'Settings' });
const mine = (): Locator => dialog().locator('[data-block="mine"]');
const card = (): Locator => page.locator('.ui-popover.ag-entry');
const cell = (service: string): Locator => dialog().locator(`.ag-cell[data-service="${service}"]`);

/** The sign-in addresses the app asked the browser to open, oldest first. */
function opened(): string[] {
  try {
    return readFileSync(signIns, 'utf8')
      .split('\n')
      .filter((line) => line !== '');
  } catch {
    return [];
  }
}

/** Plays the person at the stand-in's sign-in page and follows the redirect back to the app. */
async function signIn(seen: number, decision: 'allow' | 'deny' = 'allow'): Promise<void> {
  await expect.poll(() => opened().length, { timeout: 15_000 }).toBeGreaterThan(seen);
  const back = await (mail as StandIn).approve(opened().at(-1) as string, decision);
  await fetch(back);
}

async function closeCard(): Promise<void> {
  if ((await card().count()) === 0) return;
  await page.keyboard.press('Escape');
  await expect(card()).toHaveCount(0);
}

test.beforeAll(async () => {
  mkdirSync(join(ROOT, '.tmp'), { recursive: true });
  work = mkdtempSync(join(ROOT, '.tmp', 'apps-'));
  signIns = join(work, 'sign-ins.txt');
  mail = await startStandIn({
    name: 'Fastmail stand-in',
    seed: [{ from: 'ada@example.com', subject: 'Lunch', body: 'Noon?' }],
  });
  keyed = await startKeyStandIn({ name: 'GitHub stand-in', key: KEY });
  const launched = await launchApp({
    dataDir: join(work, 'data'),
    env: {
      COMPLOT_TEST_SIGNIN_FILE: signIns,
      COMPLOT_TEST_APP_ADDRESSES: JSON.stringify({ fastmail: mail.url, github: keyed.url }),
    },
    settings: { 'workspace.section': 'agents' },
  });
  app = launched.app;
  page = launched.page;
});

test.afterAll(async () => {
  await app?.close().catch(() => undefined);
  await mail?.close();
  await keyed?.close();
  await removeDir(work);
});

test('the catalogue lists services by group, searches, and ends with any server', async () => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.evaluate(`window.location.hash = '#/settings/apps'`);
  await expect(dialog()).toBeVisible();

  // Every group is a section with its count; the first entries of each, one mark and one name.
  const groups = dialog().locator('section[data-kind]');
  await expect(groups).toHaveCount(8);
  await expect(dialog().locator('section[data-kind="work"] .ag-kind-count')).toHaveText('15');
  await expect(dialog().locator('section[data-kind="work"] .ag-cell')).toHaveCount(8);
  await expect(cell('notion')).toHaveText('Notion');
  // Nothing connected yet: there is no list of the person's apps.
  await expect(mine()).toHaveCount(0);

  // What it does and how it connects are one press away.
  await cell('notion').click();
  await expect(card()).toContainText('Search, write and edit pages and databases');
  await expect(card()).toContainText('Its own server · your sign-in');
  await closeCard();
  await cell('google-ads').click();
  await expect(card()).toContainText('In an agent’s browser');
  await expect(card()).toContainText('Create an agent first');
  await closeCard();

  // "See all" shows the whole group, and a way back.
  await dialog().locator('section[data-kind="work"] [data-action="see-all"]').click();
  await expect(groups).toHaveCount(1);
  await expect(dialog().locator('.ag-cell')).toHaveCount(15);
  await dialog().getByRole('button', { name: 'All apps' }).click();
  await expect(groups).toHaveCount(8);

  // The search narrows every group, by name or by what a service does.
  const search = dialog().getByRole('searchbox', { name: 'Search apps' });
  await search.fill('invoices');
  await expect(cell('xero')).toBeVisible();
  await expect(cell('notion')).toHaveCount(0);
  await search.fill('zzzz');
  await expect(dialog().locator('.ag-apps-empty')).toHaveText('No app matches “zzzz”');
  await expect(groups).toHaveCount(0);
  await search.fill('');

  // "Any server" opens the form that adds any tool server by its address or its command.
  await dialog().locator('[data-action="add-custom"]').click();
  const form = dialog().locator('[data-form="any-server"]');
  await expect(form).toBeVisible();
  await form.getByRole('radio', { name: 'A key' }).click();
  await expect(form.getByLabel('Key', { exact: true })).toHaveAttribute('type', 'password');
  await dialog().getByRole('button', { name: 'All apps' }).click();
  expect(errors).toEqual([]);
});

test('a listed service connects in the browser, lapses, and reconnects', async () => {
  const account = mine().locator('.ag-app[data-app="Fastmail"]');

  // Connect: the app waits for the browser, says so, and offers to stop.
  const seen = opened().length;
  await cell('fastmail').click();
  await card().locator('[data-action="connect"]').click();
  await expect(account).toHaveAttribute('data-state', 'signingIn');
  await expect(account).toContainText('Waiting for the browser');
  await expect(cell('fastmail').locator('.ag-cell-state')).toHaveText('Waiting for the browser');
  await closeCard();
  // What the browser was asked to open is the stand-in's own sign-in, with PKCE and the resource.
  await expect.poll(() => opened().length).toBeGreaterThan(seen);
  const asked = new URL(opened().at(-1) as string);
  expect(asked.origin).toBe((mail as StandIn).origin);
  expect(asked.searchParams.get('code_challenge_method')).toBe('S256');
  expect(asked.searchParams.get('resource')).toBe((mail as StandIn).url);

  // The person allows it there: connected, and the service registered this app once.
  await signIn(seen);
  await expect(account).toHaveAttribute('data-state', 'connected', { timeout: 15_000 });
  await expect(cell('fastmail').locator('.ag-cell-state')).toHaveText('Connected');
  expect((mail as StandIn).registrations).toHaveLength(1);
  // A new app reaches no agent until it is switched on for one.
  await expect(account.locator('[data-action="used-by"]')).toHaveText('No agent uses it');

  // Test asks the service for its tools.
  await account.getByRole('button', { name: 'Test' }).click();
  await expect(account).toContainText('Connected · 4 tools');

  // The service stops taking the sign-in: the next test finds it lapsed, with Reconnect.
  (mail as StandIn).revoke();
  await account.getByRole('button', { name: 'Test' }).click();
  await expect(account).toHaveAttribute('data-state', 'lapsed', { timeout: 15_000 });
  await expect(account).toContainText('Sign-in lapsed');
  const again = opened().length;
  await account.locator('[data-action="reconnect"]').click();
  await expect(account).toHaveAttribute('data-state', 'signingIn');
  await signIn(again);
  await expect(account).toHaveAttribute('data-state', 'connected', { timeout: 15_000 });

  // A sign-in the person declines is said with its reason and one thing to do.
  const third = opened().length;
  (mail as StandIn).revoke();
  await account.getByRole('button', { name: 'Test' }).click();
  await expect(account).toHaveAttribute('data-state', 'lapsed', { timeout: 15_000 });
  await account.locator('[data-action="reconnect"]').click();
  await signIn(third, 'deny');
  await expect(account).toHaveAttribute('data-state', 'failed', { timeout: 15_000 });
  await expect(account).toContainText('The sign-in was declined');
  await expect(account.locator('[data-action="try-again"]')).toBeVisible();

  // The token never reaches the page.
  const html = await page.content();
  for (const token of (mail as StandIn).issued()) expect(html).not.toContain(token);
  await account.locator('[data-action="remove-app"]').click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Remove' }).click();
  await expect(account).toHaveCount(0);
});

test('a service connected with a key: found, refused, kept, switched on, used, removed', async () => {
  const server = keyed as KeyStandIn;
  await page.keyboard.press('Escape');
  await expect(dialog()).toHaveCount(0);

  // An agent to use it.
  await page.locator('[data-action="new-agent"]').first().click();
  const form = page.locator('[data-form="create-agent"]');
  await form.getByLabel('Name', { exact: true }).fill('Builder');
  await form.getByLabel('Role', { exact: true }).fill('Keeps the task list');
  await form.getByLabel('Instructions').fill('Be brief.');
  await form.locator('[data-action="create"]').click();
  await expect(page.locator('.ag-head-name')).toHaveText('Builder');
  await expect(page.locator('.ag-room[data-busy]')).toHaveCount(0, { timeout: 90_000 });

  // Found by search; its card is the key field, with where to make one and the narrowest key.
  await page.evaluate(`window.location.hash = '#/settings/apps'`);
  await dialog().getByRole('searchbox', { name: 'Search apps' }).fill('git');
  await expect(dialog().locator('.ag-cell')).toHaveCount(2);
  await cell('github').click();
  const field = card().getByLabel('Key', { exact: true });
  await expect(field).toHaveAttribute('type', 'password');
  await expect(card()).toContainText(
    'A fine-grained token for only the repositories the agent needs',
  );
  await expect(card().getByRole('link', { name: 'Make a key on GitHub' })).toHaveAttribute(
    'href',
    'https://github.com/settings/personal-access-tokens/new',
  );

  // A wrong key: said in words, nothing kept.
  await field.fill('invented-wrong-key');
  await card().locator('[data-action="connect-key"]').click();
  await expect(card().getByRole('alert')).toHaveText(
    'The service refused this key. Check it and its permissions.',
  );
  await expect(mine()).toHaveCount(0);

  // The right key: kept, connected, and switched on for the agent from the card.
  await field.fill(KEY);
  await card().locator('[data-action="connect-key"]').click();
  await expect(card().locator('.ag-app-state')).toHaveText('Connected · 2 tools');
  await expect(card().getByLabel('Key', { exact: true })).toHaveCount(0);
  await card().getByRole('switch', { name: 'Builder' }).click();
  await expect(card().getByRole('switch', { name: 'Builder' })).toBeChecked();
  await closeCard();
  const row = mine().locator('.ag-app[data-app="GitHub"]');
  await expect(row).toHaveAttribute('data-state', 'connected');
  await expect(row.locator('[data-action="used-by"]')).toHaveText('1 agent');
  // The key is never drawn again: not in the page, not in a field.
  expect(await page.content()).not.toContain(KEY);
  await page.keyboard.press('Escape');
  await expect(dialog()).toHaveCount(0);

  // The agent calls the app's tool, through the host.
  await page.locator('.ag-room .composer-editor').click();
  await page.keyboard.insertText('call app-github.list_tasks {}');
  await page.keyboard.press('Enter');
  await expect.poll(() => server.calls.length, { timeout: 60_000 }).toBeGreaterThan(0);
  expect(server.calls).toEqual(['list_tasks']);
  await expect(page.locator('.ag-room[data-busy]')).toHaveCount(0, { timeout: 90_000 });
  expect(server.seen.every((value) => value === `Bearer ${KEY}` || value.includes('wrong'))).toBe(
    true,
  );

  // Removed: gone from Your apps and from the catalogue's state.
  await page.evaluate(`window.location.hash = '#/settings/apps'`);
  await dialog().getByRole('searchbox', { name: 'Search apps' }).fill('');
  await row.locator('[data-action="remove-app"]').click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Remove' }).click();
  await expect(row).toHaveCount(0);
  await expect(cell('github').locator('.ag-cell-state')).toHaveCount(0);
  expect(await page.content()).not.toContain(KEY);
});
