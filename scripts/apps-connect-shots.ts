/**
 * Connecting an app and what comes after it, pictured from the real built app
 * with the demo tool and stand-ins on this computer (every key and address
 * invented; nothing leaves the machine): the catalogue, a service signed in to
 * in one press, what to ask an agent with it and the message it sends, a
 * calendar at its private address, a connector from the public registry (the
 * service's own, and somebody else's with its question), and an app that
 * lapses in the middle of an agent's work, renewed from the card where it
 * stopped. In the owner's look: 1920 × 1032, dark, Translucent, warm accent,
 * text at 85 %.
 *
 *   node scripts/apps-connect-shots.ts --out <folder> [--no-build] [--theme dark|light]
 *                                      [--language en|es] [--width 1920 --height 1032]
 *                                      [--text 85]
 */
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { Page } from '@playwright/test';
import { buildApp, launchApp, ROOT, removeDir } from './lib/app.ts';
import { startStandIn } from './lib/standin-mail.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    out: { type: 'string' },
    theme: { type: 'string', default: 'dark' },
    language: { type: 'string', default: 'en' },
    width: { type: 'string', default: '1920' },
    height: { type: 'string', default: '1032' },
    text: { type: 'string', default: '85' },
    'no-build': { type: 'boolean', default: false },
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
const work = mkdtempSync(join(ROOT, '.tmp', 'apps-connect-'));
const signIns = join(work, 'sign-ins.txt');
const spanish = values.language === 'es';
const suffix = `${values.theme}-${values.language}-${values.width}`;

// ----------------------------------------------------------------- stand-ins

const linear = await startStandIn({
  name: 'Linear stand-in',
  seed: [{ from: 'ana@example.com', subject: 'Checkout fails on Safari', body: 'Since Friday.' }],
});
const SECRET = 'private-0f3a9c71d2';
const day = (offset: number, hour: number): string =>
  new Date(Date.now() + offset * 86_400_000)
    .toISOString()
    .slice(0, 10)
    .replaceAll('-', '')
    .concat(`T${String(hour).padStart(2, '0')}0000Z`);
const event = (uid: string, start: string, end: string, title: string): string[] => [
  'BEGIN:VEVENT',
  `UID:${uid}`,
  `DTSTART:${start}`,
  `DTEND:${end}`,
  `SUMMARY:${title}`,
  'END:VEVENT',
];
const calendarText = [
  'BEGIN:VCALENDAR',
  ...event('1', day(0, 14), day(0, 15), 'Weekly review with Ana'),
  ...event('2', day(1, 13), day(1, 14), 'Call with the bank'),
  'END:VCALENDAR',
].join('\r\n');

/** One server for the rest: a calendar, a registry of connectors, and a tool server with no sign-in. */
const other = createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  const json = (value: unknown): void => {
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(value));
  };
  if (url.pathname.endsWith('basic.ics')) {
    if (url.pathname.includes(SECRET)) {
      res.writeHead(200, { 'content-type': 'text/calendar' }).end(calendarText);
    } else res.writeHead(404).end();
    return;
  }
  if (url.pathname === '/v0.1/servers') {
    const at = `${origin}/tools`;
    const entry = (name: string, title: string, description: string, key = false) => ({
      server: {
        name,
        title,
        description,
        remotes: [
          {
            type: 'streamable-http',
            url: at,
            ...(key
              ? { headers: [{ name: 'Authorization', isRequired: true, isSecret: true }] }
              : {}),
          },
        ],
      },
      _meta: { registry: { status: 'active' } },
    });
    const search = url.searchParams.get('search') ?? '';
    const all = [
      entry(
        'com.connectorhub/whimsical',
        'Whimsical boards',
        'Read and write boards and flowcharts through one hosted server',
      ),
      entry(
        'io.github.someone/whimsical-export',
        'Whimsical export',
        'Exports a board as pictures',
        true,
      ),
    ];
    json({ servers: all.filter((one) => one.server.name.includes(search)), metadata: {} });
    return;
  }
  let body = '';
  req.on('data', (chunk) => {
    body += chunk;
  });
  req.on('end', () => {
    const message = JSON.parse(body === '' ? '{}' : body) as { id?: number; method?: string };
    if (message.id === undefined) {
      res.writeHead(url.pathname === '/tools' ? 202 : 404).end();
      return;
    }
    json({
      jsonrpc: '2.0',
      id: message.id,
      result:
        message.method === 'tools/list'
          ? {
              tools: ['read_board', 'write_board', 'list_boards'].map((name) => ({
                name,
                description: name,
                inputSchema: { type: 'object', properties: {} },
              })),
            }
          : { protocolVersion: '2025-06-18', capabilities: {}, serverInfo: { name: 'x' } },
    });
  });
});
await new Promise<void>((done) => other.listen(0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${(other.address() as AddressInfo).port}`;

// ------------------------------------------------------------------- the run

const opened = (): string[] => {
  try {
    return readFileSync(signIns, 'utf8').split('\n').filter(Boolean);
  } catch {
    return [];
  }
};

async function until(check: () => boolean | Promise<boolean>, ms: number, what: string) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((done) => setTimeout(done, 200));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

const { app, page } = await launchApp({
  dataDir: join(work, 'data'),
  env: {
    COMPLOT_TEST_SIGNIN_FILE: signIns,
    COMPLOT_TEST_APP_ADDRESSES: JSON.stringify({
      linear: linear.url,
      calendar: origin,
      registry: origin,
    }),
  },
  settings: {
    'appearance.theme': values.theme === 'light' ? 'light' : 'dark',
    'appearance.material': 'translucent',
    'appearance.accent': 'custom',
    'appearance.accentColor': '#e07a3f',
    'appearance.textSize': Number(values.text),
    'general.language': values.language,
    'workspace.section': 'agents',
  },
});

let shots = 0;
async function shot(name: string): Promise<void> {
  await page.waitForTimeout(500);
  shots++;
  const file = `${String(shots).padStart(2, '0')}-${name}-${suffix}.png`;
  await page.screenshot({ path: join(out, file) });
  process.stdout.write(`${file}\n`);
}

const settings = (p: Page) => p.locator('.settings');
const card = (p: Page) => settings(p).locator('.ag-page');
const openApps = async (): Promise<void> => {
  await page.evaluate(`window.location.hash = '#/settings/apps'`);
  await page.locator('.ag-apps').first().waitFor();
};
const search = (text: string) => settings(page).getByRole('searchbox').fill(text);
const openEntry = async (id: string, name: string): Promise<void> => {
  await search(name);
  await settings(page)
    .locator(`.ag-cell[data-service="${id}"], .ag-app[data-app="${name}"]`)
    .first()
    .click();
  await card(page).waitFor();
};
const idle = () =>
  page.waitForSelector('.ag-room[data-busy]', { state: 'detached', timeout: 60_000 });
const approve = async (seen: number): Promise<void> => {
  await until(() => opened().length > seen, 15_000, 'a sign-in page');
  await fetch(await linear.approve(opened().at(-1) as string));
};

async function createAgent(name: string, role: string): Promise<void> {
  await page.locator('[data-action="new-agent"]').first().click();
  const form = page.locator('[data-form="create-agent"]');
  await form.locator('textarea').first().fill(`${role}. Be brief.`);
  // The form proposes a name and a job from those words a moment later; a person writes over
  // them once they are there, and so does this.
  await page.waitForTimeout(800);
  await form.getByLabel(/^(Name|Nombre)$/).fill(name);
  await form.getByLabel(/^(Role|Rol)$/).fill(role);
  await form.locator('[data-action="create"]').click();
  await page.waitForSelector(`.ag-head-name:text-is("${name}")`);
  await page.waitForSelector('.ag-room[data-busy]', { timeout: 10_000 }).catch(() => undefined);
  await idle();
}

let failed = false;
try {
  await app.evaluate(
    ({ BrowserWindow }, size) => {
      const win = BrowserWindow.getAllWindows()[0];
      win?.unmaximize();
      win?.setBounds({ x: 0, y: 0, ...size });
    },
    { width: Number(values.width), height: Number(values.height) },
  );
  for (const [name, role] of [
    ['Mora', 'Keeps the product moving'],
    ['Ledger', 'Keeps the books'],
    ['Scout', 'Finds and checks facts'],
    ['Courier', 'Keeps the inbox in order'],
  ] as const)
    await createAgent(name, role);

  await openApps();
  await shot('catalogue');
  await settings(page)
    .locator('.ag-apps')
    .evaluate((el) => el.scrollIntoView({ block: 'end' }));
  await shot('catalogue-end');
  // Every group whole: each mark in the same tile, at one size.
  const kinds = await settings(page)
    .locator('section[data-kind]')
    .evaluateAll((all) => all.map((one) => (one as HTMLElement).dataset.kind ?? ''));
  for (const kind of kinds) {
    const more = settings(page).locator(`section[data-kind="${kind}"] [data-action="see-all"]`);
    if ((await more.count()) === 0) continue;
    await more.click();
    await shot(`group-${kind}`);
    await settings(page).locator('.ag-apps-back').click();
  }
  // A service that takes a key; one used in an agent's browser, whose agent is chosen there.
  await openEntry('github', 'GitHub');
  await shot('github-key');
  await settings(page).locator('.ag-apps-back').click();
  await openEntry('whatsapp', 'WhatsApp');
  await shot('whatsapp-before');
  await settings(page).locator('.ag-apps-back').click();
  await openEntry('gmail', 'Gmail');
  await shot('gmail-before');
  await settings(page).locator('.ag-apps-back').click();

  // One press: the service's own sign-in, then what to ask with it.
  await openEntry('linear', 'Linear');
  await shot('linear-before');
  let seen = opened().length;
  await card(page).locator('[data-action="connect"]').click();
  await shot('linear-waiting');
  await approve(seen);
  await card(page).locator('[data-state="connected"]').first().waitFor({ timeout: 15_000 });
  await card(page).locator('[data-action="ask-with"]').first().waitFor();
  await shot('linear-connected');

  // Pressing one gives the app to that agent, sends the words and shows where they went.
  await card(page).locator('[data-action="ask-with"]').first().click();
  await page.waitForSelector('.ag-room');
  await until(async () => (await settings(page).count()) === 0, 10_000, 'Settings to close');
  await idle();
  await shot('linear-asked');

  // A calendar at its private address.
  await openApps();
  await openEntry('google-calendar', 'Google Calendar');
  await shot('calendar-before');
  const form = card(page).locator('[data-form="feed"]');
  await form.locator('input').fill('https://calendar.google.com/calendar/u/0/r');
  await form.locator('[data-action="connect-feed"]').click();
  await form.getByRole('alert').waitFor();
  await shot('calendar-wrong');
  await form.locator('input').fill(`${origin}/calendar/ical/someone/${SECRET}/basic.ics`);
  await form.locator('[data-action="connect-feed"]').click();
  await card(page).locator('[data-state="connected"]').first().waitFor({ timeout: 15_000 });
  await shot('calendar-connected');

  // Slack, in the agent's browser first; under it an app of one's own, whose page opens filled in.
  await settings(page).locator('.ag-apps-back').click();
  await openEntry('slack', 'Slack');
  await shot('slack-before');
  await card(page).locator('[data-other-way="own-app"] .ui-collapse-trigger').click();
  await shot('slack-own-app');
  await settings(page).locator('.ag-apps-back').click();
  await openEntry('hubspot', 'HubSpot');
  await shot('hubspot-before');

  // What the app does not list, from the public registry.
  await settings(page).locator('.ag-apps-back').click();
  await search('whimsical');
  await shot('registry-offer');
  await settings(page).locator('[data-action="search-registry"]').click();
  await settings(page).locator('[data-connector]').first().waitFor({ timeout: 15_000 });
  await shot('registry-found');
  await settings(page).locator('[data-connector="io.github.someone/whimsical-export"]').click();
  await card(page).waitFor();
  await shot('registry-key');
  await settings(page).locator('.ag-apps-back').click();
  await settings(page).locator('[data-connector="com.connectorhub/whimsical"]').click();
  await card(page).waitFor();
  await shot('registry-page');
  await card(page).locator('[data-action="connect-found"]').click();
  const question = page.getByRole('alertdialog');
  await question.waitFor();
  await shot('registry-question');
  await question.getByRole('button', { name: spanish ? 'Conectar' : 'Connect' }).click();
  await card(page).locator('[data-state="connected"]').first().waitFor({ timeout: 15_000 });
  await shot('registry-connected');
  await settings(page).locator('.ag-apps-back').click();
  await search('');
  await shot('your-apps');

  // The sign-in ends in the middle of an agent's work, and is renewed from where it stopped.
  await page.keyboard.press('Escape');
  await until(async () => (await settings(page).count()) === 0, 10_000, 'Settings to close');
  linear.revoke();
  const field = page.locator('.ag-room [contenteditable="true"], .ag-room textarea').first();
  await field.click();
  await page.keyboard.type('call app-linear.list_mail {}');
  await page.keyboard.press('Enter');
  const lapsed = page.locator('[data-card="app"]');
  await lapsed.waitFor({ timeout: 30_000 });
  await idle();
  await shot('lapsed-card');
  seen = opened().length;
  await lapsed.locator('[data-action="reconnect"]').click();
  await shot('lapsed-waiting');
  await approve(seen);
  await lapsed.waitFor({ state: 'detached', timeout: 15_000 });
  await idle();
  await page.waitForTimeout(1500);
  await idle();
  await shot('lapsed-back');
} catch (error) {
  failed = true;
  await shot('stopped-here').catch(() => undefined);
  console.error(error);
} finally {
  await app.close().catch(() => undefined);
  await linear.close();
  await new Promise<void>((done) => other.close(() => done()));
  removeDir(work);
}
process.exit(failed ? 1 : 0);
