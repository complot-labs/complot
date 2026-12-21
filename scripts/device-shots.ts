/**
 * Drives the Device tab of the side panel in the real built app, in the owner's
 * look (1920 × 1032, dark, Translucent, warm accent), and saves pictures of the
 * window as the screen shows it (the phone's page is a native view, which a
 * picture of the app's own page leaves out). Prints what the page on the phone
 * measured of itself: size, pixel ratio, safe areas, touch, appearance.
 *
 *   node scripts/device-shots.ts --out <folder> [--project <folder>] [--no-build]
 *
 * Without --project it makes a stand-in Expo project in .tmp/ whose `expo`
 * command is the stand-in dev server (scripts/lib/standin-expo.mjs): nothing is
 * installed or downloaded. Its port is held by another program first, so the
 * server's own words show, and the run answers its question in the terminal.
 * With --project it opens that folder (a copy of a real app), runs only what
 * the tab's own Start press runs, and presses nothing inside the app.
 *
 * Every shell it opened ends with the app, through the terminal domain; a dev
 * server still listening afterwards is ended by its own PID.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Page } from '@playwright/test';
import { buildApp, launchApp, ROOT, removeDir } from './lib/app.ts';
import { quitDockApp } from './lib/dock-app.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    out: { type: 'string' },
    project: { type: 'string' },
    'no-build': { type: 'boolean', default: false },
    // The stand-in's start crashes the way a real CLI does when a package is missing.
    crash: { type: 'boolean', default: false },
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
const work = mkdtempSync(join(ROOT, '.tmp', 'device-shots-'));
// The projects live outside every repository: a folder inside one gets a new worktree by default.
const folders = mkdtempSync(join(tmpdir(), 'complot-device-'));
const real = values.project !== undefined;

function insideRepository(folder: string): boolean {
  try {
    execFileSync('git', ['-C', folder, 'rev-parse', '--show-toplevel'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}
const STAND_IN_PORT = 8090;

/** A stand-in Expo app: the signs, a start script, and an `expo` command that is the stand-in. */
function makeStandIn(dir: string): string {
  mkdirSync(join(dir, 'node_modules', '.bin'), { recursive: true });
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify(
      {
        name: 'standin-app',
        private: true,
        scripts: { start: `expo start --port ${STAND_IN_PORT}${values.crash ? ' --crash' : ''}` },
        dependencies: { expo: '~54.0.0', 'react-dom': '19.1.0', 'react-native-web': '~0.21.0' },
      },
      null,
      2,
    ),
  );
  writeFileSync(join(dir, 'app.json'), JSON.stringify({ expo: { name: 'Stand-in app' } }, null, 2));
  writeFileSync(join(dir, 'package-lock.json'), '{"lockfileVersion":3,"packages":{}}');
  const standIn = join(ROOT, 'scripts', 'lib', 'standin-expo.mjs');
  writeFileSync(
    join(dir, 'node_modules', '.bin', 'expo.cmd'),
    `@ECHO off\r\nnode "${standIn}" %*\r\n`,
  );
  return dir;
}

function plainFolder(dir: string): string {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'plain-site', private: true }));
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>Plain</title>');
  return dir;
}

/** The PIDs listening on the dev ports, read-only. */
function listeners(ports: readonly number[]): Map<number, number> {
  const found = new Map<number, number>();
  try {
    const text = execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $_.LocalPort -in ${ports.join(',')} } | ForEach-Object { "$($_.LocalPort) $($_.OwningProcess)" }`,
      ],
      { encoding: 'utf8', windowsHide: true },
    );
    for (const row of text.split('\n')) {
      const [port, pid] = row.trim().split(' ').map(Number);
      if (port !== undefined && pid !== undefined && pid > 0) found.set(port, pid);
    }
  } catch {
    // nothing listening
  }
  return found;
}

/** Every process under one, by PID (read-only). */
function descendants(root: number): number[] {
  try {
    const text = execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId)" }',
      ],
      { encoding: 'utf8', windowsHide: true },
    );
    const children = new Map<number, number[]>();
    for (const row of text.split('\n')) {
      const [pid, parent] = row.trim().split(' ').map(Number);
      if (pid === undefined || parent === undefined || Number.isNaN(pid)) continue;
      children.set(parent, [...(children.get(parent) ?? []), pid]);
    }
    const found: number[] = [];
    const walk = (pid: number): void => {
      for (const child of children.get(pid) ?? []) {
        if (found.includes(child)) continue;
        found.push(child);
        walk(child);
      }
    };
    walk(root);
    return found;
  } catch {
    return [];
  }
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

const say = (line: string): void => {
  process.stdout.write(`${line}\n`);
};
const tab = (page: Page, kind: string) => page.locator(`.dock-tab[data-kind="${kind}"]`);
const body = (page: Page) => page.locator('#dock-body');

/** The window as the screen shows it, native views included. */
async function shot(app: ElectronApplication, page: Page, name: string, ms = 700): Promise<void> {
  await page.waitForTimeout(ms);
  const png = await app.evaluate(async ({ BrowserWindow, desktopCapturer }) => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win === undefined) return null;
    const [w = 0, h = 0] = win.getContentSize();
    const sources = await desktopCapturer.getSources({
      types: ['window'],
      thumbnailSize: { width: w, height: h },
    });
    // The same window, by its handle (the id's last part can differ).
    const handle = win.getMediaSourceId().split(':')[1];
    const source = sources.find((entry) => entry.id.split(':')[1] === handle);
    return source === undefined || source.thumbnail.isEmpty()
      ? null
      : source.thumbnail.toPNG().toString('base64');
  });
  const file = join(out, `${name}.png`);
  if (png === null) await page.screenshot({ path: file });
  else writeFileSync(file, Buffer.from(png, 'base64'));
  say(`picture ${name}${png === null ? ' (page only: the window could not be captured)' : ''}`);
}

interface Measured {
  readonly origin: string;
  readonly ready: boolean;
  readonly drawn: boolean;
  readonly width: number;
  readonly height: number;
  readonly dpr: number;
  readonly insets: readonly number[];
  readonly coarse: boolean;
  readonly dark: boolean;
  readonly agent: string;
  readonly orientation: string;
  readonly chrome: boolean;
}

/** What the page on the phone measures of itself. Nothing of the app's own text is read. */
async function measure(app: ElectronApplication): Promise<Measured | null> {
  return app.evaluate(async ({ session, webContents }) => {
    const device = session.fromPartition('persist:browser-device');
    const page = webContents
      .getAllWebContents()
      .find((contents) => contents.session === device && !contents.isDestroyed());
    if (page === undefined) return null;
    // A page without a document yet never answers: three seconds, then nothing.
    const late = new Promise<null>((done) => setTimeout(() => done(null), 3000));
    const asked = page
      .executeJavaScript(`(() => {
        const probe = document.createElement('div');
        probe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
        document.documentElement.appendChild(probe);
        const s = getComputedStyle(probe);
        const insets = [s.paddingTop, s.paddingRight, s.paddingBottom, s.paddingLeft].map((v) => parseFloat(v));
        probe.remove();
        const root = document.getElementById('root') || document.body;
        return {
          origin: location.origin,
          ready: document.readyState === 'complete',
          drawn: !!root && root.getBoundingClientRect().height > 0 && root.childElementCount > 0,
          width: innerWidth, height: innerHeight, dpr: devicePixelRatio, insets,
          coarse: matchMedia('(pointer: coarse)').matches,
          dark: matchMedia('(prefers-color-scheme: dark)').matches,
          agent: /iPhone|Android/.exec(navigator.userAgent)?.[0] ?? 'desktop',
          orientation: screen.orientation ? screen.orientation.type : '',
          chrome: !!document.querySelector('device-chrome'),
        };
      })()`)
      .catch(() => null);
    return Promise.race([asked, late]);
  });
}

async function report(app: ElectronApplication, what: string): Promise<Measured | null> {
  const m = await measure(app);
  if (m === null) say(`  ${what}: no page`);
  else {
    say(
      `  ${what}: ${m.width}x${m.height} @${m.dpr} insets ${m.insets.join(' ')} ${m.agent} ${m.orientation} ${m.coarse ? 'touch' : 'mouse'} ${m.dark ? 'dark' : 'light'} system-pieces:${m.chrome} at ${m.origin}`,
    );
  }
  return m;
}

/** Waits until the app on the phone has drawn something (the first web build can take a while). */
async function untilDrawn(app: ElectronApplication, page: Page, ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const m = await measure(app);
    if (m?.ready && m.drawn && m.origin.startsWith('http://localhost')) return true;
    await page.waitForTimeout(1500);
  }
  return false;
}

/** A thread in a project added the way a person adds one: Add project, then a first message. */
async function threadIn(app: ElectronApplication, page: Page, folder: string): Promise<void> {
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [path] })) as never;
  }, folder);
  await page.evaluate("window.location.hash = '#/'");
  await page.getByRole('button', { name: 'Add project' }).first().click();
  await page.locator('.code-main [role="textbox"]').click();
  await page.keyboard.type('Describe the project');
  await page.keyboard.press('Enter');
  await page.getByText('That is all.').last().waitFor({ timeout: 60_000 });
}

const bar = (page: Page) => page.locator('.dv-root .dock-bar');
async function rotate(page: Page): Promise<void> {
  await bar(page).getByRole('button', { name: 'Rotate' }).click();
}

let blocker: Server | null = null;
const project = real
  ? resolve(values.project as string)
  : makeStandIn(join(folders, 'standin-app'));
if (insideRepository(project)) {
  process.stderr.write(
    'The project is inside a git repository: a thread there starts in a new worktree.\n',
  );
  process.exit(2);
}
const ports = real ? [8081, 8082, 8083, 8084] : [STAND_IN_PORT, STAND_IN_PORT + 1];
const before = listeners([...ports]);
if (before.size > 0) {
  say(
    `ports already in use before the run: ${[...before].map(([p, pid]) => `${p}:${pid}`).join(' ')}`,
  );
}

const { app, page } = await launchApp({
  dataDir: join(work, 'data'),
  settings: {
    'appearance.theme': 'dark',
    'appearance.material': 'translucent',
    'appearance.accent': 'custom',
    'appearance.accentColor': '#e07a3f',
    'appearance.backdropColor': 'accent',
  },
});
const problems: string[] = [];
page.on('pageerror', (error) => problems.push(String(error)));
page.on('console', (message) => {
  if (message.type() === 'error' && !message.text().includes('Content Security Policy')) {
    problems.push(message.text());
  }
});
try {
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win?.unmaximize();
    win?.setBounds({ x: 0, y: 0, width: 1920, height: 1032 });
  });

  if (!real && !values.crash) {
    // Another program holds the project's port: the server says so, in its own words.
    blocker = createServer();
    await new Promise<void>((done) => blocker?.listen(STAND_IN_PORT, done));
  }

  // 1. A thread in the project: the Device tab opens by itself.
  await threadIn(app, page, project);
  await tab(page, 'device').waitFor({ timeout: 30_000 });
  await page
    .locator('.dock-tab[data-kind="device"][aria-selected="true"]')
    .waitFor({ timeout: 10_000 });
  await body(page).getByRole('button', { name: 'Start' }).waitFor({ timeout: 30_000 });
  await shot(app, page, '01-opens-by-itself-not-running');

  // 2. One press starts the server in a terminal tab the person sees.
  await body(page).getByRole('button', { name: 'Start' }).click();
  await tab(page, 'terminal').waitFor({ timeout: 30_000 });
  if (!real && !values.crash) {
    await body(page).locator('.dv-words').waitFor({ timeout: 30_000 });
    await shot(app, page, '02-server-words-port-taken');
    // The person answers the server's question in its terminal.
    await tab(page, 'terminal').last().click();
    await body(page).locator('.xterm').first().click();
    await page.keyboard.type('y');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(800);
    await shot(app, page, '03-terminal-answered');
    await tab(page, 'device').click();
  } else {
    await shot(app, page, '02-starting', 1200);
  }

  // 3. The app on the phone, or the server's own words when it could not start.
  // A real project's first bundle takes minutes on this machine.
  const wait = real ? 600_000 : 30_000;
  const words = body(page).locator('.dv-words');
  const startAgain = body(page).getByRole('button', { name: 'Start' });
  const outcome = await Promise.race([
    page
      .locator('.dv-phone')
      .waitFor({ timeout: wait })
      .then(() => 'phone' as const)
      .catch(() => 'timeout' as const),
    (async () => {
      const end = Date.now() + wait;
      while (Date.now() < end) {
        const stopped = await startAgain.isVisible().catch(() => false);
        if (stopped && (await words.isVisible().catch(() => false))) return 'failed' as const;
        await page.waitForTimeout(1000);
      }
      return 'timeout' as const;
    })(),
  ]);
  if (outcome === 'timeout') throw new Error('neither the phone nor the server words came');
  if (outcome === 'failed') {
    say(
      `the server could not start; it said: ${(await words.textContent())?.replace(/\s+/g, ' ')}`,
    );
    await shot(app, page, '03-server-words');
    await tab(page, 'terminal').last().click();
    await shot(app, page, '04-terminal', 1200);
    await tab(page, 'device').click();
  }
  if (outcome === 'phone') await phoneSteps();
  async function phoneSteps(): Promise<void> {
    if (real) {
      const building = page.locator('.dv-note', { hasText: 'Building the app' });
      const seen = await building
        .waitFor({ timeout: 8000 })
        .then(() => true)
        .catch(() => false);
      if (seen) await shot(app, page, '03-building');
    }
    const drawn = await untilDrawn(app, page, real ? 600_000 : 20_000);
    say(`app drawn on the phone: ${drawn}`);
    await page.waitForTimeout(real ? 4000 : 800);
    await report(app, 'iPhone 18 Pro portrait');
    await shot(app, page, '04-iphone-portrait');
    await rotate(page);
    await page.waitForTimeout(1500);
    await report(app, 'iPhone 18 Pro landscape');
    await shot(app, page, '05-iphone-landscape');
    await rotate(page);

    await bar(page).getByRole('button', { name: 'iPhone 18 Pro', exact: true }).click();
    await page.getByRole('menuitemradio', { name: 'Pixel 10', exact: true }).click();
    await page.waitForTimeout(real ? 2500 : 1200);
    await report(app, 'Pixel 10 portrait');
    await shot(app, page, '06-pixel-portrait');
    await rotate(page);
    await page.waitForTimeout(1500);
    await report(app, 'Pixel 10 landscape');
    await shot(app, page, '07-pixel-landscape');
    await rotate(page);

    await bar(page).getByRole('button', { name: 'Dark appearance' }).click();
    await page.waitForTimeout(1200);
    await report(app, 'Pixel 10 dark');
    await shot(app, page, '08-pixel-dark');

    // 4. The code to scan.
    // The link comes from the server: printed at once, or its manifest (seconds on a real one).
    await bar(page)
      .getByRole('button', { name: 'Open on your phone' })
      .click({ timeout: real ? 90_000 : 30_000 });
    const code = page.locator('.dv-code');
    await code.waitFor({ timeout: 10_000 });
    say(`  link under the code: ${await code.locator('.dv-code-link').textContent()}`);
    await shot(app, page, '09-scan-code');
    await page.keyboard.press('Escape');
    if (real) {
      // What the server printed, in the terminal the press opened.
      await tab(page, 'terminal').last().click();
      await shot(app, page, '10-terminal', 1200);
      await tab(page, 'device').click();
    }
  }

  // 5. The person closes it: it does not come back by itself in this project.
  await page.locator('.dock-tab[data-kind="device"] .dock-tab-close').click({ force: true });
  await page.waitForTimeout(600);
  await page.reload();
  await page.waitForSelector('html[data-host="connected"][data-window="visible"]');
  await page.waitForTimeout(3000);
  say(`device tabs after closing it and coming back: ${await tab(page, 'device').count()}`);
  if (!real && !values.crash) {
    await page.getByRole('button', { name: 'Add a tab' }).click();
    await shot(app, page, '10-closed-still-in-plus-menu');
    await page.keyboard.press('Escape');

    // 6. A folder that is not an app: no trace, and from the menu it says what it looks for.
    await threadIn(app, page, plainFolder(join(folders, 'plain-site')));
    await page.waitForTimeout(1500);
    say(`device tabs in a folder that is not an app: ${await tab(page, 'device').count()}`);
    if (!(await page.locator('.shell-panel').isVisible())) {
      await page.locator('.code-head').getByRole('button', { name: 'Toggle side panel' }).click();
    }
    await page.getByRole('button', { name: 'Add a tab' }).click();
    await page.getByRole('menuitem', { name: 'Device' }).click();
    await body(page).getByText('Looks for an Expo app here').waitFor({ timeout: 10_000 });
    await shot(app, page, '11-not-an-app');
  }
} catch (error) {
  await shot(app, page, 'FAILED').catch(() => undefined);
  process.stderr.write(`failed: ${String(error).split('\n')[0]}\n`);
  process.exitCode = 1;
} finally {
  if (problems.length > 0) process.stderr.write(`page problems:\n${problems.join('\n')}\n`);
  blocker?.close();
  // The dev server the run started is stopped by its own PID: its command then ends in the
  // terminal, and the app has nothing running to ask about when it quits.
  for (const [port, pid] of listeners([...ports])) {
    if (before.get(port) === pid) continue;
    say(`stopping the dev server on port ${port} (PID ${pid})`);
    try {
      execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true });
    } catch {
      // gone already
    }
  }
  await new Promise((done) => setTimeout(done, 2500));
  await page.evaluate("window.location.hash = '#/dev/dock'").catch(() => undefined);
  // What the app started, read before it quits: whatever outlives the quit is ended by its PID.
  const launched = app.process().pid;
  const tree = launched === undefined ? [] : descendants(launched);
  await quitDockApp(app, page, join(work, 'data'));
  const left = tree.filter(alive);
  if (left.length > 0) say(`ending ${left.length} processes the app left (PIDs ${left.join(' ')})`);
  for (const pid of left) {
    try {
      process.kill(pid);
    } catch {
      // gone in the meantime
    }
  }
  removeDir(work);
  removeDir(folders);
}
say(out);
