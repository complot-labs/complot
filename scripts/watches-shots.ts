/**
 * Watches, pictured from the real built app with the demo tool and stand-ins
 * on 127.0.0.1 only (a scoreboard behind a stand-in sign-in, its goals feed
 * and its scores as JSON, a league table and a mailbox behind their own
 * sign-ins): an agent's Watches section with every kind (a page, an address,
 * an app's tool, mail), one stopped because the site signed out and one the
 * agent ended; a watch's log; the form for an address; the empty state; the
 * turn a change woke. Dark and light, English and Spanish, 1280×800 and
 * 720×600. Throwaway data in `.tmp/`.
 *
 *   node scripts/watches-shots.ts --out <folder> [--no-build] [--theme dark|light] [--language en|es]
 *
 * Pictures are named `<name>-<theme>-<language>-<width>.png`; `index.txt` says what each shows.
 */
import { cpSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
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
    theme: { type: 'string' },
    language: { type: 'string' },
    'no-build': { type: 'boolean', default: false },
    keep: { type: 'boolean', default: false },
    all: { type: 'boolean', default: false },
    // `watches`: the section and its kinds; `room`: the conversation a watch wakes; both by default.
    scene: { type: 'string' },
  },
});
const scenes = values.scene === undefined ? ['watches', 'room'] : [values.scene];
if (values.out === undefined) {
  console.error('Missing --out <folder>');
  process.exit(2);
}
const out = resolve(values.out);
mkdirSync(out, { recursive: true });
if (!values['no-build']) buildApp();
mkdirSync(join(ROOT, '.tmp'), { recursive: true });
const say = (text: string) => process.stdout.write(`${text}\n`);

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

const WORDS = {
  en: {
    open: 'Open the Harbor League scores',
    watch: 'Tell me when the score changes',
    goals: 'And tell me about each goal on the league feed',
    table: 'Let me know when the league table moves',
    scores: 'Keep an eye on the scores page too',
    stop: 'You can stop watching the scores page',
    mail: 'Tell me if someone writes about tickets',
    scoreReason: 'You want to know when the score changes',
    goalsReason: 'You want each goal as it comes',
    tableReason: 'You follow the race for the title',
    scoresReason: 'A second eye on the score',
    stopReason: 'The board already says it',
    scoreSaid: 'Tell the person the new score.',
  },
  es: {
    open: 'Abrí los resultados de la Harbor League',
    watch: 'Quiero saber cuando cambie el marcador',
    goals: 'Y avisame de cada gol en el feed de la liga',
    table: 'Avisame cuando se mueva la tabla',
    scores: 'Vigilá también la página de resultados',
    stop: 'Ya podés dejar de vigilar la página de resultados',
    mail: 'Avisame si alguien escribe sobre entradas',
    scoreReason: 'Quiere saber cuando cambia el marcador',
    goalsReason: 'Quiere cada gol cuando llega',
    tableReason: 'Sigue la pelea por el título',
    scoresReason: 'Un segundo vistazo al marcador',
    stopReason: 'El tablero ya lo dice',
    scoreSaid: 'Decirle a la persona el nuevo marcador.',
  },
} as const;

const call = (tool: string, args: object): string => `call ${tool} ${JSON.stringify(args)}`;

/** The room a watch wakes: news told once, quiet wakes folded, a watch that ended. */
const ROOM = {
  score: 'Tell me when the score page changes',
  news: 'Say the new score in one line',
  told: 'Goal · Harbor City 2 – 0',
  clock: 'Keep an eye on the match clock',
  stop: 'You can stop watching the match clock',
  quiet: 12,
} as const;

/** The person writes plain words; the demo tool plays the calls they stand for. */
function demoCalls(): string {
  const table: Record<string, string> = {};
  for (const w of Object.values(WORDS)) {
    table[w.open] = call('complot-browser.tabs', { action: 'new', url: `${live.board}/` });
    table[w.watch] = call('complot-watches.watch_page', {
      part: '1 – 0',
      every: 10,
      name: 'Harbor City v Rovers',
      instruction: w.scoreSaid,
      reason: w.scoreReason,
      lasts: 'until_condition',
      end_condition: w === WORDS.en ? 'the match ends' : 'termine el partido',
    });
    table[w.goals] = call('complot-watches.watch_address', {
      url: live.feed,
      wake_when: 'gains',
      every: 30,
      name: 'Harbor League goals',
      reason: w.goalsReason,
      lasts: 'always',
    });
    table[w.table] = call('complot-watches.watch_app', {
      app: 'Airtable',
      tool: 'get_standings',
      name: 'League table',
      every: 300,
      reason: w.tableReason,
      lasts: 'until_date',
      end_date: '2027-05-30 18:00',
    });
    table[w.scores] = call('complot-watches.watch_address', {
      url: live.json,
      part: 'match.score',
      every: 60,
      name: 'Score page',
      reason: w.scoresReason,
      lasts: 'always',
    });
    table[w.stop] = call('complot-watches.stop_watch', { id: 'Score page', reason: w.stopReason });
  }
  table[ROOM.score] = call('complot-watches.watch_address', {
    url: live.json,
    part: 'match.score',
    every: 10,
    name: 'Score',
    instruction: ROOM.news,
    reason: 'You follow the match',
    lasts: 'until_condition',
    end_condition: 'the match ends',
  });
  // The watch's own instruction, in its wake: the agent tells the person, once.
  table[ROOM.news] = call('complot-person.notify', { text: ROOM.told });
  table[ROOM.clock] = call('complot-watches.watch_address', {
    url: live.clock,
    part: 'tick',
    every: 10,
    name: 'Match clock',
    instruction: 'Note the minute; nothing to tell the person',
    reason: 'You want the clock followed',
    lasts: 'until_condition',
    end_condition: 'the match ends',
  });
  table[ROOM.stop] = call('complot-watches.stop_watch', {
    id: 'Match clock',
    reason: 'The match ended',
  });
  return JSON.stringify(table);
}

const env: Record<string, string> = {
  COMPLOT_TEST_DEMO_CALLS: demoCalls(),
  COMPLOT_TEST_SIGNIN_FILE: signIns,
  COMPLOT_TEST_APP_ADDRESSES: JSON.stringify(
    Object.fromEntries(Object.entries(standIns).map(([id, server]) => [id, server.url])),
  ),
};

// ------------------------------------------------------------------ setup

const described = new Map<string, string>();

/**
 * One data folder per language: two agents (Scout with five watches, Ivy with none), the
 * league and the mailbox connected; a goal woke Scout; the site signed out and the page watch
 * stopped; the agent ended one address watch.
 */
async function setUp(language: 'en' | 'es'): Promise<string> {
  const w = WORDS[language];
  const into = join(work, `data-${language}`);
  say(`setting up (${language}): two agents, five watches, a goal, a sign-out`);
  const { app, page } = await launchApp({
    dataDir: into,
    env,
    settings: {
      'appearance.theme': 'dark',
      'general.language': language,
      'workspace.section': 'agents',
    },
    switches: [scoreSwitch()],
  });
  page.on('pageerror', (error) => say(`  PAGE ERROR: ${error.message}`));
  try {
    await resize(app, 1280, 800);
    await createAgent(page, 'Ivy', language === 'en' ? 'Plans the trips' : 'Planea los viajes');
    await createAgent(
      page,
      'Scout',
      language === 'en' ? 'Follows the scores' : 'Sigue los resultados',
    );

    await page.evaluate(`window.location.hash = '#/settings/apps'`);
    await page.locator('.ag-apps').first().waitFor();
    for (const service of ['airtable', 'fastmail']) {
      const seen = opened().length;
      const name = service === 'airtable' ? 'Airtable' : 'Fastmail';
      await connectApp(
        page,
        service,
        name,
        async () => {
          await until(() => opened().length > seen, 15_000, `the ${service} sign-in page`);
          await fetch(await (standIns[service] as StandIn).approve(opened().at(-1) as string));
        },
        ['Ivy', 'Scout'],
      );
    }
    await closeDialogs(page);

    // One stand-in board serves both languages: the match starts again, and its sign-in page
    // counts from here.
    live.restart();
    const signIns = live.hits.signIn;
    const seats = live.seats();
    await openAllowed(page, w.open, 'score.test', () => live.hits.signIn > signIns);
    await inPage(app, '/signin', PERSON_SIGNS_IN);
    await until(() => live.seats() > seats, 15_000, 'the person’s seat');
    await page.waitForTimeout(1500);
    await send(page, w.watch);
    // The computer while the page watch looks: its own page is one more page, never the card's.
    await browserOpen(page);
    await page.waitForSelector('.ag-card .ag-card-more', { timeout: 20_000 });
    await settle(page, 1200);
    await page.screenshot({ path: join(out, `watches-computer-dark-${language}-1280.png`) });
    described.set(
      'watches-computer',
      'The agent’s computer while a page watch looks: the agent’s own page on the card, the watch’s page one more page',
    );
    await page.locator('.ag-card-hit').click();
    await page.locator('.ag-cs-tab-wrap:has(.ag-cs-tab-held) .ag-cs-tab').click();
    await page.waitForSelector('.ag-cs-pill');
    await page.mouse.move(4, 4);
    await settle(page, 1500);
    await page.screenshot({ path: join(out, `watches-watched-page-dark-${language}-1280.png`) });
    described.set(
      'watches-watched-page',
      'The watch’s own page opened large: an eye on its tab, no close, the pill says a watch keeps it open, no Take over',
    );
    await page.locator('[data-action="back-to-chat"]').click();
    await page.waitForSelector('.ag-cs-pill', { state: 'detached' });
    await send(page, w.goals);
    await send(page, w.table);
    await send(page, w.scores);

    await detailsOpen(page);
    await section(page, 'watches');
    await page.locator('[data-action="new-watch"]').click();
    const form = page.locator('[data-form="watch"]');
    await form.locator('textarea').fill(w.mail);
    await form.locator('[data-action="save-watch"]').click();
    await page.waitForSelector('.ag-watch[data-kind="mail"]');
    await detailsClosed(page);

    // A goal: the page watch and the goals feed each wake Scout once.
    await page.waitForTimeout(12_000);
    live.goal('home');
    await page.waitForSelector(`${room} [data-marker="watch"]`, { timeout: 40_000 });
    await idle(page);
    await page.waitForTimeout(35_000);
    await idle(page);
    await send(page, w.stop);

    // The site signs out: three looks later the page watch stops and says so once.
    live.signOut();
    await page
      .waitForSelector('.ag-watch[data-kind="page"][data-state="stopped"]', {
        state: 'attached',
        timeout: 120_000,
      })
      .catch(async () => {
        await detailsOpen(page);
        await page.waitForSelector('.ag-watch[data-kind="page"][data-state="stopped"]', {
          timeout: 120_000,
        });
      });
    await page.waitForTimeout(2000);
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
/** Dark English and light Spanish, unless `--all` asks for every pair. */
const PAIRS = new Set(['dark-en', 'light-es']);
const wanted = (theme: string, language: string): boolean =>
  (values.all === true || PAIRS.has(`${theme}-${language}`)) &&
  (values.theme === undefined || values.theme === theme) &&
  (values.language === undefined || values.language === language);

/** Wakes of one watch so far, read from the app's own database (read only). */
function wakes(dataDir: string, name: string): number {
  const db = new DatabaseSync(join(dataDir, 'complot.db'), { readOnly: true });
  try {
    const row = db
      .prepare(
        `SELECT COUNT(*) AS n FROM agents_watch_looks l JOIN agents_watches w ON w.id = l.watch_id
          WHERE w.name = ? AND l.outcome = 'woke'`,
      )
      .get(name) as { n: number } | undefined;
    return row?.n ?? 0;
  } catch {
    return 0;
  } finally {
    db.close();
  }
}

/**
 * The room: Scout watches the score page (a goal wakes it with news; it tells the person once)
 * and the match clock (a new value every ten seconds: a wake a minute with nothing to tell),
 * twelve of those, then the person ends the clock watch. Checked as the person sees it: the
 * news once, the quiet wakes on one line, the ended line with Start again.
 */
async function setUpRoom(): Promise<string> {
  const into = join(work, 'data-room');
  say(`setting up the room: news, ${ROOM.quiet} quiet wakes, an ended watch (about 15 min)`);
  live.restart();
  const { app, page } = await launchApp({
    dataDir: into,
    env,
    settings: {
      'appearance.theme': 'dark',
      'general.language': 'en',
      'workspace.section': 'agents',
    },
    switches: [scoreSwitch()],
  });
  page.on('pageerror', (error) => say(`  PAGE ERROR: ${error.message}`));
  const fail = (what: string): never => {
    throw new Error(`room: ${what}`);
  };
  try {
    await resize(app, 1280, 800);
    await createAgent(page, 'Scout', 'Follows the scores');
    await send(page, ROOM.score);
    await page.waitForTimeout(15_000);
    live.goal('home');
    await until(() => wakes(into, 'Score') >= 1, 60_000, 'the score watch’s wake');
    await page.waitForSelector(`${room} .ab-told`, { timeout: 60_000 });
    await idle(page);

    await send(page, ROOM.clock);
    // Its ceiling: sixty wakes an hour, so twelve come in twelve minutes.
    await detailsOpen(page);
    await section(page, 'watches');
    const clockRow = page.locator('.ag-watch', { hasText: 'Match clock' });
    await clockRow.getByRole('button', { name: 'Edit' }).click();
    const form = page.locator('[data-form="watch"]');
    await form.locator('input[aria-labelledby$="hour"]').fill('60');
    await page.keyboard.press('Tab');
    await form.locator('[data-action="save-watch"]').click();
    await form.waitFor({ state: 'detached' });
    await detailsClosed(page);
    await until(() => wakes(into, 'Match clock') >= ROOM.quiet, 18 * 60_000, 'twelve quiet wakes');
    await idle(page);
    await send(page, ROOM.stop);
    await page.waitForSelector(`${room} .ab-ended`, { timeout: 30_000 });
    await idle(page);

    // As the person reads it.
    // Hidden words count too: the news may not sit behind a row either.
    const text = (await page.locator(room).textContent()) ?? '';
    const told = text.split(ROOM.told.split(' · ')[1] as string).length - 1;
    if (told !== 1) fail(`the news is said ${told} times`);
    const folded = page.locator(`${room} [data-marker="watch"][data-fold]`);
    if ((await folded.count()) !== 1) fail(`${await folded.count()} folded lines`);
    const checks = (await folded.textContent()) ?? '';
    say(`  folded: ${checks.replace(/\s+/g, ' ')}`);
    const markers = await page.locator(`${room} [data-marker="watch"]`).count();
    say(`  watch lines: ${markers} (the score's wake, the clock's block)`);
    const ended = page.locator(`${room} .ab-ended`);
    say(`  ended: ${((await ended.textContent()) ?? '').replace(/\s+/g, ' ')}`);
    say(`  wakes: score ${wakes(into, 'Score')}, clock ${wakes(into, 'Match clock')}`);
  } catch (error) {
    // What the window showed when it went wrong, kept beside the run (not among the pictures).
    await page.screenshot({ path: join(work, 'room-failed.png') }).catch(() => undefined);
    say(`  the room failed; its last look: ${join(work, 'room-failed.png')}`);
    throw error;
  } finally {
    await closeApp(app, page);
  }
  return into;
}

const prepared: Partial<Record<'en' | 'es', string>> = {};
if (scenes.includes('watches')) {
  for (const language of LANGUAGES) {
    if (!THEMES.some((theme) => wanted(theme, language))) continue;
    prepared[language] = await setUp(language);
  }
}
const roomData = scenes.includes('room') ? await setUpRoom() : null;

// ------------------------------------------------------------------ pictures

for (const theme of THEMES) {
  for (const language of LANGUAGES) {
    const from = prepared[language];
    if (from === undefined || !wanted(theme, language)) continue;
    for (const [width, height] of SIZES) {
      const runDir = join(work, `run-${theme}-${language}-${width}`);
      cpSync(from, runDir, { recursive: true });
      const { app, page } = await launchApp({
        dataDir: runDir,
        env,
        settings: {
          'appearance.theme': theme,
          'general.language': language,
          'workspace.section': 'agents',
        },
        switches: [scoreSwitch()],
      });
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      const tag = `${theme}-${language}-${width}`;
      const shot = async (name: string, what: string): Promise<void> => {
        await page.mouse.move(4, 4);
        await settle(page, 1200);
        const file = `${name}-${tag}.png`;
        await page.screenshot({ path: join(out, file) });
        if (!described.has(name)) described.set(name, what);
        say(`  ${file}`);
      };
      try {
        await resize(app, width, height);
        await settle(page, 1500);
        await choose(page, 'Scout');
        await detailsClosed(page);
        await page
          .locator(`${room} [data-marker="watch"]`)
          .first()
          .evaluate((element) => element.scrollIntoView({ block: 'center' }));
        await shot(
          'watches-wake',
          'The turn a watch woke: the marker says which watch and that it changed; no turn before it',
        );

        await detailsOpen(page);
        await section(page, 'watches');
        await shot(
          'watches-kinds',
          'Every kind in one list: a page (stopped: signed out, with what to do), the goals feed, the league table, the ended score page, mail; each with how often and when it looked',
        );
        const stopped = page.locator('.ag-watch[data-kind="page"]');
        await stopped.evaluate((element) => element.scrollIntoView({ block: 'center' }));
        await shot(
          'watches-stopped',
          'A page watch stopped because the site signed out: why, Open the page and Turn on',
        );
        await stopped.locator('[data-action="watch-log"]').click();
        await stopped.evaluate((element) => element.scrollIntoView({ block: 'center' }));
        await shot(
          'watches-log',
          'The page watch’s log: first look, no change, woke with before and after, the sign-in page three times, stopped',
        );
        await stopped.locator('[data-action="watch-log"]').click();

        await section(page, 'watches');
        await page.locator('[data-action="new-watch"]').click();
        const form = page.locator('[data-form="watch"]');
        await form.getByRole('button').first().click();
        await page.getByRole('menuitemradio').nth(1).click();
        await form.locator('[data-field="url"]').fill(live.json);
        await form.locator('[data-field="part"]').fill('match.score');
        await page.keyboard.press('Tab');
        await shot(
          'watches-form',
          'Watching an address by hand: what, why and how long, how often',
        );
        await closeDialogs(page);
        await page.keyboard.press('Escape');

        await choose(page, 'Ivy');
        await detailsOpen(page);
        await section(page, 'watches');
        await shot('watches-empty', 'No watches yet: one line says to ask the agent');
        if (errors.length > 0) say(`  page errors: ${errors.join(' | ')}`);
      } finally {
        await closeApp(app, page);
        if (!values.keep) removeDir(runDir);
      }
    }
  }
}

// The room, from the one English conversation, in every theme, language and size.
for (const theme of THEMES) {
  for (const language of LANGUAGES) {
    if (roomData === null || !wanted(theme, language)) continue;
    for (const [width, height] of SIZES) {
      const runDir = join(work, `room-${theme}-${language}-${width}`);
      cpSync(roomData, runDir, { recursive: true });
      const { app, page } = await launchApp({
        dataDir: runDir,
        env,
        settings: {
          'appearance.theme': theme,
          'general.language': language,
          'workspace.section': 'agents',
        },
        switches: [scoreSwitch()],
      });
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      const tag = `${theme}-${language}-${width}`;
      const shot = async (name: string, what: string): Promise<void> => {
        await page.mouse.move(4, 4);
        await settle(page, 1200);
        const file = `${name}-${tag}.png`;
        await page.screenshot({ path: join(out, file) });
        if (!described.has(name)) described.set(name, what);
        say(`  ${file}`);
      };
      const center = (selector: string) =>
        page
          .locator(selector)
          .last()
          .evaluate((element) => element.scrollIntoView({ block: 'center' }));
      try {
        await resize(app, width, height);
        await settle(page, 1500);
        await choose(page, 'Scout');
        await detailsClosed(page);
        await center(`${room} .ab-told`);
        await shot(
          'room-news',
          'A wake with news: "Score · changed", the one bell line with the news, no bubble saying it again',
        );
        await center(`${room} [data-marker="watch"][data-fold]`);
        await shot(
          'room-quiet',
          'Twelve quiet wakes of the match clock on one line, with since when',
        );
        await center(`${room} .ab-ended`);
        await shot('room-ended', 'The clock watch the agent ended: its reason and Start again');
        if (width === 1280 && theme === 'dark' && language === 'en') {
          // Start again acts: the watch is on again.
          // The wide button or the narrow one, whichever this width shows.
          await page.locator(`${room} .ab-ended [data-action="start-again"]:visible`).click();
          await detailsOpen(page);
          await section(page, 'watches');
          await page
            .locator('.ag-watch[data-state="on"]', { hasText: 'Match clock' })
            .waitFor({ timeout: 10_000 });
          say('  Start again: the match clock is on again');
        }
        if (errors.length > 0) say(`  page errors: ${errors.join(' | ')}`);
      } finally {
        await closeApp(app, page);
        if (!values.keep) removeDir(runDir);
      }
    }
  }
}

const names = readdirSync(out).filter((file) => file.endsWith('.png'));
writeFileSync(
  join(out, 'index.txt'),
  [
    'Watches: every kind, a stop for a sign-out, the log, the form, the empty state, a wake.',
    'Stand-ins on 127.0.0.1 only (a scoreboard, its feed and JSON, a league table, a mailbox).',
    '',
    ...[...described].map(([name, what]) => `${name}: ${what}`),
    '',
    ...names.sort(),
  ].join('\n'),
);
for (const server of Object.values(standIns)) await server.close();
await live.close();
if (!values.keep) removeDir(work);
say(`pictures in ${out}`);
