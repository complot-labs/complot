/**
 * What the app costs on this machine while something works, in the real,
 * built app with the scripted tool, against throwaway folders:
 *
 *   working  the Code section at rest; one thread working with no text
 *            arriving (caret out of and in the composer); three working at once
 *   one      only the first two of those: at rest, and one thread working, caret out
 *   agents   the Agents section: one agent working with no text arriving; then
 *            its browser: two pages open with its Browser tab on screen (idle,
 *            the agent acting on a page, one page open large, the window
 *            hidden while it acts) and a turn that holds with the tab open
 *   chief    the chief of staff: its character in the title bar over the Code
 *            section (idle, then working, then over a working thread), and
 *            its computer at rest (the wallpaper) in the Agents section
 *   hidden   the window hidden to the tray for a minute while a thread works
 *   stream   the thread gallery's long answer at 300 characters a second
 *            (glass on, then off): processor time of every process of the app
 *   scroll   the gallery's 3,000-item thread wheeled up and down (glass on, off)
 *
 *   node scripts/calm-measure.ts [--no-build] [--only working,one,agents,chief,hidden,stream,scroll]
 *                                [--seconds 20] [--hidden-seconds 60] [--out file.json]
 *                                [--app <folder>]
 *
 * `--app` measures another build instead of this one (a folder with its own
 * package.json and out/, e.g. an earlier commit extracted and built under
 * .tmp/): runs of the two taken in turn see about the same load.
 *
 * Processor time is read from the app's own process metrics (seconds of CPU
 * between two readings, as a share of one core): "all" is every process of
 * the app, "window" its renderer, "gpu" the graphics process. The load of the
 * whole machine during each reading is printed next to it, and a reading the
 * window spent out of the front is marked: on a shared machine, read the
 * numbers next to both. Nothing polls the page while it is measured.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Page } from '@playwright/test';
import { buildApp, hostPid, launchApp, ROOT, removeDir } from './lib/app.ts';
import { serveTestSite } from './lib/browser-site.ts';

/** A throwaway folder inside this checkout's .tmp/, for one app's data. */
function tempDataDir(): string {
  mkdirSync(join(ROOT, '.tmp'), { recursive: true });
  return mkdtempSync(join(ROOT, '.tmp', 'calm-data-'));
}

import { type CpuRow, cpuOver, formatCpu, machineLoad } from './lib/measure.ts';
import { ask, installThreadProbe } from './lib/thread-page.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    'no-build': { type: 'boolean', default: false },
    only: { type: 'string', default: 'working,agents,chief,hidden,stream,scroll' },
    seconds: { type: 'string', default: '20' },
    'hidden-seconds': { type: 'string', default: '60' },
    out: { type: 'string' },
    app: { type: 'string' },
  },
});
const APP = values.app === undefined ? undefined : resolve(values.app);
const SECONDS = Math.max(5, Number(values.seconds));
const HIDDEN_SECONDS = Math.max(10, Number(values['hidden-seconds']));
const PARTS = new Set(values.only.split(','));
const say = (text: string): void => {
  process.stdout.write(`${text}\n`);
};

interface Row extends CpuRow {
  readonly label: string;
  /** The window was the active one at both ends of the reading. */
  readonly inFront: boolean;
  /** Pictures the window presented per second, counted after the reading (counting costs too). */
  pictures?: number;
  /** Animations and transitions running on the page at the end, by the class of their element. */
  animations?: readonly string[];
  /** Timer, interval and animation-frame callbacks the page ran during the reading. */
  timers?: readonly string[];
}
const rows: Row[] = [];
/** The processor time a reading took in all, in seconds: comparable when a run took longer under load. */
const work = (row: CpuRow): number => Math.round(row.all * row.seconds) / 100;

if (!values['no-build'] && APP === undefined) buildApp();
say(`machine before the run: ${await machineLoad(5000)} % of all cores busy`);

/** The renderer of the app's own window (a helper window would not be the app's cost). */
const rendererOf = (app: ElectronApplication): Promise<number | undefined> =>
  app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]?.webContents.getOSProcessId(),
  );

const inFront = (page: Page): Promise<boolean> =>
  page.evaluate(() => document.hasFocus() && document.visibilityState === 'visible');

async function measure(
  app: ElectronApplication,
  page: Page,
  label: string,
  seconds = SECONDS,
  hidden = false,
): Promise<Row> {
  const renderer = await rendererOf(app);
  const front = hidden || (await inFront(page));
  const cpu = await cpuOver(app, seconds * 1000, renderer);
  const after = hidden || (await inFront(page));
  const row: Row = { label, inFront: front && after, ...cpu };
  rows.push(row);
  say(`${formatCpu(label, row)}${row.inFront ? '' : '  ·  NOT IN FRONT'}`);
  if (!hidden) {
    row.animations = await running(page);
    row.pictures = await pictures(app, 5000);
    say(
      `    ${row.pictures} pictures a second; running: ${row.animations.join(', ') || 'nothing'}`,
    );
  }
  return row;
}

/** Pictures the window presents per second over `ms`, counted by the compositor. */
async function pictures(app: ElectronApplication, ms: number): Promise<number> {
  await app.evaluate(({ BrowserWindow }) => {
    const contents = BrowserWindow.getAllWindows()[0]?.webContents;
    const state = globalThis as unknown as { calmFrames?: number };
    state.calmFrames = 0;
    contents?.beginFrameSubscription(true, () => {
      state.calmFrames = (state.calmFrames ?? 0) + 1;
    });
  });
  await new Promise((done) => setTimeout(done, ms));
  const count = await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.webContents.endFrameSubscription();
    return (globalThis as unknown as { calmFrames?: number }).calmFrames ?? 0;
  });
  return Math.round((count / ms) * 10_000) / 10;
}

/** What the page animates by itself right now (CSS animations, transitions, scripted ones). */
function running(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    document
      .getAnimations()
      .filter((animation) => animation.playState === 'running')
      .map((animation) => {
        const target = (animation.effect as KeyframeEffect | null)?.target;
        const name = (animation as CSSAnimation).animationName ?? animation.constructor.name;
        return `${name} on .${target?.classList[0] ?? target?.tagName ?? '?'}`;
      }),
  );
}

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

async function setShown(app: ElectronApplication, page: Page, shown: boolean): Promise<void> {
  await app.evaluate(({ BrowserWindow }, show) => {
    const win = BrowserWindow.getAllWindows()[0];
    if (show) {
      win?.show();
      win?.focus();
    } else {
      win?.hide();
    }
  }, shown);
  await page.waitForTimeout(2000);
}

/**
 * Counts, from now on, every timer, interval and animation-frame callback the
 * page runs (by delay), so a reading can say what the window still did while
 * it was hidden. The wrappers keep the browser's own ids, so clearing works.
 */
async function countTimers(page: Page): Promise<void> {
  await page.evaluate(() => {
    type Counts = { fired: Record<string, number> };
    const state = window as unknown as { calmTimers?: Counts };
    if (state.calmTimers !== undefined) {
      state.calmTimers.fired = {};
      return;
    }
    const counts: Counts = { fired: {} };
    state.calmTimers = counts;
    const note = (kind: string): void => {
      counts.fired[kind] = (counts.fired[kind] ?? 0) + 1;
    };
    const timeout = window.setTimeout.bind(window);
    const interval = window.setInterval.bind(window);
    const frame = window.requestAnimationFrame.bind(window);
    window.setTimeout = ((handler: TimerHandler, ms?: number, ...rest: unknown[]) =>
      timeout(
        (...args: unknown[]) => {
          note(`timeout ${Math.round(ms ?? 0)} ms`);
          if (typeof handler === 'function') handler(...args);
        },
        ms,
        ...rest,
      )) as typeof window.setTimeout;
    window.setInterval = ((handler: TimerHandler, ms?: number, ...rest: unknown[]) =>
      interval(
        (...args: unknown[]) => {
          note(`interval ${Math.round(ms ?? 0)} ms`);
          if (typeof handler === 'function') handler(...args);
        },
        ms,
        ...rest,
      )) as typeof window.setInterval;
    window.requestAnimationFrame = (callback: FrameRequestCallback) =>
      frame((time) => {
        note('animation frame');
        callback(time);
      });
  });
}

/** What the page's timers did since `countTimers`, as "kind × count". */
const firedTimers = (page: Page): Promise<string[]> =>
  page.evaluate(() =>
    Object.entries(
      (window as unknown as { calmTimers?: { fired: Record<string, number> } }).calmTimers?.fired ??
        {},
    ).map(([kind, count]) => `${kind} × ${count}`),
  );

/**
 * Starts counting the page's own work as the browser keeps it (tasks, script,
 * style, layout); the returned function says how much there was since. One
 * session for both readings: the counts start when it is enabled.
 */
async function watchWork(page: Page): Promise<() => Promise<string>> {
  const session = await page.context().newCDPSession(page);
  await session.send('Performance.enable');
  const read = async (): Promise<Record<string, number>> => {
    const { metrics } = await session.send('Performance.getMetrics');
    return Object.fromEntries(metrics.map((metric) => [metric.name, metric.value]));
  };
  const before = await read();
  return async () => {
    const after = await read();
    await session.detach().catch(() => undefined);
    const ms = (name: string): number =>
      Math.round(((after[name] ?? 0) - (before[name] ?? 0)) * 1000);
    const count = (name: string): number => (after[name] ?? 0) - (before[name] ?? 0);
    return `tasks ${ms('TaskDuration')} ms, script ${ms('ScriptDuration')} ms, style ${ms('RecalcStyleDuration')} ms (${count('RecalcStyleCount')}), layout ${ms('LayoutDuration')} ms (${count('LayoutCount')})`;
  };
}

/** Takes the caret out of the composer: a blinking caret is a picture twice a second. */
const blur = (page: Page): Promise<void> =>
  page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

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

// ---------------------------------------------------------------- the Code section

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

/** A prompt the scripted tool works on for ten minutes without writing a word. */
const HOLD = 'Look at the pictures and hold';

/** Adds the repository as a project of the Code section (the folder dialog answers by itself). */
async function addProject(app: ElectronApplication, page: Page, repo: string): Promise<void> {
  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = (async () => ({
      canceled: false,
      filePaths: [folder],
    })) as typeof dialog.showOpenDialog;
  }, repo);
  await page.locator('.code-side').getByRole('button', { name: 'Add project' }).first().click();
  await page.locator('[data-project]', { hasText: 'storefront' }).waitFor();
}

/** The turn reached its hold: every picture it looked at is drawn and nothing animates. */
async function settled(page: Page): Promise<void> {
  let last = '';
  let same = 0;
  for (let look = 0; look < 120 && same < 4; look++) {
    await page.waitForTimeout(500);
    const now = await page.evaluate(() => {
      const images = [...document.querySelectorAll<HTMLImageElement>('.code-main img')];
      const moving = document
        .getAnimations()
        .some((animation) => animation.playState === 'running');
      const rows = document.querySelectorAll('.code-main .th-item').length;
      const drawn = images.every((image) => image.complete);
      return `${rows} rows, ${images.length} pictures${drawn ? '' : ' loading'}${moving ? ' moving' : ''}`;
    });
    same = now === last && !now.includes('loading') && !now.includes('moving') ? same + 1 : 0;
    last = now;
  }
  say(`    the turn holds: ${last}`);
  await page.waitForTimeout(2000);
}

/** A new Code thread that works on something that holds, with nothing arriving. */
async function startHolding(page: Page): Promise<void> {
  await page.keyboard.press('Control+n');
  await page.locator('.code-main [role="textbox"]').click();
  await page.keyboard.type(HOLD);
  await page.keyboard.press('Enter');
  await page.locator('.code-title').waitFor({ timeout: 30_000 });
  // The pictures are looked at; then the turn holds, working, with nothing arriving.
  await page.locator('.code-main .motif-ind').first().waitFor({ timeout: 30_000 });
  await settled(page);
}

async function codeSection(): Promise<void> {
  // Its own repository, outside every other one (never one the tree belongs to).
  const box = mkdtempSync(join(tmpdir(), 'complot-calm-'));
  const { repo, env } = makeRepository(box);
  const dataDir = tempDataDir();
  const { app, page } = await launchApp({ dataDir, env, appDir: APP });
  try {
    await placeWindow(app, 1440, 900);
    await page.locator('.code-side').waitFor();
    await page.waitForTimeout(5000);
    await blur(page);
    await page.mouse.move(700, 300);
    await measure(app, page, 'code: at rest, empty thread');

    await addProject(app, page, repo);
    const editor = page.locator('.code-main [role="textbox"]');
    const start = (): Promise<void> => startHolding(page);

    await start();
    await page.mouse.move(700, 300);
    await blur(page);
    await page.waitForTimeout(1500);
    await measure(app, page, 'code: one thread working, caret out of the composer');
    if (!PARTS.has('working') && !PARTS.has('hidden')) return;
    await editor.click();
    await page.mouse.move(700, 300);
    await page.waitForTimeout(1000);
    await measure(app, page, 'code: one thread working, caret in the composer');

    await start();
    await start();
    const working = await page.locator('.code-side .motif-ind').count();
    say(`    working indicators in the sidebar: ${working}`);
    await page.mouse.move(700, 300);
    await blur(page);
    await page.waitForTimeout(1500);
    await measure(app, page, 'code: three threads working, caret out of the composer');
    await editor.click();
    await page.mouse.move(700, 300);
    await page.waitForTimeout(1000);
    await measure(app, page, 'code: three threads working, caret in the composer');

    if (PARTS.has('hidden')) {
      // Hidden to the tray, the window loses focus and its caret stops; the test driver keeps
      // the page focused and on screen (it holds the page as captured), so the script takes the
      // caret out itself.
      await blur(page);
      await countTimers(page);
      await setShown(app, page, false);
      const busyBefore = await page.locator('.code-side .motif-ind').count();
      await countTimers(page);
      const work = await watchWork(page);
      const row = await measure(
        app,
        page,
        `hidden: three threads working, window hidden ${HIDDEN_SECONDS} s`,
        HIDDEN_SECONDS,
        true,
      );
      // While still hidden: what the page ran, and how many pictures it presented.
      const fired = await firedTimers(page);
      row.timers = fired;
      say(`    the page's timers while hidden: ${fired.join(', ') || 'none fired'}`);
      say(`    the page's work while hidden: ${await work()}`);
      const seen = await page.evaluate(() => ({
        visibility: document.visibilityState,
        window: document.documentElement.dataset.window ?? '?',
        caret:
          document.activeElement?.getAttribute('role') ?? document.activeElement?.tagName ?? '?',
        moving: document.getAnimations().filter((animation) => animation.playState === 'running')
          .length,
      }));
      say(
        `    while hidden the page says: visibility ${seen.visibility}, window ${seen.window}, focus on ${seen.caret}, ${seen.moving} animations running`,
      );
      row.pictures = await pictures(app, 5000);
      say(`    ${row.pictures} pictures a second while hidden`);
      await setShown(app, page, true);
      // The sessions went on: the same threads still work once the window is back.
      const busyAfter = await page.locator('.code-side .motif-ind').count();
      say(`    threads working before hiding ${busyBefore}, after showing again ${busyAfter}`);
      await page.waitForTimeout(1500);
      await blur(page);
      await measure(app, page, 'code: three working, shown again, caret out');
    }
  } finally {
    await close(app);
    removeDir(dataDir);
    removeDir(box);
  }
}

// ---------------------------------------------------------------- the Agents section

async function agentsSection(): Promise<void> {
  const dataDir = tempDataDir();
  const { app, page } = await launchApp({ dataDir, appDir: APP });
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
    await blur(page);
    await page.mouse.move(900, 500);
    await page.waitForTimeout(3000);
    await measure(app, page, 'agents: one idle agent, caret out');

    await page.locator(`${room} .composer-editor`).click();
    await page.keyboard.insertText(HOLD);
    await page.keyboard.press('Enter');
    await page.waitForSelector(`${room}[data-busy]`, { timeout: 15_000 });
    await page.waitForTimeout(5000);
    await blur(page);
    await page.mouse.move(900, 500);
    await page.waitForTimeout(1000);
    await measure(app, page, 'agents: one agent working, nothing arriving, caret out');
  } finally {
    await close(app);
    removeDir(dataDir);
  }
}

/** Sends a message to the agent on screen and waits until its turn has started. */
async function tell(page: Page, room: string, text: string): Promise<void> {
  await page.locator(`${room} .composer-editor`).click();
  await page.keyboard.insertText(text);
  await page.keyboard.press('Enter');
  await page.waitForSelector(`${room}[data-busy]`, { timeout: 15_000 });
}

/** Ends the agent's turn with the pill's Stop and waits until it rests (at rest already: nothing). */
async function stopTurn(page: Page, room: string): Promise<void> {
  if ((await page.locator(`${room}[data-busy]`).count()) === 0) return;
  await page.locator(`${room} button[aria-label="Stop"]`).first().click();
  await page.waitForSelector(`${room}[data-busy]`, { state: 'detached', timeout: 60_000 });
}

/**
 * Counts, from now on, every picture main takes of a page (`capturePage`, on
 * any web contents): returns how many were taken since the last call.
 */
async function pageCaptures(app: ElectronApplication): Promise<number> {
  return app.evaluate(({ webContents }) => {
    type Counted = { calmCaptures?: number };
    const state = globalThis as Counted;
    if (state.calmCaptures === undefined) {
      state.calmCaptures = 0;
      let proto: object | null = webContents.getAllWebContents()[0] ?? null;
      while (proto !== null && !Object.hasOwn(proto, 'capturePage')) {
        proto = Object.getPrototypeOf(proto);
      }
      if (proto !== null) {
        const holder = proto as { capturePage: (...args: unknown[]) => unknown };
        const original = holder.capturePage;
        holder.capturePage = function (this: unknown, ...args: unknown[]) {
          state.calmCaptures = (state.calmCaptures ?? 0) + 1;
          return original.apply(this, args);
        };
      }
    }
    const count = state.calmCaptures;
    state.calmCaptures = 0;
    return count;
  });
}

/**
 * The agent's browser: two pages open and its Browser tab on screen, at rest;
 * the agent acting on a page (a scroll and a pause, over and over); one page
 * open large; the window hidden while it acts; then a turn that holds with
 * the tab open. Against an earlier build (`--app`), the same steps open its
 * Computer tab, which shows the page the agent drives.
 */
async function agentsBrowser(): Promise<void> {
  const dataDir = tempDataDir();
  const site = await serveTestSite();
  const { app, page } = await launchApp({
    dataDir,
    appDir: APP,
    settings: { 'workspace.section': 'agents' },
  });
  const room = '.ag-room';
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

    const call = (tool: string, args: object): string =>
      `call complot-browser.${tool} ${JSON.stringify(args)}`;
    await tell(
      page,
      room,
      [
        call('tabs', { action: 'new', url: `${site.origin}/forms.html` }),
        call('tabs', { action: 'new', url: `${site.origin}/long.html` }),
      ].join('\n'),
    );
    await page.waitForSelector(`${room}[data-busy]`, { state: 'detached', timeout: 60_000 });
    await page.locator('[data-control="browser"], [data-control="computer"]').first().click();
    await page.waitForTimeout(3000);
    await blur(page);
    await page.mouse.move(900, 500);
    await page.waitForTimeout(2000);
    await pageCaptures(app);
    await measure(app, page, 'agents: two pages open, its browser tab on screen, idle');
    say(`    pictures of its pages taken meanwhile: ${await pageCaptures(app)}`);

    // About three minutes of a scroll and a pause on the page it has open: still acting when the
    // window is hidden, after every view of it was measured.
    const acting = Array.from({ length: 90 }, (_, step) => [
      call('scroll', { direction: step % 2 === 0 ? 'down' : 'up', amount: 600 }),
      call('wait', { ms: 1500 }),
    ]).flat();
    await tell(page, room, acting.join('\n'));
    await page.waitForTimeout(4000);
    await blur(page);
    await page.mouse.move(900, 500);
    await pageCaptures(app);
    await measure(app, page, 'agents: acting in its browser, its browser tab on screen');
    say(`    pictures of its pages taken meanwhile: ${await pageCaptures(app)}`);

    // A card opens its page large (an earlier build has no cards: its tab already shows the page).
    const card = page.locator('.ag-card').last();
    if ((await card.count()) > 0) {
      await card.click();
      await page.waitForTimeout(2000);
      await blur(page);
      await page.mouse.move(900, 500);
      await pageCaptures(app);
      await measure(app, page, 'agents: acting in its browser, the page open large');
      say(`    pictures of its pages taken meanwhile: ${await pageCaptures(app)}`);
      // A message sent from the field under the page while it acts: queued, its exchange floats
      // over the page's foot (an earlier build opens its conversation instead: not measured).
      const field = page.locator('.ag-cs-dock .composer-editor');
      if ((await field.count()) > 0) {
        await field.click();
        await page.keyboard.insertText('Keep going');
        await page.keyboard.press('Enter');
        await page.waitForTimeout(2000);
        if ((await page.locator('.ag-cs-exchange').count()) > 0) {
          await blur(page);
          await page.mouse.move(900, 500);
          await pageCaptures(app);
          await measure(
            app,
            page,
            'agents: acting in its browser, the page large, an exchange over it',
          );
          say(`    pictures of its pages taken meanwhile: ${await pageCaptures(app)}`);
        } else if ((await page.locator('.ag-cs-chat').count()) > 0) {
          await page.locator('[data-action="toggle-chat"]').click();
          await page.waitForTimeout(1000);
        }
      }
      // Its conversation beside the page (an earlier build has no such column).
      const column = page.locator('[data-action="toggle-chat"]');
      if ((await column.count()) > 0) {
        await column.click();
        await page.waitForTimeout(2000);
        await blur(page);
        await page.mouse.move(900, 500);
        await pageCaptures(app);
        await measure(
          app,
          page,
          'agents: acting in its browser, the page large beside its conversation',
        );
        say(`    pictures of its pages taken meanwhile: ${await pageCaptures(app)}`);
        if (await column.isVisible()) await column.click();
        else say('    (the large view was not on screen any more to hide its conversation)');
      }
      const back = page.locator('[data-action="back-to-chat"]');
      if (await back.isVisible()) await back.click();
      await page.waitForTimeout(1500);
    }

    await blur(page);
    await countTimers(page);
    await setShown(app, page, false);
    await countTimers(page);
    await pageCaptures(app);
    const hidden = await measure(
      app,
      page,
      'agents: acting in its browser, window hidden',
      SECONDS,
      true,
    );
    say(`    pictures of its pages taken while hidden: ${await pageCaptures(app)}`);
    hidden.timers = await firedTimers(page);
    say(`    the page's timers while hidden: ${hidden.timers.join(', ') || 'none fired'}`);
    hidden.pictures = await pictures(app, 5000);
    say(`    ${hidden.pictures} pictures a second while hidden`);
    await setShown(app, page, true);

    await stopTurn(page, room);
    await tell(page, room, HOLD);
    await page.waitForTimeout(5000);
    await blur(page);
    await page.mouse.move(900, 500);
    await page.waitForTimeout(1000);
    await measure(app, page, 'agents: working, nothing arriving, its browser tab on screen');
  } finally {
    await close(app);
    await site.close();
    removeDir(dataDir);
  }
}

// ---------------------------------------------------------------- the chief of staff

async function chiefParts(): Promise<void> {
  // Its own repository, outside every other one (never one the tree belongs to).
  const box = mkdtempSync(join(tmpdir(), 'complot-calm-'));
  const { repo, env } = makeRepository(box);
  const dataDir = tempDataDir();
  const { app, page } = await launchApp({
    dataDir,
    env,
    appDir: APP,
    settings: { 'workspace.section': 'agents' },
  });
  const room = '.ag-room';
  const presence = '.shell-titlebar [data-presence]';
  const settle = async (): Promise<void> => {
    await blur(page);
    await page.mouse.move(900, 500);
    await page.waitForTimeout(3000);
    await countTimers(page);
  };
  const timers = async (): Promise<void> => {
    say(`    the page's timers meanwhile: ${(await firedTimers(page)).join(', ') || 'none fired'}`);
  };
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
    await settle();
    await measure(app, page, 'chief: idle, its conversation open, caret out');
    await timers();

    // Its browser with no page (the chief's browser is off until it is turned on).
    await page.locator('[data-control="browser"]').click();
    const turnOn = page.getByRole('button', { name: 'Turn it on' });
    await turnOn.waitFor({ timeout: 15_000 }).catch(() => undefined);
    if ((await turnOn.count()) > 0) await turnOn.click();
    await page.waitForSelector('.ag-panel .ui-empty', { timeout: 30_000 });
    await settle();
    await measure(app, page, 'chief: idle, its Browser tab with no page on screen');
    await timers();

    // The Code section with nothing working: the chief's character in the title bar.
    await page.keyboard.press('Control+1');
    await page.waitForSelector('[data-section="code"]:not([hidden])');
    await page.waitForSelector(presence);
    await settle();
    await measure(app, page, 'code at rest, the idle chief in the title bar');
    await timers();

    // The chief works on something that holds; the Code section is in front.
    await page.keyboard.press('Control+2');
    await page.locator(`${room} .composer-editor`).click();
    await page.keyboard.insertText(HOLD);
    await page.keyboard.press('Enter');
    await page.waitForSelector(`${room}[data-busy]`, { timeout: 15_000 });
    await page.waitForTimeout(3000);
    await settle();
    await measure(app, page, 'chief working, its conversation open, caret out');
    await timers();
    await page.keyboard.press('Control+1');
    await page.waitForSelector('[data-section="code"]:not([hidden])');
    await page
      .waitForSelector(`${presence}[data-state="working"]`, { timeout: 15_000 })
      .catch(() => say('    (the presence did not say working)'));
    await settle();
    await measure(app, page, 'code at rest, the working chief in the title bar');
    await timers();

    // A Code thread works too: what the chief adds is this reading less the code section's
    // "one thread working, caret out of the composer".
    await addProject(app, page, repo);
    await startHolding(page);
    await page
      .waitForSelector(`${presence}[data-state="working"]`, { timeout: 15_000 })
      .catch(() => say('    (the presence did not say working)'));
    await settle();
    await measure(app, page, 'code: one thread working, the working chief in the title bar');
    await timers();
  } finally {
    await close(app);
    removeDir(dataDir);
    removeDir(box);
  }
}

// ---------------------------------------------------------------- the thread gallery

async function gallery(glass: boolean): Promise<void> {
  const dataDir = tempDataDir();
  const { app, page } = await launchApp({
    dataDir,
    appDir: APP,
    settings: { 'appearance.theme': 'dark', 'appearance.glass': glass },
  });
  const tag = glass ? 'glass on' : 'glass off';
  try {
    await placeWindow(app, 1280, 900);
    await installThreadProbe(page);
    const go = async (hash: string): Promise<void> => {
      await page.evaluate(`window.location.hash = ${JSON.stringify(hash)}`);
      await page.waitForTimeout(800);
    };
    if (PARTS.has('stream')) {
      await go('#/dev/thread/stream');
      await page.click('[data-width="full"]');
      await page.click('[data-rate="300"]');
      await page.click('[data-sim="reset"]');
      await page.mouse.move(2, 2);
      await page.waitForTimeout(1500);
      const renderer = await rendererOf(app);
      const front = await inFront(page);
      const cpu = await cpuOver(
        app,
        async () => {
          await page.click('[data-sim="start"]');
          await page.mouse.move(2, 2);
          await ask(page, 'turnEnds');
        },
        renderer,
      );
      const row: Row = { label: `stream: 300 characters a second, ${tag}`, inFront: front, ...cpu };
      rows.push(row);
      say(`${formatCpu(row.label, row)}  ·  ${row.seconds} s  ·  ${work(row)} s of processor time`);
      say(`    ends ${await ask<number>(page, 'fromEnd')} px from the end`);
    }
    if (PARTS.has('scroll')) {
      await go('#/dev/thread');
      await page.click('[data-width="full"]');
      await page.getByRole('radio', { name: '3,000 items' }).click();
      await page.waitForTimeout(1500);
      const box = await page.locator('.th-scroll').boundingBox();
      if (box === null) throw new Error('no thread');
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      const renderer = await rendererOf(app);
      const cpu = await cpuOver(
        app,
        async () => {
          for (const direction of [-1, 1]) {
            for (let step = 0; step < 300; step++) {
              await page.mouse.wheel(0, direction * 120);
              await page.waitForTimeout(8);
            }
          }
        },
        renderer,
      );
      const row: Row = { label: `scroll: 3,000 items wheeled, ${tag}`, inFront: true, ...cpu };
      rows.push(row);
      say(`${formatCpu(row.label, row)}  ·  ${row.seconds} s  ·  ${work(row)} s of processor time`);
    }
  } finally {
    await close(app);
    removeDir(dataDir);
  }
}

try {
  if (PARTS.has('working') || PARTS.has('hidden') || PARTS.has('one')) await codeSection();
  if (PARTS.has('agents')) {
    await agentsSection();
    await agentsBrowser();
  }
  if (PARTS.has('chief')) await chiefParts();
  if (PARTS.has('stream') || PARTS.has('scroll')) {
    await gallery(true);
    await gallery(false);
  }
} finally {
  say(`machine after the run: ${await machineLoad(5000)} % of all cores busy`);
  if (values.out !== undefined && rows.length > 0) {
    const file = resolve(values.out);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify({ seconds: SECONDS, rows }, null, 1)}\n`);
    say(`written ${file}`);
  }
}
