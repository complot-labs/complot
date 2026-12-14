/**
 * Routines and their runs written straight into a closed app's data folder, for the schedule's
 * pictures and measurements: a dozen things across three agents (every kind of schedule, a
 * window, a date end, a condition, another time zone, a paused one, an ended one) with runs
 * that ran, had news, failed and were skipped. Invented names and stand-in words only.
 *
 * The agents are made through the app first (they need their conversations); this only adds
 * what they have scheduled. Times are around the moment it is called, in this computer's zone.
 */
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { occurrences } from '../../src/host/agents/schedule.ts';
import type { RoutineSchedule } from '../../src/shared/agents';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export type SeedSchedule =
  | { readonly kind: 'once'; readonly at: string }
  | { readonly kind: 'daily'; readonly time: string }
  | { readonly kind: 'weekly'; readonly days: readonly number[]; readonly time: string }
  | { readonly kind: 'monthly'; readonly day: number; readonly time: string }
  | {
      readonly kind: 'interval';
      readonly every: number;
      readonly unit: 'minutes' | 'hours';
      readonly from: string | null;
      readonly to: string | null;
      readonly days: readonly number[] | null;
    }
  | { readonly kind: 'cron'; readonly expression: string };

export type SeedLife =
  | { readonly kind: 'always' }
  | { readonly kind: 'until'; readonly at: string }
  | { readonly kind: 'when'; readonly condition: string };

export type SeedRun = 'ran' | 'news' | 'failed' | 'skipped';

export interface SeedRoutine {
  readonly agent: string;
  readonly name: string;
  readonly instruction: string;
  readonly reason: string;
  readonly schedule: SeedSchedule;
  readonly life: SeedLife | null;
  readonly timeZone?: string;
  readonly paused?: boolean;
  readonly ended?: { readonly by: 'date' | 'agent' | 'person'; readonly reason: string };
  /**
   * Oldest first, at the routine's own last times before now (or before it ended): a run every
   * two hours ran within the last two, and the panel and Before read the same last run.
   */
  readonly runs?: readonly SeedRun[];
  /** Nothing to tell for this many days and runs (the question "keep it?" counts them). */
  readonly quiet?: { readonly days: number; readonly runs: number };
  /** What a failed run says, in the language of the pictures. */
  readonly failure?: string;
}

const pad = (value: number): string => String(value).padStart(2, '0');

/** `YYYY-MM-DD` of a local day `days` from today. */
export function localDay(days: number, from = Date.now()): string {
  const date = new Date(from);
  const day = new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
  return `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;
}

const REASONS: Readonly<Record<SeedRun, string | null>> = {
  ran: null,
  news: null,
  failed: 'The stand-in page did not load',
  skipped: null,
};

/** The dozen of the pictures, for agents named Scout, Ledger and Courier. */
export function dozen(language: 'en' | 'es' = 'en'): SeedRoutine[] {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const w = (en: string, es: string): string => (language === 'es' ? es : en);
  return [
    {
      agent: 'Scout',
      name: w('Morning brief', 'Resumen de la mañana'),
      instruction: w(
        'Read the stand-in news site and tell me what changed overnight.',
        'Leer el sitio de noticias de prueba y contar qué cambió durante la noche.',
      ),
      reason: w('Start the day knowing what changed', 'Empezar el día sabiendo qué cambió'),
      schedule: { kind: 'daily', time: '08:30' },
      life: { kind: 'always' },
      runs: ['ran', 'news', 'ran', 'ran', 'news', 'ran', 'ran'],
    },
    {
      agent: 'Scout',
      name: w('Headlines check', 'Titulares'),
      instruction: w(
        'Look at the stand-in front page for a new headline about the vote count.',
        'Mirar la portada de prueba por un titular nuevo sobre el recuento.',
      ),
      reason: w(
        'Catch the count as it comes in during the day',
        'Seguir el recuento a lo largo del día',
      ),
      schedule: {
        kind: 'interval',
        every: 30,
        unit: 'minutes',
        from: '09:00',
        to: '17:00',
        days: [1, 2, 3, 4, 5],
      },
      life: { kind: 'when', condition: w('the vote count is final', 'termine el recuento') },
      runs: ['ran', 'ran', 'skipped', 'news', 'ran', 'skipped', 'ran', 'ran', 'news', 'ran'],
    },
    {
      agent: 'Scout',
      name: w('Weekly digest', 'Resumen semanal'),
      instruction: w(
        'Write a short digest of the week from the stand-in sites.',
        'Escribir un resumen corto de la semana con los sitios de prueba.',
      ),
      reason: w('One look back at the week', 'Una mirada a la semana'),
      schedule: { kind: 'weekly', days: [5], time: '17:00' },
      life: { kind: 'always' },
      runs: ['ran', 'news'],
    },
    {
      agent: 'Scout',
      name: w('Match tracker', 'Partido'),
      instruction: w(
        'Check the stand-in scores page and tell me the result of tonight’s match.',
        'Mirar la página de resultados de prueba y decir cómo salió el partido de esta noche.',
      ),
      reason: w('Follow the final week of the cup', 'Seguir la última semana de la copa'),
      schedule: { kind: 'daily', time: '20:00' },
      life: { kind: 'until', at: `${localDay(5)}T23:59` },
      runs: ['news', 'ran', 'news'],
    },
    {
      agent: 'Ledger',
      name: w('Expense summary', 'Gastos'),
      instruction: w(
        'Add up the stand-in receipts folder and tell me the total.',
        'Sumar la carpeta de recibos de prueba y decir el total.',
      ),
      reason: w('Keep spending in view', 'Tener los gastos a la vista'),
      schedule: { kind: 'weekly', days: [1, 3, 5], time: '18:00' },
      life: { kind: 'always' },
      runs: ['ran', 'ran', 'failed', 'ran', 'news', 'failed'],
      failure: w('The stand-in page did not load', 'La página de prueba no cargó'),
    },
    {
      agent: 'Ledger',
      name: w('Invoice reminder', 'Facturas'),
      instruction: w(
        'Remind me which stand-in invoices are still open.',
        'Recordar qué facturas de prueba siguen abiertas.',
      ),
      reason: w('Nothing unpaid slips past the first', 'Que nada quede sin pagar el día 1'),
      schedule: { kind: 'monthly', day: 1, time: '10:00' },
      life: { kind: 'always' },
      runs: ['news'],
    },
    {
      agent: 'Ledger',
      name: w('Budget check', 'Presupuesto'),
      instruction: w(
        'Compare this week’s spending with the plan and say if it is over.',
        'Comparar los gastos de la semana con el plan y decir si se pasan.',
      ),
      reason: w('Stay inside the month’s plan', 'No salirse del plan del mes'),
      schedule: { kind: 'daily', time: '12:30' },
      life: { kind: 'always' },
      runs: ['ran', 'ran', 'ran', 'skipped', 'ran'],
    },
    {
      agent: 'Ledger',
      name: w('Bet settlement', 'Apuestas'),
      instruction: w(
        'Check the stand-in results page and say which of the four bets settled.',
        'Mirar la página de resultados de prueba y decir cuáles de las cuatro apuestas se cerraron.',
      ),
      reason: w('Know when the four bets pay out', 'Saber cuándo pagan las cuatro apuestas'),
      schedule: { kind: 'daily', time: '21:00' },
      life: {
        kind: 'when',
        condition: w('the four bets are settled', 'se cierren las cuatro apuestas'),
      },
      runs: ['ran', 'news', 'ran'],
    },
    {
      agent: 'Ledger',
      name: w('Filing deadline', 'Presentación'),
      instruction: w(
        'Remind me to send the stand-in filing.',
        'Recordar enviar la presentación de prueba.',
      ),
      reason: w('The filing is due that day', 'La presentación vence ese día'),
      schedule: { kind: 'once', at: `${localDay(3)}T11:00` },
      life: { kind: 'until', at: `${localDay(3)}T11:00` },
    },
    {
      agent: 'Courier',
      name: w('Package watch', 'Paquete'),
      instruction: w(
        'Look at the stand-in tracking page and say if it moved.',
        'Mirar la página de seguimiento de prueba y decir si se movió.',
      ),
      reason: w('Know the moment the package arrives', 'Saber en cuanto llegue el paquete'),
      schedule: { kind: 'interval', every: 2, unit: 'hours', from: null, to: null, days: null },
      life: { kind: 'when', condition: w('the package arrives', 'llegue el paquete') },
      runs: ['ran', 'ran', 'news', 'ran', 'ran', 'ran', 'skipped', 'ran'],
    },
    {
      agent: 'Courier',
      name: w('Return window', 'Devolución'),
      instruction: w(
        'Remind me how many days are left to return the stand-in jacket.',
        'Recordar cuántos días quedan para devolver la chaqueta de prueba.',
      ),
      reason: w(
        'The jacket can go back until the window closes',
        'La chaqueta se puede devolver hasta que cierre el plazo',
      ),
      schedule: { kind: 'daily', time: '16:15' },
      life: { kind: 'until', at: `${localDay(10)}T23:59` },
      runs: ['ran', 'ran'],
    },
    {
      agent: 'Courier',
      name: w('Pickup reminder', 'Retiro'),
      instruction: w(
        'Remind me to pick up the parcel at the stand-in shop.',
        'Recordar retirar el paquete en la tienda de prueba.',
      ),
      reason: w('The shop keeps it two days', 'La tienda lo guarda dos días'),
      schedule: { kind: 'once', at: `${localDay(1)}T17:30` },
      life: { kind: 'until', at: `${localDay(1)}T17:30` },
    },
    {
      agent: 'Courier',
      name: w('Market open', 'Apertura'),
      instruction: w('Say how the stand-in index opened.', 'Decir cómo abrió el índice de prueba.'),
      reason: w('Hear the open where it happens', 'Saber cómo abre donde abre'),
      schedule: { kind: 'weekly', days: [1, 2, 3, 4, 5], time: '09:30' },
      life: { kind: 'always' },
      timeZone: zone === 'America/New_York' ? 'Europe/London' : 'America/New_York',
      runs: ['ran', 'ran', 'news'],
    },
    {
      agent: 'Courier',
      name: w('Weekend plan', 'Fin de semana'),
      instruction: w(
        'Suggest one thing to do on Saturday from the stand-in events page.',
        'Proponer algo para el sábado de la página de eventos de prueba.',
      ),
      reason: w('A plan for the weekend', 'Un plan para el fin de semana'),
      schedule: { kind: 'weekly', days: [6], time: '10:00' },
      life: { kind: 'always' },
      paused: true,
      runs: ['ran'],
    },
    {
      agent: 'Scout',
      name: w('Sale alert', 'Oferta'),
      instruction: w(
        'Tell me if the stand-in shop lowers the price of the lamp.',
        'Avisar si la tienda de prueba baja el precio de la lámpara.',
      ),
      reason: w('Buy the lamp when it is cheaper', 'Comprar la lámpara cuando esté más barata'),
      schedule: { kind: 'daily', time: '09:00' },
      life: { kind: 'until', at: `${localDay(-1)}T23:59` },
      ended: {
        by: 'date',
        reason: w(
          `It was set to run until ${new Intl.DateTimeFormat('en', { month: 'long', day: 'numeric' }).format(Date.now() - DAY)}`,
          `Estaba programada hasta el ${new Intl.DateTimeFormat('es', { day: 'numeric', month: 'long' }).format(Date.now() - DAY)}`,
        ),
      },
      runs: ['ran', 'ran', 'news'],
    },
  ];
}

/**
 * What each of the dozen says when it runs in a picture, word for word (the demo tool's `say`
 * line): a run shows an answer that fits it, never the demo's canned text. Keyed on the
 * routine's instruction, which every run's prompt carries; given to the app as
 * `COMPLOT_TEST_DEMO_CALLS`.
 */
export function runAnswers(language: 'en' | 'es' = 'en'): Record<string, string> {
  const w = (en: string, es: string): string => (language === 'es' ? es : en);
  const said: Record<string, string> = {
    'Morning brief': w(
      'Overnight the stand-in news site added two stories: the council vote moved to Thursday, and the river path reopens next week.',
      'Durante la noche el sitio de prueba sumó dos noticias: la votación del concejo pasó al jueves y el camino del río reabre la semana que viene.',
    ),
    'Headlines check': w(
      'No new headline about the vote count since the last check.',
      'No hay un titular nuevo sobre el recuento desde la última vez.',
    ),
    'Weekly digest': w(
      'This week on the stand-in sites: the vote count started, the market closed higher, and the library extended its hours.',
      'Esta semana en los sitios de prueba: empezó el recuento, el mercado cerró en alza y la biblioteca amplió su horario.',
    ),
    'Match tracker': w(
      'Tonight’s match ended 2–1 for Stand-in United.',
      'El partido de esta noche terminó 2 a 1 para Stand-in United.',
    ),
    'Expense summary': w(
      'The receipts folder adds up to 412.80 this week, 38 more than last week.',
      'La carpeta de recibos suma 412,80 esta semana, 38 más que la anterior.',
    ),
    'Invoice reminder': w(
      'Two stand-in invoices are still open: number 1042 and number 1047.',
      'Siguen abiertas dos facturas de prueba: la 1042 y la 1047.',
    ),
    'Budget check': w(
      'Spending is at 61% of the month’s plan with half the month gone: inside the plan.',
      'El gasto va por el 61 % del plan del mes con medio mes cumplido: dentro del plan.',
    ),
    'Bet settlement': w(
      'Two of the four bets have settled; the other two play on Saturday.',
      'Se cerraron dos de las cuatro apuestas; las otras dos se juegan el sábado.',
    ),
    'Filing deadline': w(
      'Today is the day to send the stand-in filing.',
      'Hoy hay que enviar la presentación de prueba.',
    ),
    'Package watch': w(
      'The tracking page has not moved since this morning: the parcel is still at the regional depot, last scanned at 6:40 am, and the delivery estimate still says Thursday. I will look again in two hours.',
      'La página de seguimiento no cambió desde la mañana: el paquete sigue en el depósito regional, con el último escaneo a las 6:40, y la entrega estimada sigue siendo el jueves. Vuelvo a mirar en dos horas.',
    ),
    'Return window': w(
      'Nine days are left to return the stand-in jacket.',
      'Quedan nueve días para devolver la chaqueta de prueba.',
    ),
    'Pickup reminder': w(
      'The parcel is waiting at the stand-in shop until 8:00 pm.',
      'El paquete espera en la tienda de prueba hasta las 20:00.',
    ),
    'Market open': w(
      'The stand-in index opened 0.4% higher.',
      'El índice de prueba abrió un 0,4 % arriba.',
    ),
    'Weekend plan': w(
      'Saturday: the open-air market on the stand-in events page, from 10:00 am.',
      'El sábado: la feria al aire libre de la página de eventos de prueba, desde las 10:00.',
    ),
    'Sale alert': w('The lamp is still at its full price.', 'La lámpara sigue a precio completo.'),
  };
  const table: Record<string, string> = {};
  for (const routine of dozen(language)) {
    const answer = said[routine.name] ?? said[nameIn(routine.name, language)];
    if (answer !== undefined) table[routine.instruction] = `say ${answer}`;
  }
  // The agent's first words, when it is made.
  table[w('Introduce yourself in a sentence or two', 'Preséntate en una o dos frases')] = `say ${w(
    'Hello. What should I keep an eye on first?',
    'Hola. ¿Qué es lo primero que hay que vigilar?',
  )}`;
  // A one-time note a picture makes with the screen open.
  table[w('note the order number', 'anotar el número del pedido')] = `say ${w(
    'The order number is SO-4471, from the confirmation the stand-in shop sent on Friday.',
    'El número del pedido es SO-4471, de la confirmación que mandó la tienda de prueba el viernes.',
  )}`;
  return table;
}

/** The English name of a routine of the dozen, from its name in `language`. */
function nameIn(name: string, language: 'en' | 'es'): string {
  if (language === 'en') return name;
  const en = dozen('en');
  const at = dozen('es').findIndex((routine) => routine.name === name);
  return en[at]?.name ?? name;
}

/** Fifty routines across the agents, for the measurement: every kind, spread over the day. */
export function fifty(agents: readonly string[]): SeedRoutine[] {
  const kinds: ((index: number) => SeedSchedule)[] = [
    (i) => ({ kind: 'daily', time: `${pad(6 + (i % 15))}:${pad((i * 7) % 60)}` }),
    (i) => ({ kind: 'weekly', days: [1, 3, 5], time: `${pad(7 + (i % 12))}:15` }),
    (i) => ({
      kind: 'interval',
      every: 30 + (i % 3) * 15,
      unit: 'minutes',
      from: '08:00',
      to: '18:00',
      days: null,
    }),
    (i) => ({
      kind: 'interval',
      every: 1 + (i % 4),
      unit: 'hours',
      from: null,
      to: null,
      days: null,
    }),
    (i) => ({ kind: 'cron', expression: `${(i * 5) % 60} ${8 + (i % 10)} * * 1-5` }),
    (i) => ({ kind: 'monthly', day: 1 + (i % 28), time: '10:00' }),
    (i) => ({ kind: 'once', at: `${localDay(1 + (i % 5))}T${pad(9 + (i % 8))}:00` }),
  ];
  return Array.from({ length: 50 }, (_, index) => ({
    agent: agents[index % agents.length] ?? 'Scout',
    name: `Routine ${index + 1}`,
    instruction: `Look at stand-in page ${index + 1} and say what changed.`,
    reason: 'A measurement',
    schedule: kinds[index % kinds.length]?.(index) ?? { kind: 'daily', time: '09:00' },
    life: { kind: 'always' } as SeedLife,
    runs: (['ran', 'news', 'ran', 'skipped', 'ran', 'failed', 'ran'] as const).slice(0, index % 8),
  }));
}

/** Writes routines and runs into the data folder of an app that is closed. */
export function seedRoutines(dataDir: string, routines: readonly SeedRoutine[]): number {
  const db = new DatabaseSync(join(dataDir, 'complot.db'));
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  try {
    const agents = new Map(
      (
        db.prepare('SELECT id, name FROM agents_agents').all() as { id: string; name: string }[]
      ).map((row) => [row.name, row.id]),
    );
    const routine = db.prepare(
      `INSERT INTO agents_routines (id, agent_id, name, instruction, schedule, time_zone, target,
         thread_id, active, paused_reason, created_by, anchor, next_run_at, last_run_at,
         last_outcome, failures, created_at, updated_at, briefing, reason, life, ended_at,
         ended_by, ended_reason, quiet_since, quiet_runs)
       VALUES (?, ?, ?, ?, ?, ?, 'main', NULL, ?, ?, 'agent', ?, NULL, ?, ?, 0, ?, ?, 0, ?, ?, ?,
         ?, ?, ?, ?)`,
    );
    const run = db.prepare(
      `INSERT INTO agents_runs (id, routine_id, agent_id, thread_id, turn_id, scheduled_for,
         started_at, ended_at, outcome, catch_up, missed_count, error, nothing_new, news,
         held_reason, held_since)
       VALUES (?, ?, ?, NULL, NULL, ?, ?, ?, ?, 0, 0, ?, 0, ?, ?, ?)`,
    );
    const now = Date.now();
    let written = 0;
    for (const entry of routines) {
      const agentId = agents.get(entry.agent);
      if (agentId === undefined) continue;
      const id = randomUUID();
      const timeZone = entry.timeZone ?? zone;
      // The routine's own past times, up to now or to when it ended: its runs are the last ones.
      const anchor = now - 40 * DAY - (now % HOUR);
      const until = entry.ended === undefined ? now : now - 20 * HOUR;
      const past = occurrences(
        entry.schedule as RoutineSchedule,
        timeZone,
        anchor,
        until,
        anchor,
        100_000,
      ).times;
      const wanted = entry.runs ?? [];
      const times = past.slice(-wanted.length || past.length);
      // No past time at all (a routine whose first time is still ahead): no run, not every run.
      const runs = times.length === 0 ? [] : wanted.slice(-times.length);
      const at = wanted.length === 0 ? [] : times.slice(-runs.length);
      // Made just before its first run (or a minute ago): nothing before it is due on the ruler.
      const created = at[0] === undefined ? now - MINUTE : at[0] - MINUTE;
      const lastAt = at[at.length - 1];
      const lastRun = runs[runs.length - 1];
      const last = lastAt === undefined ? null : lastRun === 'skipped' ? lastAt : lastAt + 20_000;
      routine.run(
        id,
        agentId,
        entry.name,
        entry.instruction,
        JSON.stringify(entry.schedule),
        timeZone,
        entry.paused || entry.ended ? 0 : 1,
        entry.paused ? 'person' : null,
        anchor,
        last,
        lastRun === undefined
          ? null
          : lastRun === 'failed'
            ? 'failed'
            : lastRun === 'skipped'
              ? 'skipped'
              : 'completed',
        created,
        // A paused routine was paused two days ago: its line says since when.
        entry.paused ? now - 2 * DAY : now,
        entry.reason,
        entry.life === null ? null : JSON.stringify(entry.life),
        entry.ended ? now - 20 * HOUR : null,
        entry.ended?.by ?? null,
        entry.ended?.reason ?? null,
        entry.quiet === undefined ? created : now - entry.quiet.days * DAY,
        entry.quiet?.runs ?? 0,
      );
      runs.forEach((kind, index) => {
        const due = at[index] as number;
        run.run(
          randomUUID(),
          id,
          agentId,
          due,
          kind === 'skipped' ? null : due + 20_000,
          kind === 'skipped' ? null : due + 90_000,
          kind === 'ran' || kind === 'news' ? 'completed' : kind,
          kind === 'failed' ? (entry.failure ?? REASONS.failed) : REASONS[kind],
          kind === 'news' ? 1 : 0,
          // A skipped fire records what held it back: the run before, still going.
          kind === 'skipped' ? 'running' : null,
          kind === 'skipped' ? (at[index - 1] ?? due - 30 * MINUTE) : null,
        );
      });
      written += 1;
    }
    return written;
  } finally {
    db.close();
  }
}

/**
 * A watch an agent keeps on a connected app, for the pictures of Now. The app is invented and
 * not connected: a look that comes due fails quietly ("the app is gone"), so it is set to look
 * every four hours and to have looked ten minutes ago. Written while the app is closed.
 */
export function seedWatch(
  dataDir: string,
  agent: string,
  instruction: string,
  everyMinutes = 240,
): boolean {
  const db = new DatabaseSync(join(dataDir, 'complot.db'));
  try {
    const row = db.prepare('SELECT id FROM agents_agents WHERE name = ?').get(agent) as
      | { id: string }
      | undefined;
    if (row === undefined) return false;
    const now = Date.now();
    // An address on a stand-in host, looked at 10 minutes ago: its next look is hours away, so
    // nothing is read while the pictures are taken.
    db.prepare(
      `INSERT INTO agents_watches (id, agent_id, app_id, instruction, every_minutes, quiet_from,
         quiet_to, per_hour, acts_freely, active, seen, last_look_at, created_at, updated_at,
         kind, name, target, every_seconds)
       VALUES (?, ?, '', ?, ?, NULL, NULL, 4, 0, 1, NULL, ?, ?, ?, 'address', ?, ?, ?)`,
    ).run(
      randomUUID(),
      row.id,
      instruction,
      everyMinutes,
      now - 10 * 60_000,
      now - DAY,
      now - DAY,
      instruction,
      JSON.stringify({
        kind: 'address',
        url: 'https://orders.example.com/status.json',
        part: null,
      }),
      everyMinutes * 60,
    );
    return true;
  } finally {
    db.close();
  }
}

/** A watch until something happens, written while the app is closed. */
export interface StaleWatch {
  readonly name: string;
  readonly url: string;
  /** What it waits for ("the parcel is delivered"). */
  readonly condition: string;
  /** What the address said when it began, and still says. */
  readonly text: string;
}

/**
 * Watches until something happens whose address has said the same for eight days: their next
 * look is due at once, finds nothing new, and the app asks once whether to keep each.
 */
export function seedStaleWatches(
  dataDir: string,
  agent: string,
  watches: readonly StaleWatch[],
): number {
  const db = new DatabaseSync(join(dataDir, 'complot.db'));
  try {
    const row = db.prepare('SELECT id FROM agents_agents WHERE name = ?').get(agent) as
      | { id: string }
      | undefined;
    if (row === undefined) return 0;
    const now = Date.now();
    const began = now - 8 * DAY;
    const insert = db.prepare(
      `INSERT INTO agents_watches (id, agent_id, app_id, instruction, every_minutes, quiet_from,
         quiet_to, per_hour, acts_freely, active, seen, last_look_at, created_at, updated_at,
         kind, name, target, test, every_seconds, reason, life, reading, baseline, armed,
         changed_at)
       VALUES (?, ?, '', ?, 1440, NULL, NULL, 4, 0, 1, NULL, ?, ?, ?, 'address', ?, ?, ?, 86400,
         ?, ?, ?, ?, 1, ?)`,
    );
    for (const watch of watches) {
      const reading = JSON.stringify({ text: watch.text, ids: null });
      insert.run(
        randomUUID(),
        row.id,
        `Tell me when ${watch.condition}`,
        now - 2 * DAY,
        began,
        began,
        watch.name,
        JSON.stringify({ kind: 'address', url: watch.url, part: null }),
        JSON.stringify({ kind: 'changes' }),
        `Know when ${watch.condition}`,
        JSON.stringify({ kind: 'when', condition: watch.condition }),
        reading,
        reading,
        began,
      );
    }
    return watches.length;
  } finally {
    db.close();
  }
}
