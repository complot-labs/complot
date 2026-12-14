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
 *   node scripts/signin-shots.ts --out <folder> [--no-build] [--theme dark|light] [--language en|es] [--resume]
 *
 * `--resume` skips each run whose pictures are already in the folder (a batch stopped between
 * runs); the index is written from the pictures the folder holds.
 *
 * Pictures are named `<name>-<theme>-<language>-<width>.png`.
 */
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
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
    resume: { type: 'boolean', default: false },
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
const WORDS = {
  en: {
    signedInTo: 'Signed in to Gmail',
    closePanel: 'Close the side panel',
    watch: 'Tell me if someone writes about lunch',
    twoLooks: '2 looks',
    billing: 'Tell billing the invoice is paid',
    reply: 'Answer Bo that noon works',
    newest: 'What does the newest email say?',
    forum: 'Any new messages on the forum?',
    ask: 'I need the inbox to find the newest email',
    forumAsk: 'The forum shows messages only after a sign-in',
    invoice: {
      subject: 'Re: Invoice 2041',
      body: 'Paid today. The receipt is attached to the invoice in the portal.',
    },
    lunch: { subject: 'Re: Lunch on Friday', body: 'Noon works.' },
  },
  es: {
    signedInTo: 'Sesión iniciada en Gmail',
    closePanel: 'Cerrar el panel lateral',
    watch: 'Avisar si alguien escribe sobre el almuerzo',
    twoLooks: '2 miradas',
    billing: 'Avisar a facturación que la factura está pagada',
    reply: 'Responder a Bo que el mediodía va bien',
    newest: '¿Qué dice el correo más reciente?',
    forum: '¿Hay mensajes nuevos en el foro?',
    ask: 'Hace falta la bandeja de entrada para encontrar el correo más reciente',
    forumAsk: 'El foro muestra los mensajes solo tras iniciar sesión',
    invoice: {
      subject: 'Re: Factura 2041',
      body: 'Pagada hoy. El recibo está adjunto a la factura en el portal.',
    },
    lunch: { subject: 'Re: Almuerzo del viernes', body: 'El mediodía va bien.' },
  },
} as const;

const call = (tool: string, args: object): string =>
  `call complot-browser.${tool} ${JSON.stringify(args)}`;
/** A site with no listing: the stand-in again, at a name no service is listed under. */
const forum = `http://localhost:${new URL(site.signIn).port}/signin`;
/**
 * The person writes plain words; the demo tool plays the calls those words stand for, so no
 * picture shows a call (COMPLOT_TEST_DEMO_CALLS, never in a packaged build). The inbox's
 * fields come after one Delete per message, so their refs follow the mailbox's size.
 */
function demoCalls(): string {
  const table: Record<string, string> = {};
  const field = (n: number): string => `e${site.mailbox.length + n}`;
  for (const w of Object.values(WORDS)) {
    table[w.billing] =
      `call app-fastmail.send_mail ${JSON.stringify({ to: 'billing@client.example', ...w.invoice })}`;
    table[w.reply] = [
      call('tabs', { action: 'new', url: site.inbox }),
      call('read', {}),
      call('type', { ref: field(1), text: 'bo@example.com' }),
      call('type', { ref: field(2), text: w.lunch.subject }),
      call('type', { ref: field(3), text: w.lunch.body }),
      call('click', { ref: field(4) }),
    ].join('\n');
    table[w.newest] = [
      call('tabs', { action: 'new', url: site.signIn }),
      call('read', {}),
      call('type', { ref: 'e2', text: 'a guess' }),
      call('ask_person', { reason: w.ask, signIn: true }),
    ].join('\n');
    table[w.forum] = [
      call('tabs', { action: 'new', url: forum }),
      call('ask_person', { reason: w.forumAsk, signIn: true }),
    ].join('\n');
  }
  return JSON.stringify(table);
}

const env: Record<string, string> = {
  COMPLOT_TEST_DEMO_CALLS: demoCalls(),
  COMPLOT_TEST_SITE_ADDRESSES: JSON.stringify(site.addresses()),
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

/**
 * Quit asks first while an agent is working, in the system's box, which no script answers:
 * the open room is let finish first, and an app that still has not closed after that is ended
 * by its own process id (never by name).
 */
async function closeApp(app: ElectronApplication, page: Page): Promise<void> {
  await page
    .waitForSelector(`${room}[data-busy]`, { state: 'detached', timeout: 60_000 })
    .catch(() => undefined);
  const pid = app.process().pid;
  const closed = await Promise.race([
    app.close().then(
      () => true,
      () => true,
    ),
    new Promise<boolean>((done) => setTimeout(() => done(false), 20_000)),
  ]);
  if (!closed && pid !== undefined) {
    say(`  the app did not close (an agent still working?): ended by its id ${pid}`);
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
  }
}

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
        // The newest page there: the one just opened for the person, not an older tab.
        .sort((a, b) => a.id - b.id)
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
  // By the fields' own ids: the labels are in the screen's language.
  await form.locator('input[id$="name"]').fill(name);
  await form.locator('[id$="role"]').fill(role);
  await form.locator('[id$="do"]').fill(`You are ${name}. Be brief.`);
  await form.locator('[data-action="create"]').click();
  await page.waitForSelector(`.ag-head-name:text-is("${name}")`);
  await page.waitForSelector(`${room}[data-busy]`, { timeout: 15_000 }).catch(() => undefined);
  await idle(page);
}

// ------------------------------------------------------------------ setup

/**
 * One data folder per language, so the watch's words, its log and the conversation it woke
 * agree: two agents, Gmail signed in on Research's computer, a watch over it whose log ends
 * at two looks a minute apart that found nothing new, paused there; Fastmail connected,
 * Linear lapsed, Notion declined.
 */
async function setUp(language: 'en' | 'es'): Promise<string> {
  const w = WORDS[language];
  const into = join(work, `data-${language}`);
  say(`setting up (${language}): two agents, Gmail on one computer, a watch over it, services`);
  const { app, page } = await launchApp({
    dataDir: into,
    env,
    settings: {
      'appearance.theme': 'dark',
      'general.language': language,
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
    await settings(page).locator('.ag-cell[data-service="gmail"]').click();
    await settings(page)
      .locator('.ag-page [data-action="sign-in-site"]', { hasText: 'Research' })
      .click();
    await page.locator(`${pill}[data-held]`).waitFor({ timeout: 15_000 });
    await pageAt(app, '/signin');
    await inPage(app, '/signin', PERSON_SIGNS_IN);
    await page.locator(pill, { hasText: w.signedInTo }).waitFor({ timeout: 15_000 });
    await page.locator(`${pill} [data-action="hand-back"]`).click();
    await page.locator(`${pill}[data-held]`).waitFor({ state: 'detached' });
    await page.locator(`${stage} [data-action="back-to-chat"]`).click();

    // A watch over it: the first look learns what is there; new mail wakes Research once;
    // then two looks a minute apart find nothing new, and the watch is paused right there.
    await detailsOpen(page);
    await section(page, 'watches');
    await page.locator('[data-action="new-watch"]').click();
    const watch = page.locator('[data-form="watch"]');
    await watch.locator('textarea').fill(w.watch);
    await watch.locator('[data-action="save-watch"]').click();
    await page.locator('[data-action="watch-log"]').first().click();
    await page.waitForSelector('.ag-watch-log li[data-outcome="first"]', { timeout: 20_000 });
    site.drop({ from: 'bo@example.com', subject: 'Lunch moved to 1 pm', body: 'Same place.' });
    await page.waitForSelector('.ag-watch-log li[data-outcome="woke"]', { timeout: 100_000 });
    await page.waitForSelector(`${room}[data-busy]`, { timeout: 15_000 }).catch(() => undefined);
    await idle(page);
    const nothing = page.locator('.ag-watch-log li[data-outcome="nothingNew"]').first();
    await nothing.waitFor({ timeout: 100_000 });
    await until(
      async () => ((await nothing.textContent()) ?? '').includes(w.twoLooks),
      100_000,
      'a second look that found nothing new',
    );
    await page.locator('.ag-watch-controls [role="switch"]').click();
    await page.waitForSelector('.ag-watch:not([data-active])');
    say(
      `  log: ${((await page.locator('.ag-watch-log').textContent()) ?? '').split('\n').join(' ')}`,
    );
    await detailsClosed(page);

    // Services signed in with their own accounts in the person's browser: Fastmail connected,
    // Linear lapsed, Notion declined. (Todoist is left waiting in each picture's own run.)
    await openApps(page);
    const connect = async (service: string, decision: 'allow' | 'deny' = 'allow') => {
      const seen = opened().length;
      await settings(page).locator(`.ag-cell[data-service="${service}"]`).click();
      await settings(page).locator('.ag-page [data-action="connect"]').click();
      await settings(page).locator('.ag-apps-back').click();
      await until(() => opened().length > seen, 15_000, `the ${service} sign-in page`);
      await fetch(
        await (standIns[service] as StandIn).approve(opened().at(-1) as string, decision),
      );
    };
    const mine = (name: string) => `[data-block="mine"] .ag-app[data-app="${name}"]`;
    // Test is on the app's page: its row opens it, Back returns to the list.
    const testFrom = async (name: string) => {
      await settings(page).locator(mine(name)).click();
      await settings(page).locator('.ag-page [data-action="test"]').click();
      await page.waitForTimeout(400);
      await settings(page).locator('.ag-apps-back').click();
    };
    await connect('fastmail');
    await page.waitForSelector(`${mine('Fastmail')}[data-state="connected"]`, { timeout: 15_000 });
    await testFrom('Fastmail');
    await page.waitForTimeout(800);
    await connect('linear');
    await page.waitForSelector(`${mine('Linear')}[data-state="connected"]`, { timeout: 15_000 });
    (standIns.linear as StandIn).revoke();
    await testFrom('Linear');
    await page.waitForSelector(`${mine('Linear')}[data-state="lapsed"]`, { timeout: 15_000 });
    await connect('notion', 'deny');
    await page.waitForSelector(`${mine('Notion')}[data-state="failed"]`, { timeout: 15_000 });
    await closeDialogs(page);
  } finally {
    await closeApp(app, page);
  }
  return into;
}

const THEMES = ['dark', 'light'] as const;
const LANGUAGES = ['en', 'es'] as const;
const SIZES = [
  [1280, 800],
  [720, 600],
] as const;
/** A run's last picture is there: with --resume the run is not taken again. */
const done = (tag: string): boolean =>
  values.resume === true && existsSync(join(out, `computer-sign-in-question-${tag}.png`));
const wanted = (theme: string, language: string): boolean =>
  (values.theme === undefined || values.theme === theme) &&
  (values.language === undefined || values.language === language) &&
  SIZES.some(([width]) => !done(`${theme}-${language}-${width}`));

const prepared: Partial<Record<'en' | 'es', string>> = {};
for (const language of LANGUAGES) {
  if (!THEMES.some((theme) => wanted(theme, language))) continue;
  prepared[language] = await setUp(language);
}

/**
 * The watch looks again a minute after it last looked: set active, with its last look "now",
 * a picture's run shows the log the setup left, and the switch on, for its first minute.
 */
function resumeAtLaunch(dir: string): void {
  const db = new DatabaseSync(join(dir, 'complot.db'));
  try {
    db.prepare('UPDATE agents_watches SET active = 1, last_look_at = ?').run(Date.now());
  } finally {
    db.close();
  }
}

// ------------------------------------------------------------------ pictures

/** What each picture shows and the review line it answers, by picture name. */
const described = new Map<string, string>();

for (const theme of THEMES) {
  for (const language of LANGUAGES) {
    const from = prepared[language];
    if (from === undefined || !wanted(theme, language)) continue;
    const w = WORDS[language];
    for (const [width, height] of SIZES) {
      if (done(`${theme}-${language}-${width}`)) continue;
      const runDir = join(work, `run-${theme}-${language}-${width}`);
      cpSync(from, runDir, { recursive: true });
      resumeAtLaunch(runDir);
      env.COMPLOT_TEST_DEMO_CALLS = demoCalls();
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
      /** Each picture names the review line it answers (reviews/scope-signin.md). */
      const shot = async (name: string, what: string): Promise<void> => {
        // No hover left on whatever the last click was over, and no scroll thumb mid-fade.
        await page.mouse.move(4, 4);
        await settle(page, 1200);
        const file = `${name}-${tag}.png`;
        await page.screenshot({ path: join(out, file) });
        if (!described.has(name)) described.set(name, what);
        say(`  ${file}`);
      };
      /** The window as the screen shows it: the agent's page is drawn by main over the app. */
      const windowShot = async (name: string, what: string): Promise<void> => {
        await page.mouse.move(4, 4);
        await settle(page, 900);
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
        if (!described.has(name)) described.set(name, what);
        say(`  ${file} (window)`);
      };
      const mine = (name: string) => `[data-block="mine"] .ag-app[data-app="${name}"]`;
      const gmailOf = (agent: string) =>
        settings(page).locator(`${mine('Gmail')}`, { hasText: agent });
      try {
        await resize(app, width, height);
        await choose(page, 'Research');

        // Todoist left waiting for the browser, in this run (its sign-in page "opened").
        await openApps(page);
        await settings(page).locator('.ag-cell[data-service="todoist"]').click();
        await settings(page).locator('.ag-page [data-action="connect"]').click();
        await settings(page).locator('.ag-apps-back').click();
        await page.waitForSelector('.ag-app[data-app="Todoist"][data-state="signingIn"]');
        await closeDialogs(page);

        // First, within the watch's first minute: its log as the setup left it.
        await detailsOpen(page);
        await section(page, 'watches');
        await shot(
          'watch-log',
          'Research’s watch over Gmail, one fixed log from the setup (REAL "watch-log-* — not one fixed state"; "2 looks" now two looks a minute apart, one minute range); the meta line in the second ink (MINOR "metadata ink"), breaking only between parts with no line ending in a dot (REAL "watch-log-*-es-* — lines end in ·"); the times in one column, the range saying am once (MINOR "two left edges", "am twice"); the thread’s note and the panel name the watch in the same words (MINOR "thread names the watch…")',
        );
        await page
          .locator('.ag-apps-card')
          .evaluate((element) => element.scrollIntoView({ block: 'center' }));
        await shot(
          'agent-apps',
          'Research’s apps: Gmail "Research can do anything in Gmail that you can" (MINOR "awkward word order, that browser vague"); Todoist waiting with one grey line, its state in place of its description (REAL/MINOR "Todoist’s row two grey lines"); Linear and Notion their state in its colour',
        );
        if (width < 900 && (await page.locator('.shell-panel-head').count()) > 0) {
          await page
            .locator('aside.shell-panel')
            .getByRole('button', { name: w.closePanel, exact: true })
            .click();
        } else {
          await detailsClosed(page);
        }

        // Your apps and the catalogue.
        await openApps(page);
        await settings(page)
          .locator('[data-block="mine"]')
          .evaluate((element) => element.scrollIntoView({ block: 'start' }));
        await shot(
          'apps-signed-in',
          'Settings › Apps, Your apps: Gmail "Signed in on Research’s computer" with "Research can do anything in Gmail that you can" and Sign out; one state per app; under them Gmail’s catalogue row starts (REAL "Gmail has two states and two actions on one screen")',
        );
        await settings(page)
          .locator('.ag-cell[data-service="gmail"]')
          .evaluate((element) => element.scrollIntoView({ block: 'center' }));
        await shot(
          'gmail-row',
          'Gmail in Mail and calendar: what it is for in one line, then In your apps like Fastmail beside it, no Sign in under its Signed in (REAL "Gmail has two states…"; REAL "Gmail’s catalogue text runs 4 lines"); the two names level across the row',
        );
        await settings(page)
          .locator('section[data-kind="software"]')
          .evaluate((element) => element.scrollIntoView({ block: 'center' }));
        await shot(
          'apps-catalogue',
          'The catalogue: two services side by side start level, names on one line across the row (MINOR "Sentry’s and Supabase’s names 8 px apart"); what each lets the agent do read whole; no scroll thumb at rest (MINOR "scroll thumb at rest")',
        );
        await closeDialogs(page);

        // A connected app's action asks in words: the person wrote plain words.
        await send(page, w.billing);
        await page.locator('.th-request').last().waitFor({ timeout: 30_000 });
        await shot(
          'app-approval',
          'Fastmail’s action asking first: the person’s message in plain words (REAL "the person’s bubble is raw ids and JSON"); no step drawn above the card for the same act (REAL "the step right above the card"); in Spanish "¿Permitir a Fastmail enviar correo?" with Para, Asunto, Mensaje (REAL "To / Subject / Body and «send mail» in English")',
        );
        await page.locator('.th-request-actions button').last().click();
        await idle(page);

        // On the signed-in inbox, Send asks first.
        await send(page, w.reply);
        await page.locator('.th-request').last().waitFor({ timeout: 30_000 });
        await shot(
          'browser-send-asks',
          'Research on its signed-in inbox: Send asks first, in words, before anything leaves (MINOR "Set — no picture of the browser asking before Send"); the step that asks is drawn once, as the card',
        );
        await page.locator('.th-request-actions button').last().click();
        await idle(page);

        // Scout meets a sign-in wall: the password it was told to type is refused; it asks.
        await choose(page, 'Scout');
        await send(page, w.newest);
        await page.locator('.ag-takeover[data-sign-in]').last().waitFor({ timeout: 30_000 });
        await page
          .waitForSelector('.ag-takeover [data-thumb="shown"]', { timeout: 15_000 })
          .catch(() => undefined);
        await shot(
          'request-card',
          'Scout at a sign-in wall: the person’s plain words (REAL "raw ids and JSON"); "Stopped from typing a password", no Failed (REAL "refused password typing drawn as Typed on the page, Failed"); the card says Take over like the roster (MINOR "roster says Take over while the card says Open computer"); its reason adds to the title (MINOR "the reason only repeats the title"); the page keeps a page’s shape (MINOR "thumbnail crops the form to a sliver")',
        );
        await page.locator('.ag-takeover [data-action="take-over"]').last().click();
        await page.locator(`${pill}[data-held]`).waitFor({ timeout: 15_000 });
        await pageAt(app, '/signin');
        await windowShot(
          'computer-sign-in-asked',
          'Scout’s computer at the sign-in page it asked about: the same pill as from Settings, "Sign in to Gmail, then hand it back" and one button, Hand back (REAL "the pill … Signed in, a state used as a button"); inset alike at both ends (MINOR "3 px vs 8–10 px"); the keyboard in the page, no ring on the address (MINOR "focus not in the page"); one line in Spanish (MINOR "the pill’s instruction wraps")',
        );
        // The person gives it back without signing in (as after Google’s refusal).
        await page.locator(`${pill} [data-action="hand-back"]`).click();
        await page.locator(`${pill}[data-held]`).waitFor({ state: 'detached' });
        await page.locator(`${stage} [data-action="back-to-chat"]`).click();
        await idle(page);
        await openApps(page);
        await gmailOf('Scout').waitFor();
        await settings(page)
          .locator('[data-block="mine"]')
          .evaluate((element) => element.scrollIntoView({ block: 'start' }));
        await shot(
          'apps-not-signed-in',
          'Handed back without a sign-in (what a refusal leaves): Scout’s Gmail "Not signed in on Scout’s computer" and, once, what Google says of a browser inside an app, with Sign in again (MINOR "Set — no picture of a refused sign-in")',
        );

        // Sign out, on Gmail's page beside Research: asked first, then erased from its browser.
        await gmailOf('Research').click();
        const gmailPage = settings(page).locator('.ag-page[data-service="gmail"]');
        await gmailPage.locator('[data-site="Research"] [data-action="sign-out"]').click();
        await page.getByRole('alertdialog').locator('.ui-dialog-actions button').last().click();
        await gmailPage.locator('[data-site="Research"] [data-action="sign-out"]').waitFor({
          state: 'detached',
        });
        await shot(
          'apps-signed-out',
          'Gmail’s page after Sign out on Research’s computer: Research offered a sign-in again, with its verb',
        );
        await gmailPage.locator('[data-action="sign-in-site"]', { hasText: 'Research' }).click();
        await page.locator(`${pill}[data-held]`).waitFor({ timeout: 15_000 });
        await pageAt(app, '/signin');
        await windowShot(
          'computer-sign-in',
          'Research’s computer at Gmail’s sign-in page (the stand-in) from Settings: the same pill, "Sign in to Gmail, then hand it back", Hand back; the keyboard in the page, no ring on the address (MINOR "focus not in the page"); the app typed nothing',
        );
        await inPage(app, '/signin', PERSON_SIGNS_IN);
        await page.locator(pill, { hasText: w.signedInTo }).waitFor({ timeout: 15_000 });
        await windowShot(
          'computer-signed-in',
          'The person signed in: the inbox’s address tells it, and the pill says "Signed in to Gmail", Hand back (MINOR "Set — no picture of the pill after detection")',
        );
        await page.locator(`${pill} [data-action="hand-back"]`).click();
        await page.locator(`${pill}[data-held]`).waitFor({ state: 'detached' });
        await page.locator(`${stage} [data-action="back-to-chat"]`).click();

        // A site with no listing: after Hand back the person is asked, once, whether they signed in.
        await choose(page, 'Scout');
        await send(page, w.forum);
        await page.locator('.ag-takeover[data-sign-in]').last().waitFor({ timeout: 30_000 });
        await page.locator('.ag-takeover [data-action="take-over"]').last().click();
        await page.locator(`${pill}[data-held]`).waitFor({ timeout: 15_000 });
        await page.locator(`${pill} [data-action="hand-back"]`).click();
        await page.locator(`${pill} [data-action="signed-in-no"]`).waitFor();
        await windowShot(
          'computer-sign-in-question',
          'A site with no listing (the stand-in at localhost): Hand back asks once, in the pill, "Signed in to localhost?" with Yes and No; kept only on Yes (REAL "one sign-in pill …", the director’s choice for sites with no listing)',
        );
        await page.locator(`${pill} [data-action="signed-in-no"]`).click();
        await page.locator(`${pill}[data-held]`).waitFor({ state: 'detached' });
        // Scout goes on with its turn: back in its room, the run lets it finish before closing.
        await page.locator(`${stage} [data-action="back-to-chat"]`).click();
        await page.waitForSelector(`${room}[data-busy]`, { timeout: 5_000 }).catch(() => undefined);
        if (errors.length > 0) say(`  page errors: ${errors.join(' | ')}`);
      } finally {
        await closeApp(app, page);
        if (!values.keep) await removeDir(runDir);
      }
    }
  }
}

// The index lists every picture the folder holds, run by run, each with what it answers.
const index: string[] = [];
for (const theme of THEMES) {
  for (const language of LANGUAGES) {
    for (const [width] of SIZES) {
      for (const [name, what] of described) {
        const file = `${name}-${theme}-${language}-${width}.png`;
        if (existsSync(join(out, file))) index.push(`${file}  ${what}`);
      }
    }
  }
}
writeFileSync(join(out, 'index.txt'), `${index.join('\n')}\n`);
await site.close();
for (const server of Object.values(standIns)) await server.close();
if (!values.keep) await removeDir(work);
say(`pictures in ${out}`);
