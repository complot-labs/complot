/**
 * A project really running in the Android device, driven through the Device tab of the real
 * built app on this computer's emulator, in the owner's look (1920 × 1032, dark, Translucent,
 * warm accent). Saves pictures of the window and prints what it saw and measured.
 *
 *   node scripts/android-project.ts --mode min  --project <expo app> --out <folder> [--no-build]
 *   node scripts/android-project.ts --mode real --project <copy of an app> --out <folder> [--no-build]
 *
 * `min`: a small Expo app Expo Go runs (a heading, a button that counts). The tab opens by
 * itself, starts the emulator, starts the server, opens the app; a press on its button counts;
 * an edit of its screen file shows in the device. Then: the tab not in front and the window
 * hidden send no pictures (counted at the host); a stand-in config naming an installed package
 * shows the "own build" state and opens that package through the tab's own control; closing
 * the tab stops the emulator; a second start, then removing the thread stops it too.
 *
 * `real`: a copy of an app with native modules. Starts only what the tab's own press starts,
 * opens it in Expo Go, and waits for the tab to say the project runs in its own build. Presses
 * nothing inside the app and never presses "Build and install".
 *
 * The device bridge is asked only after the app started it. Emulators are stopped by the tab's
 * own controls; what is left is looked for by PID and in the bridge's device list.
 */
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Page } from '@playwright/test';
import { buildApp, launchApp, ROOT, removeDir } from './lib/app.ts';
import { quitDockApp } from './lib/dock-app.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    mode: { type: 'string' },
    project: { type: 'string' },
    out: { type: 'string' },
    /** A folder the run's logs are copied to before its data folder goes. */
    logs: { type: 'string' },
    'no-build': { type: 'boolean', default: false },
  },
});
const mode = values.mode;
if (
  (mode !== 'min' && mode !== 'real') ||
  values.project === undefined ||
  values.out === undefined
) {
  process.stderr.write('Usage: --mode min|real --project <folder> --out <folder>\n');
  process.exit(2);
}
const out = resolve(values.out);
mkdirSync(out, { recursive: true });
const project = resolve(values.project);

function sdkRoot(): string {
  const places = [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT];
  for (let code = 67; code <= 90; code++)
    places.push(`${String.fromCharCode(code)}:\\Android\\Sdk`);
  const found = places.find(
    (place) => place !== undefined && existsSync(join(place, 'platform-tools', 'adb.exe')),
  );
  if (found === undefined) throw new Error('no Android SDK on this computer');
  return found;
}
const ADB = join(sdkRoot(), 'platform-tools', 'adb.exe');

/** One bridge command, settled when it exits. */
function adb(args: readonly string[], ms = 20_000): Promise<string> {
  return new Promise((done) => {
    const chunks: Buffer[] = [];
    const child: ChildProcess = spawn(ADB, [...args], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    child.stdout?.on('data', (chunk: Buffer) => chunks.push(chunk));
    const finish = () => done(Buffer.concat(chunks).toString('utf8'));
    const timer = setTimeout(() => {
      child.kill();
      finish();
    }, ms);
    child.once('exit', () => {
      clearTimeout(timer);
      setTimeout(finish, 50);
    });
  });
}

const say = (line: string): void => {
  process.stdout.write(`${line}\n`);
};
const tab = (page: Page, kind: string) => page.locator(`.dock-tab[data-kind="${kind}"]`);
const body = (page: Page) => page.locator('#dock-body');
const bar = (page: Page) => page.locator('.dv-root .dock-bar');
const live = (page: Page) => page.locator('.dv-live');
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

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
    const handle = win.getMediaSourceId().split(':')[1];
    const source = sources.find((entry) => entry.id.split(':')[1] === handle);
    return source === undefined || source.thumbnail.isEmpty()
      ? null
      : source.thumbnail.toPNG().toString('base64');
  });
  const file = join(out, `${name}.png`);
  if (png === null) await page.screenshot({ path: file });
  else writeFileSync(file, Buffer.from(png, 'base64'));
  say(`picture ${name}`);
}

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

function powershell(command: string): string {
  try {
    return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], {
      encoding: 'utf8',
      windowsHide: true,
    });
  } catch {
    return '';
  }
}
function listeners(ports: readonly number[]): Map<number, number> {
  const found = new Map<number, number>();
  const text = powershell(
    `Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $_.LocalPort -in ${ports.join(',')} } | ForEach-Object { "$($_.LocalPort) $($_.OwningProcess)" }`,
  );
  for (const row of text.split('\n')) {
    const [port, pid] = row.trim().split(' ').map(Number);
    if (port !== undefined && pid !== undefined && pid > 0) found.set(port, pid);
  }
  return found;
}
function emulatorTree(root: number): { pid: number; name: string }[] {
  const text = powershell(
    'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId) $($_.Name)" }',
  );
  const rows = text
    .split('\n')
    .map((row) => row.trim().split(' '))
    .filter((row) => row.length >= 3)
    .map(([pid, parent, name]) => ({ pid: Number(pid), parent: Number(parent), name: name ?? '' }));
  const found: { pid: number; name: string }[] = [];
  const walk = (pid: number): void => {
    for (const row of rows) {
      if (row.parent !== pid || found.some((item) => item.pid === row.pid)) continue;
      found.push({ pid: row.pid, name: row.name });
      walk(row.pid);
    }
  };
  walk(root);
  return found.filter((item) => /emulator|qemu|netsimd|crashpad/i.test(item.name));
}
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

interface Node {
  readonly text: string;
  readonly desc: string;
  readonly x: number;
  readonly y: number;
}
async function screenNodes(serial: string): Promise<{ nodes: Node[]; packages: string[] }> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const xml = await adb(['-s', serial, 'exec-out', 'uiautomator', 'dump', '/dev/tty'], 30_000);
    const nodes: Node[] = [];
    const packages = new Set<string>();
    for (const match of xml.matchAll(/<node [^>]*>/g)) {
      const tag = match[0];
      const attr = (name: string) => new RegExp(`${name}="([^"]*)"`).exec(tag)?.[1] ?? '';
      const bounds = /\[(\d+),(\d+)\]\[(\d+),(\d+)\]/.exec(attr('bounds'));
      packages.add(attr('package'));
      if (bounds === null) continue;
      const [, a, b, c, d] = bounds.map(Number) as [number, number, number, number, number];
      nodes.push({
        text: attr('text'),
        desc: attr('content-desc'),
        x: (a + c) / 2,
        y: (b + d) / 2,
      });
    }
    if (nodes.length > 0) return { nodes, packages: [...packages].filter(Boolean) };
    await wait(1500);
  }
  return { nodes: [], packages: [] };
}
const wordsOf = (nodes: readonly Node[]) =>
  nodes
    .map((node) => node.text || node.desc)
    .filter(Boolean)
    .join(' / ');

/** Waits until the device shows a label; Expo Go's own menu, drawn the first time, is closed. */
async function waitOnDevice(
  app: ElectronApplication,
  page: Page,
  serial: string,
  label: RegExp,
  ms: number,
): Promise<Node | null> {
  const end = Date.now() + ms;
  let last = '';
  while (Date.now() < end) {
    const { nodes, packages } = await screenNodes(serial);
    const words = wordsOf(nodes);
    if (words !== last) {
      say(`device shows (${packages.join(',')}): ${words.slice(0, 160)}`);
      last = words;
    }
    const found = nodes.find((node) => label.test(node.text) || label.test(node.desc));
    if (found !== undefined) return found;
    // A system app of the device that a loaded computer made slow: its "Wait" is pressed, as a
    // person would, through the tab.
    const waitButton = nodes.find((node) => node.text === 'Wait');
    if (/isn't responding/i.test(words) && waitButton !== undefined) {
      say(`the device asked: ${words.slice(0, 80)}; pressing Wait`);
      await tap(page, waitButton.x, waitButton.y);
      await new Promise((done) => setTimeout(done, 1500));
      continue;
    }
    // Expo Go's own first-time sheet over the app: its Continue, as a person presses it once.
    if (/developer menu/i.test(words)) {
      await shot(app, page, `${mode}-expo-go-menu`, 0);
      const go = nodes.find((node) => /^Continue$/i.test(node.text));
      if (go !== undefined) await tap(page, go.x, go.y);
      else
        await page.locator('.dv-keys').getByRole('button', { name: 'Back', exact: true }).click();
      await wait(1500);
      continue;
    }
    await wait(2500);
  }
  return null;
}

let natural = { width: 1080, height: 2424 };
async function tap(page: Page, x: number, y: number): Promise<void> {
  const rect = await live(page).evaluate((element) => {
    const r = element.getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height };
  });
  await page.mouse.click(
    rect.left + (x / natural.width) * rect.width,
    rect.top + (y / natural.height) * rect.height,
  );
}

/** The host's count of pictures sent, as said when a screen was last watched or unwatched. */
function sentLog(dataDir: string): { what: string; sent: number; at: string }[] {
  const dir = join(dataDir, 'logs');
  const found: { what: string; sent: number; at: string }[] = [];
  for (const name of existsSync(dir) ? readdirSync(dir) : []) {
    for (const line of readFileSync(join(dir, name), 'utf8').split('\n')) {
      const what = /android: screen (watched|unwatched)/.exec(line)?.[1];
      const sent = /"sent":(\d+)/.exec(line)?.[1];
      const at = /"(?:time|ts|at)":"?([^",]+)/.exec(line)?.[1] ?? '';
      if (what !== undefined && sent !== undefined) found.push({ what, sent: Number(sent), at });
    }
  }
  return found;
}

/** Starts the listed emulator from the tab and waits for its live screen. */
async function startEmulator(page: Page): Promise<number> {
  const row = body(page)
    .locator('.dv-row')
    .filter({ has: page.getByRole('button', { name: 'Start' }) });
  await row.first().waitFor({ timeout: 60_000 });
  const pressed = Date.now();
  await row.first().getByRole('button', { name: 'Start' }).click();
  await page.locator('.dv-live[data-frames]').waitFor({ timeout: 600_000 });
  return (Date.now() - pressed) / 1000;
}
async function toAndroid(page: Page): Promise<void> {
  await bar(page)
    .getByRole('button', { name: /^Shown: / })
    .click();
  await page.getByRole('menuitemradio', { name: 'Android' }).click();
}
/** Waits until every emulator process is gone; seconds taken, or null when some stayed. */
async function gone(list: readonly { pid: number }[], from: number): Promise<number | null> {
  for (let waited = 0; waited < 90_000; waited += 500) {
    if (!list.some((p) => alive(p.pid))) return (Date.now() - from) / 1000;
    await wait(500);
  }
  return null;
}

mkdirSync(join(ROOT, '.tmp'), { recursive: true });
if (!values['no-build']) buildApp();
const work = mkdtempSync(join(ROOT, '.tmp', 'android-project-'));
const dataDir = join(work, 'data');
const ports = [8081, 8082, 8083, 8095];
const before = listeners(ports);
if (listeners([5037]).size > 0) say('the device bridge was already running before the run');
const screenFile = join(project, 'App.js');
const appJsonFile = join(project, 'app.json');
const manifestFile = join(project, 'package.json');
const kept =
  mode === 'min'
    ? {
        screen: readFileSync(screenFile, 'utf8'),
        appJson: readFileSync(appJsonFile, 'utf8'),
        manifest: readFileSync(manifestFile, 'utf8'),
      }
    : null;

const { app, page } = await launchApp({
  dataDir,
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
let emulators: { pid: number; name: string }[] = [];
let serial = '';
try {
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win?.unmaximize();
    win?.setBounds({ x: 0, y: 0, width: 1920, height: 1032 });
  });
  const appPid = app.process().pid ?? 0;

  // 1. The tab opens by itself in the project; the Android source; one press starts the emulator.
  await threadIn(app, page, project);
  await tab(page, 'device').waitFor({ timeout: 30_000 });
  say('the Device tab opened by itself');
  await shot(app, page, `${mode}-01-tab-opened`);
  await toAndroid(page);
  say(`start: press to the first frame ${(await startEmulator(page)).toFixed(1)} s`);
  emulators = emulatorTree(appPid);
  say(`emulator processes: ${emulators.map((p) => `${p.name}:${p.pid}`).join(' ')}`);
  serial = (await adb(['devices'])).match(/^(emulator-\d+)\s+device/m)?.[1] ?? '';
  const size = /Physical size:\s*(\d+)x(\d+)/.exec(
    await adb(['-s', serial, 'shell', 'wm', 'size']),
  );
  if (size !== null) natural = { width: Number(size[1]), height: Number(size[2]) };
  await shot(app, page, `${mode}-02-live`, 4000);

  // 2. The server from the tab, then "Open the app on this device".
  const startServer = bar(page).getByRole('button', { name: 'Start the dev server' });
  const openApp = bar(page).getByRole('button', { name: 'Open the app on this device' });
  await startServer.waitFor({ timeout: 60_000 });
  const serverAt = Date.now();
  await startServer.click();
  await tab(page, 'device').click();
  await openApp.waitFor({ timeout: 600_000 });
  say(`server: press to "Open the app" ${((Date.now() - serverAt) / 1000).toFixed(1)} s`);
  await shot(app, page, `${mode}-03-server-running`);
  const openAt = Date.now();
  await openApp.click();
  // The project's bundle is built before the device is sent to it: the tab says so meanwhile.
  const bundling = page.locator('.dv-note', { hasText: 'Bundling the project' }).first();
  try {
    await bundling.waitFor({ timeout: 5_000 });
    await shot(app, page, `${mode}-03b-bundling`, 0);
    await bundling.waitFor({ state: 'detached', timeout: 660_000 });
    say(`open: bundled for the device after ${((Date.now() - openAt) / 1000).toFixed(1)} s`);
  } catch {
    say('open: no bundling line seen');
  }

  if (mode === 'min') {
    // 3. The app's own first screen, its button pressed, its screen file edited.
    const heading = await waitOnDevice(app, page, serial, /^Hello from Expo Min$/, 600_000);
    if (heading === null) throw new Error('the app did not show its first screen');
    say(`open: press to the app's first screen ${((Date.now() - openAt) / 1000).toFixed(1)} s`);
    await shot(app, page, 'min-04-first-screen', 1500);
    const first = await screenNodes(serial);
    const from = Number(/Pressed (\d+) times/.exec(wordsOf(first.nodes))?.[1] ?? 0);
    say(`the first screen's count: ${from}`);
    // Each press is weighed against the count read just before it: Expo Go's first-time sheet can
    // rise over the app a moment after its first screen and take a press meant for the button.
    for (const press of [1, 2]) {
      const button = await waitOnDevice(app, page, serial, /^Count$/, 30_000);
      if (button === null) throw new Error('no Count button');
      const before = Number(
        /Pressed (\d+) times/.exec(wordsOf((await screenNodes(serial)).nodes))?.[1] ?? -1,
      );
      const n = before + 1;
      say(`press ${press}: the count before it ${before}`);
      const pressAt = Date.now();
      await tap(page, button.x, button.y);
      const counted = await waitOnDevice(
        app,
        page,
        serial,
        new RegExp(`^Pressed ${n} times$`),
        30_000,
      );
      say(
        `press ${press}: ${counted === null ? `NOT counted to ${n}` : `counted to ${n} after ${Date.now() - pressAt} ms`}`,
      );
    }
    await shot(app, page, 'min-05-counted', 1000);
    const counted = Number(
      /Pressed (\d+) times/.exec(wordsOf((await screenNodes(serial)).nodes))?.[1] ?? -1,
    );
    say(`the count before the edit: ${counted}`);
    const editAt = Date.now();
    writeFileSync(
      screenFile,
      kept?.screen.replace('Hello from Expo Min', 'Hello again from Expo Min') ?? '',
    );
    const refreshed = await waitOnDevice(app, page, serial, /^Hello again from Expo Min$/, 120_000);
    if (refreshed === null && values.logs !== undefined) {
      // What the device and the server said, kept for the reason.
      const reverse = await adb(['-s', serial, 'reverse', '--list']);
      const logcat = await adb(['-s', serial, 'logcat', '-d', '-t', '2000'], 30_000);
      const kept = logcat
        .split('\n')
        .filter((line) => /ReactNativeJS|HMR|Fast Refresh|WebSocket|Metro|DevServer/.test(line))
        .slice(-200)
        .join('\n');
      await tab(page, 'terminal').last().click();
      await page.waitForTimeout(1500);
      const terminal = await page
        .locator('.xterm-rows')
        .last()
        .evaluate((rows) => [...rows.children].map((row) => row.textContent ?? '').join('\n'))
        .catch(() => '');
      await tab(page, 'device').click();
      mkdirSync(resolve(values.logs), { recursive: true });
      writeFileSync(
        join(resolve(values.logs), 'edit-not-refreshed.txt'),
        `reverse:\n${reverse}\nterminal:\n${terminal}\nlogcat:\n${kept}\n`,
      );
      await page.locator('.dv-live[data-frames]').waitFor({ timeout: 30_000 });
    }
    say(
      `edit: ${refreshed === null ? 'NOT refreshed' : `seen in the device after ${((Date.now() - editAt) / 1000).toFixed(1)} s`}`,
    );
    const stillCounted = await waitOnDevice(
      app,
      page,
      serial,
      new RegExp(`^Pressed ${counted} times$`),
      5000,
    );
    say(`after the refresh the count is ${stillCounted === null ? 'reset' : 'kept'}`);
    await shot(app, page, 'min-06-edited-refreshed', 1500);

    // 4. No pictures while the tab is not in front, nor while the window is hidden.
    const sentNow = () => sentLog(dataDir);
    await tab(page, 'terminal').last().click();
    await wait(1500);
    const away = sentNow().at(-1);
    await wait(6000);
    const awayStill = sentNow().at(-1);
    await tab(page, 'device').click();
    await page.locator('.dv-live[data-frames]').waitFor({ timeout: 30_000 });
    await wait(1500);
    const back = sentNow()
      .filter((entry) => entry.what === 'watched')
      .at(-1);
    say(
      `tab not in front: last said ${away?.what} sent=${away?.sent}; 6 s later ${awayStill?.what} sent=${awayStill?.sent}; on return watched sent=${back?.sent} → ${(back?.sent ?? -1) - (away?.sent ?? 0)} pictures while away`,
    );
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.hide());
    await wait(1500);
    const hiddenSaid = await page.evaluate(() => document.documentElement.dataset.window);
    const hid = sentNow().at(-1);
    await wait(6000);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.show());
    await page.locator('.dv-live[data-frames]').waitFor({ timeout: 30_000 });
    await wait(1500);
    const shownAgain = sentNow()
      .filter((entry) => entry.what === 'watched')
      .at(-1);
    say(
      `window hidden (page says ${hiddenSaid}): last said ${hid?.what} sent=${hid?.sent}; on show watched sent=${shownAgain?.sent} → ${(shownAgain?.sent ?? -1) - (hid?.sent ?? 0)} pictures while hidden`,
    );

    // 5. A stand-in config naming a package that is on the device: the "own build" state, and
    //    the tab's own control opening that package (Expo Go's, the one installed here).
    const config = JSON.parse(kept?.appJson ?? '{}') as { expo: Record<string, unknown> };
    config.expo.android = { package: 'host.exp.exponent' };
    writeFileSync(appJsonFile, JSON.stringify(config, null, 2));
    const manifest = JSON.parse(kept?.manifest ?? '{}') as { dependencies: Record<string, string> };
    manifest.dependencies['expo-dev-client'] = '~6.0.0';
    writeFileSync(manifestFile, JSON.stringify(manifest, null, 2));
    const openBuild = bar(page).getByRole('button', { name: 'Open the app', exact: true });
    await openBuild.waitFor({ timeout: 30_000 });
    say(`own build said: ${(await body(page).locator('.dv-note').allTextContents()).join(' | ')}`);
    await shot(app, page, 'min-07-own-build-installed');
    // Home first, so the press is seen to bring the package to the front.
    await page.locator('.dv-keys').getByRole('button', { name: 'Home', exact: true }).click();
    await page.waitForTimeout(2500);
    const inFront = async () =>
      (
        await adb([
          '-s',
          serial,
          'shell',
          'dumpsys activity activities | grep -m1 -E "topResumedActivity|mResumedActivity"',
        ])
      ).trim();
    say(`before the press, in front: ${await inFront()}`);
    const pressedBuild = Date.now();
    await openBuild.click();
    let front = '';
    while (Date.now() - pressedBuild < 30_000) {
      front = await inFront();
      if (front.includes('host.exp.exponent')) break;
      await page.waitForTimeout(500);
    }
    say(
      `open the installed build: ${front.includes('host.exp.exponent') ? `in front after ${((Date.now() - pressedBuild) / 1000).toFixed(1)} s` : 'NOT in front'}: ${front}`,
    );
    await shot(app, page, 'min-08-installed-build-opened', 1500);
    writeFileSync(appJsonFile, kept?.appJson ?? '');
    writeFileSync(manifestFile, kept?.manifest ?? '');

    // 6. Closing the tab stops the emulator the tab started.
    const closeAt = Date.now();
    await tab(page, 'device').hover();
    await tab(page, 'device').locator('.dock-tab-close').click();
    const closed = await gone(emulators, closeAt);
    say(
      `tab closed: emulator processes ${
        closed === null
          ? `LEFT: ${emulators
              .filter((p) => alive(p.pid))
              .map((p) => p.pid)
              .join(' ')}`
          : `gone after ${closed.toFixed(1)} s`
      }`,
    );
    say(`bridge device list: ${(await adb(['devices'])).replace(/\s+/g, ' ').trim()}`);
    await shot(app, page, 'min-09-tab-closed');

    // 7. Started again in a new tab, then the thread removed: the emulator stops with it.
    await page.getByRole('button', { name: 'Add a tab' }).first().click();
    await page.getByRole('menuitem', { name: 'Device' }).click();
    await tab(page, 'device').waitFor({ timeout: 10_000 });
    await toAndroid(page);
    say(`second start: press to the first frame ${(await startEmulator(page)).toFixed(1)} s`);
    emulators = emulatorTree(appPid);
    say(`emulator processes: ${emulators.map((p) => `${p.name}:${p.pid}`).join(' ')}`);
    await shot(app, page, 'min-10-started-again', 3000);
    await page.locator('.code-row[data-thread]').first().click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Delete' }).click();
    const removeAt = Date.now();
    await page.getByRole('button', { name: 'Delete', exact: true }).last().click();
    const removed = await gone(emulators, removeAt);
    say(
      `thread removed: emulator processes ${
        removed === null
          ? `LEFT: ${emulators
              .filter((p) => alive(p.pid))
              .map((p) => p.pid)
              .join(' ')}`
          : `gone after ${removed.toFixed(1)} s`
      }`,
    );
    say(`bridge device list: ${(await adb(['devices'])).replace(/\s+/g, ' ').trim()}`);
    await shot(app, page, 'min-11-thread-removed');
  } else {
    // 3. Expo Go refuses the app for a native module; the tab says the project runs in its own
    //    build and offers the build. Nothing inside the app is pressed; the build is not.
    const note = page.locator('.dv-note', { hasText: 'runs in its own build' });
    await note.waitFor({ timeout: 20 * 60_000 });
    say(`own build said after ${((Date.now() - openAt) / 1000).toFixed(1)} s`);
    say(`notes: ${(await body(page).locator('.dv-note').allTextContents()).join(' | ')}`);
    const buttons = await bar(page)
      .getByRole('button')
      .evaluateAll((list) =>
        list.map((button) => button.getAttribute('aria-label') ?? button.textContent ?? ''),
      );
    say(`bar: ${buttons.join(' | ')}`);
    await shot(app, page, 'real-21-own-build-said', 3000);
    await bar(page).getByRole('button', { name: 'Build and install' }).hover();
    await shot(app, page, 'real-22-build-and-install', 800);
    await page.mouse.move(10, 500);
    await bar(page).getByRole('button', { name: 'Stop the emulator' }).click();
    const stopped = await gone(emulators, Date.now());
    say(`stopped: ${stopped === null ? 'emulator LEFT' : `${stopped.toFixed(1)} s`}`);
  }
} catch (error) {
  await shot(app, page, `${mode}-FAILED`).catch(() => undefined);
  process.stderr.write(`failed: ${String(error).split('\n')[0]}\n`);
  process.exitCode = 1;
} finally {
  if (kept !== null) {
    writeFileSync(screenFile, kept.screen);
    writeFileSync(appJsonFile, kept.appJson);
    writeFileSync(manifestFile, kept.manifest);
  }
  if (problems.length > 0) process.stderr.write(`page problems:\n${problems.join('\n')}\n`);
  for (const [port, pid] of listeners(ports)) {
    if (before.get(port) === pid) continue;
    say(`stopping the dev server on port ${port} (PID ${pid})`);
    try {
      execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true });
    } catch {
      // gone already
    }
  }
  await wait(2000);
  await page.evaluate("window.location.hash = '#/dev/dock'").catch(() => undefined);
  await quitDockApp(app, page, dataDir);
  for (let waited = 0; waited < 60_000 && emulators.some((p) => alive(p.pid)); waited += 500) {
    await wait(500);
  }
  say(
    `after the quit, emulator processes left: ${
      emulators
        .filter((p) => alive(p.pid))
        .map((p) => p.pid)
        .join(' ') || 'none'
    }`,
  );
  say(`after the quit, the device bridge listens: ${listeners([5037]).size > 0}`);
  if (values.logs !== undefined)
    cpSync(join(dataDir, 'logs'), resolve(values.logs), { recursive: true });
  removeDir(work);
}
say(out);
