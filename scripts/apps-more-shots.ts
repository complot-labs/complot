/**
 * Settings › Apps with many services connected, pictured from the real built
 * app with the demo tool and local stand-ins of the services' own servers
 * (127.0.0.1 only; every key invented): the catalogue's groups, a search with
 * results and with none, an entry of each kind before and after connecting
 * (its own sign-in, a key, the agent's browser, any server), the key field, a
 * key refused, and an agent's Apps card with twenty-one apps switched on. Dark
 * and light, English and Spanish, 1280×800 and 720×600. Also the idle memory
 * of the app with the agents only and with the apps connected.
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
import type { ElectronApplication, Page } from '@playwright/test';
import { buildApp, launchApp, processMemory, ROOT, removeDir } from './lib/app.ts';
import { machineSample } from './lib/measure.ts';
import { startKeyStandIn } from './lib/standin-key.ts';
import { type StandIn, startStandIn } from './lib/standin-mail.ts';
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
const { APP_CATALOG } = await import('../src/shared/app-catalog.ts');
const keyed = APP_CATALOG.filter((entry) => entry.key !== undefined);
const bearer = await startKeyStandIn({ key: KEY, tools: 12 });
const apikey = await startKeyStandIn({ key: KEY, prefix: 'Apikey ', tools: 12 });
const xapi = await startKeyStandIn({ key: KEY, header: 'x-api-key', prefix: '', tools: 12 });
const refusing = await startKeyStandIn({ key: KEY, mode: 'refuse' });
const notion: StandIn = await startStandIn({ name: 'Notion stand-in' });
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
const card = (page: Page) => page.locator('.ui-popover.ag-entry');
const cell = (page: Page, id: string) => settings(page).locator(`.ag-cell[data-service="${id}"]`);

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

async function closeCard(page: Page): Promise<void> {
  if ((await card(page).count()) === 0) return;
  await page.keyboard.press('Escape');
  await card(page).waitFor({ state: 'detached' });
}

async function idle(page: Page, timeout = 90_000): Promise<void> {
  await page.waitForSelector(`${room}[data-busy]`, { state: 'detached', timeout });
}

async function search(page: Page, text: string): Promise<void> {
  await settings(page).getByRole('searchbox').fill(text);
}

/** Opens an entry's card: from its group when it shows there, or found by search. */
async function openCard(page: Page, id: string): Promise<void> {
  await closeCard(page);
  if ((await cell(page, id).count()) === 0) {
    const name = APP_CATALOG.find((entry) => entry.id === id)?.name ?? id;
    await search(page, name);
  }
  await cell(page, id).click();
  await card(page).waitFor();
}

async function switchOn(scope: ReturnType<typeof card>, agent = 'Scout'): Promise<void> {
  const first = scope.getByRole('switch', { name: agent });
  if ((await first.getAttribute('aria-checked')) !== 'true') await first.click();
  await until(async () => (await first.getAttribute('aria-checked')) === 'true', 5000, 'switch');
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
  await form.getByLabel('Name', { exact: true }).fill(name);
  await form.getByLabel('Role', { exact: true }).fill(role);
  await form.getByLabel('Instructions').fill(`You are ${name}. Be brief.`);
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

say(
  'setting up: Notion signed in, 14 services and 6 servers with a key, Gmail on Scout’s computer',
);
{
  const { app, page } = await launchApp({ dataDir, env, settings: base });
  try {
    await resize(app, 1280, 800);
    await page.locator('.ag-row', { hasText: 'Scout' }).first().click();
    await openApps(page);

    // Notion, with its own sign-in: the stand-in plays the person in the browser.
    const seen = opened().length;
    await openCard(page, 'notion');
    await card(page).locator('[data-action="connect"]').click();
    await until(() => opened().length > seen, 15_000, 'the Notion sign-in page');
    await fetch(await notion.approve(opened().at(-1) as string));
    await card(page).locator('.ag-app-state[data-state="connected"]').waitFor({ timeout: 15_000 });
    await switchOn(card(page));
    await closeCard(page);

    // Every listed service that takes a key, but X (pictured before connecting): the card's field.
    for (const entry of keyed.filter((e) => e.id !== 'x')) {
      await openCard(page, entry.id);
      if ((await card(page).locator('[data-action="use-key"]').count()) > 0) {
        await card(page).locator('[data-action="use-key"]').click();
      }
      await card(page).locator('input[type="password"]').fill(KEY);
      await card(page).locator('[data-action="connect-key"]').click();
      await card(page)
        .locator('.ag-app-state[data-state="connected"]')
        .waitFor({ timeout: 15_000 });
      await switchOn(card(page));
      await closeCard(page);
      await search(page, '');
    }

    // Six team servers by their address, each with a key.
    for (let i = 1; i <= 6; i++) {
      await settings(page).locator('[data-action="add-custom"]').click();
      const form = settings(page).locator('[data-form="any-server"]');
      const inputs = form.locator('input');
      await inputs.nth(0).fill(`Team tools ${i}`);
      await inputs.nth(1).fill(bearer.url);
      await form.getByRole('radio').nth(3).click();
      await form.locator('input[type="password"]').fill(KEY);
      await form.locator('[data-action="add-server"]').click();
      const row = settings(page).locator(`.ag-app[data-app="Team tools ${i}"]`);
      await row.waitFor({ timeout: 15_000 });
      await row.locator('[data-action="used-by"]').click();
      await switchOn(page.locator('.ui-popover').last());
      await page.keyboard.press('Escape');
    }

    // Gmail, in the agent's browser: signed in by the person on Scout's computer.
    await openCard(page, 'gmail');
    await card(page).locator('[data-action="sign-in-site"]', { hasText: 'Scout' }).click();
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
    await settings(page)
      .locator('.ag-app[data-app="Gmail"][data-state="connected"]')
      .waitFor({ timeout: 15_000 });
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
  const line = `idle private memory (MB), agents only → with 21 apps: total ${before.total} → ${after.total} (Δ ${after.total - before.total}); host ${before.host} → ${after.host}; window ${before.window} → ${after.window}; machine busy ${machine} %`;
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

for (const theme of ['dark', 'light'] as const) {
  if (values.theme !== undefined && values.theme !== theme) continue;
  for (const language of ['en', 'es'] as const) {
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
          await settle(page);
          const file = `${name}-${theme}-${language}-${width}.png`;
          await page.screenshot({ path: join(out, file) });
          index.push(`${file}  ${what}`);
          say(`  ${file}`);
        };

        await openApps(page);
        await shot(
          'apps-your-apps',
          'Settings › Apps, top: Your apps first, 23 rows (Notion signed in, 14 services and 6 team servers with a key, Gmail on Scout’s computer), each with its state, how many agents it reaches, and its actions',
        );
        await settings(page)
          .locator('section[data-kind]')
          .first()
          .evaluate((element) => element.scrollIntoView({ block: 'start' }));
        await shot(
          'apps-groups',
          'The catalogue’s groups: one mark and one name per entry, a state under the connected ones, a count per group and See all',
        );

        // Each group whole, so every mark is seen in this theme.
        for (const [kind, what] of [
          ['software', 'Development'],
          ['work', 'Work'],
          ['marketing', 'Marketing and sales'],
          ['messages', 'Mail and messages'],
        ] as const) {
          await settings(page)
            .locator(`section[data-kind="${kind}"] [data-action="see-all"]`)
            .click();
          await settings(page).locator('.ag-apps-back').first().waitFor();
          await shot(
            `apps-group-${kind}`,
            `See all on ${what}: the whole group, each entry with its mark or its initial`,
          );
          await settings(page).locator('.ag-apps-back').first().click();
          await settings(page).locator('section[data-kind]').first().waitFor();
        }

        await search(page, QUERY[language]);
        await shot(
          'apps-search',
          `A search for “${QUERY[language]}”: Your apps and the catalogue narrowed to what does that`,
        );
        await search(page, 'zzzz');
        await shot(
          'apps-search-none',
          'A search that finds nothing: one line says so; Any server stays at the end',
        );
        await search(page, '');

        await openCard(page, 'todoist');
        await shot(
          'entry-signin-before',
          'Todoist, its own sign-in, before: what it does, how it connects, Connect',
        );
        await openCard(page, 'notion');
        await shot(
          'entry-signin-after',
          'Notion after signing in: connected with its tools counted, and the agents it reaches, one switch each',
        );
        await openCard(page, 'semrush');
        await shot(
          'entry-signin-or-key',
          'Semrush: its own sign-in or a key, Connect and Use a key instead',
        );
        await closeCard(page);
        await search(page, '');

        await openCard(page, 'x');
        await shot(
          'entry-key-before',
          'X, a key only, before: the key field, the narrowest key to make, a link to the service’s own page, kept in the store Windows protects',
        );
        await card(page).locator('input[type="password"]').fill('invented-typed-key-0000');
        await shot('entry-key-field', 'The key field with a key pasted: masked, never shown again');
        await card(page).locator('[data-action="connect-key"]').click();
        await card(page).getByRole('alert').waitFor({ timeout: 15_000 });
        await shot(
          'entry-key-failure',
          'The stand-in refused the key: said in words with what to do; nothing kept',
        );
        await closeCard(page);
        await search(page, '');
        await openCard(page, 'github');
        await shot(
          'entry-key-after',
          'GitHub after its key: connected with 12 tools, Scout switched on, Ledger off',
        );
        await closeCard(page);
        await search(page, '');

        await openCard(page, 'hubspot');
        await shot(
          'entry-browser-before',
          'HubSpot, the browser way, before: said plainly, then on whose computer to sign in',
        );
        await closeCard(page);
        await search(page, '');
        await openCard(page, 'gmail');
        await shot(
          'entry-browser-after',
          'Gmail after the person signed in on Scout’s computer: signed in on 1 computer; Ledger’s computer still offered',
        );
        await closeCard(page);
        await search(page, '');

        await settings(page).locator('[data-action="add-custom"]').click();
        const form = settings(page).locator('[data-form="any-server"]');
        await form.locator('input').nth(0).fill('Team tools 7');
        await form.locator('input').nth(1).fill('https://tools.example.com/mcp');
        await form.getByRole('radio').nth(3).click();
        await form.locator('input[type="password"]').fill('invented-typed-key-0000');
        await shot(
          'any-server',
          'Any server: name, address, how it signs in (its own, a key, none), the key masked',
        );
        await settings(page).locator('.ag-apps-back').click();
        await settings(page)
          .locator('.ag-app[data-app="Team tools 1"]')
          .evaluate((element) => element.scrollIntoView({ block: 'center' }));
        await shot(
          'any-server-after',
          'Team servers connected by their address with a key, in Your apps: state, 1 agent, Test, New key, Remove',
        );
        await closeDialogs(page);

        const details = page.locator('[data-control="details"]');
        if ((await details.getAttribute('aria-pressed')) !== 'true') await details.click();
        await page.locator('.ag-details').waitFor();
        await page
          .locator('.ag-apps-card')
          .evaluate((element) => element.scrollIntoView({ block: 'start' }));
        await shot(
          'agent-apps-many',
          'Scout’s Apps: only the apps switched on here reach it (said once), a filter for the long list, 21 switches, one menu to sign in to a site',
        );
        await page.locator('.ag-apps-card .ag-apps-filter input').fill('team');
        await shot('agent-apps-filter', 'Scout’s Apps filtered to the team servers');
        if (errors.length > 0) say(`  page errors: ${errors.join(' | ')}`);
      } finally {
        await app.close().catch(() => undefined);
        if (!values.keep) await removeDir(runDir);
      }
    }
  }
}

const whole = values.theme === undefined && values.language === undefined;
(whole ? writeFileSync : appendFileSync)(join(out, 'index.txt'), `${index.join('\n')}\n`);
for (const server of [bearer, apikey, xapi, refusing]) await server.close();
await notion.close();
await site.close();
if (!values.keep) await removeDir(work);
say(`pictures in ${out}`);
