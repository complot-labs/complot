import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type ElectronApplication, expect, type Locator, type Page, test } from '@playwright/test';
import { fillAgent } from '../../scripts/lib/agent-moves.ts';
import { launchApp, ROOT, removeDir } from '../../scripts/lib/app.ts';
import { type KeyStandIn, startKeyStandIn } from '../../scripts/lib/standin-key.ts';
import { type StandIn, startStandIn } from '../../scripts/lib/standin-mail.ts';
import { type ShopifyStandIn, startShopifyStandIn } from '../../scripts/lib/standin-shopify.ts';
import { ownAppRedirect } from '../../src/shared/app-catalog.ts';

/**
 * Settings › Apps in the real built app: the catalogue (groups in whole rows,
 * search, a service that is not offered, a search that finds nothing, a
 * group's "See all", the "Any server" entry),
 * connecting a listed service with its own sign-in (the sign-in page the app
 * would open in the browser is written to a file, and the test plays the
 * person there; then it lapses and Reconnect brings it back), and connecting
 * one with a key: found by search, a wrong key said in words, the right one
 * kept, switched on for an agent, used by that agent, and removed; and one
 * through the person's own app, refused for an unknown client ID, a wrong
 * secret and a return address the app does not list, each said in words with
 * one thing to do, then connected. Every service is a local stand-in on
 * 127.0.0.1 and every key, client ID and secret is invented.
 */

let app: ElectronApplication | undefined;
let page: Page;
let mail: StandIn | undefined;
let keyed: KeyStandIn | undefined;
let crm: StandIn | undefined;
let tasks: StandIn | undefined;
let shop: ShopifyStandIn | undefined;
let work = '';
let signIns = '';

const KEY = 'invented-smoke-key-3c9e';
const CLIENT = 'invented-client-7d21';
const SECRET = 'invented-secret-58f0';
const dialog = (): Locator => page.getByRole('dialog', { name: 'Settings' });
const mine = (): Locator => dialog().locator('[data-block="mine"]');
/** A listed service's page, in place of the list. */
const entry = (service: string): Locator => dialog().locator(`.ag-page[data-service="${service}"]`);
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
async function signIn(
  seen: number,
  decision: 'allow' | 'deny' = 'allow',
  server: StandIn = mail as StandIn,
): Promise<void> {
  await expect.poll(() => opened().length, { timeout: 15_000 }).toBeGreaterThan(seen);
  const back = await server.approve(opened().at(-1) as string, decision);
  await fetch(back);
}

/** Back from a page to the list it was opened from. */
async function back(): Promise<void> {
  await dialog().locator('.ag-apps-back').click();
  await expect(dialog().locator('.ag-page')).toHaveCount(0);
}

/** Settings › Apps on its list, whatever an earlier test left open. */
async function openApps(): Promise<void> {
  await page.evaluate(`window.location.hash = '#/settings/apps'`);
  await expect(dialog().getByRole('searchbox', { name: 'Search apps' })).toBeVisible();
}

/** How many columns a part of the list is drawn in, and how many apps it shows. */
async function rows(part: string): Promise<{ readonly columns: number; readonly shown: number }> {
  return await dialog()
    .locator(`${part} .ag-cells`)
    .evaluate((grid) => ({
      columns: getComputedStyle(grid).gridTemplateColumns.split(' ').length,
      shown: grid.querySelectorAll('.ag-cell').length,
    }));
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
  // Services that let in only an app the person registered with them: HubSpot's returns here,
  // Asana's was registered with another port.
  crm = await startStandIn({
    name: 'HubSpot stand-in',
    registration: false,
    authMethods: ['client_secret_basic', 'client_secret_post'],
    ownApps: [{ clientId: CLIENT, secret: SECRET, redirectUri: ownAppRedirect() }],
  });
  tasks = await startStandIn({
    name: 'Asana stand-in',
    registration: false,
    authMethods: ['client_secret_post'],
    ownApps: [{ clientId: CLIENT, secret: SECRET, redirectUri: ownAppRedirect(38_918) }],
  });
  // An invented store whose app was made in Shopify's Dev Dashboard.
  shop = await startShopifyStandIn([
    { domain: 'harbor-goods.myshopify.com', clientId: CLIENT, secret: SECRET },
  ]);
  const launched = await launchApp({
    dataDir: join(work, 'data'),
    env: {
      COMPLOT_TEST_SIGNIN_FILE: signIns,
      COMPLOT_TEST_APP_ADDRESSES: JSON.stringify({
        fastmail: mail.url,
        github: keyed.url,
        hubspot: crm.url,
        asana: tasks.url,
        shopify: shop.origin,
      }),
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
  await crm?.close();
  await tasks?.close();
  await shop?.close();
  await removeDir(work);
});

test('the catalogue lists services by group, searches, and ends with any server', async () => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openApps();

  // First what most people connect first; then every group is a section with its count and its
  // first entries, one mark and one name. Both end in a whole row, whatever the width.
  const groups = dialog().locator('section[data-kind]');
  await expect(groups).toHaveCount(8);
  const starters = await rows('[data-block="starters"]');
  expect(starters.columns).toBeGreaterThan(1);
  expect(starters.shown).toBe(starters.columns * (starters.columns < 3 ? 3 : 2));
  await expect(cell('gmail')).toHaveCount(1);
  const kind = await rows('section[data-kind="work"]');
  expect(kind.columns).toBe(starters.columns);
  expect(kind.shown).toBe(kind.columns * Math.ceil(8 / kind.columns));
  await expect(dialog().locator('section[data-kind="work"] .ag-kind-count')).toHaveText('12');
  await expect(cell('notion')).toHaveText('Notion');
  // Nothing connected yet: there is no list of the person's apps.
  await expect(mine()).toHaveCount(0);

  // What it does and how it connects are one press away, on its page, in place of the list.
  await cell('notion').click();
  await expect(entry('notion')).toContainText('Search, write and edit pages and databases');
  await expect(entry('notion')).toContainText('Notion’s own server, with your sign-in');
  await expect(groups).toHaveCount(0);
  await back();
  await cell('google-ads').click();
  await expect(entry('google-ads')).toContainText('In an agent’s browser, signed in as you');
  await expect(entry('google-ads')).toContainText('Create an agent first');
  // Nothing typed here leaves the computer until the person asks for the public registry.
  await expect(dialog().locator('[data-action="search-registry"]')).toHaveCount(0);
  await back();
  await expect(groups).toHaveCount(8);

  // "See all" shows the whole group, and a way back.
  await dialog().locator('section[data-kind="work"] [data-action="see-all"]').click();
  await expect(groups).toHaveCount(1);
  await expect(dialog().locator('.ag-cell')).toHaveCount(12);
  // A page opened from a group goes back to that group.
  await cell('linear').click();
  await dialog().getByRole('button', { name: 'Tasks and projects' }).click();
  await expect(groups).toHaveCount(1);
  await dialog().getByRole('button', { name: 'All apps' }).click();
  await expect(groups).toHaveCount(8);

  // The search narrows every group, by name or by what a service does.
  const search = dialog().getByRole('searchbox', { name: 'Search apps' });
  await search.fill('invoices');
  await expect(cell('xero')).toBeVisible();
  await expect(cell('stripe')).toBeVisible();
  await expect(cell('notion')).toHaveCount(0);
  // A wanted service that is not offered: why, and what works instead, in one line, with those
  // under it to press.
  const asides = dialog().locator('.ag-aside');
  await search.fill('instagram');
  await expect(asides).toHaveCount(1);
  await expect(dialog().locator('.ag-aside[data-aside="instagram"]')).toContainText(
    'What works instead: Metricool or Buffer',
  );
  await expect(cell('metricool')).toBeVisible();
  await expect(cell('buffer')).toBeVisible();
  // One that is offered is found as itself, and nothing says that it is not: by its own server,
  // or in an agent's browser when its server lets no app in.
  await search.fill('mailchimp');
  await expect(cell('mailchimp')).toBeVisible();
  await expect(asides).toHaveCount(0);
  await cell('mailchimp').click();
  await expect(entry('mailchimp')).toContainText('Mailchimp’s own server, with your sign-in');
  await expect(entry('mailchimp').locator('[data-action="connect"]')).toBeVisible();
  // An app's page is not a search; the way back brings what was typed.
  await expect(search).toHaveValue('');
  await back();
  await expect(search).toHaveValue('mailchimp');
  await search.fill('zoom');
  await expect(cell('zoom')).toBeVisible();
  await expect(asides).toHaveCount(0);
  await search.fill('zzzz');
  await expect(dialog().locator('.ag-apps-empty')).toHaveText('No app matches “zzzz”');
  await expect(groups).toHaveCount(0);
  await search.fill('');

  // "Any server" opens the form that adds any tool server by its address; every field is labelled.
  await dialog().locator('[data-action="add-custom"]').click();
  const form = dialog().locator('[data-form="any-server"]');
  await expect(form).toBeVisible();
  await expect(form.getByLabel('Name', { exact: true })).toBeVisible();
  await expect(form.getByLabel('Address', { exact: true })).toBeVisible();
  await form.getByRole('radio', { name: 'A key' }).click();
  await expect(form.getByLabel('Key', { exact: true })).toHaveAttribute('type', 'password');
  await dialog().getByRole('button', { name: 'All apps' }).click();
  expect(errors).toEqual([]);
});

test('a listed service connects in the browser, lapses, and reconnects', async () => {
  const account = mine().locator('.ag-app[data-app="Fastmail"]');
  const held = (): Locator => entry('fastmail').locator('[data-held="Fastmail"]');

  // Connect: the app waits for the browser, says so, and offers to stop.
  await openApps();
  const seen = opened().length;
  await cell('fastmail').click();
  await entry('fastmail').locator('[data-action="connect"]').click();
  await expect(held()).toHaveAttribute('data-state', 'signingIn');
  await expect(held()).toContainText('Waiting for the browser');
  await expect(held().locator('[data-action="stop-sign-in"]')).toBeVisible();
  await back();
  await expect(account).toHaveAttribute('data-state', 'signingIn');
  await expect(account).toContainText('Waiting for the browser');
  // It shows once: in Your apps, no longer in its group.
  await expect(cell('fastmail')).toHaveCount(0);
  // What the browser was asked to open is the stand-in's own sign-in, with PKCE and the resource.
  await expect.poll(() => opened().length).toBeGreaterThan(seen);
  const asked = new URL(opened().at(-1) as string);
  expect(asked.origin).toBe((mail as StandIn).origin);
  expect(asked.searchParams.get('code_challenge_method')).toBe('S256');
  expect(asked.searchParams.get('resource')).toBe((mail as StandIn).url);

  // The person allows it there: connected, and the service registered this app once. Its row
  // is quiet: one line with its tools counted and the agents it reaches, no buttons.
  await signIn(seen);
  await expect(account).toHaveAttribute('data-state', 'connected', { timeout: 15_000 });
  expect((mail as StandIn).registrations).toHaveLength(1);
  await expect(account).toContainText('4 tools', { timeout: 15_000 });
  await expect(account).toContainText('No agent');
  await expect(account.getByRole('button')).toHaveCount(0);

  // Its page: Test asks the service for its tools.
  await account.click();
  await held().locator('[data-action="test"]').click();
  await expect(held()).toContainText('Connected · 4 tools');

  // A service that takes the request and never answers: Test ends at its own limit, says so in
  // words, and gives its button back; answered again, it says what it found.
  const testButton = held().locator('[data-action="test"]');
  (mail as StandIn).stall();
  await testButton.click();
  await expect(testButton).toHaveAttribute('aria-busy', 'true');
  await expect(held().getByRole('alert')).toHaveText('No answer in time', { timeout: 14_000 });
  await expect(testButton).not.toHaveAttribute('aria-busy');
  // The window never gave up on it first: no message of its own about a call with no answer.
  await expect(page.getByText(/no response in|This is taking too long/)).toHaveCount(0);
  (mail as StandIn).release();
  await testButton.click();
  await expect(held()).toContainText('Connected · 4 tools');

  // The service stops taking the sign-in: the next test finds it lapsed, with Reconnect.
  (mail as StandIn).revoke();
  await held().locator('[data-action="test"]').click();
  await expect(held()).toHaveAttribute('data-state', 'lapsed', { timeout: 15_000 });
  await expect(held()).toContainText('Sign-in lapsed');
  const again = opened().length;
  await held().locator('[data-action="reconnect"]').click();
  await expect(held()).toHaveAttribute('data-state', 'signingIn');
  await signIn(again);
  await expect(held()).toHaveAttribute('data-state', 'connected', { timeout: 15_000 });
  // The new sign-in's tools are counted by the app itself, as after the first one. Revoked
  // before that count ends, the count finds the sign-in lapsed on its own and Test leaves the
  // page under the pointer (the step that failed under load): the count ends first.
  await expect(held()).toContainText('Connected · 4 tools', { timeout: 15_000 });

  // A sign-in the person declines is said with its reason and one thing to do.
  const third = opened().length;
  (mail as StandIn).revoke();
  await held().locator('[data-action="test"]').click();
  await expect(held()).toHaveAttribute('data-state', 'lapsed', { timeout: 15_000 });
  await held().locator('[data-action="reconnect"]').click();
  await signIn(third, 'deny');
  await expect(held()).toHaveAttribute('data-state', 'failed', { timeout: 15_000 });
  await expect(held().getByRole('alert')).toHaveText('The sign-in was declined');
  await expect(held().locator('[data-action="try-again"]')).toBeVisible();

  // The token never reaches the page. Remove is on the page, and asks first.
  const html = await page.content();
  for (const token of (mail as StandIn).issued()) expect(html).not.toContain(token);
  await held().locator('[data-action="remove-app"]').click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Remove' }).click();
  await expect(entry('fastmail').locator('[data-action="connect"]')).toBeVisible();
  await back();
  await expect(account).toHaveCount(0);
});

test('a service connected with a key: found, refused, kept, switched on, used, removed', async () => {
  const server = keyed as KeyStandIn;
  await page.keyboard.press('Escape');
  await expect(dialog()).toHaveCount(0);

  // An agent to use it.
  await page.locator('[data-action="new-agent"]').first().click();
  const form = page.locator('[data-form="create-agent"]');
  await fillAgent(form, { name: 'Builder', role: 'Keeps the task list', say: 'Be brief.' });
  await form.locator('[data-action="create"]').click();
  await expect(page.locator('.ag-head-name')).toHaveText('Builder');
  await expect(page.locator('.ag-room[data-busy]')).toHaveCount(0, { timeout: 90_000 });

  // Found by search; its card is the key field, with where to make one: a page that opens filled
  // in with the narrowest key, for the repositories the person picks there.
  await page.evaluate(`window.location.hash = '#/settings/apps'`);
  await dialog().getByRole('searchbox', { name: 'Search apps' }).fill('git');
  await expect(dialog().locator('.ag-cell')).toHaveCount(2);
  await cell('github').click();
  const card = (): Locator => entry('github');
  const field = card().getByLabel('Key', { exact: true });
  await expect(field).toHaveAttribute('type', 'password');
  // The label says what the field is; no placeholder says it again.
  await expect(field).not.toHaveAttribute('placeholder');
  await expect(card()).toContainText(
    'Its page opens filled in: pick the repositories, generate the token and copy it',
  );
  const make = new URL(
    (await card().getByRole('link', { name: 'Make a key on GitHub' }).getAttribute('href')) ?? '',
  );
  expect(make.origin + make.pathname).toBe(
    'https://github.com/settings/personal-access-tokens/new',
  );
  expect(Object.fromEntries(make.searchParams)).toEqual({
    name: 'Complot',
    description: 'Complot agents',
    expires_in: '90',
    contents: 'read',
    issues: 'write',
    pull_requests: 'write',
    actions: 'read',
  });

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
  // Nobody may use it yet; one line says so, and opens to change it.
  const users = card().locator('[data-block="who"]');
  await expect(users.locator('.ui-collapse-trigger')).toContainText('No agent yet');
  await users.locator('.ui-collapse-trigger').click();
  await card().getByRole('switch', { name: 'Builder' }).click();
  await expect(users.locator('.ui-collapse-trigger')).toContainText('Builder');
  await expect(card().getByRole('switch', { name: 'Builder' })).toBeChecked();
  await back();
  // Found by the search, it shows once: in Your apps, not again in its group.
  const row = mine().locator('.ag-app[data-app="GitHub"]');
  await expect(row).toHaveAttribute('data-state', 'connected');
  await expect(row).toContainText('1 agent');
  await expect(cell('github')).toHaveCount(0);
  await expect(cell('gitlab')).toBeVisible();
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

  // Removed: gone from Your apps, and back in its group.
  await page.evaluate(`window.location.hash = '#/settings/apps'`);
  await dialog().getByRole('searchbox', { name: 'Search apps' }).fill('');
  await row.click();
  await card().locator('[data-action="remove-app"]').click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Remove' }).click();
  await back();
  await expect(row).toHaveCount(0);
  await expect(cell('github')).toBeVisible();
  expect(await page.content()).not.toContain(KEY);
});

test('a service through the person’s own app: three refusals said in words, then connected', async () => {
  const service = crm as StandIn;
  await page.evaluate(`window.location.hash = '#/settings/apps'`);
  await dialog().getByRole('searchbox', { name: 'Search apps' }).fill('hubspot');
  await cell('hubspot').click();
  const hub = entry('hubspot');
  // The agent's browser first; its own server, through an app registered once, on request.
  await expect(hub).toContainText('In an agent’s browser, signed in as you');
  await hub.locator('[data-other-way="own-app"] .ui-collapse-trigger').click();
  await expect(hub.locator('.ag-steps > li')).toHaveCount(3);
  await expect(hub.locator('.ag-address')).toContainText(ownAppRedirect());
  await expect(hub.locator('[data-action="open-developer-page"]')).toHaveAttribute(
    'href',
    /^https:\/\/developers\.hubspot\.com\//,
  );
  const form = hub.locator('[data-form="own-app"]');
  await expect(form.getByLabel('Client secret', { exact: true })).toHaveAttribute(
    'type',
    'password',
  );
  const held = (): Locator => hub.locator('[data-held="HubSpot"]');

  // An unknown client ID: said before any browser opens, with one thing to do.
  const seen = opened().length;
  await form.getByLabel('Client ID', { exact: true }).fill('invented-unknown-client');
  await form.getByLabel('Client secret', { exact: true }).fill(SECRET);
  await form.locator('[data-action="connect-own"]').click();
  await expect(held()).toHaveAttribute('data-state', 'failed', { timeout: 15_000 });
  await expect(held().getByRole('alert')).toHaveText('HubSpot does not know this client ID');
  expect(opened().length).toBe(seen);
  await held().locator('[data-action="paste-again"]').click();

  // A wrong secret: the service says so at the end; the form comes back for the secret alone.
  await form.getByLabel('Client ID', { exact: true }).fill(CLIENT);
  await form.getByLabel('Client secret', { exact: true }).fill('invented-wrong-secret');
  await form.locator('[data-action="connect-own"]').click();
  await signIn(seen, 'allow', service);
  await expect(held()).toHaveAttribute('data-state', 'failed', { timeout: 15_000 });
  await expect(held().getByRole('alert')).toHaveText('HubSpot refused the secret');
  await held().locator('[data-action="paste-secret-again"]').click();
  await expect(form.getByLabel('Client ID', { exact: true })).toHaveValue(CLIENT);
  await form.getByLabel('Client secret', { exact: true }).fill(SECRET);
  const next = opened().length;
  await form.locator('[data-action="connect-own"]').click();
  await signIn(next, 'allow', service);
  await expect(held()).toHaveAttribute('data-state', 'connected', { timeout: 15_000 });
  expect(service.registrations).toEqual([]);
  // The secret never reaches the page.
  expect(await page.content()).not.toContain(SECRET);

  // A return address the app does not list: said with the address to add and Try again.
  await back();
  await dialog().getByRole('searchbox', { name: 'Search apps' }).fill('asana');
  await cell('asana').click();
  const asana = entry('asana').locator('[data-form="own-app"]');
  await asana.getByLabel('Client ID', { exact: true }).fill(CLIENT);
  await asana.getByLabel('Client secret', { exact: true }).fill(SECRET);
  await asana.locator('[data-action="connect-own"]').click();
  const refused = entry('asana').locator('[data-held="Asana"]');
  await expect(refused).toHaveAttribute('data-state', 'failed', { timeout: 15_000 });
  await expect(refused.getByRole('alert')).toHaveText(
    'Your app on Asana does not list this return address. Add it there, then try again.',
  );
  await expect(refused.locator('.ag-address')).toContainText(ownAppRedirect());
  await expect(refused.locator('[data-action="try-again"]')).toBeVisible();
});

test('a store through its own app: no such store, a wrong secret, then connected', async () => {
  await page.evaluate(`window.location.hash = '#/settings/apps'`);
  await dialog().getByRole('searchbox', { name: 'Search apps' }).fill('shopify');
  await cell('shopify').click();
  const store = entry('shopify');
  await expect(store).toContainText('Shopify’s own API, through an app you make for your store');
  await expect(store.locator('.ag-steps > li')).toHaveCount(4);
  await expect(store.locator('[data-action="open-developer-page"]').first()).toHaveAttribute(
    'href',
    /^https:\/\/dev\.shopify\.com\//,
  );
  const form = store.locator('[data-form="store"]');
  await expect(form.getByLabel('Client secret', { exact: true })).toHaveAttribute(
    'type',
    'password',
  );

  // A store that does not exist: said with the address, and one thing to do.
  await form.getByLabel('Store address', { exact: true }).fill('no-such-store');
  await form.getByLabel('Client ID', { exact: true }).fill(CLIENT);
  await form.getByLabel('Client secret', { exact: true }).fill(SECRET);
  await form.locator('[data-action="connect-store"]').click();
  await expect(form.getByRole('alert')).toHaveText(
    'No store answers at no-such-store.myshopify.com',
    {
      timeout: 15_000,
    },
  );
  await form.locator('[data-action="store-address"]').click();
  await expect(form.getByLabel('Store address', { exact: true })).toBeFocused();

  // A wrong secret: said in Shopify's words for it, with Paste again.
  await form.getByLabel('Store address', { exact: true }).fill('harbor-goods');
  await form.getByLabel('Client secret', { exact: true }).fill('invented-wrong-secret');
  await form.locator('[data-action="connect-store"]').click();
  await expect(form.getByRole('alert')).toHaveText('Shopify refused this Client secret', {
    timeout: 15_000,
  });
  await form.locator('[data-action="store-secret"]').click();
  await form.getByLabel('Client secret', { exact: true }).fill(SECRET);
  await form.locator('[data-action="connect-store"]').click();
  const held = store.locator('[data-held="Shopify"]');
  await expect(held).toHaveAttribute('data-state', 'connected', { timeout: 15_000 });
  // The secret never reaches the page.
  expect(await page.content()).not.toContain(SECRET);
});
