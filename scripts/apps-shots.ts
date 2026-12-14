/**
 * Settings › Apps and an agent's apps and watches, pictured from the real
 * built app with the demo tool and local stand-ins for the services (an
 * authorization server and a mail tool server each, on 127.0.0.1): the
 * catalogue with one app connected, one whose sign-in lapsed and one that
 * failed; a search that finds nothing; a kind's "See all"; the moment of
 * connecting (waiting for the browser); an agent's details with its watch and
 * its log, and with its app switches; the approval of a send. Dark and light,
 * English and Spanish, 1280×800 and 720×600. Throwaway data in `.tmp/`;
 * nothing leaves this computer.
 *
 *   node scripts/apps-shots.ts --out <folder> [--no-build] [--theme dark|light] [--language en|es]
 *
 * Pictures are named `<name>-<theme>-<language>-<width>.png`.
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
import { buildApp, launchApp, ROOT, removeDir } from './lib/app.ts';
import { type StandIn, startStandIn } from './lib/standin-mail.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    out: { type: 'string' },
    theme: { type: 'string' },
    language: { type: 'string' },
    'no-build': { type: 'boolean', default: false },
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

const work = mkdtempSync(join(ROOT, '.tmp', 'apps-shots-'));
const dataDir = join(work, 'data');
const signIns = join(work, 'sign-ins.txt');

// One stand-in per service pictured: each plays that service's sign-in and tool server.
const standIns: Record<string, StandIn> = {
  fastmail: await startStandIn({
    name: 'Fastmail stand-in',
    seed: [
      { from: 'ada@example.com', subject: 'Lunch on Friday', body: 'Noon at the usual place?' },
      { from: 'news@example.com', subject: 'Weekly digest', body: 'Five things this week.' },
    ],
  }),
  linear: await startStandIn({ name: 'Linear stand-in' }),
  notion: await startStandIn({ name: 'Notion stand-in' }),
  todoist: await startStandIn({ name: 'Todoist stand-in' }),
};
const env = {
  COMPLOT_TEST_SIGNIN_FILE: signIns,
  COMPLOT_TEST_APP_ADDRESSES: JSON.stringify(
    Object.fromEntries(Object.entries(standIns).map(([id, server]) => [id, server.url])),
  ),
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

/** Plays the person at a stand-in's sign-in page and follows the redirect back to the app. */
async function signIn(service: string, seen: number, decision: 'allow' | 'deny' = 'allow') {
  await until(() => opened().length > seen, 15_000, `the ${service} sign-in page`);
  const back = await (standIns[service] as StandIn).approve(opened().at(-1) as string, decision);
  await fetch(back);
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
const settings = (page: Page) => page.locator('.settings');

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

async function idle(page: Page, timeout = 90_000): Promise<void> {
  await page.waitForSelector(`${room}[data-busy]`, { state: 'detached', timeout });
}

async function detailsOpen(page: Page): Promise<void> {
  const button = page.locator('[data-control="details"]');
  if ((await button.getAttribute('aria-pressed')) !== 'true') await button.click();
  await page.locator('.ag-details').waitFor();
}

async function section(page: Page, id: string): Promise<void> {
  await page
    .locator(`[data-section="${id}"]`)
    .evaluate((element) => element.scrollIntoView({ block: 'start' }));
}

// ------------------------------------------------------------------ setup

say('setting up: an agent, three services and a watch');
{
  const { app, page } = await launchApp({
    dataDir,
    env,
    settings: {
      'appearance.theme': 'dark',
      'general.language': 'en',
      'workspace.section': 'agents',
    },
  });
  try {
    await resize(app, 1280, 800);
    await page.locator('[data-action="new-agent"]').first().click();
    const form = page.locator('[data-form="create-agent"]');
    await form.getByLabel('Name', { exact: true }).fill('Scout');
    await form.getByLabel('Role', { exact: true }).fill('Keeps an eye on the inbox');
    await form.getByLabel('Instructions').fill('You are Scout. Be brief.');
    await form.locator('[data-action="create"]').click();
    await page.waitForSelector('.ag-head-name:text-is("Scout")');
    await page.waitForSelector(`${room}[data-busy]`, { timeout: 15_000 }).catch(() => undefined);
    await idle(page);

    await openApps(page);
    const connect = async (service: string, decision: 'allow' | 'deny' = 'allow') => {
      const seen = opened().length;
      await settings(page).locator(`.ag-cell[data-service="${service}"]`).click();
      await settings(page).locator('.ag-page [data-action="connect"]').click();
      await settings(page).locator('.ag-apps-back').click();
      await signIn(service, seen, decision);
    };
    const mine = (name: string) =>
      settings(page).locator(`[data-block="mine"] .ag-app[data-app="${name}"]`);
    // Test is on the app's page: its row opens it, Back returns to the list.
    const testFrom = async (row: ReturnType<typeof mine>) => {
      await row.click();
      await settings(page).locator('.ag-page [data-action="test"]').click();
      await page.waitForTimeout(400);
      await settings(page).locator('.ag-apps-back').click();
    };
    await connect('fastmail');
    await mine('Fastmail').locator('[data-state="connected"]').first().waitFor({ timeout: 15_000 });
    await testFrom(mine('Fastmail'));
    await page.waitForTimeout(800);
    await connect('linear');
    await mine('Linear').locator('[data-state="connected"]').first().waitFor({ timeout: 15_000 });
    (standIns.linear as StandIn).revoke();
    await testFrom(mine('Linear'));
    await page.waitForSelector('.ag-app[data-app="Linear"][data-state="lapsed"]', {
      timeout: 15_000,
    });
    await connect('notion', 'deny');
    await page.waitForSelector('.ag-app[data-app="Notion"][data-state="failed"]', {
      timeout: 15_000,
    });
    await closeDialogs(page);

    // A watch on the mail account: its first look learns what is there and wakes nobody.
    await detailsOpen(page);
    await section(page, 'watches');
    await page.locator('[data-action="new-watch"]').click();
    const watch = page.locator('[data-form="watch"]');
    await watch.locator('textarea').fill('Tell me if a client writes about an invoice');
    await watch.locator('[data-action="save-watch"]').click();
    await page.locator('[data-action="watch-log"]').first().click();
    await page.waitForSelector('.ag-watch-log li[data-outcome="first"]', { timeout: 20_000 });
    // Mail arrives: the next look wakes the agent with that one message.
    (standIns.fastmail as StandIn).drop({
      from: 'billing@client.example',
      subject: 'Invoice 2041 is overdue',
      body: 'Hello, invoice 2041 was due on Monday. Could you look into it?',
    });
    await page.waitForSelector('.ag-watch-log li[data-outcome="woke"]', { timeout: 100_000 });
    await page.waitForSelector(`${room}[data-busy]`, { timeout: 15_000 }).catch(() => undefined);
    await idle(page);
    // And the look after finds nothing new.
    await page.waitForSelector('.ag-watch-log li[data-outcome="nothingNew"]', {
      timeout: 100_000,
    });
  } finally {
    await app.close().catch(() => undefined);
  }
}

// ------------------------------------------------------------------ pictures

const index: string[] = [];
const SIZES = [
  [1280, 800],
  [720, 600],
] as const;

for (const theme of ['dark', 'light'] as const) {
  if (values.theme !== undefined && values.theme !== theme) continue;
  for (const language of ['en', 'es'] as const) {
    if (values.language !== undefined && values.language !== language) continue;
    for (const [width, height] of SIZES) {
      // Each size starts from a copy of the same setup, so one size's send does
      // not show up in the next size's conversation.
      const runDir = join(work, `data-${theme}-${language}-${width}`);
      cpSync(dataDir, runDir, { recursive: true });
      const { app, page } = await launchApp({
        dataDir: runDir,
        env,
        settings: {
          'appearance.theme': theme,
          'general.language': language,
          'workspace.section': 'agents',
        },
      });
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      try {
        await resize(app, width, height);
        const shot = async (name: string, what: string): Promise<void> => {
          await settle(page);
          const file = `${name}-${theme}-${language}-${width}.png`;
          await page.screenshot({ path: join(out, file) });
          index.push(`${file}  ${what}`);
          say(`  ${file}`);
        };

        await openApps(page);
        await shot(
          'apps-catalogue',
          'Settings › Apps: Your apps with Fastmail connected (4 tools), Linear lapsed (Reconnect), Notion failed (declined, Try again); then the groups with counts, a grid of marks and names',
        );

        // The rest of the list: the kinds below the fold, with every service's logo.
        await settings(page)
          .locator('section[data-kind="software"]')
          .evaluate((element) => element.scrollIntoView({ block: 'center' }));
        await shot(
          'apps-catalogue-more',
          "Further down: the later groups; each service's own logo for the theme, a neutral tile with its initial where none may be used",
        );
        await settings(page)
          .locator('section[data-kind]')
          .first()
          .evaluate((element) => {
            for (let node = element.parentElement; node !== null; node = node.parentElement) {
              node.scrollTop = 0;
            }
          });

        const search = settings(page).getByRole('searchbox');
        await search.fill('zzzz');
        await shot('apps-search-empty', 'A search that finds nothing: one line says so');
        await search.fill('');

        await settings(page).locator('section[data-kind="work"] [data-action="see-all"]').click();
        await shot('apps-see-all', 'Work and projects, See all: every service, a way back');
        await settings(page).locator('.ag-apps-back').click();

        const seen = opened().length;
        await settings(page).locator('.ag-cell[data-service="todoist"]').click();
        await settings(page).locator('.ag-page [data-action="connect"]').click();
        await page.waitForSelector('.ag-page [data-held="Todoist"][data-state="signingIn"]');
        await settings(page).locator('.ag-apps-back').click();
        await page.waitForSelector('.ag-app[data-app="Todoist"][data-state="signingIn"]');
        await until(() => opened().length > seen, 15_000, 'the Todoist sign-in page');
        // Clicking the catalogue row may have scrolled the list: the account's own row
        // (waiting, with Stop) is the one the picture is about.
        await settings(page)
          .locator('section[data-block="mine"]')
          .evaluate((element) => element.scrollIntoView({ block: 'start' }));
        await shot(
          'apps-connect',
          'Connecting Todoist: its row waits for the browser, its catalogue tile says so too',
        );
        await page.locator('.ag-app[data-app="Todoist"]').click();
        await page.locator('.ag-page [data-action="stop-sign-in"]').click();
        await page.waitForSelector('.ag-page [data-held="Todoist"][data-state="failed"]');
        await page.locator('.ag-page [data-action="remove-app"]').click();
        await page.locator('.ui-dialog-actions button').last().click();
        await page.waitForSelector('.ag-page [data-held="Todoist"]', { state: 'detached' });
        await settings(page).locator('.ag-apps-back').click();
        await closeDialogs(page);

        await detailsOpen(page);
        await section(page, 'watches');
        await shot(
          'agent-watch',
          "The agent's details: its watch on Fastmail (interval, ceiling, pause switch) and the log of its looks (first look, woke it, nothing new)",
        );
        await page
          .locator('.ag-apps-card')
          .evaluate((element) => element.scrollIntoView({ block: 'center' }));
        await shot(
          'agent-apps',
          "The agent's apps: a switch per connected app, one line of what it lets the agent do, Linear's lapsed sign-in said",
        );

        // The agent is told to send a mail: the app asks the person first.
        // Under about 900 px the panel takes the conversation's place: it is closed first.
        if (width < 900)
          await page.locator('.shell-panel-head .ui-btn[data-icon-only]').last().click();
        await page.locator(`${room} .composer-editor`).click();
        await page.keyboard.insertText(
          'call app-fastmail.send_mail {"to":"billing@client.example","subject":"Re: Invoice 2041","body":"Paid today."}',
        );
        await page.keyboard.press('Enter');
        await page.locator('.th-request').last().waitFor({ timeout: 30_000 });
        await shot(
          'agent-approval',
          'The approval of a send: "Let Fastmail run send_mail?" with what it would send, under the step "Fastmail: send mail"; one send in the conversation',
        );
        await page.locator('.th-request-actions button').last().click();
        await idle(page);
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
for (const server of Object.values(standIns)) await server.close();
if (!values.keep) await removeDir(work);
say(`pictures in ${out}`);
