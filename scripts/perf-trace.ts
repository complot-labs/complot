/**
 * Where the processor time goes while something works, in the real, built app
 * with the scripted tool: records the app's own trace (every process, through
 * the debugging protocol's tracing) over a few seconds of one scene, then
 * prints per process and thread the busy time and the events that took it,
 * what was painted, which timers fired and which script ran; before that,
 * what the page changed in its document.
 *
 *   working  one Code thread working with no text arriving, caret out
 *   stream   the thread gallery's long answer at 300 characters a second
 *   agents   one agent working with no text arriving, caret out
 *   chief    the Code section at rest, the working chief in the title bar
 *   computer an agent acting on a page (a scroll and a pause, over and over),
 *            the page open large; `--column on` with its conversation beside
 *
 *   node scripts/perf-trace.ts [--no-build] [--scene working] [--seconds 8]
 *                              [--glass on|off] [--app <folder>] [--keep file.json]
 *                              [--css "<rule>"] [--profile] [--more <categories>] [--top 18]
 *   node scripts/perf-trace.ts --analyze file.json   (a trace kept earlier)
 *
 * `--css "<rule>"` adds one style rule before the recording: an experiment
 * without a rebuild. `--profile` samples the window's script instead of
 * tracing (readable names need a build made without minifying).
 *
 * Tracing costs time itself, so the totals here run above `calm-measure.ts`'s:
 * read the shares, not the sums.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Page } from '@playwright/test';
import { buildApp, hostPid, launchApp, ROOT, removeDir } from './lib/app.ts';
import { serveTestSite } from './lib/browser-site.ts';
import { machineLoad } from './lib/measure.ts';
import { ask, installThreadProbe } from './lib/thread-page.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    'no-build': { type: 'boolean', default: false },
    scene: { type: 'string', default: 'working' },
    seconds: { type: 'string', default: '8' },
    glass: { type: 'string', default: 'on' },
    app: { type: 'string' },
    keep: { type: 'string' },
    top: { type: 'string', default: '18' },
    analyze: { type: 'string' },
    css: { type: 'string' },
    profile: { type: 'boolean', default: false },
    more: { type: 'string' },
    column: { type: 'string', default: 'on' },
  },
});
const APP = values.app === undefined ? undefined : resolve(values.app);
const SECONDS = Math.max(2, Number(values.seconds));
const TOP = Math.max(4, Number(values.top));
const say = (text: string): void => {
  process.stdout.write(`${text}\n`);
};
if (!values['no-build'] && APP === undefined && values.analyze === undefined) buildApp();
mkdirSync(join(ROOT, '.tmp'), { recursive: true });

const HOLD = 'Look at the pictures and hold';

async function placeWindow(app: ElectronApplication, width: number, height: number): Promise<void> {
  await app.evaluate(
    ({ BrowserWindow }, size) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (!win) return;
      win.unmaximize();
      win.setSize(size.width, size.height);
      win.center();
      win.show();
      win.focus();
    },
    { width, height },
  );
}

const blur = (page: Page): Promise<void> =>
  page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

function makeRepository(box: string): { repo: string; env: Record<string, string> } {
  const config = join(box, 'gitconfig');
  writeFileSync(
    config,
    [
      '[user]\n\tname = Test Person\n\temail = person@example.invalid',
      '[init]\n\tdefaultBranch = main',
      '[core]\n\tautocrlf = false\n\tfsmonitor = false',
      '[commit]\n\tgpgsign = false',
      '[gc]\n\tauto = 0',
      '',
    ].join('\n'),
  );
  const env = { GIT_CONFIG_GLOBAL: config, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };
  const repo = join(box, 'storefront');
  mkdirSync(join(repo, 'src'), { recursive: true });
  const git = (...args: string[]): void => {
    execFileSync('git', args, { cwd: repo, env: { ...process.env, ...env }, windowsHide: true });
  };
  git('init', '--quiet', '--initial-branch=main');
  writeFileSync(join(repo, 'README.md'), '# storefront\n');
  writeFileSync(join(repo, 'src', 'app.ts'), 'export const answer = 42;\n');
  git('add', '--all');
  git('commit', '--quiet', '-m', 'Initial commit');
  return { repo, env };
}

/** Waits until the turn holds: every picture drawn, nothing animating, rows stable. */
async function settled(page: Page, scope: string): Promise<void> {
  let last = '';
  let same = 0;
  for (let look = 0; look < 120 && same < 4; look++) {
    await page.waitForTimeout(500);
    const now = await page.evaluate((root) => {
      const images = [...document.querySelectorAll<HTMLImageElement>(`${root} img`)];
      const moving = document
        .getAnimations()
        .some((animation) => animation.playState === 'running');
      const rows = document.querySelectorAll(`${root} .th-item`).length;
      const drawn = images.every((image) => image.complete);
      return `${rows} rows, ${images.length} pictures${drawn ? '' : ' loading'}${moving ? ' moving' : ''}`;
    }, scope);
    same = now === last && !now.includes('loading') && !now.includes('moving') ? same + 1 : 0;
    last = now;
  }
  say(`    the scene holds: ${last}`);
  await page.waitForTimeout(2000);
}

// ---------------------------------------------------------------- the trace

const CATEGORIES = [
  'toplevel',
  'benchmark',
  'devtools.timeline',
  'disabled-by-default-devtools.timeline',
  'disabled-by-default-devtools.timeline.frame',
  'blink',
  'cc',
  'viz',
  'gpu',
  'v8',
  'v8.execute',
  'blink.user_timing',
  'renderer.scheduler',
  'ipc',
  'mojom',
];

/**
 * Records through the debugging protocol's tracing, which the page's session
 * offers: the trace covers every process of the app (the window, the graphics
 * process, the main process), as JSON events.
 */
async function record(page: Page, ms: number, file: string): Promise<void> {
  const categories =
    values.more === undefined ? CATEGORIES : [...CATEGORIES, ...values.more.split(',')];
  const session = await page.context().newCDPSession(page);
  const collected: unknown[] = [];
  session.on('Tracing.dataCollected', (event) => {
    for (const entry of event.value) collected.push(entry);
  });
  const complete = new Promise<void>((done) => {
    session.once('Tracing.tracingComplete', () => done());
  });
  await session.send('Tracing.start', {
    transferMode: 'ReportEvents',
    traceConfig: {
      recordMode: 'recordContinuously',
      includedCategories: categories,
      excludedCategories: ['*'],
    },
  });
  await new Promise((done) => setTimeout(done, ms));
  await session.send('Tracing.end');
  await complete;
  await session.detach().catch(() => undefined);
  writeFileSync(file, JSON.stringify({ traceEvents: collected }));
}

interface TraceEvent {
  readonly ph: string;
  readonly name: string;
  readonly cat?: string;
  readonly pid: number;
  readonly tid: number;
  readonly ts: number;
  readonly dur?: number;
  readonly tdur?: number;
  readonly args?: Record<string, unknown>;
  readonly id?: string | number;
}

const fmt = (value: number, places = 1): string => value.toFixed(places);

function analyze(file: string, seconds: number): void {
  const raw = JSON.parse(readFileSync(file, 'utf8')) as
    | { traceEvents: TraceEvent[] }
    | TraceEvent[];
  const events = Array.isArray(raw) ? raw : raw.traceEvents;
  const processNames = new Map<number, string>();
  const threadNames = new Map<string, string>();
  for (const event of events) {
    if (event.ph !== 'M') continue;
    const name = String((event.args as { name?: string } | undefined)?.name ?? '');
    if (event.name === 'process_name') processNames.set(event.pid, name);
    if (event.name === 'thread_name') threadNames.set(`${event.pid}:${event.tid}`, name);
  }
  const timed = events.filter((event) => event.ph === 'X' && typeof event.dur === 'number');
  let first = Number.POSITIVE_INFINITY;
  let last = 0;
  for (const event of timed) {
    first = Math.min(first, event.ts);
    last = Math.max(last, event.ts + (event.dur ?? 0));
  }
  const span = Math.max(1, (last - first) / 1e6) || seconds;
  say(`trace: ${timed.length} timed events over ${fmt(span, 2)} s`);

  // Per thread: busy time from the outermost events (thread time where known), and self time by name.
  const byThread = new Map<string, TraceEvent[]>();
  for (const event of timed) {
    const key = `${event.pid}:${event.tid}`;
    const list = byThread.get(key) ?? [];
    list.push(event);
    byThread.set(key, list);
  }
  interface ThreadReport {
    key: string;
    label: string;
    busy: number;
    cpu: number;
    self: Map<string, { ms: number; count: number }>;
  }
  const reports: ThreadReport[] = [];
  for (const [key, list] of byThread) {
    list.sort((a, b) => a.ts - b.ts || (b.dur ?? 0) - (a.dur ?? 0));
    const self = new Map<string, { ms: number; count: number }>();
    const stack: { event: TraceEvent; end: number; child: number }[] = [];
    let busy = 0;
    let cpu = 0;
    const close = (upTo: number): void => {
      while (stack.length > 0 && (stack[stack.length - 1] as { end: number }).end <= upTo) {
        const done = stack.pop() as { event: TraceEvent; end: number; child: number };
        const mine = Math.max(0, (done.event.dur ?? 0) - done.child) / 1000;
        const entry = self.get(done.event.name) ?? { ms: 0, count: 0 };
        entry.ms += mine;
        entry.count += 1;
        self.set(done.event.name, entry);
      }
    };
    for (const event of list) {
      close(event.ts);
      const parent = stack[stack.length - 1];
      if (parent === undefined) {
        busy += (event.dur ?? 0) / 1000;
        cpu += (event.tdur ?? event.dur ?? 0) / 1000;
      } else {
        parent.child += event.dur ?? 0;
      }
      stack.push({ event, end: event.ts + (event.dur ?? 0), child: 0 });
    }
    close(Number.POSITIVE_INFINITY);
    const [pid] = key.split(':');
    const label = `${processNames.get(Number(pid)) ?? `pid ${pid}`} / ${threadNames.get(key) ?? key}`;
    reports.push({ key, label, busy, cpu, self });
  }
  reports.sort((a, b) => b.cpu - a.cpu);
  say('');
  say('busy per thread (ms of thread time per second; wall in brackets):');
  for (const report of reports) {
    if (report.cpu / span < 0.5) continue;
    say(`  ${fmt(report.cpu / span).padStart(7)}  (${fmt(report.busy / span)})  ${report.label}`);
  }
  for (const report of reports) {
    if (report.cpu / span < 2) continue;
    say('');
    say(`${report.label}: self time, ms per second (count per second)`);
    const top = [...report.self.entries()].sort((a, b) => b[1].ms - a[1].ms).slice(0, TOP);
    for (const [name, entry] of top) {
      say(
        `  ${fmt(entry.ms / span, 2).padStart(7)}  (${fmt(entry.count / span).padStart(6)})  ${name}`,
      );
    }
  }

  // What the window painted.
  const paints = timed.filter((event) => event.name === 'Paint');
  let area = 0;
  const byLayer = new Map<string, { count: number; area: number }>();
  for (const paint of paints) {
    const data = (paint.args as { data?: { clip?: number[]; layerId?: number; nodeId?: number } })
      ?.data;
    const clip = data?.clip ?? [];
    let painted = 0;
    if (clip.length >= 8) {
      const xs = [clip[0], clip[2], clip[4], clip[6]] as number[];
      const ys = [clip[1], clip[3], clip[5], clip[7]] as number[];
      painted = (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys));
    }
    area += painted;
    const layer = `layer ${data?.layerId ?? '?'}`;
    const entry = byLayer.get(layer) ?? { count: 0, area: 0 };
    entry.count += 1;
    entry.area += painted;
    byLayer.set(layer, entry);
  }
  say('');
  say(
    `paint: ${fmt(paints.length / span)} a second, ${fmt(area / span / 1000)} k px² a second (${paints.length > 0 ? fmt(area / paints.length / 1000) : 0} k px² each)`,
  );
  for (const [layer, entry] of [...byLayer.entries()]
    .sort((a, b) => b[1].area - a[1].area)
    .slice(0, 8)) {
    say(
      `  ${layer}: ${fmt(entry.count / span)} a second, ${fmt(entry.area / entry.count / 1000)} k px² each`,
    );
  }

  // Timers: installs by delay, fires by delay.
  const delays = new Map<number, number>();
  for (const event of events) {
    if (event.name !== 'TimerInstall') continue;
    const data = (event.args as { data?: { timerId?: number; timeout?: number } })?.data;
    if (data?.timerId !== undefined) delays.set(data.timerId, data.timeout ?? -1);
  }
  const fires = new Map<string, number>();
  for (const event of timed) {
    if (event.name !== 'TimerFire') continue;
    const id = (event.args as { data?: { timerId?: number } })?.data?.timerId;
    const delay = id === undefined ? '?' : (delays.get(id) ?? 'set before the trace');
    const key = `timer ${delay} ms`;
    fires.set(key, (fires.get(key) ?? 0) + 1);
  }
  const frames = timed.filter((event) => event.name === 'FireAnimationFrame').length;
  say('');
  say(
    `timers fired a second: ${[...fires.entries()].map(([key, count]) => `${key} × ${fmt(count / span)}`).join(', ') || 'none'}; animation frames ${fmt(frames / span)}`,
  );

  // Script by function.
  const calls = new Map<string, { ms: number; count: number }>();
  for (const event of timed) {
    if (event.name !== 'FunctionCall' && event.name !== 'EvaluateScript') continue;
    const data = (
      event.args as {
        data?: { functionName?: string; url?: string; lineNumber?: number; columnNumber?: number };
      }
    )?.data;
    const where = `${data?.functionName || '(anonymous)'} ${(data?.url ?? '').split('/').pop()}:${data?.lineNumber ?? '?'}:${data?.columnNumber ?? '?'}`;
    const entry = calls.get(where) ?? { ms: 0, count: 0 };
    entry.ms += (event.dur ?? 0) / 1000;
    entry.count += 1;
    calls.set(where, entry);
  }
  say('');
  say('script entered (ms per second, count per second):');
  for (const [where, entry] of [...calls.entries()]
    .sort((a, b) => b[1].ms - a[1].ms)
    .slice(0, 10)) {
    say(
      `  ${fmt(entry.ms / span, 2).padStart(7)}  (${fmt(entry.count / span).padStart(5)})  ${where}`,
    );
  }

  // Frames the compositor produced and the display drew.
  const count = (name: string): number => timed.filter((event) => event.name === name).length;
  say('');
  say(
    `per second: commits ${fmt(count('Commit') / span)}, ProxyMain::BeginMainFrame ${fmt(count('ProxyMain::BeginMainFrame') / span)}, Display::DrawAndSwap ${fmt(count('Display::DrawAndSwap') / span)}, UpdateLayoutTree ${fmt(count('UpdateLayoutTree') / span)}, Layout ${fmt(count('Layout') / span)}, PrePaint ${fmt(count('PrePaint') / span)}, RasterTask ${fmt(count('RasterTask') / span)}`,
  );

  // What became of each frame the window's compositor was asked for (its own frame reporter).
  const states = new Map<string, number>();
  let rough = 0;
  for (const event of events) {
    if (event.name !== 'PipelineReporter' || event.ph !== 'b') continue;
    const report = (
      event.args as { frame_reporter?: { state?: string; affects_smoothness?: boolean } }
    )?.frame_reporter;
    const state = (report?.state ?? 'unknown').replace(/^STATE_/, '').toLowerCase();
    states.set(state, (states.get(state) ?? 0) + 1);
    if (state !== 'presented_all' && state !== 'no_update_desired' && report?.affects_smoothness)
      rough++;
  }
  say(
    `frames: ${[...states.entries()].map(([state, n]) => `${state} ${n}`).join(', ') || 'none'}; dropped or partial that the reporter counts against smoothness: ${rough}`,
  );
}

/** Quitting asks first while something works: the script says yes, and gives up after a while. */
async function close(app: ElectronApplication): Promise<void> {
  const host = await hostPid(app).catch(() => undefined);
  await app
    .evaluate(({ dialog }) => {
      dialog.showMessageBox = (async () => ({
        response: 0,
        checkboxChecked: false,
      })) as typeof dialog.showMessageBox;
    })
    .catch(() => undefined);
  const closed = app.close().then(() => true);
  const late = new Promise<boolean>((done) => setTimeout(() => done(false), 30_000));
  if (!(await Promise.race([closed, late]))) app.process().kill();
  // Its host may still be finishing a write (a git among them): nothing is deleted before it is gone.
  for (let waited = 0; host !== undefined && waited < 30_000; waited += 250) {
    try {
      process.kill(host, 0);
    } catch {
      break;
    }
    await new Promise((done) => setTimeout(done, 250));
  }
}

// ---------------------------------------------------------------- the scenes

async function sceneWorking(): Promise<void> {
  // Its own repository, outside every other one (never one the tree belongs to).
  const box = mkdtempSync(join(tmpdir(), 'complot-trace-'));
  const { repo, env } = makeRepository(box);
  const dataDir = mkdtempSync(join(ROOT, '.tmp', 'trace-data-'));
  const { app, page } = await launchApp({
    dataDir,
    env,
    appDir: APP,
    settings: { 'appearance.glass': values.glass !== 'off' },
  });
  try {
    await placeWindow(app, 1440, 900);
    await page.locator('.code-side').waitFor();
    await page.waitForTimeout(3000);
    await app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = (async () => ({
        canceled: false,
        filePaths: [folder],
      })) as typeof dialog.showOpenDialog;
    }, repo);
    await page.locator('.code-side').getByRole('button', { name: 'Add project' }).first().click();
    await page.locator('[data-project]', { hasText: 'storefront' }).waitFor();
    const editor = page.locator('.code-main [role="textbox"]');
    await page.keyboard.press('Control+n');
    await editor.click();
    await page.keyboard.type(HOLD);
    await page.keyboard.press('Enter');
    await page.locator('.code-title').waitFor({ timeout: 30_000 });
    await page.locator('.code-main .motif-ind').first().waitFor({ timeout: 30_000 });
    await settled(page, '.code-main');
    await page.mouse.move(700, 300);
    await blur(page);
    await page.waitForTimeout(1500);
    await trace(app, page);
  } finally {
    await close(app);
    removeDir(dataDir);
    removeDir(box);
  }
}

async function sceneStream(): Promise<void> {
  const dataDir = mkdtempSync(join(ROOT, '.tmp', 'trace-data-'));
  const { app, page } = await launchApp({
    dataDir,
    appDir: APP,
    settings: { 'appearance.theme': 'dark', 'appearance.glass': values.glass !== 'off' },
  });
  try {
    await placeWindow(app, 1280, 900);
    await installThreadProbe(page);
    await page.evaluate(`window.location.hash = "#/dev/thread/stream"`);
    await page.waitForTimeout(800);
    await page.click('[data-width="full"]');
    await page.click('[data-rate="300"]');
    await page.click('[data-sim="reset"]');
    await page.mouse.move(2, 2);
    await page.waitForTimeout(1500);
    await page.click('[data-sim="start"]');
    await page.mouse.move(2, 2);
    // Into the answer: past the first blocks, where most of the run is spent.
    await page.waitForTimeout(3000);
    await trace(app, page);
    say(
      `    the answer was still streaming at the end: ${!(await ask<boolean>(page, 'hasFooter'))}`,
    );
  } finally {
    await close(app);
    removeDir(dataDir);
  }
}

async function sceneAgents(): Promise<void> {
  const dataDir = mkdtempSync(join(ROOT, '.tmp', 'trace-data-'));
  const { app, page } = await launchApp({
    dataDir,
    appDir: APP,
    settings: { 'appearance.glass': values.glass !== 'off' },
  });
  const room = '.ag-room';
  try {
    await placeWindow(app, 1440, 900);
    await page.getByRole('tab', { name: 'Agents', exact: true }).click();
    await page.waitForSelector('.ag-starts[data-ready]');
    await page.locator('[data-action="new-agent"]').click();
    const form = page.locator('[data-form="create-agent"]');
    await form.waitFor();
    await form.getByLabel('Name').fill('Agent 1');
    await form.getByLabel('Role').fill('Measured');
    await form.getByLabel('Instructions').fill('Be brief.');
    await form.getByRole('button', { name: 'Blue', exact: true }).click();
    await form.locator('[data-action="create"]').click();
    await page.waitForSelector('.ag-head-name:text-is("Agent 1")');
    await page.waitForSelector(`${room}[data-busy]`, { timeout: 15_000 }).catch(() => undefined);
    await page.waitForSelector(`${room}[data-busy]`, { state: 'detached', timeout: 90_000 });
    await page.locator(`${room} .composer-editor`).click();
    await page.keyboard.insertText(HOLD);
    await page.keyboard.press('Enter');
    await page.waitForSelector(`${room}[data-busy]`, { timeout: 15_000 });
    await page.waitForTimeout(5000);
    await blur(page);
    await page.mouse.move(900, 500);
    await page.waitForTimeout(1000);
    await trace(app, page);
  } finally {
    await close(app);
    removeDir(dataDir);
  }
}

async function sceneComputer(): Promise<void> {
  const dataDir = mkdtempSync(join(ROOT, '.tmp', 'trace-data-'));
  const site = await serveTestSite();
  const { app, page } = await launchApp({
    dataDir,
    appDir: APP,
    settings: {
      'appearance.glass': values.glass !== 'off',
      'workspace.section': 'agents',
      'workspace.computerChat': values.column === 'on',
    },
  });
  const room = '.ag-room';
  const tell = async (text: string): Promise<void> => {
    await page.locator(`${room} .composer-editor`).click();
    await page.keyboard.insertText(text);
    await page.keyboard.press('Enter');
    await page.waitForSelector(`${room}[data-busy]`, { timeout: 15_000 });
  };
  const call = (tool: string, args: object): string =>
    `call complot-browser.${tool} ${JSON.stringify(args)}`;
  try {
    await placeWindow(app, 1440, 900);
    await page.waitForSelector('.ag-starts[data-ready]');
    await page.locator('[data-action="new-agent"]').click();
    const form = page.locator('[data-form="create-agent"]');
    await form.waitFor();
    await form.getByLabel('Name').fill('Agent 1');
    await form.getByLabel('Role').fill('Measured');
    await form.getByLabel('Instructions').fill('Be brief.');
    await form.locator('[data-action="create"]').click();
    await page.waitForSelector('.ag-head-name:text-is("Agent 1")');
    await page.waitForSelector(`${room}[data-busy]`, { timeout: 15_000 }).catch(() => undefined);
    await page.waitForSelector(`${room}[data-busy]`, { state: 'detached', timeout: 90_000 });
    await tell(call('tabs', { action: 'new', url: `${site.origin}/long.html` }));
    await page.waitForSelector(`${room}[data-busy]`, { state: 'detached', timeout: 60_000 });
    await page.locator('[data-control="browser"]').first().click();
    const acting = Array.from({ length: 60 }, (_, step) => [
      call('scroll', { direction: step % 2 === 0 ? 'down' : 'up', amount: 600 }),
      call('wait', { ms: 1500 }),
    ]).flat();
    await tell(acting.join('\n'));
    await page.locator('.ag-card').last().click();
    await page.waitForSelector('.ag-cs');
    await page.waitForTimeout(4000);
    await blur(page);
    await page.mouse.move(900, 500);
    await page.waitForTimeout(1000);
    say(`the conversation beside the page: ${(await page.locator('.ag-cs-chat').count()) > 0}`);
    await trace(app, page);
  } finally {
    await close(app);
    await site.close();
    removeDir(dataDir);
  }
}

async function sceneChief(): Promise<void> {
  const dataDir = mkdtempSync(join(ROOT, '.tmp', 'trace-data-'));
  const { app, page } = await launchApp({
    dataDir,
    appDir: APP,
    settings: { 'workspace.section': 'agents', 'appearance.glass': values.glass !== 'off' },
  });
  const room = '.ag-room';
  try {
    await placeWindow(app, 1440, 900);
    await page.waitForSelector('.ag-starts[data-ready]');
    await page.locator('[data-action="create-chief"]').click();
    const form = page.locator('[data-form="create-agent"]');
    await form.waitFor();
    await form.locator('[data-action="create"]').click();
    await page.waitForSelector('.ch-tile[data-chief]');
    await page.waitForSelector(`${room}[data-busy]`, { timeout: 15_000 }).catch(() => undefined);
    await page.waitForSelector(`${room}[data-busy]`, { state: 'detached', timeout: 90_000 });
    await page.locator(`${room} .composer-editor`).click();
    await page.keyboard.insertText(HOLD);
    await page.keyboard.press('Enter');
    await page.waitForSelector(`${room}[data-busy]`, { timeout: 15_000 });
    await page.keyboard.press('Control+1');
    await page.waitForSelector('[data-section="code"]:not([hidden])');
    await page.waitForSelector('.shell-titlebar [data-presence][data-state="working"]', {
      timeout: 15_000,
    });
    await blur(page);
    await page.mouse.move(900, 500);
    await page.waitForTimeout(3000);
    await trace(app, page);
  } finally {
    await close(app);
    removeDir(dataDir);
  }
}

/** What the page changed in its document over `ms`: element (by its first class), what changed, how often. */
async function mutations(page: Page, ms: number): Promise<void> {
  const seen = await page.evaluate(async (wait) => {
    const counts: Record<string, number> = {};
    const name = (node: Node | null): string => {
      const element = node instanceof Element ? node : (node?.parentElement ?? null);
      if (element === null) return '?';
      const own = element.classList[0];
      const parent = element.parentElement;
      const above = parent?.classList[0] ?? parent?.tagName.toLowerCase() ?? '';
      return `${above} > ${element.tagName.toLowerCase()}${own === undefined ? '' : `.${own}`}`;
    };
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        const what =
          record.type === 'attributes'
            ? `@${record.attributeName}`
            : record.type === 'characterData'
              ? 'text'
              : 'children';
        const key = `${name(record.target)} ${what}`;
        counts[key] = (counts[key] ?? 0) + 1;
      }
    });
    observer.observe(document, {
      subtree: true,
      attributes: true,
      characterData: true,
      childList: true,
    });
    await new Promise((done) => setTimeout(done, wait));
    observer.disconnect();
    return counts;
  }, ms);
  say(`the document changed, per second, over ${ms / 1000} s:`);
  for (const [key, count] of Object.entries(seen)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 25)) {
    say(`  ${(count / (ms / 1000)).toFixed(1).padStart(6)}  ${key}`);
  }
}

interface ProfileNode {
  readonly id: number;
  readonly callFrame: {
    readonly functionName: string;
    readonly url: string;
    readonly lineNumber: number;
  };
  readonly children?: readonly number[];
}

/**
 * The window's script, sampled for `ms` by the debugging protocol's profiler
 * (the page's own thread only): where its time went, by function (self) and
 * by function with everything it called (total). Names are readable in a
 * build made without minifying.
 */
async function profile(page: Page, ms: number): Promise<void> {
  const session = await page.context().newCDPSession(page);
  await session.send('Profiler.enable');
  await session.send('Profiler.setSamplingInterval', { interval: 250 });
  await session.send('Profiler.start');
  await new Promise((done) => setTimeout(done, ms));
  const { profile: taken } = await session.send('Profiler.stop');
  await session.detach().catch(() => undefined);
  const nodes = new Map<number, ProfileNode>();
  for (const node of taken.nodes as ProfileNode[]) nodes.set(node.id, node);
  const parent = new Map<number, number>();
  for (const node of nodes.values())
    for (const child of node.children ?? []) parent.set(child, node.id);
  const deltas = taken.timeDeltas ?? [];
  const samples = taken.samples ?? [];
  const self = new Map<string, number>();
  const total = new Map<string, number>();
  const label = (node: ProfileNode): string =>
    `${node.callFrame.functionName || '(anonymous)'} ${node.callFrame.url.split('/').pop()}:${node.callFrame.lineNumber + 1}`;
  let busy = 0;
  samples.forEach((id, index) => {
    const ms = (deltas[index + 1] ?? deltas[index] ?? 0) / 1000;
    const node = nodes.get(id);
    if (node === undefined) return;
    const name = label(node);
    if (name.startsWith('(idle)')) return;
    busy += ms;
    self.set(name, (self.get(name) ?? 0) + ms);
    const seen = new Set<string>();
    for (let at: number | undefined = id; at !== undefined; at = parent.get(at)) {
      const up = nodes.get(at);
      if (up === undefined) break;
      const key = label(up);
      if (seen.has(key)) continue;
      seen.add(key);
      total.set(key, (total.get(key) ?? 0) + ms);
    }
  });
  const seconds = ms / 1000;
  say(`script on the window's thread: ${(busy / seconds).toFixed(1)} ms a second (idle left out)`);
  say('self, ms a second:');
  for (const [name, time] of [...self.entries()].sort((a, b) => b[1] - a[1]).slice(0, TOP)) {
    say(`  ${(time / seconds).toFixed(2).padStart(7)}  ${name}`);
  }
  say('total (with what it called), ms a second:');
  for (const [name, time] of [...total.entries()].sort((a, b) => b[1] - a[1]).slice(0, TOP * 2)) {
    say(`  ${(time / seconds).toFixed(2).padStart(7)}  ${name}`);
  }
}

async function trace(_app: ElectronApplication, page: Page): Promise<void> {
  const front = await page.evaluate(() => document.hasFocus());
  if (values.css !== undefined) {
    // An experiment: one more style rule, through the style sheet interface (no inline styles here).
    await page.evaluate((rule) => {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(rule);
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    }, values.css);
    say(`with the rule: ${values.css}`);
    await page.waitForTimeout(1000);
  }
  say(`machine: ${await machineLoad(2000)} % busy; window in front: ${front}`);
  if (values.profile) {
    await profile(page, SECONDS * 1000);
    return;
  }
  await mutations(page, 3000);
  // Kept where asked; otherwise in a folder of its own, gone once read.
  const folder = values.keep === undefined ? mkdtempSync(join(ROOT, '.tmp', 'trace-')) : undefined;
  const file = values.keep ?? join(folder as string, 'trace.json');
  await record(page, SECONDS * 1000, file);
  if (folder === undefined) say(`trace written: ${file}`);
  analyze(file, SECONDS);
  if (folder !== undefined) removeDir(folder);
}

const scenes: Record<string, () => Promise<void>> = {
  working: sceneWorking,
  stream: sceneStream,
  agents: sceneAgents,
  chief: sceneChief,
  computer: sceneComputer,
};
if (values.analyze !== undefined) {
  analyze(resolve(values.analyze), SECONDS);
} else {
  const scene = scenes[values.scene];
  if (scene === undefined) throw new Error(`no scene ${values.scene}`);
  await scene();
}
