/**
 * Gmail signed in to on an agent's computer, pictured from the real built app
 * with the demo tool and local stand-ins (a mail website with a sign-in page,
 * an inbox and an unread feed; a mail service with its own tool server), all
 * on 127.0.0.1: Gmail's row in the catalogue with what Google's documents
 * say; Your apps with Gmail signed in on an agent's computer, and signed out;
 * the agent's apps; a watch over the signed-in site and its log; an app's
 * action asking in words; a sign-in wall's request card; the agent's computer
 * while the person signs in. Dark and light, English and Spanish, 1280×800
 * and 720×600. Throwaway data in `.tmp/`; nothing leaves this computer, and no
 * real account is signed in to.
 *
 *   node scripts/signin-shots.ts --out <folder> [--no-build] [--theme dark|light] [--language en|es]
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
import { startMailSite } from './lib/standin-site.ts';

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

const work = mkdtempSync(join(ROOT, '.tmp', 'signin-shots-'));
const dataDir = join(work, 'data');
const signIns = join(work, 'sign-ins.txt');

const site = await startMailSite([
  { from: 'ada@example.com', subject: 'Lunch on Friday', body: 'Noon at the usual place?' },
  { from: 'news@example.com', subject: 'Weekly digest', body: 'Five things this week.' },
]);
// Services signed in with their own accounts, one per state an app can be in.
const standIns: Record<string, StandIn> = {
  fastmail: await startStandIn({ name: 'Fastmail stand-in' }),
  linear: await startStandIn({ name: 'Linear stand-in' }),
  notion: await startStandIn({ name: 'Notion stand-in' }),
  todoist: await startStandIn({ name: 'Todoist stand-in' }),
};
const env = {
  COMPLOT_TEST_SITE_ADDRESSES: JSON.stringify(site.addresses()),
  COMPLOT_TEST_SIGNIN_FILE: signIns,
  COMPLOT_TEST_APP_ADDRESSES: JSON.stringify(
    Object.fromEntries(Object.entries(standIns).map(([id, server]) => [id, server.url])),
  ),
};

const WORDS = {
  en: {
    research: 'Research',
    scout: 'Scout',
    computer: (name: string) => `${name}’s computer`,
    watch: 'Tell me if someone writes about lunch',
    ask: 'The inbox wants a sign-in before I can read it',
  },
  es: {
    research: 'Research',
    scout: 'Scout',
    computer: (name: string) => `La computadora de ${name}`,
    watch: 'Avisar si alguien escribe sobre el almuerzo',
    ask: 'La bandeja de entrada pide iniciar sesión antes de leerla',
  },
} as const;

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
const stage = '.ag-cs';
const pill = `${stage} .ag-cs-pill`;
const settings = (page: Page) => page.locator('.settings');
const call = (tool: string, args: object): string =>
  `call complot-browser.${tool} ${JSON.stringify(args)}`;

/** Waits until a page at this path has loaded in some browser of the app. */
async function pageAt(app: ElectronApplication, path: string): Promise<void> {
  const end = Date.now() + 20_000;
  while (Date.now() < end) {
    const ready = await app.evaluate(
      ({ webContents }, where) =>
        webContents
          .getAllWebContents()
          .some(
            (entry) =>
              !entry.isLoading() && new URL(entry.getURL() || 'about:blank').pathname === where,
          ),
      path,
    );
    if (ready) return;
    await new Promise((done) => setTimeout(done, 200));
  }
  throw new Error(`no page at ${path}`);
}

/** The person signs in on the stand-in's page: an address and a password of their own. */
const PERSON_SIGNS_IN = `(() => {
  document.querySelector('#email').value = 'ada@example.test';
  document.querySelector('#password').value = 'stand-in-only';
  document.querySelector('form').submit();
  return true;
})()`;

/** Runs a script in the newest page at this path, from main (the person's own hands). */
async function inPage(app: ElectronApplication, path: string, script: string): Promise<unknown> {
  return app.evaluate(
    async ({ webContents }, [where, code]) => {
      const contents = webContents
        .getAllWebContents()
        .filter((entry) => new URL(entry.getURL() || 'about:blank').pathname === where)
        .at(-1);
      if (contents === undefined) throw new Error(`no page at ${where}`);
      return contents.executeJavaScript(code, true);
    },
    [path, script] as const,
  );
}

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

async function send(page: Page, text: string): Promise<void> {
  await page.locator(`${room} .composer-editor`).click();
  await page.keyboard.insertText(text);
  await page.keyboard.press('Enter');
}

async function choose(page: Page, name: string): Promise<void> {
  await page.locator('.ag-row', { hasText: name }).first().click();
  await page.waitForSelector(`.ag-head-name:text-is("${name}")`);
}

async function detailsOpen(page: Page): Promise<void> {
  const button = page.locator('[data-control="details"]');
  if ((await button.getAttribute('aria-pressed')) !== 'true') await button.click();
  await page.locator('.ag-details').waitFor();
}

async function detailsClosed(page: Page): Promise<void> {
  const button = page.locator('[data-control="details"]');
  if ((await button.count()) > 0 && (await button.getAttribute('aria-pressed')) === 'true') {
    await button.click();
  }
}

async function section(page: Page, id: string): Promise<void> {
  await page
    .locator(`[data-section="${id}"]`)
    .evaluate((element) => element.scrollIntoView({ block: 'start' }));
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

say('setting up: two agents, Gmail on one computer, a watch over it, four services');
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
    await createAgent(page, 'Research', 'Keeps an eye on the inbox');
    await createAgent(page, 'Scout', 'Looks things up');
    await choose(page, 'Research');

    // Gmail on Research's computer: the person signs in on the page put in their hands.
    await openApps(page);
    await settings(page)
      .locator('.ag-catalog-row[data-service="gmail"] [data-action="sign-in-site"]')
      .click();
    await page.getByRole('menuitem', { name: 'Research’s computer' }).click();
    await page.locator(`${pill}[data-held]`).waitFor({ timeout: 15_000 });
    await pageAt(app, '/signin');
    await inPage(app, '/signin', PERSON_SIGNS_IN);
    await page.locator(pill, { hasText: 'Signed in to Gmail' }).waitFor({ timeout: 15_000 });
    await page.locator(`${pill} [data-action="hand-back"]`).click();
    await page.locator(`${pill}[data-held]`).waitFor({ state: 'detached' });
    await page.locator(`${stage} [data-action="back-to-chat"]`).click();

    // A watch over it: the first look learns what is there; new mail wakes Research once.
    await detailsOpen(page);
    await section(page, 'watches');
    await page.locator('[data-action="new-watch"]').click();
    const watch = page.locator('[data-form="watch"]');
    await watch.locator('textarea').fill(WORDS.en.watch);
    await watch.locator('[data-action="save-watch"]').click();
    await page.waitForSelector('.ag-watch-log li[data-outcome="first"]', { timeout: 20_000 });
    site.drop({ from: 'bo@example.com', subject: 'Lunch moved to 1 pm', body: 'Same place.' });
    await page.waitForSelector('.ag-watch-log li[data-outcome="woke"]', { timeout: 100_000 });
    await page.waitForSelector(`${room}[data-busy]`, { timeout: 15_000 }).catch(() => undefined);
    await idle(page);
    await page.waitForSelector('.ag-watch-log li[data-outcome="nothingNew"]', {
      timeout: 100_000,
    });
    // Paused here, so every picture's run starts from this one state of its log.
    await page.locator('.ag-watch-controls [role="switch"]').click();
    await page.waitForSelector('.ag-watch:not([data-active])');
    await detailsClosed(page);

    // Services signed in with their own accounts in the person's browser: Fastmail connected,
    // Linear lapsed, Notion declined. (Todoist is left waiting in each picture's own run.)
    await openApps(page);
    const connect = async (service: string, decision: 'allow' | 'deny' = 'allow') => {
      const seen = opened().length;
      await settings(page).locator(`.ag-catalog-row[data-service="${service}"] button`).click();
      await until(() => opened().length > seen, 15_000, `the ${service} sign-in page`);
      await fetch(
        await (standIns[service] as StandIn).approve(opened().at(-1) as string, decision),
      );
    };
    const mine = (name: string) => `[data-block="mine"] .ag-app[data-app="${name}"]`;
    await connect('fastmail');
    await page.waitForSelector(`${mine('Fastmail')}[data-state="connected"]`, { timeout: 15_000 });
    await settings(page).locator(mine('Fastmail')).getByRole('button', { name: 'Test' }).click();
    await page.waitForTimeout(800);
    await connect('linear');
    await page.waitForSelector(`${mine('Linear')}[data-state="connected"]`, { timeout: 15_000 });
    (standIns.linear as StandIn).revoke();
    await settings(page).locator(mine('Linear')).getByRole('button', { name: 'Test' }).click();
    await page.waitForSelector(`${mine('Linear')}[data-state="lapsed"]`, { timeout: 15_000 });
    await connect('notion', 'deny');
    await page.waitForSelector(`${mine('Notion')}[data-state="failed"]`, { timeout: 15_000 });
    await closeDialogs(page);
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
    const w = WORDS[language];
    for (const [width, height] of SIZES) {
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
      const tag = `${theme}-${language}-${width}`;
      const shot = async (name: string, what: string): Promise<void> => {
        // No hover left on whatever the last click was over, once the page has scrolled.
        await page.mouse.move(4, 4);
        await settle(page);
        const file = `${name}-${tag}.png`;
        await page.screenshot({ path: join(out, file) });
        index.push(`${file}  ${what}`);
        say(`  ${file}`);
      };
      /** The window as the screen shows it: the agent's page is drawn by main over the app. */
      const windowShot = async (name: string, what: string): Promise<void> => {
        await settle(page, 700);
        const png = await app.evaluate(async ({ BrowserWindow, desktopCapturer }) => {
          const win = BrowserWindow.getAllWindows()[0];
          if (win === undefined) return null;
          const [cw = 0, ch = 0] = win.getContentSize();
          const sources = await desktopCapturer.getSources({
            types: ['window'],
            thumbnailSize: { width: cw, height: ch },
          });
          const source = sources.find((entry) => entry.id === win.getMediaSourceId());
          return source === undefined || source.thumbnail.isEmpty()
            ? null
            : source.thumbnail.toPNG().toString('base64');
        });
        if (png === null) {
          say(`  ${name}: the window could not be captured; the page view is missing`);
          await shot(name, `${what} (the page itself missing: the window could not be captured)`);
          return;
        }
        const file = `${name}-${tag}.png`;
        writeFileSync(join(out, file), Buffer.from(png, 'base64'));
        index.push(`${file}  ${what}`);
        say(`  ${file} (window)`);
      };
      try {
        await resize(app, width, height);
        await choose(page, 'Research');

        // Your apps: Gmail signed in on Research's computer, and an app in every other state.
        await openApps(page);
        await settings(page).locator('.ag-catalog-row[data-service="todoist"] button').click();
        await page.waitForSelector('.ag-app[data-app="Todoist"][data-state="signingIn"]');
        await settings(page)
          .locator('[data-block="mine"]')
          .evaluate((element) => element.scrollIntoView({ block: 'start' }));
        await shot(
          'apps-signed-in',
          'Settings › Apps, Your apps: each app’s state written once, its actions one shape (hairline capsules, Remove in red): Gmail "Signed in on Research’s computer" with what Research can do there and Sign out; Fastmail connected (4 tools) with Test; Linear lapsed with Reconnect; Notion declined with Try again; Todoist waiting for the browser (one grey line, one spinner) with Stop',
        );

        // Gmail's row: what it is for, what Google's documents say, and Sign in on a computer.
        await settings(page)
          .locator('.ag-catalog-row[data-service="gmail"]')
          .evaluate((element) => element.scrollIntoView({ block: 'center' }));
        await page.mouse.move(4, 4);
        await shot(
          'gmail-row',
          'Gmail in Mail and calendar: one grey line, what it is for and then the refusal saying ("Google may refuse to sign in from a browser inside an app"), and Sign in; Fastmail beside it says only In your apps',
        );
        await settings(page)
          .locator('.ag-catalog-row[data-service="gmail"] [data-action="sign-in-site"]')
          .click();
        await page.getByRole('menuitem').first().waitFor();
        await shot(
          'gmail-menu',
          'Gmail’s Sign in open: one item per computer it is not signed in on yet (Scout’s; Research’s has its row in Your apps), no group label',
        );
        await page.keyboard.press('Escape');
        await settings(page)
          .locator('section[data-kind="productivity"]')
          .evaluate((element) => element.scrollIntoView({ block: 'start' }));
        await shot(
          'apps-catalogue',
          'The catalogue under Your apps: Linear, Notion and Todoist say only In your apps (their state is in Your apps, once), ClickUp Connect; what each lets the agent do read whole, never cut',
        );
        await closeDialogs(page);

        // Research's details: its watch over Gmail and its log; its apps.
        await detailsOpen(page);
        await section(page, 'watches');
        // The watch's instruction in the picture's language (the setup wrote it in English).
        if (language !== 'en') {
          await page.locator('.ag-watch-controls button:not([role="switch"])').first().click();
          const form = page.locator('[data-form="watch"]');
          await form.locator('textarea').fill(w.watch);
          await form.locator('[data-action="save-watch"]').click();
          await form.waitFor({ state: 'detached' });
        }
        // One fixed state in every picture: resumed, the watch looks once at once, and that look
        // joins the last one ("Nothing new · 2 looks").
        await page.locator('.ag-watch-controls [role="switch"]').click();
        await page.waitForSelector('.ag-watch[data-active]');
        const logText = async () => (await page.locator('.ag-watch-log').textContent()) ?? '';
        const before = await logText();
        await until(async () => (await logText()) !== before, 75_000, 'the look after resuming');
        say(`  log: ${(await logText()).replace(/\s+/g, ' ')}`);
        await section(page, 'watches');
        await page.mouse.move(4, 4);
        await shot(
          'watch-log',
          'Research’s watch over Gmail: interval and ceiling (one verb with the log), the line saying the feed it reads is not a documented way, the switch, Edit and the menu on the title’s line, its log over the session (first look, woke it, nothing new · 2 looks), Add a watch on the rows’ edges',
        );
        await page
          .locator('.ag-apps-card')
          .evaluate((element) => element.scrollIntoView({ block: 'center' }));
        await shot(
          'agent-apps',
          'Research’s apps: every mark in the leading slot, names and lines on one edge with the actions under them; Gmail signed in on its computer (what it can do there, Sign out; no switch: it is Research’s only); Fastmail, Linear (Sign-in lapsed, amber), Notion (The sign-in was declined, red) and Todoist (waiting) with their switches, the same words and colours as Settings',
        );
        // Under about 900 px the panel takes the conversation's place: its own close button.
        if (width < 900 && (await page.locator('.shell-panel-head').count()) > 0) {
          const close = language === 'en' ? 'Close the side panel' : 'Cerrar el panel lateral';
          await page
            .locator('aside.shell-panel')
            .getByRole('button', { name: close, exact: true })
            .click();
        } else {
          await detailsClosed(page);
        }

        // A connected app's action asks in words, with labelled lines.
        await send(
          page,
          'call app-fastmail.send_mail {"to":"billing@client.example","subject":"Re: Invoice 2041","body":"Paid today. The receipt is attached to the invoice in the portal; tell me if anything is missing."}',
        );
        await page.locator('.th-request').last().waitFor({ timeout: 30_000 });
        await shot(
          'app-approval',
          'An app’s action asking first: "Let Fastmail send mail?" and its arguments as labelled lines (To, Subject, Body), never raw input',
        );
        await page.locator('.th-request-actions button').last().click();
        await idle(page);

        // Scout meets a sign-in wall: it never types a password, it asks.
        await choose(page, 'Scout');
        await send(
          page,
          [
            call('tabs', { action: 'new', url: site.signIn }),
            call('read', {}),
            call('type', { ref: 'e2', text: 'a guess' }),
            call('ask_person', { reason: w.ask, signIn: true }),
          ].join('\n'),
        );
        await page.locator('.ag-takeover[data-sign-in]').waitFor({ timeout: 30_000 });
        await page
          .waitForSelector('.ag-takeover [data-thumb="shown"]', { timeout: 15_000 })
          .catch(() => undefined);
        await shot(
          'request-card',
          'Scout at a sign-in wall: the card "Scout needs you to sign in to Gmail" with its reason, the page, Open computer and Not now',
        );
        await page.locator('.ag-takeover [data-action="take-over"]').click();
        await page.locator(`${pill}[data-held]`).waitFor({ timeout: 15_000 });
        await page.mouse.move(4, 4);
        await windowShot(
          'computer-sign-in-asked',
          'Scout’s computer in the person’s hands at the sign-in page: the pill says "Sign in, then hand it back", with Signed in and Hand back',
        );
        await page.locator(`${pill} [data-action="hand-back"]`).click();
        await page.locator(`${pill}[data-held]`).waitFor({ state: 'detached' });
        await page.locator(`${stage} [data-action="back-to-chat"]`).click();
        await idle(page);

        // Sign out: Research's Gmail is erased from its browser; the row asks to sign in again.
        await choose(page, 'Research');
        await openApps(page);
        await settings(page)
          .locator('[data-block="mine"] .ag-app[data-app="Gmail"] [data-action="sign-out"]')
          .click();
        await page.waitForSelector('.ag-app[data-app="Gmail"][data-state="lapsed"]');
        await settings(page)
          .locator('[data-block="mine"]')
          .evaluate((element) => element.scrollIntoView({ block: 'start' }));
        await shot(
          'apps-signed-out',
          'Your apps after Sign out: Gmail "Signed out on Research’s computer" (amber, once) with Sign in again and Remove',
        );

        // Sign in again: Research's computer opens at the sign-in page, in the person's hands.
        await settings(page)
          .locator('[data-block="mine"] .ag-app[data-app="Gmail"] [data-action="sign-in-again"]')
          .click();
        await page.locator(`${pill}[data-held]`).waitFor({ timeout: 15_000 });
        await page.mouse.move(4, 4);
        await windowShot(
          'computer-sign-in',
          'Research’s computer at Gmail’s sign-in page (the stand-in), in the person’s hands: the pill says "Sign in to Gmail, then hand it back"; the app typed nothing',
        );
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
await site.close();
for (const server of Object.values(standIns)) await server.close();
if (!values.keep) await removeDir(work);
say(`pictures in ${out}`);
