/**
 * The watches soak: the real built app in the tray for half an hour with
 * three watches of different kinds (a page that keeps itself current over a
 * socket, every 10 s; an address read as JSON, every 10 s; an app's read tool,
 * every minute), the scripted tool, and stand-ins on 127.0.0.1 only. The
 * stand-ins change on a schedule; at the end every look and wake the app
 * recorded is set against what the stand-ins did. Then: a sleep (every
 * process of the app suspended for three minutes, as a closed lid does), a
 * restart of the app, and the network gone for two minutes. After each,
 * the watches must pick up, with no burst of missed looks.
 *
 * CPU of the app's processes is sampled every 10 s while hidden; memory at the
 * start and the end; memory of a watch's own page alone. Results go to
 * `.tmp/watches-soak.json` and the console, with the machine's load beside
 * every number. Heavy: take the lock first.
 *
 *   node scripts/watches-soak.ts [--minutes 30] [--no-build]
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Page } from '@playwright/test';
import { buildApp, launchApp, ROOT } from './lib/app.ts';
import { machineLoad, round } from './lib/measure.ts';
import { leagueTools, scoreSwitch, serveLive } from './lib/standin-live.ts';
import { startStandIn } from './lib/standin-mail.ts';
import {
  closeApp,
  createAgent,
  idle,
  inPage,
  opened as openedIn,
  PERSON_SIGNS_IN,
  send,
  settings,
  until,
} from './lib/watch-run.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    minutes: { type: 'string', default: '30' },
    'no-build': { type: 'boolean', default: false },
  },
});
const MINUTES = Number(values.minutes);
const say = (text: string) =>
  process.stdout.write(`${new Date().toISOString().slice(11, 19)} ${text}\n`);
if (!values['no-build']) buildApp();
mkdirSync(join(ROOT, '.tmp'), { recursive: true });
const dataDir = join(ROOT, '.tmp', 'watches-soak');
rmSync(dataDir, { recursive: true, force: true });
const signIns = join(ROOT, '.tmp', 'watches-soak-sign-ins.txt');
rmSync(signIns, { force: true });

const live = await serveLive();
const league = await startStandIn({ name: 'League stand-in', tools: leagueTools(live) });
const env = {
  COMPLOT_TEST_SIGNIN_FILE: signIns,
  COMPLOT_TEST_APP_ADDRESSES: JSON.stringify({ airtable: league.url }),
};
const call = (tool: string, args: object): string => `call ${tool} ${JSON.stringify(args)}`;

/** What happened, in order: the stand-ins' events and the run's phases. */
const events: { at: number; what: string }[] = [];
const mark = (what: string): void => {
  events.push({ at: Date.now(), what });
  say(what);
};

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

const hide = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.hide());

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

/** Private memory of the processes that draw the board (a watch's own page), in MB. */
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

function looksSince(since: number): LookRow[] {
  const db = new DatabaseSync(join(dataDir, 'complot.db'), { readOnly: true });
  try {
    return db
      .prepare(
        `SELECT w.name AS watch, w.kind AS kind, l.at, l.until, l.looks, l.outcome, l.reason, l.detail
           FROM agents_watch_looks l JOIN agents_watches w ON w.id = l.watch_id
          WHERE l.until >= ? ORDER BY l.id`,
      )
      .all(since) as unknown as LookRow[];
  } finally {
    db.close();
  }
}

function turnsSince(since: number): number {
  const db = new DatabaseSync(join(dataDir, 'complot.db'), { readOnly: true });
  try {
    const row = db
      .prepare('SELECT COUNT(*) AS n FROM sessions_turns WHERE started_at >= ?')
      .get(since) as { n: number } | undefined;
    return row?.n ?? 0;
  } catch {
    return -1;
  } finally {
    db.close();
  }
}

/** Every process of the app, suspended or resumed (by their own process ids only). */
function suspend(pids: readonly number[], resume: boolean): void {
  const fn = resume ? 'NtResumeProcess' : 'NtSuspendProcess';
  const script = `Add-Type -Name P -Namespace S -MemberDefinition '[DllImport("ntdll.dll")] public static extern int ${fn}(IntPtr h);'; foreach ($id in @(${pids.join(',')})) { $p = Get-Process -Id $id -ErrorAction SilentlyContinue; if ($p) { [void][S.P]::${fn}($p.Handle) } }`;
  execFileSync('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], {
    windowsHide: true,
  });
}

/** Looks per watch in a span: how many looks, how many entries, the most looks in one minute. */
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

const report: Record<string, unknown> = { minutes: MINUTES, startedAt: new Date().toISOString() };
let app!: ElectronApplication;
let page!: Page;
try {
  // ---------------------------------------------------------------- setup
  ({ app, page } = await launch());
  await createAgent(page, 'Scout', 'Follows the scores');
  await page.evaluate(`window.location.hash = '#/settings/apps'`);
  await page.locator('.ag-apps').first().waitFor();
  const seen = openedIn(signIns).length;
  await settings(page).locator('.ag-catalog-row[data-service="airtable"] button').click();
  await until(() => openedIn(signIns).length > seen, 15_000, 'the league sign-in page');
  await fetch(await league.approve(openedIn(signIns).at(-1) as string));
  await page.waitForSelector(
    '[data-block="mine"] .ag-app[data-app="Airtable"][data-state="connected"]',
    {
      timeout: 15_000,
    },
  );
  for (let i = 0; i < 4 && (await page.getByRole('dialog').count()) > 0; i++) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
  }
  await send(page, call('complot-browser.tabs', { action: 'new', url: `${live.board}/` }));
  await until(() => live.hits.signIn > 0, 15_000, 'the board’s sign-in page');
  await inPage(app, '/signin', PERSON_SIGNS_IN);
  await until(() => live.seats() > 0, 15_000, 'the seat');
  await page.waitForTimeout(1500);
  const before = await memory(app);
  const boardsBefore = await boardMemory(app);
  await send(
    page,
    [
      call('complot-watches.watch_page', {
        part: '1 – 0',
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
      // The agent's own page closes: only the watch's own page stays on the board.
      call('complot-browser.tabs', { action: 'close' }),
    ].join('\n'),
  );
  await idle(page);
  await page.waitForTimeout(5000);
  const boardsAfter = await boardMemory(app);
  const withWatches = await memory(app);
  report.memoryPerPageWatch = {
    agentPageBefore: boardsBefore,
    watchPageAlone: boardsAfter,
    appBefore: before,
    appWithWatches: withWatches,
    machine: await machineLoad(),
  };
  say(
    `a watch's own page: ${boardsAfter.join(', ')} MB private; app ${before.all} → ${withWatches.all} MB`,
  );

  // ---------------------------------------------------------------- the half hour, hidden
  await hide(app);
  const soakStart = Date.now();
  const turnsAtStart = turnsSince(0);
  mark(`hidden; ${MINUTES} min with three watches`);
  const memStart = await memory(app);
  const loadStart = await machineLoad();
  await sampleCpu(app);
  const samples: Sample[] = [];
  const goalsAt = [3, 9, 15, 21, 27].filter((m) => m < MINUTES).map((m) => soakStart + m * 60_000);
  const pointsAt = [6, 18].filter((m) => m < MINUTES).map((m) => soakStart + m * 60_000);
  const end = soakStart + MINUTES * 60_000;
  while (Date.now() < end) {
    await new Promise((done) => setTimeout(done, 10_000));
    samples.push(await sampleCpu(app));
    const now = Date.now();
    while (goalsAt.length > 0 && (goalsAt[0] ?? Infinity) <= now) {
      goalsAt.shift();
      const goal = live.goal();
      mark(`stand-in: goal, ${goal.score}`);
    }
    while (pointsAt.length > 0 && (pointsAt[0] ?? Infinity) <= now) {
      pointsAt.shift();
      live.point('Rovers');
      live.point('Rovers');
      live.point('Rovers');
      mark(
        `stand-in: the table moved (${live
          .standings()
          .map((s) => `${s.team} ${s.points}`)
          .join(', ')})`,
      );
    }
  }
  const memEnd = await memory(app);
  const loadEnd = await machineLoad();
  const cpus = samples.map((s) => s.cpu).sort((a, b) => a - b);
  report.soak = {
    from: new Date(soakStart).toISOString(),
    cpu: {
      mean: round(cpus.reduce((a, b) => a + b, 0) / Math.max(1, cpus.length), 2),
      median: cpus[Math.floor(cpus.length / 2)] ?? 0,
      p95: cpus[Math.floor(cpus.length * 0.95)] ?? 0,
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
    },
    memoryStart: memStart,
    memoryEnd: memEnd,
    machineLoad: { start: loadStart, end: loadEnd },
    looks: summary(looksSince(soakStart), soakStart, end),
    turns: turnsSince(0) - turnsAtStart,
    goals: live.goals.filter((g) => g.at >= soakStart).length,
  };
  say(`soak: ${JSON.stringify(report.soak)}`);

  // ---------------------------------------------------------------- sleep and resume
  const pids = await app.evaluate(({ app: electron }) =>
    electron.getAppMetrics().map((m) => m.pid),
  );
  const sleepAt = Date.now();
  mark(`sleep: ${pids.length} processes suspended for 3 min`);
  suspend(pids, false);
  await new Promise((done) => setTimeout(done, 180_000));
  suspend(pids, true);
  const wokeAt = Date.now();
  mark('resumed');
  await new Promise((done) => setTimeout(done, 70_000));
  const afterSleep = looksSince(sleepAt);
  report.sleep = {
    seconds: Math.round((wokeAt - sleepAt) / 1000),
    // Looks recorded in the first 15 s after resuming: one per watch, not the missed ones.
    firstLooks: summary(afterSleep, wokeAt, wokeAt + 15_000),
    nextMinute: summary(afterSleep, wokeAt, wokeAt + 70_000),
    machine: await machineLoad(),
  };
  say(`after the sleep: ${JSON.stringify(report.sleep)}`);

  // ---------------------------------------------------------------- restart
  mark('restart: the app quits');
  await closeApp(app, page);
  const downAt = Date.now();
  await new Promise((done) => setTimeout(done, 30_000));
  ({ app, page } = await launch());
  await hide(app);
  const upAt = Date.now();
  mark('restart: the app is back, hidden');
  await new Promise((done) => setTimeout(done, 90_000));
  const goal = live.goal();
  mark(`stand-in: goal, ${goal.score}`);
  await new Promise((done) => setTimeout(done, 75_000));
  report.restart = {
    downSeconds: Math.round((upAt - downAt) / 1000),
    firstLooks: summary(looksSince(upAt), upAt, upAt + 20_000),
    afterGoal: summary(looksSince(goal.at), goal.at, Date.now()),
    boardPages: (await boardMemory(app)).length,
    machine: await machineLoad(),
  };
  say(`after the restart: ${JSON.stringify(report.restart)}`);

  // ---------------------------------------------------------------- network gone
  const cutAt = Date.now();
  await live.cut();
  await league.cut();
  mark('network gone: the stand-ins refuse every connection for 2 min');
  await new Promise((done) => setTimeout(done, 120_000));
  await live.mend();
  await league.mend();
  const mendAt = Date.now();
  mark('network back');
  await new Promise((done) => setTimeout(done, 60_000));
  const late = live.goal();
  mark(`stand-in: goal, ${late.score}`);
  await new Promise((done) => setTimeout(done, 90_000));
  const states = (() => {
    const db = new DatabaseSync(join(dataDir, 'complot.db'), { readOnly: true });
    try {
      return db
        .prepare('SELECT name, active, stopped FROM agents_watches ORDER BY created_at')
        .all() as unknown as { name: string; active: number; stopped: string | null }[];
    } finally {
      db.close();
    }
  })();
  report.network = {
    offline: summary(looksSince(cutAt), cutAt, mendAt),
    back: summary(looksSince(mendAt), mendAt, Date.now()),
    afterGoal: summary(looksSince(late.at), late.at, Date.now()),
    watches: states,
    machine: await machineLoad(),
  };
  say(`network: ${JSON.stringify(report.network)}`);
  report.events = events.map((e) => ({ at: new Date(e.at).toISOString(), what: e.what }));
  report.looks = looksSince(0).map((row) => ({
    ...row,
    at: new Date(row.at).toISOString(),
    until: new Date(row.until).toISOString(),
  }));
  report.standIns = { hits: live.hits, tableReads: live.tableReads, goals: live.goals.length };
} finally {
  writeFileSync(join(ROOT, '.tmp', 'watches-soak.json'), JSON.stringify(report, null, 2));
  await closeApp(app, page).catch(() => undefined);
  await live.close();
  await league.close();
  say('report in .tmp/watches-soak.json');
}
