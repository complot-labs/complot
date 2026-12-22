/**
 * The watches soak, in two parts run apart.
 *
 * The behaviour run (the default): the real built app, its window in the tray, for ten
 * minutes with four watches, one of each kind (a page that keeps itself current over a
 * socket, an address read as JSON, an app's read tool, mail), on stand-ins on 127.0.0.1 only.
 * The watches are checked three times faster than their pace (`COMPLOT_TEST_WATCH_PACE`), so
 * ten minutes hold the checks of half an hour. The stand-ins change on a timeline; across it
 * the system goes to sleep and wakes (the system's own power signals, handed to the app as a
 * test, `COMPLOT_TEST_POWER`), the app is restarted (the copy this script started, by its own
 * process id) and the network is lost (the script's own stand-ins refuse every connection for
 * two minutes). Then what the app recorded is set against what changed: no turn while nothing
 * changes, one wake per change, nothing lost across the sleep, the restart or the loss, and no
 * burst of missed checks on waking. These checks may run while another heavy job runs.
 *
 * The measurement (`--measure`): the same four watches at their own pace, the window in the
 * tray, for about two minutes: the app's processor use every 10 s, its memory before and
 * after, and the memory of a watch's own page alone, the machine's load beside every number.
 * Take it only while nothing else heavy runs.
 *
 * Results go to `.tmp/watches-soak.json` (or `.tmp/watches-measure.json`) and the console.
 *
 *   node scripts/watches-soak.ts [--minutes 10] [--no-build]
 *   node scripts/watches-soak.ts --measure [--seconds 120] [--no-build]
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Page } from '@playwright/test';
import { addOnItsOwn } from './lib/agent-moves.ts';
import { buildApp, launchApp, ROOT } from './lib/app.ts';
import { machineLoad, round } from './lib/measure.ts';
import { leagueTools, scoreSwitch, serveLive } from './lib/standin-live.ts';
import { type StandIn, startStandIn } from './lib/standin-mail.ts';
import {
  closeApp,
  closeDialogs,
  connectApp,
  createAgent,
  detailsOpen,
  idle,
  inPage,
  openAllowed,
  opened as openedIn,
  PERSON_SIGNS_IN,
  section,
  send,
  until,
} from './lib/watch-run.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    minutes: { type: 'string', default: '10' },
    measure: { type: 'boolean', default: false },
    seconds: { type: 'string', default: '120' },
    'no-build': { type: 'boolean', default: false },
  },
});
const MEASURE = values.measure;
const MINUTES = Number(values.minutes);
/** Ten minutes hold the checks of thirty. */
const PACE = 3;
const say = (text: string) =>
  process.stdout.write(`${new Date().toISOString().slice(11, 19)} ${text}\n`);
if (!values['no-build']) buildApp();
mkdirSync(join(ROOT, '.tmp'), { recursive: true });
const name = MEASURE ? 'watches-measure' : 'watches-soak';
const dataDir = join(ROOT, '.tmp', name);
rmSync(dataDir, { recursive: true, force: true });
const signIns = join(ROOT, '.tmp', `${name}-sign-ins.txt`);
rmSync(signIns, { force: true });

const live = await serveLive();
const league = await startStandIn({ name: 'League stand-in', tools: leagueTools(live) });
const mail = await startStandIn({
  name: 'Mail stand-in',
  seed: [{ from: 'ada@example.com', subject: 'Tickets for Saturday', body: 'Two seats left.' }],
});
const standIns: Record<string, StandIn> = { airtable: league, fastmail: mail };
const env: Record<string, string> = {
  COMPLOT_TEST_SIGNIN_FILE: signIns,
  COMPLOT_TEST_APP_ADDRESSES: JSON.stringify({ airtable: league.url, fastmail: mail.url }),
  ...(MEASURE ? {} : { COMPLOT_TEST_POWER: '1', COMPLOT_TEST_WATCH_PACE: String(PACE) }),
};
const call = (tool: string, args: object): string => `call ${tool} ${JSON.stringify(args)}`;

/** What happened, in order: the stand-ins' changes and the run's phases. */
const events: { at: number; what: string }[] = [];
const mark = (what: string): void => {
  events.push({ at: Date.now(), what });
  say(what);
};
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

async function launch(): Promise<{ app: ElectronApplication; page: Page }> {
  const running = await launchApp({
    dataDir,
    env,
    settings: { 'workspace.section': 'agents', 'general.language': 'en' },
    switches: [scoreSwitch()],
  });
  running.page.on('pageerror', (error) => say(`PAGE ERROR: ${error.message}`));
  return running;
}

/** The window goes to the tray, as its close button does. */
const toTray = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.hide());

/** The system's own power signal, handed to the app (`COMPLOT_TEST_POWER`). */
const power = (app: ElectronApplication, state: 'suspend' | 'resume') =>
  app.evaluate((_electron, to) => {
    const send = (globalThis as { __complotPower?: (state: string) => void }).__complotPower;
    if (send === undefined) throw new Error('COMPLOT_TEST_POWER is off');
    send(to);
  }, state);

interface Sample {
  readonly at: number;
  readonly cpu: number;
  readonly byType: Record<string, number>;
}

/** Share of one core used by the whole app since the last sample, by process type. */
async function sampleCpu(app: ElectronApplication): Promise<Sample> {
  const metrics = await app.evaluate(({ app: electron }) =>
    electron.getAppMetrics().map((m) => ({ type: m.type, cpu: m.cpu.percentCPUUsage })),
  );
  const byType: Record<string, number> = {};
  for (const m of metrics) byType[m.type] = round((byType[m.type] ?? 0) + m.cpu, 2);
  return {
    at: Date.now(),
    cpu: round(
      metrics.reduce((sum, m) => sum + m.cpu, 0),
      2,
    ),
    byType,
  };
}

/** Private memory of the app, in MB: all of it, and by process type. */
async function memory(app: ElectronApplication): Promise<Record<string, number>> {
  const metrics = await app.evaluate(({ app: electron }) =>
    electron.getAppMetrics().map((m) => ({
      type: m.type,
      mb: (m.memory.privateBytes ?? m.memory.workingSetSize) / 1024,
    })),
  );
  const by: Record<string, number> = { all: 0 };
  for (const m of metrics) {
    by[m.type] = round((by[m.type] ?? 0) + m.mb, 1);
    by.all = round((by.all ?? 0) + m.mb, 1);
  }
  return by;
}

/** Private memory of the processes that draw the board, in MB. */
async function boardMemory(app: ElectronApplication): Promise<number[]> {
  return app.evaluate(({ app: electron, webContents }, host) => {
    const pids = webContents
      .getAllWebContents()
      .filter((c) => c.getURL().startsWith(host))
      .map((c) => c.getOSProcessId());
    return electron
      .getAppMetrics()
      .filter((m) => pids.includes(m.pid))
      .map((m) => Math.round(((m.memory.privateBytes ?? 0) / 1024) * 10) / 10);
  }, live.board);
}

interface LookRow {
  readonly watch: string;
  readonly kind: string;
  readonly at: number;
  readonly until: number;
  readonly looks: number;
  readonly outcome: string;
  readonly reason: string | null;
  readonly detail: string | null;
}

function readDb<T>(read: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(join(dataDir, 'complot.db'), { readOnly: true });
  try {
    return read(db);
  } finally {
    db.close();
  }
}

function looksSince(since: number): LookRow[] {
  return readDb(
    (db) =>
      db
        .prepare(
          `SELECT COALESCE(w.name, w.kind) AS watch, w.kind AS kind, l.at, l.until, l.looks,
                  l.outcome, l.reason, l.detail
             FROM agents_watch_looks l JOIN agents_watches w ON w.id = l.watch_id
            WHERE l.until >= ? ORDER BY l.id`,
        )
        .all(since) as unknown as LookRow[],
  );
}

/** When each turn started since then. */
function turnsSince(since: number): number[] {
  return readDb((db) =>
    (
      db
        .prepare('SELECT started_at AS at FROM sessions_turns WHERE started_at >= ? ORDER BY 1')
        .all(since) as unknown as { at: number }[]
    ).map((row) => row.at),
  );
}

function watchStates() {
  return readDb(
    (db) =>
      db
        .prepare(
          'SELECT COALESCE(name, kind) AS name, active, stopped, ended FROM agents_watches ORDER BY created_at',
        )
        .all() as unknown as {
        name: string;
        active: number;
        stopped: string | null;
        ended: string | null;
      }[],
  );
}

/**
 * Checks per watch in a span: how many checks, how many wakes, how many failed, by outcome.
 * A log entry spans the checks it merged; it is counted in a span it overlaps.
 */
function summary(rows: readonly LookRow[], from: number, to: number) {
  const by: Record<
    string,
    { looks: number; wakes: number; failed: number; outcomes: Record<string, number> }
  > = {};
  for (const row of rows) {
    if (row.until < from || row.at > to) continue;
    const entry = by[row.watch] ?? { looks: 0, wakes: 0, failed: 0, outcomes: {} };
    entry.looks += row.looks;
    if (row.outcome === 'woke') entry.wakes++;
    if (row.outcome === 'failed') entry.failed += row.looks;
    entry.outcomes[row.outcome] = (entry.outcomes[row.outcome] ?? 0) + row.looks;
    by[row.watch] = entry;
  }
  return by;
}

/** How many seconds after a moment each watch first checked. */
/** Per watch, how many reads the stand-ins took between two counts. */
function since(
  from: Record<string, number> | undefined,
  to: Record<string, number> | undefined,
): Record<string, number> | null {
  if (from === undefined || to === undefined) return null;
  return Object.fromEntries(
    Object.entries(to).map(([watch, n]) => [watch, n - (from[watch] ?? 0)]),
  );
}

function firstChecks(rows: readonly LookRow[], from: number): Record<string, number> {
  const first: Record<string, number> = {};
  for (const row of rows) {
    const at = row.at >= from ? row.at : row.until >= from && row.looks > 1 ? row.until : null;
    if (at === null) continue;
    const seconds = round((at - from) / 1000, 1);
    if (first[row.watch] === undefined || seconds < (first[row.watch] as number)) {
      first[row.watch] = seconds;
    }
  }
  return first;
}

let app: ElectronApplication | undefined;
let page: Page | undefined;

/** Scout, signed in to the board, with both apps; the agent's own page on the board. */
async function setUp(): Promise<{ app: ElectronApplication; page: Page }> {
  const running = await launch();
  ({ app, page } = running);
  const p = running.page;
  await createAgent(p, 'Scout', 'Follows the scores');
  await p.evaluate(`window.location.hash = '#/settings/apps'`);
  await p.locator('.ag-apps').first().waitFor();
  for (const [service, label] of [
    ['airtable', 'Airtable'],
    ['fastmail', 'Fastmail'],
  ] as const) {
    const seen = openedIn(signIns).length;
    await connectApp(
      p,
      service,
      label,
      async () => {
        await until(() => openedIn(signIns).length > seen, 15_000, `the ${service} sign-in page`);
        await fetch(
          await (standIns[service] as StandIn).approve(openedIn(signIns).at(-1) as string),
        );
      },
      ['Scout'],
    );
  }
  await closeDialogs(p);
  await openAllowed(
    p,
    call('complot-browser.tabs', { action: 'new', url: `${live.board}/` }),
    'score.test',
    () => live.hits.signIn > 0,
  );
  await until(() => live.hits.signIn > 0, 15_000, 'the board’s sign-in page');
  await inPage(running.app, '/signin', PERSON_SIGNS_IN);
  await until(() => live.seats() > 0, 15_000, 'the seat');
  await p.waitForTimeout(1500);
  return running;
}

/** One watch of each kind; the agent's own page closes. Mail is added from the form. */
async function addWatches(p: Page): Promise<void> {
  await send(
    p,
    [
      call('complot-watches.watch_page', {
        part: live.score(),
        every: 10,
        name: 'Score',
        reason: 'Soak',
        lasts: 'always',
      }),
      call('complot-watches.watch_address', {
        url: live.json,
        part: 'match.score',
        every: 10,
        name: 'Scores JSON',
        reason: 'Soak',
        lasts: 'always',
      }),
      call('complot-watches.watch_app', {
        app: 'Airtable',
        tool: 'get_standings',
        name: 'League table',
        every: 60,
        reason: 'Soak',
        lasts: 'always',
      }),
      // Only the watch's own page stays on the board.
      call('complot-browser.tabs', { action: 'close' }),
    ].join('\n'),
  );
  await idle(p);
  await detailsOpen(p);
  await section(p, 'watches');
  await addOnItsOwn(p, 'event');
  const form = p.locator('[data-form="watch"]');
  const which = form.getByRole('button', { name: 'App', exact: true });
  if ((await which.count()) > 0) {
    await which.click();
    await p.getByRole('menuitemradio', { name: 'Fastmail' }).click();
  }
  await form.locator('textarea[id$="do"]').fill('Tell me if someone writes about tickets');
  await form.locator('[data-action="save-watch"]').click();
  await p.waitForSelector('.ag-watch[data-kind="mail"]');
  await p.waitForTimeout(3000);
}

/** The table moves: Rovers gain three points. */
function tableMoves(): void {
  for (let i = 0; i < 3; i++) live.point('Rovers');
  mark(
    `stand-in: the table moved (${live
      .standings()
      .map((s) => `${s.team} ${s.points}`)
      .join(', ')})`,
  );
}

function mailArrives(subject: string): void {
  mail.drop({ from: 'lin@example.com', subject, body: 'See you there.' });
  mark(`stand-in: mail arrived, “${subject}”`);
}

const report: Record<string, unknown> = {
  mode: MEASURE ? 'measure' : 'behaviour',
  startedAt: new Date().toISOString(),
};
const out = join(ROOT, '.tmp', `${name}.json`);
try {
  const first = await setUp();
  const before = await memory(first.app);
  const boardsBefore = await boardMemory(first.app);
  await addWatches(first.page);
  await toTray(first.app);
  await first.page.waitForTimeout(5000);

  if (MEASURE) {
    // ------------------------------------------------------------ the measurement window
    const seconds = Number(values.seconds);
    report.memory = {
      appBefore: before,
      agentPageBefore: boardsBefore,
      appWithWatches: await memory(first.app),
      watchPageAlone: await boardMemory(first.app),
    };
    const loadStart = await machineLoad();
    await sampleCpu(first.app);
    const samples: Sample[] = [];
    const end = Date.now() + seconds * 1000;
    while (Date.now() < end) {
      await wait(10_000);
      samples.push(await sampleCpu(first.app));
    }
    const cpus = samples.map((s) => s.cpu).sort((a, b) => a - b);
    report.cpu = {
      seconds,
      mean: round(cpus.reduce((a, b) => a + b, 0) / Math.max(1, cpus.length), 2),
      median: cpus[Math.floor(cpus.length / 2)] ?? 0,
      max: cpus.at(-1) ?? 0,
      samples: cpus.length,
      byTypeMean: Object.fromEntries(
        Object.keys(samples[0]?.byType ?? {}).map((type) => [
          type,
          round(
            samples.reduce((a, s) => a + (s.byType[type] ?? 0), 0) / Math.max(1, samples.length),
            2,
          ),
        ]),
      ),
    };
    report.memoryEnd = await memory(first.app);
    report.machineLoad = { start: loadStart, end: await machineLoad() };
    report.looks = summary(looksSince(0), 0, Date.now());
    say(`measure: ${JSON.stringify({ memory: report.memory, cpu: report.cpu })}`);
  } else {
    // ------------------------------------------------------------ ten minutes, in the tray
    const start = Date.now();
    mark(`in the tray; ${MINUTES} min with four watches, checked ${PACE} times faster`);
    const at = (minutes: number) => start + minutes * 60_000;
    const phases: Record<string, number> = {};
    // What the stand-ins were asked, by watch, at a few moments: a look folded into a quiet run
    // has no time of its own, the stand-in's count does. (The page watch reads its open page.)
    const readsNow = (): Record<string, number> => ({
      'Scores JSON': live.hits.json,
      'League table': live.tableReads,
      Fastmail: mail.calls.length,
    });
    const reads: Record<string, Record<string, number>> = {};
    const running = (): { app: ElectronApplication; page: Page } => {
      if (app === undefined || page === undefined) throw new Error('the app is not running');
      return { app, page };
    };
    const timeline: { at: number; run: () => Promise<void> | void }[] = [
      { at: at(1), run: () => mark(`stand-in: goal A, ${live.goal('home').score}`) },
      { at: at(2), run: tableMoves },
      { at: at(2.5), run: () => mailArrives('Two tickets for Saturday') },
      {
        at: at(3.5),
        run: async () => {
          phases.sleep = Date.now();
          await power(running().app, 'suspend');
          reads.sleep = readsNow();
          mark('the system goes to sleep');
        },
      },
      { at: at(4), run: () => mark(`stand-in: goal B (asleep), ${live.goal('away').score}`) },
      {
        at: at(4.5),
        run: async () => {
          reads.wake = readsNow();
          phases.wake = Date.now();
          await power(running().app, 'resume');
          mark('the system wakes');
        },
      },
      {
        at: at(4.5) + 10_000,
        run: () => {
          reads.wakeTen = readsNow();
        },
      },
      {
        at: at(5.5),
        run: async () => {
          phases.down = Date.now();
          mark('restart: the app quits (its own process id)');
          const { app: was, page: shown } = running();
          await closeApp(was, shown);
          app = undefined;
          page = undefined;
        },
      },
      {
        at: at(5.75),
        run: () => mark(`stand-in: goal C (app closed), ${live.goal('home').score}`),
      },
      { at: at(5.8), run: () => mailArrives('Seats moved to row 12') },
      {
        at: at(6),
        run: async () => {
          ({ app, page } = await launch());
          await toTray(app);
          phases.up = Date.now();
          mark('restart: the app is back, in the tray');
        },
      },
      {
        at: at(7),
        run: async () => {
          phases.cut = Date.now();
          await Promise.all([live.cut(), league.cut(), mail.cut()]);
          mark('network lost: every stand-in refuses connections for 2 min');
        },
      },
      {
        at: at(8),
        run: () => mark(`stand-in: goal D (network lost), ${live.goal('away').score}`),
      },
      { at: at(8.2), run: tableMoves },
      {
        at: at(9),
        run: async () => {
          phases.mend = Date.now();
          await Promise.all([live.mend(), league.mend(), mail.mend()]);
          mark('network back');
        },
      },
    ];
    for (const step of timeline) {
      await wait(Math.max(0, step.at - Date.now()));
      await step.run();
    }
    await wait(Math.max(0, at(MINUTES) - Date.now()));
    // The last changes are told: a minute for the turns they start.
    await wait(60_000);
    const end = Date.now();
    const rows = looksSince(start);
    const turns = turnsSince(start);
    const all = summary(rows, start, end);
    const sleep = phases.sleep ?? 0;
    const wake = phases.wake ?? 0;
    report.behaviour = {
      minutes: MINUTES,
      pace: PACE,
      // What changed, per watch; then the wakes the app made of it, and the turns those started.
      changes: { Score: 4, 'Scores JSON': 4, 'League table': 2, mail: 2 },
      wakes: Object.fromEntries(Object.entries(all).map(([watch, w]) => [watch, w.wakes])),
      wakesInAll: Object.values(all).reduce((sum, w) => sum + w.wakes, 0),
      turns: turns.length,
      checks: Object.fromEntries(Object.entries(all).map(([watch, w]) => [watch, w.looks])),
      outcomes: Object.fromEntries(Object.entries(all).map(([watch, w]) => [watch, w.outcomes])),
      sleep: {
        seconds: round((wake - sleep) / 1000, 0),
        // Nothing is read while asleep: what the stand-ins were asked between the two signals.
        readsAsleep: since(reads.sleep, reads.wake),
        // On waking each watch reads at once, then at its pace: no burst of missed reads.
        readsFirstTenSeconds: since(reads.wake, reads.wakeTen),
        firstAfter: firstChecks(rows, wake),
        // The page watch's looks around the sleep (its looks are not stand-in requests).
        pageLooks: rows
          .filter(
            (row) =>
              row.watch === 'Score' && row.until >= sleep - 30_000 && row.at <= wake + 30_000,
          )
          .map(
            (row) =>
              `${new Date(row.at).toISOString().slice(11, 19)}–${new Date(row.until).toISOString().slice(11, 19)} ${row.looks} ${row.outcome}`,
          ),
      },
      restart: {
        downSeconds: round(((phases.up ?? 0) - (phases.down ?? 0)) / 1000, 0),
        firstAfter: firstChecks(rows, phases.up ?? 0),
        firstMinute: summary(rows, phases.up ?? 0, (phases.up ?? 0) + 60_000),
      },
      network: {
        lost: summary(rows, (phases.cut ?? 0) + 1000, phases.mend ?? 0),
        firstAfter: firstChecks(rows, phases.mend ?? 0),
        back: summary(rows, phases.mend ?? 0, end),
      },
      watches: watchStates(),
    };
    report.events = events.map((e) => ({ at: new Date(e.at).toISOString(), what: e.what }));
    report.turnsAt = turns.map((t) => new Date(t).toISOString());
    report.looks = rows.map((row) => ({
      ...row,
      at: new Date(row.at).toISOString(),
      until: new Date(row.until).toISOString(),
    }));
    report.standIns = { hits: live.hits, tableReads: live.tableReads, goals: live.goals.length };
    say(`behaviour: ${JSON.stringify(report.behaviour)}`);
  }
} finally {
  writeFileSync(out, JSON.stringify(report, null, 2));
  if (app !== undefined && page !== undefined) await closeApp(app, page).catch(() => undefined);
  await live.close();
  await league.close();
  await mail.close();
  say(`report in ${out}`);
}
