/**
 * Pictures of one round of finishing work on the agent's side panel, the Schedule, the usage
 * popover and connected apps, from the real built app with the demo tool and stand-ins on
 * 127.0.0.1 only. Two sets, each in its own data: dark English at 1280×800 and light Spanish at
 * 720×600, one picture per scene in each.
 *
 * - A connected app whose service takes the Test and never answers: the Test ends at its limit
 *   and says so in words, its button back.
 * - Watches the app stopped, each with the one thing that can be done, or the words that say
 *   nothing can; a list edit in a watch's log, in words; the new-watch form's line on what the
 *   agent makes when asked; the "Which part" list, each part's value first.
 * - The side panel's routine form as a dialog; the Schedule's Before rows, each sentence on one
 *   line and the marks giving way.
 * - The usage popover over its fixtures: the chosen mark's underline clear of the focus ring, a
 *   mark's name on hover, a tool with no figure and one that is not ready, each under its name.
 *
 * The watches, their stops and the routines' runs are written into the closed app's data (the
 * agents are made through the app); the log's line is written as the host now words it
 * (`watch-read.test.ts` proves the wording). Names, sites and figures are invented.
 *
 *   node scripts/polish-panels-shots.ts --out <folder> [--no-build]
 *
 * Pictures are named `<scene>-<theme>-<language>-<width>.png`; `index.txt` has one line each.
 */
import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import type { Page } from '@playwright/test';
import { addOnItsOwn } from './lib/agent-moves.ts';
import { buildApp, launchApp, ROOT, removeDir } from './lib/app.ts';
import { type SeedRoutine, seedRoutines } from './lib/schedule-seed.ts';
import { serveLive } from './lib/standin-live.ts';
import { type StandIn, startStandIn } from './lib/standin-mail.ts';
import {
  closeApp,
  createAgent,
  detailsOpen,
  opened as openedIn,
  resize,
  section,
  settle,
  until,
} from './lib/watch-run.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    out: { type: 'string' },
    'no-build': { type: 'boolean', default: false },
  },
});
if (values.out === undefined) {
  process.stderr.write('Missing --out <folder>\n');
  process.exit(2);
}
const out = resolve(values.out);
mkdirSync(out, { recursive: true });
if (!values['no-build']) buildApp();
mkdirSync(join(ROOT, '.tmp'), { recursive: true });
const say = (text: string) =>
  process.stdout.write(`${new Date().toISOString().slice(11, 19)} ${text}\n`);
const index = join(out, 'index.txt');

const SETS = [
  { theme: 'dark', language: 'en', width: 1280, height: 800 },
  { theme: 'light', language: 'es', width: 720, height: 600 },
] as const;
type Set = (typeof SETS)[number];

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

function words(set: Set) {
  const es = set.language === 'es';
  return {
    details: es ? 'Detalles' : 'Details',
    whichPart: es ? /^Qué parte/ : /^Which part/,
    score: es ? 'Marcador' : 'Score',
    price: es ? 'Precio de la bici' : 'Bike price',
    table: es ? 'Tabla de la liga' : 'League table',
    feed: es ? 'Clasificación' : 'Standings',
    routine: es ? 'Resumen de la mañana' : 'Morning summary',
    routineSays: es ? 'Contar en una línea qué hay hoy.' : 'Say in one line what is on today.',
  };
}

function routines(set: Set): SeedRoutine[] {
  const es = set.language === 'es';
  const earlier = ['ran', 'news', 'ran', 'ran', 'skipped', 'ran', 'news', 'ran', 'ran'] as const;
  return [
    {
      agent: 'Scout',
      name: es ? 'Paquete' : 'Parcel',
      instruction: es ? 'Mirar el envío de prueba.' : 'Check the stand-in parcel.',
      reason: es ? 'Saber cuándo llega' : 'Know when it arrives',
      schedule: { kind: 'interval', every: 2, unit: 'hours', from: null, to: null, days: null },
      life: { kind: 'always' },
      runs: [...earlier, 'news'],
    },
    {
      agent: 'Scout',
      name: es ? 'Gastos' : 'Expenses',
      instruction: es ? 'Sumar los gastos de prueba.' : 'Add up the stand-in expenses.',
      reason: es ? 'Cerrar la semana' : 'Close the week',
      schedule: { kind: 'daily', time: '18:00' },
      life: { kind: 'always' },
      runs: [...earlier, 'failed'],
      failure: es
        ? 'La página de prueba no cargó a tiempo'
        : 'The stand-in page did not load in time',
    },
    {
      agent: 'Scout',
      name: es ? 'Facturas' : 'Invoices',
      instruction: es ? 'Revisar las facturas de prueba.' : 'Look over the stand-in invoices.',
      reason: es ? 'No olvidar ninguna' : 'Miss none',
      schedule: { kind: 'monthly', day: 1, time: '10:00' },
      life: { kind: 'always' },
      runs: ['ran', 'news'],
    },
  ];
}

/**
 * Watches the app stopped, written while the app is closed: one on a site the person blocked
 * for Scout (with that block), one on a site that refuses the checks itself, one whose address
 * is gone; and one, switched off, whose log holds a list edit as the host now words it.
 */
function seedWatches(dataDir: string, set: Set): void {
  const w = words(set);
  const db = new DatabaseSync(join(dataDir, 'complot.db'));
  try {
    const agent = db.prepare("SELECT id FROM agents_agents WHERE name = 'Scout'").get() as {
      id: string;
    };
    const now = Date.now();
    const insert = db.prepare(
      `INSERT INTO agents_watches (id, agent_id, app_id, instruction, every_minutes, quiet_from,
         quiet_to, per_hour, acts_freely, active, seen, last_look_at, created_at, updated_at,
         kind, name, target, every_seconds, stopped)
       VALUES (?, ?, '', ?, 5, NULL, NULL, 4, 0, 0, NULL, ?, ?, ?, ?, ?, ?, 300, ?)`,
    );
    const watch = (
      name: string,
      kind: 'address' | 'app',
      target: unknown,
      stopped: unknown,
    ): string => {
      const id = randomUUID();
      insert.run(
        id,
        agent.id,
        name,
        now - 20 * MINUTE,
        now - 3 * HOUR,
        now - 20 * MINUTE,
        kind,
        name,
        JSON.stringify(target),
        stopped === null ? null : JSON.stringify(stopped),
      );
      return id;
    };
    const stop = (reason: string) => ({ reason, at: now - 20 * MINUTE, detail: null });
    watch(
      w.score,
      'address',
      { kind: 'address', url: 'https://scores.example/live.json', part: null },
      stop('blocked'),
    );
    watch(
      w.price,
      'address',
      { kind: 'address', url: 'https://shop.example/bike.json', part: null },
      stop('blocked'),
    );
    watch(
      w.feed,
      'address',
      { kind: 'address', url: 'https://league.example/old-table.json', part: 'rows' },
      stop('gone'),
    );
    const table = watch(w.table, 'app', { kind: 'app', tool: 'get_standings', args: null }, null);
    // The person blocked the score site for Scout.
    db.prepare(
      `INSERT INTO browser_site_rules (profile, origin, rule, created_at) VALUES (?, ?, 'deny', ?)`,
    ).run(`agent:${agent.id}`, 'https://scores.example', now - 4 * HOUR);
    const look = db.prepare(
      `INSERT INTO agents_watch_looks (watch_id, at, until, looks, found, outcome, reason, detail,
         thread_id) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, NULL)`,
    );
    look.run(table, now - 3 * HOUR, now - 3 * HOUR, 1, 0, 'first', null);
    look.run(table, now - 2 * HOUR, now - 55 * MINUTE, 14, 0, 'nothingNew', null);
    look.run(table, now - 50 * MINUTE, now - 50 * MINUTE, 1, 1, 'woke', 'Rovers · points 29 → 32');
  } finally {
    db.close();
  }
}

async function shot(page: Page, set: Set, scene: string, what: string): Promise<void> {
  await settle(page);
  const file = `${scene}-${set.theme}-${set.language}-${set.width}.png`;
  await page.screenshot({ path: join(out, file) });
  appendFileSync(index, `${file}: ${what}\n`);
  say(`  ${file}`);
}

async function usageScenes(page: Page, set: Set): Promise<void> {
  const popover = page.locator('.usage-popover');
  const away = async (): Promise<void> => {
    await page.mouse.move(set.width - 4, 4);
    await popover.waitFor({ state: 'detached' });
  };
  await page.evaluate(`window.location.hash = '#/dev/usage/switch'`);
  await page.locator('[data-count="six"]').click();
  const ring = (id: string) =>
    page.locator(`[data-usage-rings] .usage-indicator[data-provider="${id}"]`);
  await ring('claude').waitFor();

  // The keyboard: Tab into the row, the arrows to Grok; its underline clear of the focus ring.
  await ring('claude').focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await popover.waitFor();
  await page.keyboard.press('Tab');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await shot(
    page,
    set,
    'usage-marks',
    'Reached with the keyboard, the arrows on Grok: its mark filled and outlined by the focus ring, its underline on the row’s line below the ring, not under it',
  );
  await page.keyboard.press('Escape');
  await away();

  await ring('claude').hover();
  await popover.waitFor();
  await popover.locator('[role="tab"][data-provider="codex"]').hover();
  await page.locator('.ui-tip').waitFor();
  await shot(
    page,
    set,
    'usage-mark-name',
    'A mark in the row is named on hover, as the selector’s rail names it, once',
  );
  await away();

  await ring('opencode').hover();
  await popover.waitFor();
  await shot(
    page,
    set,
    'usage-no-figure',
    'A tool with no figure: its name as the title, then the rest of its line once (no “OpenCode usage” over “OpenCode does not report its usage”)',
  );
  await away();

  await ring('antigravity').hover();
  await popover.waitFor();
  await shot(
    page,
    set,
    'usage-not-ready',
    'A tool that is not ready: its name as the title, the reason under it without the name again, and the one action',
  );
  await away();
}

async function appScene(page: Page, set: Set, mail: StandIn, signIns: string): Promise<void> {
  await page.evaluate(`window.location.hash = '#/settings/apps'`);
  await page.locator('.ag-cell[data-service="fastmail"]').click();
  const entry = page.locator('.ag-page[data-service="fastmail"]');
  const seen = openedIn(signIns).length;
  await entry.locator('[data-action="connect"]').click();
  await until(() => openedIn(signIns).length > seen, 15_000, 'the sign-in page');
  await fetch(await mail.approve(openedIn(signIns).at(-1) as string));
  const held = entry.locator('[data-held="Fastmail"]');
  await held.and(page.locator('[data-state="connected"]')).waitFor({ timeout: 15_000 });
  // The app counts the new sign-in's tools by itself first.
  await until(async () => /4/.test((await held.textContent()) ?? ''), 15_000, 'the tools counted');
  mail.stall();
  const test = held.locator('[data-action="test"]');
  await test.click();
  await held.getByRole('alert').waitFor({ timeout: 15_000 });
  await until(
    async () => (await test.getAttribute('aria-busy')) === null,
    5_000,
    'the Test button given back',
  );
  await shot(
    page,
    set,
    'apps-test-no-answer',
    'A connected service that took the Test and never answered: after its limit the Test says “No answer in time” in place of Connected, and its button is back',
  );
  mail.release();
}

async function panelScenes(page: Page, set: Set): Promise<void> {
  const w = words(set);
  await page.locator('.ag-row', { hasText: 'Scout' }).first().click();
  await page.waitForSelector('.ag-head-name:text-is("Scout")');
  await detailsOpen(page);
  await page.getByRole('tab', { name: w.details }).click();
  await section(page, 'watches');
  const rows = page.locator('[data-section="watches"] .ag-watch');
  await until(async () => (await rows.count()) === 4, 15_000, 'the four watches');
  await page.locator('[data-action="unblock-watch"]').waitFor({ timeout: 10_000 });
  await shot(
    page,
    set,
    'watch-stopped',
    'Watches the app stopped, each with its reason and the one thing that can be done: Unblock (blocked for this agent), Remove (gone), or “Nothing to do from here” (the site refuses its checks)',
  );

  const table = rows.filter({ hasText: w.table });
  await table.locator('[data-action="watch-log"]').click();
  await page.locator('.ag-watch-log [data-outcome="woke"]').waitFor();
  await table.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  await shot(
    page,
    set,
    'watch-log',
    'A list edit in a watch’s log reads as words, “Rovers · points 29 → 32”, not as the item’s JSON (the entry is written into the data as the host now words it)',
  );
  await table.locator('[data-action="watch-log"]').click();

  // The new-watch form: its line on what the agent makes when asked, then the parts of an address.
  await section(page, 'watches');
  await addOnItsOwn(page, 'event');
  const form = page.locator('[data-form="watch"]');
  await form.waitFor();
  const live = await serveLive();
  try {
    await form.locator('[data-field="url"]').fill(live.json);
    await shot(
      page,
      set,
      'watch-form',
      'The new-watch form: under What to watch, one line says a page in its browser or an app’s tool is asked of the agent',
    );
    await form.locator('[data-action="read-address"]').click();
    const which = form.getByRole('button', { name: w.whichPart });
    await until(async () => (await which.count()) === 1, 20_000, 'the parts read');
    await which.click();
    await page.locator('.ui-menu-detail').first().waitFor();
    await shot(
      page,
      set,
      'watch-parts',
      'The “Which part” list: each part leads with what it holds now, where it is in the data after it in the second ink',
    );
    await page.keyboard.press('Escape');
  } finally {
    await live.close();
  }
  await page.keyboard.press('Escape');
  await form.waitFor({ state: 'detached' });

  // The panel's routine form: a dialog with the window's room.
  await section(page, 'routines');
  await addOnItsOwn(page, 'time');
  const dialog = page.locator('.ag-routine-dialog');
  await dialog.waitFor();
  await dialog.locator('.ag-routine-form input').first().fill(w.routine);
  await dialog.locator('.ag-routine-form textarea').fill(w.routineSays);
  await shot(
    page,
    set,
    'routine-dialog',
    'The side panel’s routine form is a dialog, as the watch form is: the window’s room, its fields in sight, Save at the foot',
  );
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });

  // Unblock, pressed: the block on the score site is lifted and the watch is on again.
  const score = rows.filter({ hasText: w.score });
  await score.locator('[data-action="unblock-watch"]').click();
  await until(
    async () => (await score.getAttribute('data-state')) === 'on',
    10_000,
    'the unblocked watch on again',
  );
  say('  Unblock turned the watch on');

  // The Schedule's Before rows.
  await page.locator('[data-action="open-schedule"]').click();
  await page.waitForSelector('.sc-screen[data-ready]');
  await page
    .locator('.sc-part[data-part="before"]')
    .evaluate((element) => element.scrollIntoView({ block: 'start' }));
  await shot(
    page,
    set,
    'before-rows',
    'Before: each row’s sentence on one line; the marks take the room left beside it, the newest kept (ten runs do not all fit)',
  );
}

const signInsOf = (work: string) => join(work, 'sign-ins.txt');

try {
  for (const set of SETS) {
    say(`${set.theme} ${set.language} ${set.width}`);
    const work = mkdtempSync(join(ROOT, '.tmp', 'polish-panels-shots-'));
    const dataDir = join(work, 'data');
    const signIns = signInsOf(work);
    const mail = await startStandIn({
      name: 'Mail stand-in',
      seed: [{ from: 'ada@example.com', subject: 'Lunch', body: 'Noon?' }],
    });
    const launch = () =>
      launchApp({
        dataDir,
        settings: {
          'appearance.theme': set.theme,
          'general.language': set.language,
          'workspace.section': 'agents',
          'workspace.agentsPanelOpen': true,
        },
        env: {
          COMPLOT_TEST_SIGNIN_FILE: signIns,
          COMPLOT_TEST_APP_ADDRESSES: JSON.stringify({ fastmail: mail.url }),
        },
      });
    try {
      let { app, page } = await launch();
      page.on('pageerror', (error) => say(`  [page error] ${error.message}`));
      await resize(app, set.width, set.height);
      await page.waitForFunction((wanted) => window.innerWidth === wanted, set.width);
      await page.waitForSelector('.ag-starts[data-ready]');
      await createAgent(page, 'Scout', set.language === 'es' ? 'Sigue cosas' : 'Follows things');
      await usageScenes(page, set);
      await appScene(page, set, mail, signIns);
      await closeApp(app, page);

      seedWatches(dataDir, set);
      say(`  ${seedRoutines(dataDir, routines(set))} routines written`);
      ({ app, page } = await launch());
      page.on('pageerror', (error) => say(`  [page error] ${error.message}`));
      await resize(app, set.width, set.height);
      await page.waitForFunction((wanted) => window.innerWidth === wanted, set.width);
      await panelScenes(page, set);
      await closeApp(app, page);
    } finally {
      await mail.close();
      removeDir(work);
    }
  }
} catch (error) {
  say(`failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
  process.exitCode = 1;
}
say('done');
