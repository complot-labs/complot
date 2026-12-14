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
  /** Oldest first, one a day back from yesterday. */
  readonly runs?: readonly SeedRun[];
  /** Nothing to tell for this many days and runs (the question "keep it?" counts them). */
  readonly quiet?: { readonly days: number; readonly runs: number };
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
export function dozen(): SeedRoutine[] {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return [
    {
      agent: 'Scout',
      name: 'Morning brief',
      instruction: 'Read the stand-in news site and tell me what changed overnight.',
      reason: 'Start the day knowing what changed',
      schedule: { kind: 'daily', time: '08:30' },
      life: { kind: 'always' },
      runs: ['ran', 'news', 'ran', 'ran', 'news', 'ran', 'ran'],
    },
    {
      agent: 'Scout',
      name: 'Headlines check',
      instruction: 'Look at the stand-in front page for a new headline about the vote count.',
      reason: 'Catch the count as it comes in during the day',
      schedule: {
        kind: 'interval',
        every: 30,
        unit: 'minutes',
        from: '09:00',
        to: '17:00',
        days: [1, 2, 3, 4, 5],
      },
      life: { kind: 'when', condition: 'the vote count is final' },
      runs: ['ran', 'ran', 'skipped', 'news', 'ran', 'skipped', 'ran', 'ran', 'news', 'ran'],
    },
    {
      agent: 'Scout',
      name: 'Weekly digest',
      instruction: 'Write a short digest of the week from the stand-in sites.',
      reason: 'One look back at the week',
      schedule: { kind: 'weekly', days: [5], time: '17:00' },
      life: { kind: 'always' },
      runs: ['ran', 'news'],
    },
    {
      agent: 'Scout',
      name: 'Match tracker',
      instruction: 'Check the stand-in scores page and tell me the result of tonight’s match.',
      reason: 'Follow the final week of the cup',
      schedule: { kind: 'daily', time: '20:00' },
      life: { kind: 'until', at: `${localDay(5)}T23:59` },
      runs: ['news', 'ran', 'news'],
    },
    {
      agent: 'Ledger',
      name: 'Expense summary',
      instruction: 'Add up the stand-in receipts folder and tell me the total.',
      reason: 'Keep spending in view',
      schedule: { kind: 'weekly', days: [1, 3, 5], time: '18:00' },
      life: { kind: 'always' },
      runs: ['ran', 'ran', 'failed', 'ran', 'news', 'failed'],
    },
    {
      agent: 'Ledger',
      name: 'Invoice reminder',
      instruction: 'Remind me which stand-in invoices are still open.',
      reason: 'Nothing unpaid slips past the first',
      schedule: { kind: 'monthly', day: 1, time: '10:00' },
      life: { kind: 'always' },
      runs: ['news'],
    },
    {
      agent: 'Ledger',
      name: 'Budget check',
      instruction: 'Compare this week’s spending with the plan and say if it is over.',
      reason: 'Stay inside the month’s plan',
      schedule: { kind: 'daily', time: '12:30' },
      life: { kind: 'always' },
      runs: ['ran', 'ran', 'ran', 'skipped', 'ran'],
    },
    {
      agent: 'Ledger',
      name: 'Bet settlement',
      instruction: 'Check the stand-in results page and say which of the four bets settled.',
      reason: 'Know when the four bets pay out',
      schedule: { kind: 'daily', time: '21:00' },
      life: { kind: 'when', condition: 'the four bets are settled' },
      runs: ['ran', 'news', 'ran'],
    },
    {
      agent: 'Ledger',
      name: 'Filing deadline',
      instruction: 'Remind me to send the stand-in filing.',
      reason: 'The filing is due that day',
      schedule: { kind: 'once', at: `${localDay(3)}T11:00` },
      life: { kind: 'until', at: `${localDay(3)}T11:00` },
    },
    {
      agent: 'Courier',
      name: 'Package watch',
      instruction: 'Look at the stand-in tracking page, slow and careful, and say if it moved.',
      reason: 'Know the moment the package arrives',
      schedule: { kind: 'interval', every: 2, unit: 'hours', from: null, to: null, days: null },
      life: { kind: 'when', condition: 'the package arrives' },
      runs: ['ran', 'ran', 'news', 'ran', 'ran', 'ran', 'skipped', 'ran'],
    },
    {
      agent: 'Courier',
      name: 'Return window',
      instruction: 'Remind me how many days are left to return the stand-in jacket.',
      reason: 'The jacket can go back until the window closes',
      schedule: { kind: 'daily', time: '16:15' },
      life: { kind: 'until', at: `${localDay(10)}T23:59` },
      runs: ['ran', 'ran'],
    },
    {
      agent: 'Courier',
      name: 'Pickup reminder',
      instruction: 'Remind me to pick up the parcel at the stand-in shop.',
      reason: 'The shop keeps it two days',
      schedule: { kind: 'once', at: `${localDay(1)}T17:30` },
      life: { kind: 'until', at: `${localDay(1)}T17:30` },
    },
    {
      agent: 'Courier',
      name: 'Market open',
      instruction: 'Say how the stand-in index opened.',
      reason: 'Hear the open where it happens',
      schedule: { kind: 'weekly', days: [1, 2, 3, 4, 5], time: '09:30' },
      life: { kind: 'always' },
      timeZone: zone === 'America/New_York' ? 'Europe/London' : 'America/New_York',
      runs: ['ran', 'ran', 'news'],
    },
    {
      agent: 'Courier',
      name: 'Weekend plan',
      instruction: 'Suggest one thing to do on Saturday from the stand-in events page.',
      reason: 'A plan for the weekend',
      schedule: { kind: 'weekly', days: [6], time: '10:00' },
      life: { kind: 'always' },
      paused: true,
      runs: ['ran'],
    },
    {
      agent: 'Scout',
      name: 'Sale alert',
      instruction: 'Tell me if the stand-in shop lowers the price of the lamp.',
      reason: 'Buy the lamp when it is cheaper',
      schedule: { kind: 'daily', time: '09:00' },
      life: { kind: 'until', at: `${localDay(-1)}T23:59` },
      ended: {
        by: 'date',
        reason: `It was set to run until ${new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric' }).format(Date.now() - DAY)}`,
      },
      runs: ['ran', 'ran', 'news'],
    },
  ];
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
      const runs = entry.runs ?? [];
      const created = now - (runs.length + 2) * DAY;
      const last = runs.length === 0 ? null : now - DAY;
      const lastRun = runs[runs.length - 1];
      routine.run(
        id,
        agentId,
        entry.name,
        entry.instruction,
        JSON.stringify(entry.schedule),
        entry.timeZone ?? zone,
        entry.paused || entry.ended ? 0 : 1,
        entry.paused ? 'person' : null,
        created,
        last,
        lastRun === undefined
          ? null
          : lastRun === 'failed'
            ? 'failed'
            : lastRun === 'skipped'
              ? 'skipped'
              : 'completed',
        created,
        now,
        entry.reason,
        entry.life === null ? null : JSON.stringify(entry.life),
        entry.ended ? now - 20 * HOUR : null,
        entry.ended?.by ?? null,
        entry.ended?.reason ?? null,
        entry.quiet === undefined ? created : now - entry.quiet.days * DAY,
        entry.quiet?.runs ?? 0,
      );
      runs.forEach((kind, index) => {
        const at = now - (runs.length - index) * DAY + ((index * 37) % 120) * MINUTE;
        run.run(
          randomUUID(),
          id,
          agentId,
          at,
          kind === 'skipped' ? null : at,
          kind === 'skipped' ? null : at + 90_000,
          kind === 'ran' || kind === 'news' ? 'completed' : kind,
          REASONS[kind],
          kind === 'news' ? 1 : 0,
          // A skipped fire records what held it back: the run before, still going.
          kind === 'skipped' ? 'running' : null,
          kind === 'skipped' ? at - 30 * MINUTE : null,
        );
      });
      written += 1;
    }
    return written;
  } finally {
    db.close();
  }
}
