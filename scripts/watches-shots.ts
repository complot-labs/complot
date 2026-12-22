/**
 * Watches, pictured from the real built app with the demo tool and stand-ins on 127.0.0.1 only
 * (a scoreboard behind a stand-in sign-in, its goals feed, its scores and match clock as JSON,
 * a league table and a mailbox behind their own sign-ins). Two sets, each from its own
 * conversation with the same story in its own language: dark English at 1280×800 and light
 * Spanish at 720×600, two pictures per scene. Throwaway data in `.tmp/`.
 *
 * The story, per set: Scout follows a match. It watches the score page (a goal wakes it and it
 * tells the person, with the bell), the league table (switched off by the person later), the
 * goals feed until a date a few minutes away (it ends by its date), who scores first (once),
 * the match minute with a ceiling of one wake an hour (reached, said once), mail (added from
 * the form), and the match clock, which changes at every check and is told only when the match
 * ends (quiet wakes, folded on one line) until the person stops it. Then the site signs out
 * and the score page watch fails. Ivy has no watches.
 *
 *   node scripts/watches-shots.ts --out <folder> [--no-build] [--language en|es] [--keep]
 *
 * Pictures are named `<name>-<theme>-<language>-<width>.png`; `index.txt` has one line per
 * picture saying what it proves.
 */
import { cpSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Page } from '@playwright/test';
import { addOnItsOwn } from './lib/agent-moves.ts';
import { buildApp, launchApp, ROOT, removeDir } from './lib/app.ts';
import { leagueTools, scoreSwitch, serveLive } from './lib/standin-live.ts';
import { type StandIn, startStandIn } from './lib/standin-mail.ts';
import {
  browserOpen,
  choose,
  closeApp,
  closeDialogs,
  connectApp,
  createAgent,
  detailsClosed,
  detailsOpen,
  idle,
  inPage,
  openAllowed,
  opened as openedIn,
  PERSON_SIGNS_IN,
  resize,
  room,
  section,
  send,
  settle,
  until,
} from './lib/watch-run.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    out: { type: 'string' },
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
const say = (text: string) =>
  process.stdout.write(`${new Date().toISOString().slice(11, 19)} ${text}\n`);

const work = mkdtempSync(join(ROOT, '.tmp', 'watches-shots-'));
const signIns = join(work, 'sign-ins.txt');
const opened = (): string[] => openedIn(signIns);
const live = await serveLive();
const standIns: Record<string, StandIn> = {
  airtable: await startStandIn({ name: 'League stand-in', tools: leagueTools(live) }),
  fastmail: await startStandIn({
    name: 'Mail stand-in',
    seed: [{ from: 'ada@example.com', subject: 'Tickets for Saturday', body: 'Two seats left.' }],
  }),
};

type Language = 'en' | 'es';
/** Each set: its theme, its language and its one size (two pictures per scene in all). */
const SETS = [
  { theme: 'dark', language: 'en', size: [1280, 800] },
  { theme: 'light', language: 'es', size: [720, 600] },
] as const;

/** The person's words, the agent's instructions and the names, in each set's language. */
const WORDS = {
  en: {
    role: 'Follows the scores',
    ivyRole: 'Plans the trips',
    open: 'Open the Harbor League scores',
    watch: 'Tell me when the score changes',
    table: 'Let me know when the league table moves',
    goals: 'Follow the goals feed until the break',
    first: 'Tell me once who scores first',
    minute: 'Follow the minute on the match clock',
    clock: 'Keep an eye on the match clock until the end',
    stop: 'You can stop watching the match clock',
    mail: 'Tell me if someone writes about tickets',
    news: 'Say the new score in one line',
    told: 'Goal · Harbor City 2 – 0',
    goalsNote: 'Note each goal; nothing to tell',
    firstSaid: 'Say who scored first',
    firstTold: 'Harbor City scored first',
    minuteNote: 'Note the minute; nothing to tell',
    clockNote: 'Tell me only when the match ends',
    names: {
      page: 'Harbor City v Rovers',
      table: 'League table',
      goals: 'Harbor League goals',
      first: 'First goal',
      minute: 'Match minute',
      clock: 'Match clock',
    },
    scoreReason: 'You want to know when the score changes',
    tableReason: 'You follow the race for the title',
    goalsReason: 'You want each goal until the break',
    firstReason: 'You asked who scores first',
    minuteReason: 'You follow the match minute',
    clockReason: 'You want the clock followed',
    matchEnds: 'the match ends',
    stopReason: 'The match ended',
  },
  es: {
    role: 'Sigue los resultados',
    ivyRole: 'Planea los viajes',
    open: 'Abrí los resultados de la Harbor League',
    watch: 'Avisame cuando cambie el marcador',
    table: 'Avisame cuando se mueva la tabla de la liga',
    goals: 'Seguí el feed de goles hasta el entretiempo',
    first: 'Avisame una vez quién hace el primer gol',
    minute: 'Seguí el minuto del reloj del partido',
    clock: 'Vigilá el reloj del partido hasta el final',
    stop: 'Ya podés dejar de vigilar el reloj del partido',
    mail: 'Avisame si alguien escribe sobre entradas',
    news: 'Decí el nuevo marcador en una línea',
    told: 'Gol · Harbor City 2 – 0',
    goalsNote: 'Anotá cada gol; nada que avisar',
    firstSaid: 'Decí quién hizo el primer gol',
    firstTold: 'Harbor City hizo el primer gol',
    minuteNote: 'Anotá el minuto; nada que avisar',
    clockNote: 'Avisame solo cuando termine el partido',
    names: {
      page: 'Harbor City v Rovers',
      table: 'Tabla de la liga',
      goals: 'Goles de la Harbor League',
      first: 'Primer gol',
      minute: 'Minuto del partido',
      clock: 'Reloj del partido',
    },
    scoreReason: 'Querés saber cuando cambia el marcador',
    tableReason: 'Seguís la pelea por el título',
    goalsReason: 'Querés cada gol hasta el entretiempo',
    firstReason: 'Preguntaste quién hace el primer gol',
    minuteReason: 'Seguís el minuto del partido',
    clockReason: 'Querés seguir el reloj',
    matchEnds: 'termine el partido',
    stopReason: 'Terminó el partido',
  },
} as const;

const call = (tool: string, args: object): string => `call ${tool} ${JSON.stringify(args)}`;

/** A local moment as the tools take it: YYYY-MM-DDTHH:mm. */
function localMinute(at: number): string {
  const d = new Date(at);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** The person writes plain words; the demo tool plays the calls they stand for. */
function demoCalls(language: Language, goalsEnd: number): string {
  const w = WORDS[language];
  const table: Record<string, string> = {
    [w.open]: call('complot-browser.tabs', { action: 'new', url: `${live.board}/` }),
    [w.watch]: call('complot-watches.watch_page', {
      part: '1 – 0',
      every: 10,
      name: w.names.page,
      instruction: w.news,
      reason: w.scoreReason,
      lasts: 'until_condition',
      end_condition: w.matchEnds,
    }),
    [w.table]: call('complot-watches.watch_app', {
      app: 'Airtable',
      tool: 'get_standings',
      name: w.names.table,
      every: 300,
      reason: w.tableReason,
      lasts: 'until_date',
      end_date: '2027-05-30T18:00',
    }),
    [w.goals]: call('complot-watches.watch_address', {
      url: live.feed,
      wake_when: 'gains',
      every: 30,
      name: w.names.goals,
      instruction: w.goalsNote,
      reason: w.goalsReason,
      lasts: 'until_date',
      end_date: localMinute(goalsEnd),
    }),
    [w.first]: call('complot-watches.watch_address', {
      url: live.json,
      part: 'match.goals',
      wake_when: 'above',
      value: 0,
      every: 10,
      name: w.names.first,
      instruction: w.firstSaid,
      reason: w.firstReason,
      lasts: 'once',
    }),
    [w.minute]: call('complot-watches.watch_address', {
      url: live.clock,
      part: 'minute',
      every: 10,
      name: w.names.minute,
      instruction: w.minuteNote,
      reason: w.minuteReason,
      lasts: 'always',
    }),
    [w.clock]: call('complot-watches.watch_address', {
      url: live.clock,
      part: 'tick',
      every: 10,
      name: w.names.clock,
      instruction: w.clockNote,
      reason: w.clockReason,
      lasts: 'until_condition',
      end_condition: w.matchEnds,
    }),
    [w.stop]: call('complot-watches.stop_watch', { id: w.names.clock, reason: w.stopReason }),
    // In a wake: the score page's news is told once, with the bell; who scored first too.
    [w.news]: call('complot-person.notify', { text: w.told }),
    [w.firstSaid]: call('complot-person.notify', { text: w.firstTold }),
    // The rest wake with nothing to tell: their turn says nothing.
    [w.goalsNote]: '',
    [w.minuteNote]: '',
    [w.clockNote]: '',
  };
  return JSON.stringify(table);
}

function envFor(language: Language, goalsEnd: number): Record<string, string> {
  return {
    COMPLOT_TEST_DEMO_CALLS: demoCalls(language, goalsEnd),
    COMPLOT_TEST_SIGNIN_FILE: signIns,
    COMPLOT_TEST_APP_ADDRESSES: JSON.stringify(
      Object.fromEntries(Object.entries(standIns).map(([id, server]) => [id, server.url])),
    ),
  };
}

/** One line per picture: the file, then what it proves. */
const lines: string[] = [];

function readDb<T>(dataDir: string, read: (db: DatabaseSync) => T, fallback: T): T {
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(join(dataDir, 'complot.db'), { readOnly: true });
    return read(db);
  } catch {
    return fallback;
  } finally {
    db?.close();
  }
}

/** Log entries of one watch with this outcome so far, read from the app's database. */
function outcomes(dataDir: string, name: string, outcome: string): number {
  return readDb(
    dataDir,
    (db) =>
      (
        db
          .prepare(
            `SELECT COUNT(*) AS n FROM agents_watch_looks l JOIN agents_watches w ON w.id = l.watch_id
              WHERE w.name = ? AND l.outcome = ?`,
          )
          .get(name, outcome) as { n: number } | undefined
      )?.n ?? 0,
    0,
  );
}

function ended(dataDir: string, name: string): boolean {
  return readDb(
    dataDir,
    (db) =>
      (
        db.prepare('SELECT ended FROM agents_watches WHERE name = ?').get(name) as
          | { ended: string | null }
          | undefined
      )?.ended != null,
    false,
  );
}

/** A picture, and its line in the index. */
async function shot(page: Page, file: string, what: string): Promise<void> {
  await page.mouse.move(4, 4);
  await settle(page, 1200);
  await page.screenshot({ path: join(out, file) });
  lines.push(`${file}: ${what}`);
  say(`  ${file}`);
}

const center = (page: Page, selector: string, last = true) =>
  (last ? page.locator(selector).last() : page.locator(selector).first()).evaluate((element) =>
    element.scrollIntoView({ block: 'center' }),
  );

/** The agent's computer and the watch's own page, as the set's theme draws them. */
async function computerShots(
  app: ElectronApplication,
  page: Page,
  tag: (width: number) => string,
  w: (typeof WORDS)[Language],
  size: readonly [number, number],
): Promise<void> {
  for (const [width, height] of [size]) {
    await resize(app, width, height);
    await settle(page, 1200);
    await browserOpen(page);
    await page.waitForSelector('.ag-card .ag-card-watching', { timeout: 20_000 });
    await shot(
      page,
      `watches-computer-${tag(width)}.png`,
      'The agent’s computer while a page watch checks: its own page on the card, and the watch’s page said apart as “1 watched” with the eye, not among its pages',
    );
    await page.locator('.ag-card-hit').click();
    await page.locator('.ag-cs-tab[data-watch]').click();
    await page.waitForSelector('.ag-cs-pill');
    await shot(
      page,
      `watches-watched-page-${tag(width)}.png`,
      `The watch’s own page opened large: its tab leads with the eye and the watch’s name (“${w.names.page}”), with no close; the pill says a watch keeps it open`,
    );
    await page.locator('[data-action="back-to-chat"]').click();
    await page.waitForSelector('.ag-cs-pill', { state: 'detached' });
  }
  await resize(app, 1280, 800);
}

/**
 * One data folder per set: the story above, in its language, its window in its theme. The
 * computer is pictured while it happens (a watch's page is open only while the watch runs).
 */
async function setUp(set: (typeof SETS)[number]): Promise<string> {
  const { theme, language } = set;
  const w = WORDS[language];
  const into = join(work, `data-${language}`);
  const tag = (width: number) => `${theme}-${language}-${width}`;
  say(`setting up ${theme}-${language} (about 12 min)`);
  live.restart();
  // The goals feed ends by its date: a few minutes after it starts, before the clock runs.
  const goalsEnd = Math.ceil((Date.now() + 7 * 60_000) / 60_000) * 60_000;
  const { app, page } = await launchApp({
    dataDir: into,
    env: envFor(language, goalsEnd),
    settings: {
      'appearance.theme': theme,
      'general.language': language,
      'workspace.section': 'agents',
    },
    switches: [scoreSwitch()],
  });
  page.on('pageerror', (error) => say(`  PAGE ERROR: ${error.message}`));
  try {
    await resize(app, 1280, 800);
    await createAgent(page, 'Ivy', w.ivyRole);
    await createAgent(page, 'Scout', w.role);

    await page.evaluate(`window.location.hash = '#/settings/apps'`);
    await page.locator('.ag-apps').first().waitFor();
    for (const service of ['airtable', 'fastmail']) {
      const seen = opened().length;
      await connectApp(
        page,
        service,
        service === 'airtable' ? 'Airtable' : 'Fastmail',
        async () => {
          await until(() => opened().length > seen, 15_000, `the ${service} sign-in page`);
          await fetch(await (standIns[service] as StandIn).approve(opened().at(-1) as string));
        },
        ['Ivy', 'Scout'],
      );
    }
    await closeDialogs(page);
    await choose(page, 'Scout');

    const signInsBefore = live.hits.signIn;
    const seats = live.seats();
    await openAllowed(page, w.open, 'score.test', () => live.hits.signIn > signInsBefore);
    await inPage(app, '/signin', PERSON_SIGNS_IN);
    await until(() => live.seats() > seats, 15_000, 'the person’s seat');
    await page.waitForTimeout(1500);
    await send(page, w.watch);
    await computerShots(app, page, tag, w, set.size);

    await send(page, w.table);
    await send(page, w.goals);
    await send(page, w.first);
    await send(page, w.minute);
    // The minute wakes Scout at most once an hour: set in the form.
    await detailsOpen(page);
    await section(page, 'watches');
    const minuteRow = page.locator('.ag-watch', { hasText: w.names.minute });
    await minuteRow.locator('[data-action="edit-watch"]').click();
    let form = page.locator('[data-form="watch"]');
    await form.locator('input[aria-labelledby$="hour"]').fill('1');
    await page.keyboard.press('Tab');
    await form.locator('[data-action="save-watch"]').click();
    await form.waitFor({ state: 'detached' });
    // Mail, added by hand.
    await addOnItsOwn(page, 'event');
    form = page.locator('[data-form="watch"]');
    const appField = form.getByRole('button', {
      name: language === 'en' ? 'App' : 'Aplicación',
      exact: true,
    });
    if ((await appField.count()) > 0) {
      await appField.click();
      await page.getByRole('menuitemradio', { name: 'Fastmail' }).click();
    }
    await form.locator('textarea[id$="do"]').fill(w.mail);
    await form.locator('[data-action="save-watch"]').click();
    await page.waitForSelector('.ag-watch[data-kind="mail"]');
    await detailsClosed(page);

    // A goal: the score page tells it with the bell; the feed notes it; who scored first is
    // told once and that watch ends.
    await page.waitForTimeout(15_000);
    live.goal('home');
    await until(() => outcomes(into, w.names.page, 'woke') >= 1, 60_000, 'the score page’s wake');
    await until(() => ended(into, w.names.first), 60_000, 'the first-goal watch’s end');
    await idle(page);
    // The minute changes twice: the second is past its ceiling, said once.
    await until(
      () => outcomes(into, w.names.minute, 'ceiling') >= 1,
      4 * 60_000,
      'the minute’s ceiling',
    );
    await idle(page);
    // The feed ends by its date before the clock runs.
    await until(() => ended(into, w.names.goals), 8 * 60_000, 'the goals feed’s end date');
    await idle(page);

    // The match clock changes at every check; Scout tells nothing until the match ends.
    await send(page, w.clock);
    await detailsOpen(page);
    await section(page, 'watches');
    const clockRow = page.locator('.ag-watch', { hasText: w.names.clock });
    await clockRow.locator('[data-action="edit-watch"]').click();
    form = page.locator('[data-form="watch"]');
    await form.locator('input[aria-labelledby$="hour"]').fill('60');
    await page.keyboard.press('Tab');
    await form.locator('[data-action="save-watch"]').click();
    await form.waitFor({ state: 'detached' });
    await detailsClosed(page);
    await until(() => outcomes(into, w.names.clock, 'woke') >= 4, 7 * 60_000, 'four quiet wakes');
    await idle(page);
    await send(page, w.stop);
    await page.waitForSelector(`${room} .ab-ended`, { timeout: 30_000 });
    await idle(page);

    // The person switches the league table off.
    await detailsOpen(page);
    await section(page, 'watches');
    await page.locator('.ag-watch', { hasText: w.names.table }).getByRole('switch').click();
    await page.waitForSelector('.ag-watch[data-kind="tool"]:not([data-active])');

    // The site signs out: three checks later the score page watch fails and says so once.
    live.signOut();
    await page.waitForSelector('.ag-watch[data-kind="page"][data-state="stopped"]', {
      state: 'attached',
      timeout: 120_000,
    });
    await page.waitForTimeout(2000);
    await detailsClosed(page);
  } catch (error) {
    await page
      .screenshot({ path: join(ROOT, '.tmp', `watches-setup-${language}-failed.png`) })
      .catch(() => {});
    say(
      `  the setup failed; its last look: ${join(ROOT, '.tmp', `watches-setup-${language}-failed.png`)}`,
    );
    throw error;
  } finally {
    await closeApp(app, page);
  }
  return into;
}

/** Every picture of one set at one size, from a copy of its data. */
async function pictures(
  set: (typeof SETS)[number],
  from: string,
  width: number,
  height: number,
): Promise<void> {
  const { theme, language } = set;
  const w = WORDS[language];
  const tag = `${theme}-${language}-${width}`;
  const runDir = join(work, `run-${tag}`);
  cpSync(from, runDir, { recursive: true });
  const { app, page } = await launchApp({
    dataDir: runDir,
    env: envFor(language, Date.now()),
    settings: {
      'appearance.theme': theme,
      'general.language': language,
      'workspace.section': 'agents',
    },
    switches: [scoreSwitch()],
  });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const marker = (name: string) => `${room} [data-marker="watch"]:has-text("${name}")`;
  try {
    await resize(app, width, height);
    await settle(page, 1500);
    await choose(page, 'Scout');
    await detailsClosed(page);

    // ---------------------------------------------------------- the conversation
    await center(page, `${room} .ab-row:has-text("${w.names.page}")`, false);
    await shot(
      page,
      `room-started-${tag}.png`,
      `A turn that started a watch closes to one line, “Started watching ${w.names.page}”, with the page watch’s glyph, and no step repeating it`,
    );
    const wake = page.locator(marker(w.names.page)).first();
    await wake.locator('.ab-marker-chip').click();
    await wake.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    await shot(
      page,
      `room-wake-${tag}.png`,
      'The goal’s wake: the watch’s line opened by its chevron to what changed (1 – 0 → 2 – 0) and what it was asked, then the one bell line with the news; no answer saying it again',
    );
    await wake.locator('.ab-marker-chip').click();
    await center(page, `${room} .ab-told:has-text("${w.firstTold}")`);
    await shot(
      page,
      `room-once-${tag}.png`,
      `A watch that tells once: its wake and its bell (“${w.firstTold}”); the watch then ends, with no line saying so twice`,
    );
    await center(page, `${room} :text("${w.names.minute}")`);
    await shot(
      page,
      `room-ceiling-${tag}.png`,
      `The ceiling reached: “${w.names.minute}” changed again inside the hour and it is said once in the conversation; later changes wait silently`,
    );
    await center(page, `${room} .ab-ended:has-text("${w.names.goals}")`);
    await shot(
      page,
      `room-ended-date-${tag}.png`,
      `A watch ended by its date: one line, “${language === 'en' ? 'Stopped watching' : 'Dejó de vigilar'} ${w.names.goals}” with why, the feed’s glyph, no turn`,
    );
    await center(page, `${room} [data-marker="watch"][data-fold]`);
    await shot(
      page,
      `room-quiet-${tag}.png`,
      'The match clock’s quiet wakes on one line: wakes whose turn had nothing to tell (the clock changes at every check; Scout tells only when the match ends), with since when; checks never reach the conversation',
    );
    await center(page, `${room} .ab-ended:has-text("${w.names.clock}")`);
    await shot(
      page,
      `room-ended-${tag}.png`,
      `The clock watch stopped at the person’s word: “${language === 'en' ? 'Stopped watching' : 'Dejó de vigilar'} ${w.names.clock} · ${w.stopReason}” with its glyph and Start again, said once`,
    );
    await center(page, `${room} :text("${w.names.page}")`);
    await shot(
      page,
      `room-signout-${tag}.png`,
      'The score page watch failed because the site signed out, as told in the conversation: once, with what to do (sign in on Scout’s computer and it starts again)',
    );

    // ---------------------------------------------------------- the Watches section
    await detailsOpen(page);
    await section(page, 'watches');
    await center(page, '.ag-watch', false);
    await shot(
      page,
      `watches-list-${tag}.png`,
      'The list: each kind’s own glyph with no tile, the name in the first ink, one grey line (how often · last check · its life), the switch in the same place in every state',
    );
    await center(page, '.ag-watch[data-kind="tool"]');
    await shot(
      page,
      `watches-off-stopped-${tag}.png`,
      'A watch switched off by the person (the league table: its switch off, nothing else) next to one the app stopped (the score page: Signed out in the warning ink and one action, Sign in; its switch off, no Turn on beside it)',
    );
    await center(page, '.ag-watch[data-state="ended"]');
    await shot(
      page,
      `watches-ended-${tag}.png`,
      'Ended watches keep the row’s shape: the date that came, the one that told once, the one stopped at the person’s word; the switch reads Start again',
    );
    const pageRow = page.locator('.ag-watch[data-kind="page"]');
    await pageRow.locator('[data-action="watch-log"]').click();
    await pageRow.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    await shot(
      page,
      `watches-log-${tag}.png`,
      'The score page’s log: first check, no change with the count of checks, “Woke Scout · 1 – 0 → 2 – 0”, Signed out in the warning ink (as on the row), turned off after failing; a span inside one minute is one time',
    );
    await pageRow.locator('[data-action="watch-log"]').click();
    const tableRow = page.locator('.ag-watch[data-kind="tool"]');
    await tableRow.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    await tableRow.locator('[data-action="watch-menu"]').click();
    await shot(page, `watches-menu-${tag}.png`, 'The … menu of a row: Remove, nothing else');
    await page.keyboard.press('Escape');

    // ---------------------------------------------------------- the form
    await addOnItsOwn(page, 'event');
    let form = page.locator('[data-form="watch"]');
    await shot(
      page,
      `form-mail-${tag}.png`,
      'Adding a watch: a dialog clear of the title bar with Cancel and Save in sight; what to watch first (Mail), then the app, what to do, how often and the ceiling, why and how long, quiet hours; no field of another kind',
    );
    await form.getByRole('button').first().click();
    await page.getByRole('menuitemradio').nth(1).click();
    await form.locator('[data-field="url"]').fill(live.json);
    await form.locator('[data-action="read-address"]').click();
    const which = form.getByRole('button', {
      name: language === 'en' ? 'Which part' : 'Qué parte',
    });
    await which.waitFor({ timeout: 20_000 });
    await which.click();
    await shot(
      page,
      `form-address-parts-${tag}.png`,
      'A web address: no path is typed; the address is read once and what came back is offered as a list, Everything first and chosen, each value with what it holds now',
    );
    await page.getByRole('menuitemradio').nth(3).click();
    await form
      .getByRole('button', {
        name: new RegExp(`^${language === 'en' ? 'Wake Scout when' : 'Despertar a Scout cuando'}`),
      })
      .click();
    await shot(
      page,
      `form-wake-tests-${tag}.png`,
      'The “Wake Scout when” choices: the agent named, one “when” label; then “Then”, what to do, with an example',
    );
    await page.keyboard.press('Escape');
    await form.getByRole('button', { name: language === 'en' ? 'How long' : 'Duración' }).click();
    await shot(
      page,
      `form-how-long-${tag}.png`,
      'The “How long” choices: until stopped, until a date, until something happens, once',
    );
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await form.waitFor({ state: 'detached' }).catch(() => undefined);
    await closeDialogs(page);

    for (const [kind, what] of [
      [
        'page',
        'Editing a page watch: what it follows named and fixed (a page in its browser), then when to wake, what to do, how often, why and how long',
      ],
      [
        'tool',
        'Editing an app’s watch: what it follows named (an app, its read tool), no address and no part',
      ],
    ] as const) {
      const row = page.locator(`.ag-watch[data-kind="${kind}"]`).first();
      await row.evaluate((element) => element.scrollIntoView({ block: 'center' }));
      await row.locator('[data-action="edit-watch"]').click();
      form = page.locator('[data-form="watch"]');
      await form.waitFor();
      await shot(page, `form-edit-${kind}-${tag}.png`, what);
      await page.keyboard.press('Escape');
      await form.waitFor({ state: 'detached' }).catch(() => undefined);
    }

    await choose(page, 'Ivy');
    await detailsOpen(page);
    await section(page, 'watches');
    await shot(
      page,
      `watches-empty-${tag}.png`,
      'No watches yet: one line says to ask the agent; its quoted example is never broken across two lines',
    );
    if (errors.length > 0) say(`  page errors: ${errors.join(' | ')}`);
  } catch (error) {
    await page
      .screenshot({ path: join(ROOT, '.tmp', `watches-pictures-${tag}-failed.png`) })
      .catch(() => {});
    say(
      `  pictures failed; the last look: ${join(ROOT, '.tmp', `watches-pictures-${tag}-failed.png`)}`,
    );
    throw error;
  } finally {
    await closeApp(app, page);
    if (!values.keep) removeDir(runDir);
  }
}

try {
  for (const set of SETS) {
    if (values.language !== undefined && values.language !== set.language) continue;
    const data = await setUp(set);
    await pictures(set, data, set.size[0], set.size[1]);
  }
  const names = readdirSync(out).filter((file) => file.endsWith('.png'));
  writeFileSync(
    join(out, values.language === undefined ? 'index.txt' : `index-${values.language}.txt`),
    [
      'Watches, two sets from the same story: dark English at 1280×800, light Spanish at 720×600.',
      'Stand-ins on 127.0.0.1 only (a scoreboard, its feed and JSON, a league table, a mailbox).',
      '',
      ...lines,
      '',
      `${names.length} pictures.`,
    ].join('\n'),
  );
} finally {
  for (const server of Object.values(standIns)) await server.close();
  await live.close();
  if (!values.keep) removeDir(work);
}
say(`pictures in ${out}`);
