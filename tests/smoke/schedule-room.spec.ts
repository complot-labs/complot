import { appendFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { type ElectronApplication, expect, type Page, test } from '@playwright/test';
import { hostPid, launchApp, ROOT, removeDir, untilGone } from '../../scripts/lib/app.ts';
import {
  type SeedRoutine,
  seedRoutines,
  seedStaleWatches,
} from '../../scripts/lib/schedule-seed.ts';

/**
 * A routine's life in the real Agents room, with the demo tool and invented routines: a dated
 * routine ends by itself (no model turn) and its ended line is drawn once, with no bell and no
 * bubble saying it again; a temporary routine that kept finding nothing asks "Keep it?" once,
 * and Keep reads "Kept" while End ends it, in the same shape as every end, with Start again; a
 * routine its agent ended comes back with Start again, and one whose date passed asks for a new
 * end right where Start again was pressed, then runs again. A watch until something happens
 * whose address said the same for eight days asks "Keep watching?" once, with no turn: Keep
 * keeps it, End ends it in the same shape as every end.
 *
 * `SCHEDULE_ROOM_PAIRS` (`dark-en,light-es`) picks the looks; `SCHEDULE_ROOM_SHOTS` (a folder)
 * also takes pictures, English at 1280×800 and Spanish at 720×600, one index line each. Every wait is for something the room shows.
 */

type Language = 'en' | 'es';

const WORDS = {
  en: {
    name: 'Name',
    role: 'Role',
    instructions: 'Instructions',
    ended: (name: string) => `Ended · ${name}`,
    kept: 'Kept',
    endedByYou: 'You ended it',
    always: 'Always',
    startAgain: 'Start again',
    tickets: 'Ticket sale',
    orders: 'Order check',
    prices: 'Price check',
    parcels: 'Parcel check',
    parcelsWords: 'every parcel has arrived',
    parcelsEnd: 'Every parcel has arrived',
    stillWatching: (name: string) => `Keep watching “${name}”?`,
    stoppedWatching: (name: string) => `Stopped watching ${name}`,
    quietWatch: 'Nothing it follows has changed in 8 days',
    watchKept: 'Refund status',
    watchEnds: 'Delivery page',
    refundWhen: 'the refund is paid',
    deliveryWhen: 'the parcel is delivered',
  },
  es: {
    name: 'Nombre',
    role: 'Rol',
    instructions: 'Instrucciones',
    ended: (name: string) => `Terminada · ${name}`,
    kept: 'Se mantiene',
    endedByYou: 'Se terminó a mano',
    always: 'Siempre',
    startAgain: 'Volver a empezar',
    tickets: 'Venta de entradas',
    orders: 'Revisar pedidos',
    prices: 'Revisar precios',
    parcels: 'Revisar paquetes',
    parcelsWords: 'lleguen todos los paquetes',
    parcelsEnd: 'Llegaron todos los paquetes',
    stillWatching: (name: string) => `¿Seguir vigilando «${name}»?`,
    stoppedWatching: (name: string) => `Dejó de vigilar ${name}`,
    quietWatch: 'Lo que sigue no cambió en 8 días',
    watchKept: 'Estado del reembolso',
    watchEnds: 'Página de la entrega',
    refundWhen: 'se pague el reembolso',
    deliveryWhen: 'se entregue el paquete',
  },
} as const;

const pad = (value: number): string => String(value).padStart(2, '0');

/** The local minute a minute or so from now: an `until` life ends at the end of it. */
function soonMinute(): string {
  const at = new Date(Date.now() + 45_000);
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

function routines(language: Language): SeedRoutine[] {
  const w = WORDS[language];
  const es = language === 'es';
  return [
    {
      agent: 'Keeper',
      name: w.tickets,
      instruction: es
        ? 'Mira si quedan entradas para el concierto.'
        : 'Look whether concert tickets are left.',
      reason: es ? 'Mientras dure la venta' : 'While the sale lasts',
      schedule: { kind: 'daily', time: '09:00' },
      life: { kind: 'until', at: soonMinute() },
    },
    {
      agent: 'Keeper',
      name: w.orders,
      instruction: es ? 'Mira si cambió algún pedido.' : 'Look whether any order changed.',
      reason: es ? 'Hasta que lleguen los pedidos' : 'Until the orders arrive',
      schedule: { kind: 'daily', time: '08:00' },
      life: { kind: 'when', condition: es ? 'lleguen los pedidos' : 'the orders arrive' },
      quiet: { days: 8, runs: 6 },
    },
    {
      agent: 'Keeper',
      name: w.prices,
      instruction: es
        ? 'Mira si bajó el precio de la lámpara.'
        : 'Look whether the lamp is cheaper.',
      reason: es ? 'Hasta comprar la lámpara' : 'Until the lamp is bought',
      schedule: { kind: 'daily', time: '10:00' },
      life: { kind: 'when', condition: es ? 'se compre la lámpara' : 'the lamp is bought' },
      quiet: { days: 9, runs: 6 },
    },
    {
      agent: 'Keeper',
      name: w.parcels,
      instruction: es
        ? `Mira si ya ${w.parcelsEnd.toLowerCase()} y termina cuando sea así.`
        : `Look whether ${w.parcelsWords}, and end it when so.`,
      reason: es ? 'Hasta que lleguen los paquetes' : 'Until the parcels arrive',
      schedule: { kind: 'daily', time: '11:00' },
      life: { kind: 'when', condition: w.parcelsWords },
    },
  ];
}

const room = '.ag-room';

// Every action gives up after a while: a hang says where it is, not only that time ran out.
test.use({ actionTimeout: 30_000 });

const started = Date.now();
/** One line per stage, with the seconds since the start: where a slow run spent its time. */
const note = (what: string): void => {
  process.stdout.write(`[${Math.round((Date.now() - started) / 1000)} s] ${what}\n`);
};

async function idle(page: Page): Promise<void> {
  await expect(page.locator(`${room}[data-busy]`)).toHaveCount(0, { timeout: 120_000 });
}

/** Quiet for a few seconds in a row: no turn running, none about to start. */
async function settled(page: Page): Promise<void> {
  let quietSince = Date.now();
  const until = Date.now() + 120_000;
  while (Date.now() < until) {
    if ((await page.locator(`${room}[data-busy]`).count()) > 0) quietSince = Date.now();
    else if (Date.now() - quietSince >= 3000) return;
    await page.waitForTimeout(250);
  }
  throw new Error('the room never went quiet');
}

/**
 * Closes the app and waits for its host to be gone (the routines are written into its database
 * next). A close that does not end in a minute is ended: this test's own app, by its pid.
 */
async function closeApp(app: ElectronApplication): Promise<void> {
  const host = await hostPid(app).catch(() => undefined);
  const main = app.process().pid;
  const closed = await Promise.race([
    app.close().then(
      () => true,
      () => true,
    ),
    new Promise<boolean>((done) => setTimeout(() => done(false), 60_000)),
  ]);
  if (!closed) {
    note('the app did not close in a minute: ending it');
    if (main !== undefined) process.kill(main);
  }
  await untilGone(host, 30_000);
}

async function resize(app: ElectronApplication, width: number, height: number): Promise<void> {
  await app.evaluate(
    ({ BrowserWindow }, size) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (!win) return;
      win.unmaximize();
      win.setSize(size.width, size.height);
      win.center();
    },
    { width, height },
  );
}

/** Runs a routine now from the schedule, waits for its run to end, and goes back to the room. */
async function runNow(page: Page, name: string): Promise<void> {
  note(`run now: ${name}`);
  await page.locator('[data-action="open-schedule"]').click();
  await expect(page.locator('.sc-screen')).toHaveAttribute('data-ready', '');
  const row = page.locator('.sc-row', { hasText: name }).first();
  await row.locator('.sc-row-hit').click();
  await row.locator('[data-action="run-now"]').click();
  await expect(page.locator('.sc-row[data-now]', { hasText: name })).toHaveCount(1);
  await expect(page.locator('.sc-row[data-now]')).toHaveCount(0, { timeout: 120_000 });
  note(`ran: ${name}`);
  await page.locator('.ag-row', { hasText: 'Keeper' }).locator('.ag-row-hit').click();
  await expect(page.locator('.sc-screen')).toHaveCount(0);
  await idle(page);
}

const pairs = (process.env.SCHEDULE_ROOM_PAIRS ?? 'dark-en')
  .split(',')
  .map((pair) => pair.trim().split('-') as ['dark' | 'light', Language]);
const shotsDir = process.env.SCHEDULE_ROOM_SHOTS;

/** An address on this computer that says the same thing on every look. */
async function serveStill(): Promise<{ server: Server; url: string }> {
  const server = createServer((_request, response) => {
    response
      .writeHead(200, { 'content-type': 'application/json' })
      .end(JSON.stringify({ status: 'In transit' }));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as AddressInfo;
  return { server, url: `http://127.0.0.1:${port}` };
}

/** What each picture shows, for its index line. */
const SCENES = {
  'watch-ask':
    'A watch until something happens that saw nothing for 8 days asks once, with no turn: “Keep watching …?”, why in one line, Keep and End',
  ended:
    'A dated routine ended by itself: one ended line, its glyph, why from a capital, when once, Start again',
  keep: 'A temporary routine that kept finding nothing asks once: Keep or End, with what it waits for and how long nothing came',
  kept: 'Kept: the card settles into one line',
  end: 'The person’s own End is an end like any other: glyph, “You ended it”, when, Start again',
  'agent-ended':
    'The agent ended it with a fact (“Every parcel has arrived”); the run’s own words below, no canned text',
  'started-again': 'Started again from the room: due again in Next, gone from Ended',
  'schedule-ended':
    'Ended in the schedule: the name alone, why and when once, Start again, the 30-day note',
  'date-passed':
    'Start again on a passed date asks in place for a new end: a date, Always, or Until; no toast',
  'date-restarted': 'Given a new end (Always), it runs again: back in Next',
} as const;

for (const [theme, language] of pairs) {
  test(`a routine's life reads in the room (${theme}, ${language})`, async () => {
    test.setTimeout(600_000);
    const w = WORDS[language];
    mkdirSync(join(ROOT, '.tmp'), { recursive: true });
    const work = mkdtempSync(join(ROOT, '.tmp', 'schedule-room-'));
    const dataDir = join(work, 'data');
    const settings = {
      'workspace.section': 'agents',
      'general.language': language,
      'appearance.theme': theme,
      'workspace.agentsPanelOpen': false,
    };
    let app: ElectronApplication | undefined;
    const still = await serveStill();
    try {
      // 1. An agent, then its routines written while the app is closed.
      note('first launch');
      // Its first words fit it, never the demo's canned text.
      const greeting = {
        [language === 'es'
          ? 'Preséntate en una o dos frases'
          : 'Introduce yourself in a sentence or two']:
          language === 'es'
            ? 'say Hola. ¿Qué pedidos hay que seguir?'
            : 'say Hello. Which orders should I keep an eye on?',
      };
      let launched = await launchApp({
        dataDir,
        settings,
        env: { COMPLOT_TEST_DEMO_CALLS: JSON.stringify(greeting) },
      });
      app = launched.app;
      let page = launched.page;
      await page.locator('[data-action="new-agent"]').click();
      const form = page.locator('[data-form="create-agent"]');
      await form.getByLabel(w.name, { exact: true }).fill('Keeper');
      await form.getByLabel(w.role, { exact: true }).fill(language === 'es' ? 'Pedidos' : 'Orders');
      await form.getByLabel(w.instructions).fill('Be brief.');
      await form.locator('[data-action="create"]').click();
      await expect(page.locator('.ag-head-name')).toHaveText('Keeper');
      await idle(page);
      await settled(page);
      note('closing');
      await closeApp(app);
      app = undefined;
      expect(seedRoutines(dataDir, routines(language))).toBe(4);
      expect(
        seedStaleWatches(dataDir, 'Keeper', [
          {
            name: w.watchKept,
            url: `${still.url}/refund.json`,
            condition: w.refundWhen,
            // How the app reads that JSON: one `path: value` line.
            text: 'status: In transit',
          },
          {
            name: w.watchEnds,
            url: `${still.url}/delivery.json`,
            condition: w.deliveryWhen,
            // How the app reads that JSON: one `path: value` line.
            text: 'status: In transit',
          },
        ]),
      ).toBe(2);
      note('routines and watches written; second launch');

      launched = await launchApp({
        dataDir,
        settings,
        env: {
          // The parcel check's run ends its own routine, as an agent would; every run says
          // what it found, never the demo's canned text.
          COMPLOT_TEST_DEMO_CALLS: JSON.stringify({
            ...greeting,
            [language === 'es' ? w.parcelsEnd.toLowerCase() : w.parcelsWords]: [
              `call complot-routines.end_routine {"reason":"${w.parcelsEnd}"}`,
              language === 'es'
                ? 'say Los dos paquetes se entregaron esta mañana.'
                : 'say Both parcels were delivered this morning.',
            ].join('\n'),
            [language === 'es'
              ? 'Mira si cambió algún pedido.'
              : 'Look whether any order changed.']:
              language === 'es'
                ? 'say Ningún pedido cambió desde ayer.'
                : 'say No order changed since yesterday.',
            [language === 'es'
              ? 'Mira si bajó el precio de la lámpara.'
              : 'Look whether the lamp is cheaper.']:
              language === 'es'
                ? 'say La lámpara sigue al mismo precio.'
                : 'say The lamp still costs the same.',
          }),
        },
      });
      app = launched.app;
      page = launched.page;
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await resize(app, 1280, 800);
      await page.locator('.ag-row', { hasText: 'Keeper' }).locator('.ag-row-hit').click();
      await expect(page.locator('.ag-head-name')).toHaveText('Keeper');
      const shoot = async (scene: keyof typeof SCENES): Promise<void> => {
        if (shotsDir === undefined || app === undefined) return;
        mkdirSync(shotsDir, { recursive: true });
        const [width, height] = language === 'es' ? [720, 600] : [1280, 800];
        await resize(app, width, height);
        // The thread paints what comes into view a moment later (content-visibility).
        await page.waitForTimeout(1200);
        const file = `life-${scene}-${theme}-${language}-${width}.png`;
        await page.screenshot({ path: join(shotsDir, file) });
        appendFileSync(join(shotsDir, 'index.txt'), `${file}: ${SCENES[scene]}\n`);
        await resize(app, 1280, 800);
      };
      const endedLine = (name: string) =>
        page.locator(`${room} .ab-ended`, { has: page.getByText(w.ended(name), { exact: true }) });

      await test.step('a watch that saw nothing for days asks once; Keep keeps it, End ends it', async () => {
        note('a watch that saw nothing for days asks once');
        const cards = page.locator(`${room} .ab-keep[data-kind="watch"]`);
        // Each asks once, as soon as its look finds nothing new; no turn is spent on it.
        await expect(cards).toHaveCount(2, { timeout: 60_000 });
        const kept = cards.filter({ hasText: w.stillWatching(w.watchKept) });
        const ends = cards.filter({ hasText: w.stillWatching(w.watchEnds) });
        await expect(kept).toHaveCount(1);
        await expect(ends).toHaveCount(1);
        await expect(kept.locator('.ab-keep-why')).toHaveText(w.quietWatch);
        await expect(page.locator(`${room}[data-busy]`)).toHaveCount(0);
        await shoot('watch-ask');
        await kept.locator('[data-choice="keep"]').click();
        await expect(
          page
            .locator(`${room} .th-row[data-settled]`, { hasText: w.watchKept })
            .locator('.th-row-name'),
        ).toHaveText(w.kept);
        await ends.locator('[data-choice="end"]').click();
        // The one shape of an end: its glyph, whose words, why, Start again and the time.
        const line = page.locator(`${room} .ab-ended[data-kind="watch"]`, {
          has: page.getByText(w.stoppedWatching(w.watchEnds), { exact: true }),
        });
        await expect(line).toHaveCount(1);
        await expect(line.locator('.ab-ended-reason')).toContainText(w.endedByYou);
        await expect(line.locator('[data-action="start-again"]:visible')).toHaveCount(1);
        await expect(cards).toHaveCount(0);
        // Asked once: nothing asks again (the next look is a day away; the unit test covers it).
        await expect(page.locator(`${room} .ab-keep`)).toHaveCount(0);
      });

      await test.step('a dated routine ends by itself, said once', async () => {
        note('a dated routine ends by itself, said once');
        await expect(endedLine(w.tickets)).toHaveCount(1, { timeout: 180_000 });
        // No model turn: the room is not working, and nothing else says the same.
        await expect(page.locator(`${room}[data-busy]`)).toHaveCount(0);
        await expect(page.locator(`${room} .ab-told`, { hasText: w.tickets })).toHaveCount(0);
        await expect(page.locator(`${room} .ab-bubble`, { hasText: w.tickets })).toHaveCount(0);
        const told = await app?.evaluate(
          (_electron, name) =>
            (globalThis.__complotNotify?.shown ?? []).filter((shown) => shown.body.includes(name))
              .length,
          w.tickets,
        );
        expect(told ?? 0).toBeLessThanOrEqual(1);
        await shoot('ended');
      });

      await test.step('a temporary routine that kept finding nothing asks once; Keep keeps it', async () => {
        note('a temporary routine that kept finding nothing asks once; Keep keeps it');
        await runNow(page, w.orders);
        const card = page.locator(`${room} .ab-keep`);
        await expect(card).toHaveCount(1, { timeout: 30_000 });
        await shoot('keep');
        await card.locator('[data-choice="keep"]').click();
        const settled = page.locator(`${room} .th-row[data-settled]`, { hasText: w.orders });
        await expect(settled.locator('.th-row-name')).toHaveText(w.kept);
        await expect(card).toHaveCount(0);
        await shoot('kept');
      });

      await test.step('End ends it', async () => {
        note('End ends it');
        await runNow(page, w.prices);
        const card = page.locator(`${room} .ab-keep`);
        await expect(card).toHaveCount(1, { timeout: 30_000 });
        await card.locator('[data-choice="end"]').click();
        // The person's own End is an end like any other: its glyph, why, and Start again.
        const line = endedLine(w.prices);
        await expect(line).toHaveCount(1);
        await expect(line.locator('.ab-ended-reason')).toContainText(w.endedByYou);
        await expect(line.locator('[data-action="start-again"]:visible')).toHaveCount(1);
        await expect(card).toHaveCount(0);
        await shoot('end');
        await page.locator('[data-action="open-schedule"]').click();
        // Under the Ended heading, its name alone.
        await expect(
          page.locator('.sc-part[data-part="ended"] .sc-row-name', { hasText: w.prices }),
        ).toHaveText(w.prices);
        await page.locator('.ag-row', { hasText: 'Keeper' }).locator('.ag-row-hit').click();
      });

      await test.step('a routine its agent ended comes back with Start again', async () => {
        note('a routine its agent ended comes back with Start again');
        await runNow(page, w.parcels);
        const line = endedLine(w.parcels);
        await expect(line).toHaveCount(1, { timeout: 30_000 });
        // Its reason once, from a capital, a fact.
        await expect(line.locator('.ab-ended-reason')).toContainText(w.parcelsEnd);
        await shoot('agent-ended');
        await line.locator('[data-action="start-again"]:visible').click();
        await page.locator('[data-action="open-schedule"]').click();
        await expect(
          page.locator('.sc-part[data-part="next"] .sc-row', { hasText: w.parcels }),
        ).toHaveCount(1);
        await expect(
          page.locator('.sc-part[data-part="ended"] .sc-row', { hasText: w.parcels }),
        ).toHaveCount(0);
        // Started again, it is due again: the picture says so.
        await shoot('started-again');
        await page.locator('.ag-row', { hasText: 'Keeper' }).locator('.ag-row-hit').click();
      });

      await test.step('one whose date passed asks for a new end where it was pressed', async () => {
        note('one whose date passed asks for a new end where it was pressed');
        await page.locator('[data-action="open-schedule"]').click();
        await expect(page.locator('.sc-screen')).toHaveAttribute('data-ready', '');
        await expect(
          page.locator('.sc-part[data-part="ended"] .sc-row-name', { hasText: w.tickets }),
        ).toHaveText(w.tickets);
        await shoot('schedule-ended');
        await page.locator('.ag-row', { hasText: 'Keeper' }).locator('.ag-row-hit').click();
        await endedLine(w.tickets).locator('[data-action="start-again"]:visible').click();
        // No toast, no other screen: the new end is asked right there.
        const asked = page.locator('[data-form="new-end"]');
        await expect(asked).toBeVisible();
        await expect(page.locator('.ui-toast')).toHaveCount(0);
        await shoot('date-passed');
        if (!(await asked.isVisible())) {
          await endedLine(w.tickets).locator('[data-action="start-again"]:visible').click();
        }
        await asked.getByRole('radio', { name: w.always }).click();
        await asked.locator('[data-action="start-with-end"]').click();
        await expect(asked).toHaveCount(0);
        await page.locator('[data-action="open-schedule"]').click();
        await expect(
          page.locator('.sc-part[data-part="next"] .sc-row', { hasText: w.tickets }),
        ).toHaveCount(1);
        await shoot('date-restarted');
      });

      expect(errors).toEqual([]);
    } finally {
      if (app !== undefined) await closeApp(app).catch(() => undefined);
      await new Promise<void>((done) => still.server.close(() => done()));
      removeDir(work);
    }
  });
}
