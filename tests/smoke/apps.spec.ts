import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type ElectronApplication, expect, type Locator, type Page, test } from '@playwright/test';
import { launchApp, ROOT, removeDir } from '../../scripts/lib/app.ts';
import { type StandIn, startStandIn } from '../../scripts/lib/standin-mail.ts';

/**
 * Settings › Apps in the real built app: the catalogue (search, a search that
 * finds nothing, a kind's "See all", the custom form) and connecting a listed
 * service. The service is a local stand-in (an authorization server and a
 * mail tool server on 127.0.0.1); the sign-in page the app would open in the
 * browser is written to a file, and the test plays the person there. Then
 * the sign-in lapses and Reconnect brings it back. Nothing leaves this computer.
 */

let app: ElectronApplication | undefined;
let page: Page;
let mail: StandIn | undefined;
let work = '';
let signIns = '';

const dialog = (): Locator => page.getByRole('dialog', { name: 'Settings' });
const mine = (): Locator => dialog().locator('[data-block="mine"]');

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

test.beforeAll(async () => {
  mkdirSync(join(ROOT, '.tmp'), { recursive: true });
  work = mkdtempSync(join(ROOT, '.tmp', 'apps-'));
  signIns = join(work, 'sign-ins.txt');
  mail = await startStandIn({
    name: 'Fastmail stand-in',
    seed: [{ from: 'ada@example.com', subject: 'Lunch', body: 'Noon?' }],
  });
  const launched = await launchApp({
    dataDir: join(work, 'data'),
    env: {
      COMPLOT_TEST_SIGNIN_FILE: signIns,
      COMPLOT_TEST_APP_ADDRESSES: JSON.stringify({ fastmail: mail.url }),
    },
  });
  app = launched.app;
  page = launched.page;
});

test.afterAll(async () => {
  await app?.close().catch(() => undefined);
  await mail?.close();
  await removeDir(work);
});

test('the catalogue lists services by kind, searches, and opens the custom form', async () => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.evaluate(`window.location.hash = '#/settings/apps'`);
  await expect(dialog()).toBeVisible();

  // Every kind is a section with its count; the first rows of each, two columns.
  const kinds = dialog().locator('section[data-kind]');
  await expect(kinds).toHaveCount(5);
  await expect(dialog().locator('section[data-kind="productivity"] .ag-kind-count')).toHaveText(
    '5',
  );
  await expect(dialog().locator('section[data-kind="productivity"] .ag-catalog-row')).toHaveCount(
    4,
  );
  // Nothing connected yet: there is no list of the person's apps.
  await expect(mine()).toHaveCount(0);

  // "See all" shows the whole kind, and a way back.
  await dialog().locator('section[data-kind="productivity"] [data-action="see-all"]').click();
  await expect(kinds).toHaveCount(1);
  await expect(dialog().locator('.ag-catalog-row')).toHaveCount(5);
  await dialog().getByRole('button', { name: 'All apps' }).click();
  await expect(kinds).toHaveCount(5);

  // The search narrows every kind; a search that finds nothing says so in one line.
  const search = dialog().getByRole('searchbox', { name: 'Search apps' });
  await search.fill('issues');
  await expect(dialog().locator('.ag-catalog-row')).toHaveCount(2);
  await search.fill('zzzz');
  await expect(dialog().locator('.ag-apps-empty')).toHaveText('No app matches “zzzz”');
  await expect(kinds).toHaveCount(0);
  await search.fill('');

  // "Add custom" opens the form that adds any tool server by its address or command.
  await dialog().locator('[data-action="add-custom"]').click();
  await expect(dialog().locator('.ag-app-add')).toBeVisible();
  await dialog().getByRole('button', { name: 'All apps' }).click();
  expect(errors).toEqual([]);
});

test('a listed service connects in the browser, lapses, and reconnects', async () => {
  const row = dialog().locator('.ag-catalog-row[data-service="fastmail"]');
  const account = mine().locator('.ag-app[data-app="Fastmail"]');

  // Connect: the app waits for the browser, says so, and offers to stop.
  const seen = opened().length;
  await row.getByRole('button', { name: 'Connect' }).click();
  await expect(account).toHaveAttribute('data-state', 'signingIn');
  await expect(account).toContainText('Waiting for the browser');
  // Where the sign-in stands is written once, in Your apps; the catalogue only says it is there.
  await expect(row.locator('.ag-catalog-state')).toHaveText('In your apps');
  await expect(row.getByRole('button', { name: 'Connect' })).toHaveCount(0);
  // What the browser was asked to open is the stand-in's own sign-in, with PKCE and the resource.
  await expect.poll(() => opened().length).toBeGreaterThan(seen);
  const asked = new URL(opened().at(-1) as string);
  expect(asked.origin).toBe((mail as StandIn).origin);
  expect(asked.searchParams.get('code_challenge_method')).toBe('S256');
  expect(asked.searchParams.get('resource')).toBe((mail as StandIn).url);

  // The person allows it there: connected, and the service registered this app once.
  await signIn(seen);
  await expect(account).toHaveAttribute('data-state', 'connected', { timeout: 15_000 });
  await expect(row.locator('.ag-catalog-state')).toHaveText('In your apps');
  expect((mail as StandIn).registrations).toHaveLength(1);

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
});
