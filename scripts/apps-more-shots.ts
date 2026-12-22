/**
 * Settings › Apps with many services connected, pictured from the real built
 * app with the demo tool and local stand-ins of the services' own servers
 * (127.0.0.1 only; every key, client ID and secret invented): Your apps, the
 * catalogue's groups, searches (by what a service does, for services that are
 * not offered, and with nothing found), each entry's page before and after
 * connecting (its own sign-in, a key, the person's own app, the agent's
 * browser, any server), the refusals in words, a confirm, and an agent's Apps
 * card with a mixed set of switches. Dark in English and light in Spanish,
 * 1280×800 and 720×600. Also the idle memory of the app with the agents only
 * and with the apps connected.
 *
 *   node scripts/apps-more-shots.ts --out <folder> [--no-build] [--theme dark|light]
 *                                   [--language en|es] [--no-memory] [--keep]
 *
 * Pictures are named `<name>-<theme>-<language>-<width>.png`; `index.txt` says
 * what each shows.
 */
import {
  appendFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Locator, Page } from '@playwright/test';
import { fillAgent, showPanelTab } from './lib/agent-moves.ts';
import { buildApp, launchApp, processMemory, ROOT, removeDir } from './lib/app.ts';
import { machineSample } from './lib/measure.ts';
import { startKeyStandIn } from './lib/standin-key.ts';
import { type StandIn, startStandIn } from './lib/standin-mail.ts';
import { startShopifyStandIn } from './lib/standin-shopify.ts';
import { startMailSite } from './lib/standin-site.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    out: { type: 'string' },
    theme: { type: 'string' },
    language: { type: 'string' },
    'no-build': { type: 'boolean', default: false },
    'no-memory': { type: 'boolean', default: false },
    keep: { type: 'boolean', default: false },
  },
});
if (values.out === undefined) {
  console.error('Missing --out <folder>');
  process.exit(2);
}
const out = resolve(values.out);
mkdirSync(out, { recursive: true });
if (!values['no-build']) buildApp();
mkdirSync(join(ROOT, '.tmp'), { recursive: true });
const say = (text: string) => process.stdout.write(`${text}\n`);

const work = mkdtempSync(join(ROOT, '.tmp', 'apps-more-shots-'));
const agentsOnly = join(work, 'agents-only');
const dataDir = join(work, 'data');
const signIns = join(work, 'sign-ins.txt');

const KEY = 'invented-picture-key-41d7';
const CLIENT = 'invented-client-7d21';
const SECRET = 'invented-secret-58f0';
const { APP_CATALOG, ownAppRedirect } = await import('../src/shared/app-catalog.ts');
const keyed = APP_CATALOG.filter((entry) => entry.key !== undefined);
const bearer = await startKeyStandIn({ key: KEY, tools: 12 });
const apikey = await startKeyStandIn({ key: KEY, prefix: 'Apikey ', tools: 12 });
const xapi = await startKeyStandIn({ key: KEY, header: 'x-api-key', prefix: '', tools: 12 });
const refusing = await startKeyStandIn({ key: KEY, mode: 'refuse' });
const notion: StandIn = await startStandIn({ name: 'Notion stand-in' });
// Services that let in only an app the person registered: HubSpot's and Dropbox's return
// here; Asana's was registered with another port, so it refuses the return address.
const ownApp = (name: string, port?: number) =>
  startStandIn({
    name,
    registration: false,
    authMethods: ['client_secret_basic', 'client_secret_post'],
    ownApps: [{ clientId: CLIENT, secret: SECRET, redirectUri: ownAppRedirect(port) }],
  });
const crm = await ownApp('HubSpot stand-in');
const files = await ownApp('Dropbox stand-in');
const tasks = await ownApp('Asana stand-in', 38_918);
// An invented store whose app was made in Shopify's Dev Dashboard.
const shop = await startShopifyStandIn([
  { domain: 'harbor-goods.myshopify.com', clientId: CLIENT, secret: SECRET },
]);
const site = await startMailSite([
  { from: 'ada@example.com', subject: 'Lunch on Friday', body: 'Noon at the usual place?' },
]);
const addressOf = (id: string, header: string, prefix: string): string =>
  id === 'x'
    ? refusing.url
    : header === 'x-api-key'
      ? xapi.url
      : prefix === 'Apikey '
        ? apikey.url
        : bearer.url;
const env = {
  COMPLOT_TEST_SIGNIN_FILE: signIns,
  COMPLOT_TEST_SITE_ADDRESSES: JSON.stringify(site.addresses()),
  COMPLOT_TEST_APP_ADDRESSES: JSON.stringify({
    notion: notion.url,
    hubspot: crm.url,
    dropbox: files.url,
    asana: tasks.url,
    shopify: shop.origin,
    ...Object.fromEntries(
      keyed.map((entry) => [
        entry.id,
        addressOf(entry.id, entry.key?.header ?? '', entry.key?.prefix ?? ''),
      ]),
    ),
  }),
};

function opened(): string[] {
  try {
    return readFileSync(signIns, 'utf8')
      .split('\n')
      .filter((line) => line !== '');
  } catch {
    return [];
  }
}

async function until(check: () => boolean | Promise<boolean>, ms: number, what: string) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((done) => setTimeout(done, 250));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

async function resize(app: ElectronApplication, width: number, height: number): Promise<void> {
  await app.evaluate(
    ({ BrowserWindow }, size) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (!win) return;
      win.unmaximize();
      win.setContentSize(size.width, size.height);
      win.center();
    },
    { width, height },
  );
}

async function settle(page: Page, ms = 450): Promise<void> {
  await page.waitForTimeout(ms);
  await page.evaluate(
    () =>
      new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(null)))),
  );
}

const room = '.ag-room';
const pill = '.ag-cs .ag-cs-pill';
const settings = (page: Page) => page.locator('.settings');
/** The page in place of the list: a listed service's, or an added server's. */
const card = (page: Page) => settings(page).locator('.ag-page');
const cell = (page: Page, id: string) => settings(page).locator(`.ag-cell[data-service="${id}"]`);
const row = (page: Page, name: string) =>
  settings(page).locator(`[data-block="mine"] .ag-app[data-app="${name}"]`);
const nameOf = (id: string): string => APP_CATALOG.find((entry) => entry.id === id)?.name ?? id;

async function openApps(page: Page): Promise<void> {
  await page.evaluate(`window.location.hash = '#/settings/apps'`);
  await page.locator('.ag-apps').first().waitFor();
}

async function closeDialogs(page: Page): Promise<void> {
  for (let i = 0; i < 4 && (await page.getByRole('dialog').count()) > 0; i++) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
  }
}

/** Back from a page to the list, the search cleared. */
async function closeCard(page: Page): Promise<void> {
  if ((await card(page).count()) > 0) {
    await settings(page).locator('.ag-apps-back').click();
    await card(page).waitFor({ state: 'detached' });
  }
  await search(page, '');
}

async function idle(page: Page, timeout = 90_000): Promise<void> {
  await page.waitForSelector(`${room}[data-busy]`, { state: 'detached', timeout });
}

async function search(page: Page, text: string): Promise<void> {
  await settings(page).getByRole('searchbox').fill(text);
}

/** Opens a service's page: found by its name, from its tile or, once connected, its row. */
async function openCard(page: Page, id: string): Promise<void> {
  await closeCard(page);
  await search(page, nameOf(id));
  const tile = cell(page, id);
  const mine = row(page, nameOf(id));
  await until(async () => (await tile.count()) + (await mine.count()) > 0, 5000, id);
  await ((await tile.count()) > 0 ? tile : mine).click();
  await card(page).waitFor();
}

/** Opens an added server's page from its row in Your apps. */
async function openAdded(page: Page, name: string): Promise<void> {
  await closeCard(page);
  await row(page, name).click();
  await card(page).waitFor();
}

/** Sets one agent's switch on a page to the state wanted. */
async function setSwitch(page: Page, agent: string, on: boolean): Promise<void> {
  const line = card(page).locator('[data-block="who"] .ui-collapse-trigger');
  if ((await line.getAttribute('aria-expanded')) !== 'true') await line.click();
  const toggle = card(page).getByRole('switch', { name: agent });
  if (((await toggle.getAttribute('aria-checked')) === 'true') !== on) await toggle.click();
  await until(
    async () => ((await toggle.getAttribute('aria-checked')) === 'true') === on,
    5000,
    `${agent}'s switch`,
  );
}

/** Chooses the agent on a page of an app, where there are several. */
async function pickAgent(on: Locator, name: string): Promise<void> {
  const one = on.locator('.ag-pick-one', { hasText: name });
  if ((await one.count()) > 0) await one.click();
}

const connected = (page: Page) => card(page).locator('[data-held][data-state="connected"]');

/** The sign-in the app asked the browser to open, approved by the stand-in. */
async function approve(server: StandIn, seen: number): Promise<void> {
  await until(() => opened().length > seen, 15_000, 'a sign-in page');
  await fetch(await server.approve(opened().at(-1) as string));
}

/** Fills the person's own app on a service's page and asks to connect. */
async function connectOwn(page: Page, clientId: string, secret: string | null): Promise<void> {
  const form = card(page).locator('[data-form="own-app"]');
  await form.locator('input').first().fill(clientId);
  if (secret !== null) await form.locator('input[type="password"]').fill(secret);
  await form.locator('[data-action="connect-own"]').click();
}

async function pageAt(app: ElectronApplication, path: string): Promise<void> {
  await until(
    () =>
      app.evaluate(
        ({ webContents }, where) =>
          webContents
            .getAllWebContents()
            .some(
              (entry) =>
                !entry.isLoading() && new URL(entry.getURL() || 'about:blank').pathname === where,
            ),
        path,
      ),
    20_000,
    `a page at ${path}`,
  );
}

const PERSON_SIGNS_IN = `(() => {
  document.querySelector('#email').value = 'ada@example.test';
  document.querySelector('#password').value = 'stand-in-only';
  document.querySelector('form').submit();
  return true;
})()`;

async function inPage(app: ElectronApplication, path: string, script: string): Promise<unknown> {
  return app.evaluate(
    async ({ webContents }, [where, code]) => {
      const contents = webContents
        .getAllWebContents()
        .filter((entry) => new URL(entry.getURL() || 'about:blank').pathname === where)
        .sort((a, b) => a.id - b.id)
        .at(-1);
      if (contents === undefined) throw new Error(`no page at ${where}`);
      return contents.executeJavaScript(code, true);
    },
    [path, script] as const,
  );
}

async function createAgent(page: Page, name: string, role: string): Promise<void> {
  await page.locator('[data-action="new-agent"]').first().click();
  const form = page.locator('[data-form="create-agent"]');
  await fillAgent(form, { name: name, role: role, say: `You are ${name}. Be brief.` });
  await form.locator('[data-action="create"]').click();
  await page.waitForSelector(`.ag-head-name:text-is("${name}")`);
  await page.waitForSelector(`${room}[data-busy]`, { timeout: 15_000 }).catch(() => undefined);
  await idle(page);
}

// ------------------------------------------------------------------ setup

const base = {
  'appearance.theme': 'dark',
  'general.language': 'en',
  'workspace.section': 'agents',
};
say('setting up: two agents');
{
  const { app, page } = await launchApp({ dataDir, env, settings: base });
  try {
    await resize(app, 1280, 800);
    await createAgent(page, 'Scout', 'Finds leads and keeps the pipeline');
    await createAgent(page, 'Ledger', 'Keeps the books');
  } finally {
    await app.close().catch(() => undefined);
  }
}
cpSync(dataDir, agentsOnly, { recursive: true });

/** Team servers by their address, each with a key, named by what they hold. */
const SERVERS = [
  'Price list',
  'Lead scoring',
  'Stock levels',
  'Support macros',
  'Shipping rates',
  'Contract library',
] as const;
/** Apps Scout is kept off, and the ones Ledger is given too: a mixed set of switches. */
const SCOUT_OFF = new Set(['Contract library', 'Shipping rates', 'Datadog']);
const LEDGER_ON = new Set(['Notion', 'Stripe', 'PayPal', 'Contract library', 'Shipping rates']);

/** Sets Scout's and Ledger's switches on the open page by the sets above. */
async function switchesFor(page: Page, name: string): Promise<void> {
  await setSwitch(page, 'Scout', !SCOUT_OFF.has(name));
  await setSwitch(page, 'Ledger', LEDGER_ON.has(name));
}

say(
  'setting up: Notion signed in, HubSpot through its own app, the services with a key, six servers, Gmail on Scout’s computer',
);
{
  const { app, page } = await launchApp({ dataDir, env, settings: base });
  try {
    await resize(app, 1280, 800);
    await page.locator('.ag-row', { hasText: 'Scout' }).first().click();
    await openApps(page);

    // Notion, with its own sign-in: the stand-in plays the person in the browser.
    let seen = opened().length;
    await openCard(page, 'notion');
    await card(page).locator('[data-action="connect"]').click();
    await approve(notion, seen);
    await connected(page).waitFor({ timeout: 15_000 });
    await switchesFor(page, 'Notion');

    // HubSpot, through the person's own app.
    seen = opened().length;
    await openCard(page, 'hubspot');
    await card(page).locator('[data-other-way="own-app"] .ui-collapse-trigger').click();
    await connectOwn(page, CLIENT, SECRET);
    await approve(crm, seen);
    await connected(page).waitFor({ timeout: 15_000 });
    await switchesFor(page, 'HubSpot');

    // Every listed service that takes a key, but X (pictured refusing one) and Resend
    // (pictured with its sign-in-or-key choice).
    for (const entry of keyed.filter((e) => e.id !== 'x' && e.id !== 'resend')) {
      await openCard(page, entry.id);
      if ((await card(page).locator('[data-action="use-key"]').count()) > 0) {
        await card(page).locator('[data-action="use-key"]').click();
      }
      await card(page).locator('input[type="password"]').fill(KEY);
      await card(page).locator('[data-action="connect-key"]').click();
      await connected(page).waitFor({ timeout: 15_000 });
      await switchesFor(page, entry.name);
    }

    // Six team servers by their address, each with a key.
    for (const name of SERVERS) {
      await closeCard(page);
      await settings(page).locator('[data-action="add-custom"]').click();
      const form = settings(page).locator('[data-form="any-server"]');
      await form.getByLabel('Name', { exact: true }).fill(name);
      await form.getByLabel('Address', { exact: true }).fill(bearer.url);
      await form.getByRole('radio', { name: 'A key' }).click();
      await form.getByLabel('Key', { exact: true }).fill(KEY);
      await form.locator('[data-action="add-server"]').click();
      await row(page, name).waitFor({ timeout: 15_000 });
      await openAdded(page, name);
      await switchesFor(page, name);
    }

    // Gmail, in the agent's browser: signed in by the person on Scout's computer.
    await openCard(page, 'gmail');
    await card(page).locator('[data-other-way="browser"] .ui-collapse-trigger').click();
    await pickAgent(card(page), 'Scout');
    await card(page).locator('[data-action="sign-in-site"]').click();
    await page.locator(`${pill}[data-held]`).waitFor({ timeout: 15_000 });
    await pageAt(app, '/signin');
    await inPage(app, '/signin', PERSON_SIGNS_IN);
    await until(
      async () => ((await page.locator(pill).textContent()) ?? '').includes('Signed in to'),
      15_000,
      'the signed-in inbox',
    );
    await page.locator(`${pill} [data-action="hand-back"]`).click();
    await page.locator(`${pill}[data-held]`).waitFor({ state: 'detached' });
    await page.locator('.ag-cs [data-action="back-to-chat"]').click();
    await openApps(page);
    await closeCard(page);
    await row(page, 'Gmail').waitFor({ timeout: 15_000 });
    await closeDialogs(page);
  } finally {
    await app.close().catch(() => undefined);
  }
}

// ------------------------------------------------------------------ memory

if (!values['no-memory']) {
  const idleMB = async (dir: string): Promise<{ total: number; host: number; window: number }> => {
    const copy = `${dir}-memory`;
    cpSync(dir, copy, { recursive: true });
    const { app, page } = await launchApp({ dataDir: copy, env, settings: base });
    try {
      await resize(app, 1280, 800);
      await page.waitForTimeout(15_000);
      const metrics = await processMemory(app);
      const sum = (pick: (m: (typeof metrics)[number]) => boolean) =>
        Math.round(metrics.filter(pick).reduce((n, m) => n + m.privateMB, 0));
      return {
        total: sum(() => true),
        host: sum((m) => m.type === 'Utility' && m.name === 'Complot Host'),
        window: sum((m) => m.type === 'Tab'),
      };
    } finally {
      await app.close().catch(() => undefined);
      await removeDir(copy);
    }
  };
  const load = machineSample();
  const before = await idleMB(agentsOnly);
  const after = await idleMB(dataDir);
  const machine = load();
  const line = `idle private memory (MB), agents only → with the apps connected: total ${before.total} → ${after.total} (Δ ${after.total - before.total}); host ${before.host} → ${after.host}; window ${before.window} → ${after.window}; machine busy ${machine} %`;
  say(line);
  writeFileSync(join(out, 'memory.txt'), `${line}\n`);
}

// ------------------------------------------------------------------ pictures

const index: string[] = [];
const SIZES = [
  [1280, 800],
  [720, 600],
] as const;
const QUERY = { en: 'invoices', es: 'facturas' } as const;
/** The theme and language pairs pictured: each theme and each language once. */
const PAIRS = [
  ['dark', 'en'],
  ['light', 'es'],
] as const;

for (const [theme, language] of PAIRS) {
  if (values.theme !== undefined && values.theme !== theme) continue;
  if (values.language !== undefined && values.language !== language) continue;
  for (const [width, height] of SIZES) {
    const runDir = join(work, `data-${theme}-${language}-${width}`);
    cpSync(dataDir, runDir, { recursive: true });
    const { app, page } = await launchApp({
      dataDir: runDir,
      env,
      settings: { ...base, 'appearance.theme': theme, 'general.language': language },
    });
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    try {
      await resize(app, width, height);
      await page.locator('.ag-row', { hasText: 'Scout' }).first().click();
      const shot = async (name: string, what: string): Promise<void> => {
        // No tile keeps a hover fill: the pointer rests on the title bar's empty middle.
        await page.mouse.move(Math.round(width / 2), 3);
        await settle(page);
        const file = `${name}-${theme}-${language}-${width}.png`;
        await page.screenshot({ path: join(out, file) });
        index.push(`${file}  ${what}`);
        say(`  ${file}`);
      };

      await openApps(page);
      await shot(
        'apps-your-apps',
        'Settings › Apps, top: Your apps, one quiet row each (mark, name, one line: Connected · its tools · its agents), no buttons; a row opens its page',
      );
      await settings(page)
        .locator('section[data-kind]')
        .first()
        .evaluate((element) => element.scrollIntoView({ block: 'start' }));
      await shot(
        'apps-groups',
        'The catalogue’s groups: each entry its mark inside one tile or two letters no other service shares, a count per group and See all; the list fades under the sticky head',
      );

      // Each group whole, so every mark and every tile's letters are seen in this theme.
      for (const kind of ['marketing', 'data', 'money', 'messages', 'work', 'software', 'hubs']) {
        const section = settings(page).locator(`section[data-kind="${kind}"]`);
        const all = section.locator('[data-action="see-all"]');
        if ((await all.count()) > 0) {
          await all.click();
          await settings(page).locator('.ag-apps-back').first().waitFor();
        } else {
          await section.evaluate((element) => element.scrollIntoView({ block: 'start' }));
        }
        await shot(
          `apps-group-${kind}`,
          `The ${kind} group whole: every entry with its mark or its letters`,
        );
        if (
          (await all.count()) === 0 &&
          (await settings(page).locator('.ag-apps-back').count()) > 0
        ) {
          await settings(page).locator('.ag-apps-back').first().click();
          await settings(page).locator('section[data-kind]').first().waitFor();
        }
      }

      await search(page, QUERY[language]);
      await shot(
        'apps-search',
        `A search for “${QUERY[language]}”: Your apps narrowed too (Stripe, PayPal, Xero…), and the catalogue by what a service does`,
      );
      await search(page, 'shopify');
      await shot(
        'apps-search-shopify',
        'A search for Shopify: its entry, through the store’s own app',
      );
      for (const [query, what] of [
        ['salesforce', 'Salesforce'],
        ['mailchimp', 'Mailchimp'],
        ['instagram', 'Instagram'],
      ] as const) {
        await search(page, query);
        await shot(
          `apps-search-${query}`,
          `A search for ${what}, which is not offered: one line says why and what works instead`,
        );
      }
      await search(page, 'zzzz');
      await shot(
        'apps-search-none',
        'A search that finds nothing: one line says so; Any server stays at the end',
      );
      await search(page, '');

      await openCard(page, 'todoist');
      await shot(
        'entry-signin-before',
        'Todoist’s page, before: its mark and name, how it connects, what the agent can do, Connect',
      );
      await openCard(page, 'notion');
      await shot(
        'entry-signin-after',
        'Notion’s page after signing in: Connected · its tools, Test, the agents it reaches (Scout on, Ledger on), quiet Remove',
      );
      await openCard(page, 'resend');
      await shot(
        'entry-signin-or-key',
        'Resend, not connected: its own sign-in (Connect) or a key instead',
      );
      await card(page).locator('[data-action="use-key"]').click();
      await shot(
        'entry-signin-or-key-key',
        'Resend after “Use a key instead”: the labelled key field and the way back to its sign-in',
      );

      await openCard(page, 'x');
      await shot(
        'entry-key-before',
        'X, a key only, before: the labelled key field (no placeholder), the narrowest key to make, a link to its own page',
      );
      await card(page).locator('input[type="password"]').fill('invented-typed-key-0000');
      await shot('entry-key-field', 'The key field with a key pasted: masked, never shown again');
      await card(page).locator('[data-action="connect-key"]').click();
      await card(page).getByRole('alert').first().waitFor({ timeout: 15_000 });
      await shot(
        'entry-key-failure',
        'The stand-in refused the key: said in words in the text’s ink, with what to do; nothing kept',
      );
      await openCard(page, 'github');
      await shot(
        'entry-key-after',
        'GitHub after its key: Connected · 12 tools, Test, New key, the agents (Scout on, Ledger off), quiet Remove',
      );
      await card(page).locator('[data-action="remove-app"]').click();
      await page.getByRole('alertdialog').waitFor();
      await shot('entry-remove-confirm', 'Remove asks first: the only place a danger fill appears');
      await page.keyboard.press('Escape');
      await page.getByRole('alertdialog').waitFor({ state: 'detached' });

      await openCard(page, 'meta-ads');
      await shot(
        'entry-own-before',
        'Meta Ads, through the person’s own app: three steps in Meta’s words, the return address with Copy, the developer page, the App ID field',
      );
      await openCard(page, 'slack');
      await shot(
        'entry-own-and-browser',
        'Slack offers both ways: its own server through the person’s app first, then an agent’s browser',
      );
      await openCard(page, 'dropbox');
      await connectOwn(page, 'invented-unknown-client', SECRET);
      await card(page).getByRole('alert').first().waitFor({ timeout: 15_000 });
      await shot(
        'entry-own-unknown-client',
        'Dropbox does not know the client ID: said before any browser opens, with Paste it again',
      );
      await card(page).locator('[data-action="paste-again"]').click();
      const before = opened().length;
      await connectOwn(page, CLIENT, 'invented-wrong-secret');
      await approve(files, before);
      await card(page).locator('[data-held][data-state="failed"]').waitFor({ timeout: 15_000 });
      await shot(
        'entry-own-wrong-secret',
        'Dropbox refused the secret at the end of the sign-in: said in words, with Paste the secret again',
      );
      await openCard(page, 'asana');
      await connectOwn(page, CLIENT, SECRET);
      await card(page).getByRole('alert').first().waitFor({ timeout: 15_000 });
      await shot(
        'entry-own-wrong-address',
        'Asana’s app does not list this return address: said with the address to add and Try again',
      );
      await openCard(page, 'hubspot');
      await shot(
        'entry-own-after',
        'HubSpot connected through the person’s own app: its tools, Test, Reconnect, the agents, quiet Remove',
      );

      await openCard(page, 'shopify');
      await shot(
        'entry-store-before',
        'Shopify, through the store’s own app: four steps in Shopify’s words, its scopes with Copy, the Dev Dashboard, then the store’s address, the client ID and the secret',
      );
      const store = card(page).locator('[data-form="store"]');
      await store.locator('[data-field="address"]').fill('no-such-store');
      await store.locator('[data-field="clientId"]').fill(CLIENT);
      await store.locator('[data-field="secret"]').fill(SECRET);
      await store.locator('[data-action="connect-store"]').click();
      await store.locator('[data-action="store-address"]').waitFor({ timeout: 15_000 });
      await shot(
        'entry-store-no-store',
        'A store that does not exist: said in words, with Change the address',
      );
      await store.locator('[data-action="store-address"]').click();
      await store.locator('[data-field="address"]').fill('harbor-goods');
      await store.locator('[data-action="connect-store"]').click();
      await connected(page).waitFor({ timeout: 15_000 });
      await shot(
        'entry-store-after',
        'Shopify connected through the store’s own app: the store’s address, its tools, Test, Paste again, the agents',
      );

      await openCard(page, 'google-ads');
      await shot(
        'entry-browser-before',
        'Google Ads, the browser way, before: one true sentence, then a sign-in button per agent, each with its verb',
      );
      await openCard(page, 'gmail');
      await shot(
        'entry-browser-after',
        'Gmail: its own server through the person’s app first, then the browser way: signed in on Scout’s computer with Sign out; Ledger’s offered',
      );
      await closeCard(page);

      await settings(page).locator('[data-action="add-custom"]').click();
      const form = settings(page).locator('[data-form="any-server"]');
      await form.locator('input').nth(0).fill('Order history');
      await form.locator('input').nth(1).fill('https://tools.example.com/mcp');
      await form.getByRole('radio').nth(1).click();
      await form.locator('input[type="password"]').fill('invented-typed-key-0000');
      await shot(
        'any-server',
        'Any server: every field labelled (name, address, how it signs in, the key masked), one ink for help',
      );
      await settings(page).locator('.ag-apps-back').click();
      await openAdded(page, 'Price list');
      await shot(
        'any-server-after',
        'A team server’s page: what it is, Connected · 12 tools, Test, New key, the agents (Scout on, Ledger off), quiet Remove',
      );
      await closeCard(page);
      await closeDialogs(page);

      await showPanelTab(page, 'details');
      await page.locator('.ag-details').waitFor();
      await page
        .locator('.ag-apps-card')
        .evaluate((element) => element.scrollIntoView({ block: 'start' }));
      await shot(
        'agent-apps-many',
        'Scout’s Apps: a mixed set of switches (three off), one-sentence note, a filter for the long list, each server named by what it holds',
      );
      await page.locator('.ag-apps-card .ag-apps-filter input').fill('price');
      await shot('agent-apps-filter', 'Scout’s Apps filtered by a word');
      if (errors.length > 0) say(`  page errors: ${errors.join(' | ')}`);
    } finally {
      await app.close().catch(() => undefined);
      if (!values.keep) await removeDir(runDir);
    }
  }
}

const whole = values.theme === undefined && values.language === undefined;
(whole ? writeFileSync : appendFileSync)(join(out, 'index.txt'), `${index.join('\n')}\n`);
for (const server of [bearer, apikey, xapi, refusing]) await server.close();
for (const server of [notion, crm, files, tasks]) await server.close();
await shop.close();
await site.close();
if (!values.keep) await removeDir(work);
say(`pictures in ${out}`);
