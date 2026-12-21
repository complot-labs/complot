/**
 * Drives the Android source of the Device tab in the real built app, on this computer's
 * emulator, in the owner's look (1920 × 1032, dark, Translucent, warm accent), and saves
 * pictures of the window. Prints what it measured: how long a start took, frames a second
 * while the screen moves, the delay from a press to the changed picture.
 *
 *   node scripts/android-shots.ts --out <folder> [--project <folder>] [--phone-way] [--no-build]
 *
 * Without --project it makes a stand-in Expo project (scripts/lib/standin-expo.mjs); with it,
 * it opens that folder (a copy of a real app), starts only what the tab's own press starts,
 * and presses nothing inside the app: Back closes what Expo Go draws over it, nothing more.
 * --phone-way shows the emulator the way a phone is shown (its screen recording, decoded in
 * the page; input through the device bridge), which is how that way is tried without a phone.
 *
 * The device bridge is asked only after the app started its server, so the app stays the one
 * that started it and stops it on quit. The emulator is stopped with the tab's own control;
 * what is left afterwards is looked for by PID and in the bridge's device list.
 */
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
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
    'phone-way': { type: 'boolean', default: false },
    'no-build': { type: 'boolean', default: false },
  },
});
if (values.out === undefined) {
  process.stderr.write('Missing --out <folder>\n');
  process.exit(2);
}
const out = resolve(values.out);
mkdirSync(out, { recursive: true });
const real = values.project !== undefined;
const phoneWay = values['phone-way'];

/** The SDK the way the app finds it, for the bridge this script reads with. */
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

/** One bridge command, settled when it exits (a bridge server it might start keeps the pipes). */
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

/** A thread in a project added the way a person adds one. */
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

const STAND_IN_PORT = 8090;
function makeStandIn(dir: string): string {
  mkdirSync(join(dir, 'node_modules', '.bin'), { recursive: true });
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify(
      {
        name: 'standin-app',
        private: true,
        scripts: { start: `expo start --port ${STAND_IN_PORT}` },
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

/** Read-only process facts, by PowerShell. */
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
/** The emulator's processes under a PID, with their names. */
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
/** What is on the device's screen, from its own accessibility tree (read-only). */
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
    await new Promise((done) => setTimeout(done, 1500));
  }
  return { nodes: [], packages: [] };
}
async function findOn(serial: string, label: RegExp): Promise<Node | null> {
  const { nodes } = await screenNodes(serial);
  return nodes.find((node) => label.test(node.text) || label.test(node.desc)) ?? null;
}

/** The screen's size in its current orientation, in its pixels. */
let natural = { width: 1080, height: 2424 };
async function toPage(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
  const rect = await live(page).evaluate((element) => {
    const r = element.getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height };
  });
  const wide = rect.width > rect.height;
  const w = wide ? natural.height : natural.width;
  const h = wide ? natural.width : natural.height;
  return { x: rect.left + (x / w) * rect.width, y: rect.top + (y / h) * rect.height };
}
async function tap(page: Page, x: number, y: number): Promise<void> {
  const p = await toPage(page, x, y);
  await page.mouse.click(p.x, p.y);
}
async function drag(
  page: Page,
  from: { x: number; y: number },
  to: { x: number; y: number },
  ms: number,
  holdMs = 0,
): Promise<void> {
  const a = await toPage(page, from.x, from.y);
  const b = await toPage(page, to.x, to.y);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  if (holdMs > 0) await page.waitForTimeout(holdMs);
  const steps = Math.max(2, Math.round(ms / 16));
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(a.x + ((b.x - a.x) * i) / steps, a.y + ((b.y - a.y) * i) / steps);
    await page.waitForTimeout(16);
  }
  await page.mouse.up();
}
async function key(page: Page, label: string): Promise<void> {
  await page.locator('.dv-keys').getByRole('button', { name: label, exact: true }).click();
}
const frames = (page: Page) =>
  live(page).evaluate((element) => Number((element as HTMLCanvasElement).dataset.frames ?? 0));

/** From a press on the screen to the first picture that differs, measured in the page. */
async function watchDelays(page: Page): Promise<void> {
  await live(page).evaluate((element) => {
    const canvas = element as HTMLCanvasElement;
    const lat = {
      t0: 0,
      base: null as Uint8ClampedArray | null,
      results: [] as number[],
      moves: [] as number[],
      armMove: false,
      kind: 'press' as 'press' | 'move',
    };
    (window as unknown as { __delays: typeof lat }).__delays = lat;
    const pixels = () =>
      canvas.getContext('2d')?.getImageData(0, 0, canvas.width, canvas.height).data ?? null;
    canvas.addEventListener(
      'pointerdown',
      () => {
        lat.base = pixels();
        lat.t0 = performance.now();
        lat.kind = 'press';
      },
      true,
    );
    canvas.addEventListener(
      'pointermove',
      () => {
        if (!lat.armMove) return;
        lat.armMove = false;
        lat.base = pixels();
        lat.t0 = performance.now();
        lat.kind = 'move';
      },
      true,
    );
    new MutationObserver(() => {
      if (lat.base === null) return;
      const now = pixels();
      if (now === null || now.length !== lat.base.length) {
        lat.base = null;
        return;
      }
      let changed = 0;
      for (let i = 0; i < now.length; i += 16) if (now[i] !== lat.base[i]) changed += 1;
      if (changed > 20) {
        (lat.kind === 'press' ? lat.results : lat.moves).push(
          Math.round(performance.now() - lat.t0),
        );
        lat.base = null;
      }
    }).observe(canvas, { attributes: true, attributeFilter: ['data-frames'] });
  });
}
const delays = (page: Page) =>
  page.evaluate(() => [
    ...(window as unknown as { __delays: { results: number[] } }).__delays.results,
  ]);
const median = (list: readonly number[]) =>
  list.length === 0 ? Number.NaN : [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];

mkdirSync(join(ROOT, '.tmp'), { recursive: true });
if (!values['no-build']) buildApp();
const work = mkdtempSync(join(ROOT, '.tmp', 'android-shots-'));
const folders = mkdtempSync(join(tmpdir(), 'complot-android-'));
const project = real
  ? resolve(values.project as string)
  : makeStandIn(join(folders, 'standin-app'));
const ports = real ? [8081, 8082, 8083] : [STAND_IN_PORT, STAND_IN_PORT + 1];
const before = listeners(ports);
const bridgeBefore = listeners([5037]).size > 0;
if (bridgeBefore) say('the device bridge was already running before the run');

const { app, page } = await launchApp({
  dataDir: join(work, 'data'),
  settings: {
    'appearance.theme': 'dark',
    'appearance.material': 'translucent',
    'appearance.accent': 'custom',
    'appearance.accentColor': '#e07a3f',
    'appearance.backdropColor': 'accent',
  },
  env: phoneWay ? { COMPLOT_TEST_DEVICE_SCREEN: 'video' } : {},
});
const problems: string[] = [];
page.on('pageerror', (error) => problems.push(String(error)));
page.on('console', (message) => {
  if (message.type() === 'error' && !message.text().includes('Content Security Policy')) {
    problems.push(message.text());
  }
});
const name = (step: string) => (phoneWay ? `phone-way-${step}` : step);
let emulators: { pid: number; name: string }[] = [];
let serial = '';
try {
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win?.unmaximize();
    win?.setBounds({ x: 0, y: 0, width: 1920, height: 1032 });
  });
  const appPid = app.process().pid ?? 0;

  // 1. The project's Device tab, switched to Android: the stopped emulator device in the list.
  await threadIn(app, page, project);
  await tab(page, 'device').waitFor({ timeout: 30_000 });
  await bar(page)
    .getByRole('button', { name: /^Shown: / })
    .click();
  await page.getByRole('menuitemradio', { name: 'Android' }).click();
  const row = body(page)
    .locator('.dv-row')
    .filter({ has: page.getByRole('button', { name: 'Start' }) });
  await row.first().waitFor({ timeout: 60_000 });
  say(`listed: ${(await body(page).locator('.dv-row').allTextContents()).join(' | ')}`);
  await shot(app, page, name('01-list-stopped'));

  // 2. One press starts it: its progress in words, for as long as it takes.
  const pressed = Date.now();
  await row.first().getByRole('button', { name: 'Start' }).click();
  await page.locator('.dv-row[aria-busy]').waitFor({ timeout: 30_000 });
  await shot(app, page, name('02-starting'), 1500);
  const booting = page.locator('.dv-row-meta', { hasText: 'Starting Android' });
  if (
    await booting.waitFor({ timeout: 300_000 }).then(
      () => true,
      () => false,
    )
  ) {
    say(`emulator seen by the bridge after ${Math.round((Date.now() - pressed) / 1000)} s`);
    await shot(app, page, name('03-android-starting'), 300);
  }
  await page.locator('.dv-live[data-frames]').waitFor({ timeout: 600_000 });
  say(`start: press to the first frame ${((Date.now() - pressed) / 1000).toFixed(1)} s`);
  emulators = emulatorTree(appPid);
  say(`emulator processes under the app: ${emulators.map((p) => `${p.name}:${p.pid}`).join(' ')}`);
  serial = (await adb(['devices'])).match(/^(emulator-\d+)\s+device/m)?.[1] ?? '';
  const size = /Physical size:\s*(\d+)x(\d+)/.exec(
    await adb(['-s', serial, 'shell', 'wm', 'size']),
  );
  if (size !== null) natural = { width: Number(size[1]), height: Number(size[2]) };
  await page.waitForTimeout(6000);
  await shot(app, page, name('04-live'));
  const canvas = await live(page).evaluate((element) => {
    const c = element as HTMLCanvasElement;
    const r = c.getBoundingClientRect();
    return `${c.width}x${c.height} drawn at ${Math.round(r.width)}x${Math.round(r.height)}`;
  });
  say(`picture ${canvas}`);

  if (!real) {
    // 3. Frames a second while the screen moves under a drag, and a press's delay.
    // The snapshot brings back whatever was on the screen when it was saved: start from Home.
    await key(page, 'Home');
    await page.waitForTimeout(2000);
    const mid = { x: natural.width / 2, y: natural.height / 2 };
    await drag(
      page,
      { x: mid.x, y: natural.height * 0.85 },
      { x: mid.x, y: natural.height * 0.3 },
      300,
    );
    await page.waitForTimeout(1500);
    const idleStart = await frames(page);
    await page.waitForTimeout(3000);
    say(`frames while still, 3 s: ${(await frames(page)) - idleStart}`);
    const start = await frames(page);
    const t = Date.now();
    while (Date.now() - t < 6000) {
      await drag(
        page,
        { x: mid.x, y: natural.height * 0.75 },
        { x: mid.x, y: natural.height * 0.35 },
        400,
      );
      await drag(
        page,
        { x: mid.x, y: natural.height * 0.35 },
        { x: mid.x, y: natural.height * 0.75 },
        400,
      );
    }
    const fps = ((await frames(page)) - start) / ((Date.now() - t) / 1000);
    say(`frames a second while dragging: ${fps.toFixed(1)}`);
    await shot(app, page, name('05-drawer-dragged'));

    // A press: Settings from the drawer.
    await watchDelays(page);
    const settings = await findOn(serial, /^Settings$/);
    if (settings === null) throw new Error('Settings is not on the screen');
    await tap(page, settings.x, settings.y);
    await page.waitForTimeout(2500);
    await shot(app, page, name('06-press-opened-settings'));
    // A drag, then a fling.
    await drag(
      page,
      { x: mid.x, y: natural.height * 0.8 },
      { x: mid.x, y: natural.height * 0.4 },
      500,
    );
    await page.waitForTimeout(800);
    await shot(app, page, name('07-drag-scrolled'));
    await drag(
      page,
      { x: mid.x, y: natural.height * 0.4 },
      { x: mid.x, y: natural.height * 0.85 },
      120,
    );
    await page.waitForTimeout(1500);
    // More presses for the delay: rows of the list, each followed by Back.
    for (const label of [/^Display/, /^Sound/, /^Storage/]) {
      const node = await findOn(serial, label);
      if (node === null) continue;
      await tap(page, node.x, node.y);
      await page.waitForTimeout(1800);
      await key(page, 'Back');
      await page.waitForTimeout(1500);
    }
    // Typed text, into the search field of Settings, opened again from the home screen. Settings
    // is closed first (the run's own setting-up, not a press): the snapshot may hold it mid-search.
    await key(page, 'Home');
    for (const pkg of ['com.android.settings', 'com.google.android.settings.intelligence']) {
      await adb(['-s', serial, 'shell', 'am', 'force-stop', pkg]);
    }
    await page.waitForTimeout(1500);
    const home = await findOn(serial, /^Settings$/);
    if (home !== null) {
      await tap(page, home.x, home.y);
      await page.waitForTimeout(3000);
    }
    const search = await findOn(serial, /^Search/i);
    if (search === null) {
      const { nodes } = await screenNodes(serial);
      say(
        `no search field; the screen has: ${nodes
          .map((n) => n.text || n.desc)
          .filter(Boolean)
          .slice(0, 15)
          .join(' / ')}`,
      );
    } else {
      await tap(page, search.x, search.y);
      await page.waitForTimeout(2500);
      const focus = await page.evaluate(() => {
        const element = document.activeElement;
        const counted = window as unknown as { keysOnScreen: number };
        counted.keysOnScreen = 0;
        document.querySelector('.dv-live')?.addEventListener('keydown', () => {
          counted.keysOnScreen += 1;
        });
        return element === null ? 'nothing' : `${element.tagName} ${element.className}`;
      });
      await page.keyboard.type('display', { delay: 60 });
      // A letter of another keyboard (this keyboard layout has no ñ): the key the page receives.
      await live(page).evaluate((element) => {
        element.dispatchEvent(new KeyboardEvent('keydown', { key: 'ñ', bubbles: true }));
      });
      await page.waitForTimeout(2000);
      const reached = await page.evaluate(
        () => (window as unknown as { keysOnScreen: number }).keysOnScreen,
      );
      const field = (await screenNodes(serial)).nodes.find((n) => /^display/i.test(n.text));
      say(
        `typing: focus on ${focus}; keys on the screen ${reached}; the field reads ${field?.text ?? '(not display)'}`,
      );
      await shot(app, page, name('08-typed'));
      await key(page, 'Back');
      await page.waitForTimeout(800);
      await key(page, 'Back');
      await page.waitForTimeout(1500);
    }
    const found = await delays(page);
    say(`press to changed picture, ms: ${found.join(' ')} (median ${median(found)})`);
    // A finger held on the list and moved: from each move to the picture that shows it.
    await key(page, 'Home');
    await page.waitForTimeout(1200);
    await drag(
      page,
      { x: mid.x, y: natural.height * 0.85 },
      { x: mid.x, y: natural.height * 0.3 },
      300,
    );
    await page.waitForTimeout(1500);
    const from = await toPage(page, mid.x, natural.height * 0.4);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    for (let i = 1; i <= 4; i++) {
      await page.mouse.move(from.x, from.y - i * 12);
      await page.waitForTimeout(16);
    }
    await page.waitForTimeout(800);
    let y = from.y - 48;
    for (let i = 0; i < 8; i++) {
      await page.evaluate(() => {
        (window as unknown as { __delays: { armMove: boolean } }).__delays.armMove = true;
      });
      y += i % 2 === 0 ? 40 : -40;
      await page.mouse.move(from.x, y);
      await page.waitForTimeout(700);
    }
    await page.mouse.up();
    const moved = await page.evaluate(() => [
      ...(window as unknown as { __delays: { moves: number[] } }).__delays.moves,
    ]);
    say(`move to moved picture, ms: ${moved.join(' ')} (median ${median(moved)})`);
    await key(page, 'Back');
    await page.waitForTimeout(1500);
    await shot(app, page, name('09-back'));
    await key(page, 'Home');
    await page.waitForTimeout(1500);
    await shot(app, page, name('10-home'));
    // A long press on the home screen.
    await drag(
      page,
      { x: mid.x, y: natural.height * 0.45 },
      { x: mid.x, y: natural.height * 0.45 },
      32,
      1200,
    );
    await page.waitForTimeout(1200);
    await shot(app, page, name('11-long-press'));
    await key(page, 'Back');
    await page.waitForTimeout(800);

    {
      // Rotation: Settings turns with the device; a press lands where it is pressed.
      const again = await findOn(serial, /^Settings$/);
      if (again === null) {
        await drag(
          page,
          { x: mid.x, y: natural.height * 0.85 },
          { x: mid.x, y: natural.height * 0.3 },
          300,
        );
        await page.waitForTimeout(1500);
      }
      const icon = again ?? (await findOn(serial, /^Settings$/));
      if (icon !== null) {
        await tap(page, icon.x, icon.y);
        await page.waitForTimeout(2500);
      }
      await key(page, 'Rotate');
      await page.waitForTimeout(3000);
      await shot(app, page, name('12-landscape'));
      const network = await findOn(serial, /^Network/);
      if (network !== null) {
        await tap(page, network.x, network.y);
        await page.waitForTimeout(2500);
        const landed = await findOn(serial, /Airplane mode|Internet|SIMs/i);
        say(`a press in landscape opened Network & internet: ${landed !== null}`);
        await shot(app, page, name('13-landscape-press'));
        await key(page, 'Back');
        await page.waitForTimeout(1000);
      }
      await key(page, 'Rotate');
      await page.waitForTimeout(3000);
      await key(page, 'Home');
      await page.waitForTimeout(1500);
      await shot(app, page, name('14-portrait-again'));
    }
  }

  if (!phoneWay) {
    // 4. The project in the device: the server started from the tab, then one press.
    const startServer = bar(page).getByRole('button', { name: 'Start the dev server' });
    const openApp = bar(page).getByRole('button', { name: 'Open the app on this device' });
    if (await startServer.isVisible()) await startServer.click();
    await tab(page, 'device').click();
    await openApp.waitFor({ timeout: real ? 600_000 : 60_000 });
    await shot(app, page, name('15-server-running'));
    await openApp.click();
    const installing = page.locator('.dv-note', { hasText: 'Installing Expo Go' });
    if (
      await installing.waitFor({ timeout: 8000 }).then(
        () => true,
        () => false,
      )
    ) {
      await shot(app, page, name('16-installing-expo-go'), 300);
    }
    // Until the project's first screen: what the device shows is looked at every 10 s.
    const waitUntil = Date.now() + (real ? 20 * 60_000 : 90_000);
    let last = '';
    let still = 0;
    let n = 0;
    while (Date.now() < waitUntil) {
      await page.waitForTimeout(10_000);
      const { nodes, packages } = await screenNodes(serial);
      const words = nodes
        .map((node) => node.text || node.desc)
        .filter(Boolean)
        .slice(0, 12)
        .join(' / ');
      // A screen without words is still loading (Expo Go draws a spinner while the bundle builds).
      const busy =
        words === '' || /Downloading|Bundling|Loading|Installing|Opening|Building/i.test(words);
      // Expo Go's own menu, drawn over the project the first time: Back closes it.
      if (/developer menu/i.test(words)) {
        await shot(app, page, name('17-expo-go-menu'), 0);
        await key(page, 'Back');
        continue;
      }
      if (words !== last) {
        n += 1;
        say(`device shows (${packages.join(',')}): ${words.slice(0, 160)}`);
        if (n <= 6) await shot(app, page, name(`17-device-${n}`), 0);
        last = words;
        still = 0;
      } else if (!busy && packages.includes('host.exp.exponent')) {
        still += 1;
        if (still >= 2) break;
      }
    }
    await shot(app, page, name('18-device-after-open'));
    await tab(page, 'terminal').last().click();
    await shot(app, page, name('19-terminal'), 1200);
    await tab(page, 'device').click();
  }

  // 5. The tab's own stop: the bridge tells the emulator to end; nothing of it is left.
  const stopAt = Date.now();
  await bar(page).getByRole('button', { name: 'Stop the emulator' }).click();
  await body(page)
    .locator('.dv-row')
    .filter({ hasText: 'Starts in seconds' })
    .waitFor({ timeout: 120_000 });
  for (let waited = 0; waited < 60_000 && emulators.some((p) => alive(p.pid)); waited += 500) {
    await page.waitForTimeout(500);
  }
  say(`stop: press to every emulator process gone ${((Date.now() - stopAt) / 1000).toFixed(1)} s`);
  say(
    `emulator processes left: ${
      emulators
        .filter((p) => alive(p.pid))
        .map((p) => p.pid)
        .join(' ') || 'none'
    }`,
  );
  say(`bridge device list: ${(await adb(['devices'])).replace(/\s+/g, ' ').trim()}`);
  await shot(app, page, name('20-stopped'));
} catch (error) {
  await shot(app, page, name('FAILED')).catch(() => undefined);
  process.stderr.write(`failed: ${String(error).split('\n')[0]}\n`);
  process.exitCode = 1;
} finally {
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
  await new Promise((done) => setTimeout(done, 2000));
  await page.evaluate("window.location.hash = '#/dev/dock'").catch(() => undefined);
  await quitDockApp(app, page, join(work, 'data'));
  // The quit tells a running emulator to end; it saves its snapshot first.
  for (let waited = 0; waited < 60_000 && emulators.some((p) => alive(p.pid)); waited += 500) {
    await new Promise((done) => setTimeout(done, 500));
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
  removeDir(work);
  removeDir(folders);
}
say(out);
