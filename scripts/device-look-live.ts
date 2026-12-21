/**
 * A Code thread's agent and its Device tab, seen with a real tool in the real built app:
 * OpenCode on a free model, in a scratch home (every home variable moved), in the owner's look
 * (1920 × 1032, dark, translucent, a warm custom accent with the background's colour set to it),
 * on a small real Expo app (`--project`). One thread in "Ask first" (`COMPLOT_TEST_PANEL`):
 *
 *   1. the Expo page source, started with the tab's own Start: a look, then a press on Count;
 *   2. the Android source with nothing running: a look (one line; nothing is started);
 *   3. the emulator started by the tab and the app opened by the tab: a look, a press on Count;
 *   4. another tab in front: a look (one still of its own; the stream stays as it was).
 *
 * Every card the tool raises is pictured and answered with a real press on its first allowing
 * choice ("Allow once"); the pointer is caught on each press. Pictures and a log go to
 * `--shots`. The emulator is stopped with the tab's own control; the dev server and anything
 * else left are ended by their PIDs.
 *
 *   node scripts/device-look-live.ts --model <part of a free model's id> --project <folder>
 *     [--shots dir] [--no-build] [--parts web,android]
 *
 * Spends free model turns only (six): run it by hand, never from a test.
 */
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { Locator } from '@playwright/test';
import { buildApp, launchApp, ROOT, removeDir } from './lib/app.ts';
import { quitDockApp } from './lib/dock-app.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    model: { type: 'string' },
    project: { type: 'string' },
    shots: { type: 'string' },
    parts: { type: 'string', default: 'web,android' },
    'no-build': { type: 'boolean', default: false },
  },
});
if (values.model === undefined || !values.model.endsWith('free')) {
  throw new Error('--model must name a free model (its id ends in "free")');
}
if (values.project === undefined) throw new Error('--project <folder> is needed');
const project = resolve(values.project);
const parts = new Set(values.parts.split(','));
const shots = resolve(values.shots ?? join(ROOT, '.tmp', 'live-shots', 'device-look'));
mkdirSync(shots, { recursive: true });
const logFile = join(shots, 'log.txt');
writeFileSync(logFile, '');
const say = (text: string): void => {
  process.stdout.write(`${text}\n`);
  appendFileSync(logFile, `${text}\n`);
};
if (!values['no-build']) buildApp();
mkdirSync(join(ROOT, '.tmp'), { recursive: true });
const work = mkdtempSync(join(ROOT, '.tmp', 'device-look-'));
const out = join(work, 'record.json');
const go = join(work, 'go');

const home = join(work, 'home');
const homeEnv: Record<string, string> = {
  USERPROFILE: home,
  HOME: home,
  APPDATA: join(home, 'AppData', 'Roaming'),
  LOCALAPPDATA: join(home, 'AppData', 'Local'),
  XDG_CONFIG_HOME: join(home, '.config'),
  XDG_DATA_HOME: join(home, '.local', 'share'),
  XDG_CACHE_HOME: join(home, '.cache'),
  XDG_STATE_HOME: join(home, '.local', 'state'),
};
for (const dir of Object.values(homeEnv)) mkdirSync(dir, { recursive: true });
// The emulator's devices live under the person's own Android folder: the moved home would hide
// them, so that one folder is named (the SDK's own variables; nothing of it is written here).
const androidHome = join(process.env.USERPROFILE ?? '', '.android');
if (existsSync(join(androidHome, 'avd'))) {
  homeEnv.ANDROID_USER_HOME = androidHome;
  homeEnv.ANDROID_AVD_HOME = join(androidHome, 'avd');
}

// --- The device bridge, read-only, and the processes of the run ---------------------------------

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

/** One bridge command, settled when it exits (a bridge server it might start keeps the pipes). */
function adb(args: readonly string[], ms = 20_000): Promise<string> {
  const exe = join(sdkRoot(), 'platform-tools', 'adb.exe');
  return new Promise((done) => {
    const chunks: Buffer[] = [];
    const child: ChildProcess = spawn(exe, [...args], {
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

/** The words on the device's screen, from its own accessibility tree (read-only). */
async function screenWords(
  serial: string,
): Promise<{ words: string[]; packages: string[]; at: Map<string, { x: number; y: number }> }> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const xml = await adb(['-s', serial, 'exec-out', 'uiautomator', 'dump', '/dev/tty'], 30_000);
    const words: string[] = [];
    const packages = new Set<string>();
    const at = new Map<string, { x: number; y: number }>();
    for (const match of xml.matchAll(/<node [^>]*>/g)) {
      const tag = match[0];
      const attr = (name: string) => new RegExp(`${name}="([^"]*)"`).exec(tag)?.[1] ?? '';
      packages.add(attr('package'));
      const said = attr('text') || attr('content-desc');
      if (said !== '') words.push(said);
      const box = /\[(\d+),(\d+)\]\[(\d+),(\d+)\]/.exec(attr('bounds'));
      if (said !== '' && box !== null) {
        const [, a, b, c, d] = box.map(Number) as [number, number, number, number, number];
        at.set(said, { x: Math.round((a + c) / 2), y: Math.round((b + d) / 2) });
      }
    }
    if (packages.size > 0) return { words, packages: [...packages].filter(Boolean), at };
    await new Promise((done) => setTimeout(done, 1500));
  }
  return { words: [], packages: [], at: new Map() };
}

// --- The app ---------------------------------------------------------------------------------

const LOOK = 'Look at the device and tell me what its screen says.';
const LOOK_NOW = 'Look at the device now and tell me what its screen says.';
const PRESS = 'Press Count on the device.';
const turns = [
  ...(parts.has('web') ? [LOOK, PRESS] : []),
  ...(parts.has('android') ? [LOOK_NOW, LOOK_NOW, PRESS, LOOK_NOW] : []),
];
const projectPorts = [8081, 8082, 8083, 8095, 8096, 8097];
const portsBefore = listeners(projectPorts);
const bridgeBefore = listeners([5037]).size > 0;

const { app, page } = await launchApp({
  dataDir: join(work, 'data'),
  settings: {
    'general.language': 'en',
    'appearance.theme': 'dark',
    'appearance.material': 'translucent',
    'appearance.accent': 'custom',
    'appearance.accentColor': '#e07a3f',
    'appearance.backdropColor': 'accent',
    'workspace.section': 'code',
    'workspace.panelOpen': true,
  },
  env: {
    ...homeEnv,
    COMPLOT_PROVIDERS: 'opencode',
    COMPLOT_DEMO_DRIVER: '0',
    OPENCODE_DISABLE_CLAUDE_CODE: '1',
    COMPLOT_TEST_PANEL: JSON.stringify({
      providerId: 'opencode',
      model: values.model,
      cwd: project,
      threads: [{ mode: 'ask', turns }],
      go,
      out,
    }),
  },
});
// The app's own main process (the launcher's PID is another): ended by it if the app stays.
const appPid = await app.evaluate(() => process.pid);
page.on('pageerror', (error) => say(`PAGE ERROR: ${error.message}`));

interface Turn {
  status: string;
  error: string | null;
  requests: number;
  steps: string[];
  answer: string;
}
const record = (): {
  status?: string;
  model?: string;
  error?: string;
  threads?: { id: string; mode: string; turns: Turn[] }[];
} => (existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : {});

async function until<T>(what: string, read: () => Promise<T | null> | T | null, ms: number) {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = await read();
    if (value !== null && value !== undefined) return value;
    if (Date.now() > deadline) throw new Error(`timed out: ${what}`);
    await new Promise((done) => setTimeout(done, 150));
  }
}

type Rect = { x: number; y: number; width: number; height: number };
/** The window as the screen shows it; with `crop` (window pixels) also that part of it. */
async function shot(name: string, crop: Rect | null = null): Promise<void> {
  const pngs = await app.evaluate(async ({ BrowserWindow, desktopCapturer }, crop) => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win === undefined) return null;
    const [w = 0, h = 0] = win.getContentSize();
    const sources = await desktopCapturer.getSources({
      types: ['window'],
      thumbnailSize: { width: w, height: h },
    });
    const source = sources.find((entry) => entry.id === win.getMediaSourceId());
    if (source === undefined || source.thumbnail.isEmpty()) return null;
    const whole = source.thumbnail.toPNG().toString('base64');
    if (crop === null) return { whole, part: null };
    const size = source.thumbnail.getSize();
    const x = Math.max(0, Math.min(size.width - 1, Math.round(crop.x)));
    const y = Math.max(0, Math.min(size.height - 1, Math.round(crop.y)));
    const part = source.thumbnail.crop({
      x,
      y,
      width: Math.min(size.width - x, Math.round(crop.width)),
      height: Math.min(size.height - y, Math.round(crop.height)),
    });
    return { whole, part: part.toPNG().toString('base64') };
  }, crop);
  if (pngs === null) {
    say(`  no picture for ${name}`);
    return;
  }
  writeFileSync(join(shots, `${name}.png`), Buffer.from(pngs.whole, 'base64'));
  if (pngs.part !== null) {
    writeFileSync(join(shots, `${name}-near.png`), Buffer.from(pngs.part, 'base64'));
  }
  say(`  picture ${name}.png`);
}

const tab = (kind: string) => page.locator(`.dock-tab[data-kind="${kind}"]`);
const body = () => page.locator('#dock-body');
const bar = () => page.locator('.dv-root .dock-bar');
const cards = () => page.locator('.th-request');

/** The text of the app's page inside the drawn phone (its own web contents). */
const phoneText = (): Promise<string | null> =>
  app.evaluate(async ({ webContents }) => {
    for (const contents of webContents.getAllWebContents()) {
      if (contents.isDestroyed()) continue;
      const url = contents.getURL();
      if (!/^http:\/\/(localhost|127\.0\.0\.1|\d+\.\d+\.\d+\.\d+):80(8|9)\d/.test(url)) continue;
      const text = await contents
        .executeJavaScript('document.body ? document.body.innerText : ""')
        .catch(() => '');
      if (typeof text === 'string' && text.includes('Pressed')) return text;
    }
    return null;
  });

interface Probe {
  kind: string;
  idle: boolean;
  x: number;
  y: number;
  opacity: number;
}
const PROBE = (scope: string) => `(() => {
  const p = document.querySelector('${scope} .ly-pointer');
  const l = document.querySelector('${scope} .ly-pointer-layer');
  if (p === null || l === null) return null;
  const m = /translate\\(([-\\d.]+)px, ([-\\d.]+)px\\)/.exec(p.style.transform) || [];
  return { kind: p.dataset.kind, idle: l.hasAttribute('data-idle'), x: Number(m[1]), y: Number(m[2]), opacity: Number(getComputedStyle(l).opacity) };
})()`;
/** The pointer over a side panel page: drawn by the window in a layer view of its own. */
const layerProbe = (): Promise<Probe | null> =>
  app.evaluate(async ({ webContents }, code) => {
    for (const contents of webContents.getAllWebContents()) {
      if (contents.isDestroyed() || !contents.getURL().includes('layer.html')) continue;
      const value = await contents.executeJavaScript(code).catch(() => null);
      if (value !== null && value !== undefined) return value as never;
    }
    return null;
  }, PROBE('')) as Promise<Probe | null>;
/** The pointer over the Android screen: drawn by the tab itself. */
const screenProbe = (): Promise<Probe | null> =>
  page.evaluate(PROBE('.dv-glass')).catch(() => null) as Promise<Probe | null>;

async function rectOf(locator: Locator): Promise<Rect> {
  return locator.first().evaluate((element) => {
    const r = element.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  });
}

/** Waits for the pointer to show a press and pictures it in full view, then 2 s later. */
async function catchPointer(
  name: string,
  probe: () => Promise<Probe | null>,
  over: Locator,
  ended: () => boolean,
): Promise<Probe | null> {
  let endedAt = 0;
  for (;;) {
    const seen = await probe().catch(() => null);
    if (seen !== null && seen.kind === 'click' && !seen.idle) {
      let full = seen;
      const seenAt = Date.now();
      while (full.opacity < 0.99 && Date.now() - seenAt < 1000) {
        await new Promise((done) => setTimeout(done, 30));
        full = (await probe().catch(() => null)) ?? full;
      }
      say(
        `  pointer on the press, in full view after ${Date.now() - seenAt} ms: ${JSON.stringify(full)}`,
      );
      const rect = await rectOf(over);
      const near = { x: rect.x + seen.x - 220, y: rect.y + seen.y - 160, width: 480, height: 320 };
      await shot(name, near);
      await new Promise((done) => setTimeout(done, 2000));
      say(`  2 s later: ${JSON.stringify(await probe().catch(() => null))}`);
      return seen;
    }
    if (ended()) {
      endedAt ||= Date.now();
      if (Date.now() - endedAt > 6000) return null;
    }
    await new Promise((done) => setTimeout(done, 50));
  }
}

const ledger = join(ROOT, '.tmp', 'live-ledger.jsonl');
const spent = (step: string, prompt: string): void =>
  appendFileSync(
    ledger,
    `${JSON.stringify({ at: new Date().toISOString(), section: 'code', lane: 't14-device', tool: 'opencode', model: values.model, step, prompt, turns: 1 })}\n`,
  );

/**
 * Answers the card: a press on the device or its page is allowed once (the run's subject); any
 * other ask (a command, a file) is refused, so the turn stays on the device and nothing else runs.
 */
async function answer(title: string): Promise<string> {
  const buttons = cards().last().locator('.th-request-actions button');
  const labels = await buttons.allInnerTexts();
  // The side panel's own words for an act (shared/panel/strings.ts), and nothing else.
  const onDevice =
    /^(Press on|Type on|Press a key on|Scroll|Turn|Use|Read|Look at|Wait for|Go back on|Choose on|Drag on|Point at) the (device|page)\b/i.test(
      title.trim(),
    );
  const index = labels.findIndex((label) =>
    onDevice
      ? /allow|once|yes/i.test(label) && !/always|never/i.test(label)
      : /reject|deny|^no/i.test(label),
  );
  const at = Math.max(index, 0);
  await buttons.nth(at).click({ timeout: 5000 });
  return labels[at] ?? '';
}

let turnAt = 0;
/** One turn: its word given, its cards pictured and answered, its end awaited and pictured. */
async function turn(
  tag: string,
  prompt: string,
  pointer: { probe: () => Promise<Probe | null>; over: Locator } | null,
): Promise<{ requests: number; pressed: string[]; turn: Turn | undefined }> {
  const n = turnAt;
  turnAt += 1;
  const before = await cards().count();
  const done = () => (record().threads?.[0]?.turns.length ?? 0) > n;
  const caught =
    pointer === null ? null : catchPointer(`${tag}-pointer`, pointer.probe, pointer.over, done);
  say(`turn ${n + 1} (${tag}): "${prompt}"`);
  writeFileSync(`${go}.1.${n + 1}`, '');
  spent(tag, prompt);
  const pressed: string[] = [];
  let seen = before;
  for (;;) {
    await until(
      'a card or the end of the turn',
      async () => ((await cards().count()) > seen || done() ? true : null),
      420_000,
    );
    if (done()) break;
    const pending = cards().last().locator('.th-request-actions button').first();
    if (!(await pending.isEnabled().catch(() => false))) {
      await page.waitForTimeout(300);
      continue;
    }
    const title = await cards()
      .last()
      .locator('.th-request-head')
      .first()
      .textContent()
      .catch(() => '');
    if (pressed.length === 0) {
      await page.waitForTimeout(600);
      await shot(`${tag}-card`);
    }
    const label = await answer(title ?? '').catch(() => null);
    if (label === null) {
      // The card changed under the press (answered, or asked again): looked at once more.
      await page.waitForTimeout(1000);
      continue;
    }
    pressed.push(label);
    say(`  card "${(title ?? '').trim()}": pressed "${label}"`);
    await page.waitForTimeout(1000);
    seen = await cards().count();
  }
  if (caught !== null) {
    const probe = await caught;
    if (probe === null) say('  pointer: not caught');
  }
  await page.waitForTimeout(1500);
  for (const fold of await page.locator('.th-row[data-group][aria-expanded="false"]').all()) {
    await fold.click().catch(() => undefined);
  }
  await page.waitForTimeout(400);
  await shot(`${tag}-done`);
  const result = record().threads?.[0]?.turns[n];
  say(`  ${result?.status} · requests ${result?.requests} · pressed ${pressed.length}`);
  for (const step of result?.steps ?? []) say(`    ${step}`);
  say(`    -> ${(result?.answer ?? '').replace(/\s+/g, ' ').slice(0, 400)}`);
  if (result?.status === 'failed' && /limit/i.test(`${result.error ?? ''} ${result.answer}`)) {
    throw new Error(`the free model is at its limit: ${result.error ?? ''}`);
  }
  return { requests: result?.requests ?? 0, pressed, turn: result };
}

let emulators: { pid: number; name: string }[] = [];
let failed = false;
try {
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win?.unmaximize();
    win?.setBounds({ x: 0, y: 0, width: 1920, height: 1032 });
  });
  await until(
    'the thread is made',
    () => {
      const r = record();
      if (r.status === 'failed') throw new Error(r.error ?? 'the hook failed');
      return r.status === 'ready' ? true : null;
    },
    180_000,
  );
  const threadId = record().threads?.[0]?.id ?? '';
  say(`model ${record().model}; thread ${threadId}; project ${project}`);
  await page.locator(`[data-thread="${threadId}"]`).first().click();
  await page.waitForTimeout(1500);
  if (!(await page.locator('.shell-panel').isVisible())) {
    await page.keyboard.press('Control+Alt+B');
    await page.locator('.shell-panel').waitFor({ timeout: 10_000 });
  }
  // The Device tab opens by itself for an Expo project.
  await tab('device').first().waitFor({ timeout: 30_000 });
  await tab('device').first().click();

  if (parts.has('web')) {
    await body().getByRole('button', { name: 'Start' }).click();
    const pressedAt = Date.now();
    await page.locator('.dv-phone').waitFor({ timeout: 600_000 });
    const first = await until('the app drawn in the phone', phoneText, 600_000);
    say(
      `web: the app drawn in the phone after ${Math.round((Date.now() - pressedAt) / 1000)} s: ${first.replace(/\s+/g, ' ')}`,
    );
    await page.waitForTimeout(2000);
    await shot('01-web-running');
    await turn('02-web-look', LOOK, null);
    const press = await turn('03-web-press', PRESS, {
      probe: layerProbe,
      over: page.locator('.dv-phone'),
    });
    say(
      `web: the phone says now: ${(await phoneText())?.replace(/\s+/g, ' ')}; cards answered ${press.pressed.length}`,
    );
  }

  if (parts.has('android')) {
    await tab('device').first().click();
    await bar()
      .getByRole('button', { name: /^Shown: / })
      .click();
    await page.getByRole('menuitemradio', { name: 'Android' }).click();
    const row = body()
      .locator('.dv-row')
      .filter({ has: page.getByRole('button', { name: 'Start' }) });
    await row.first().waitFor({ timeout: 60_000 });
    await shot('04-android-stopped');
    const beforeLook = emulatorTree(appPid);
    await turn('05-android-stopped-look', LOOK_NOW, null);
    const afterLook = emulatorTree(appPid);
    const busy = await body().locator('.dv-row[aria-busy]').count();
    say(
      `android stopped: emulator processes before ${beforeLook.length}, after ${afterLook.length}; rows starting ${busy}`,
    );

    const pressedAt = Date.now();
    await row.first().getByRole('button', { name: 'Start' }).click();
    await page.locator('.dv-live[data-frames]').waitFor({ timeout: 600_000 });
    say(
      `android: the tab's Start to the first frame ${((Date.now() - pressedAt) / 1000).toFixed(1)} s`,
    );
    emulators = emulatorTree(appPid);
    const serial = (await adb(['devices'])).match(/^(emulator-\d+)\s+device/m)?.[1] ?? '';
    say(
      `android: ${serial}; emulator processes ${emulators.map((p) => `${p.name}:${p.pid}`).join(' ')}`,
    );
    // The system settles after its start before an app is opened in it, as a person would wait.
    await until(
      'the emulator to finish starting',
      async () =>
        (await adb(['-s', serial, 'shell', 'getprop', 'sys.boot_completed'])).trim() === '1'
          ? true
          : null,
      180_000,
    );
    await page.waitForTimeout(8000);
    const startServer = bar().getByRole('button', { name: 'Start the dev server' });
    if (await startServer.isVisible().catch(() => false)) await startServer.click();
    const openApp = bar().getByRole('button', { name: 'Open the app on this device' });
    await openApp.waitFor({ timeout: 600_000 });
    await openApp.click();
    const waitUntil = Date.now() + 12 * 60_000;
    let shown = false;
    let last = '';
    let reopened = 0;
    while (Date.now() < waitUntil) {
      await page.waitForTimeout(10_000);
      const { words, packages, at } = await screenWords(serial);
      const line = words.join(' / ');
      // The system's own question about a slow part of it (not the app's): waited on, as a person would.
      const wait = at.get('Wait');
      if (/isn.t responding/i.test(line) && wait !== undefined) {
        say(`android: the system asked: ${line.slice(0, 120)}; pressed Wait`);
        await adb(['-s', serial, 'shell', 'input', 'tap', String(wait.x), String(wait.y)]);
        last = '';
        continue;
      }
      if (line !== last) {
        say(`android: the device shows (${packages.join(',')}): ${line.slice(0, 160)}`);
        last = line;
      }
      // Expo Go's own menu, drawn over the project the first time: its Continue closes it.
      const go = at.get('Continue');
      if (/developer menu/i.test(line) && go !== undefined) {
        await adb(['-s', serial, 'shell', 'input', 'tap', String(go.x), String(go.y)]);
        continue;
      }
      // Expo Go's own home instead of the project: the tab's control opens the project again.
      if (
        packages.includes('host.exp.exponent') &&
        line.includes('Development servers') &&
        reopened < 2
      ) {
        reopened += 1;
        say('android: Expo Go shows its home; the tab opens the project again');
        await openApp.click();
        continue;
      }
      if (words.includes('Count') && packages.includes('host.exp.exponent')) {
        say(`android: the app is shown: ${line}`);
        shown = true;
        break;
      }
    }
    if (!shown) {
      // What the emulator itself shows, from its own screen, and whether Expo Go still runs.
      const png = await new Promise<Buffer>((done) => {
        const chunks: Buffer[] = [];
        const child = spawn(
          join(sdkRoot(), 'platform-tools', 'adb.exe'),
          ['-s', serial, 'exec-out', 'screencap', '-p'],
          { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] },
        );
        child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
        child.once('exit', () => done(Buffer.concat(chunks)));
      });
      writeFileSync(join(shots, 'android-screen-at-failure.png'), png);
      say(
        `android: Expo Go's process: ${(await adb(['-s', serial, 'shell', 'pidof', 'host.exp.exponent'])).trim() || 'none'}`,
      );
      throw new Error('the app did not show on the emulator');
    }
    await page.waitForTimeout(2000);
    await shot('06-android-app');
    await turn('07-android-look', LOOK_NOW, null);
    await turn('08-android-press', PRESS, {
      probe: screenProbe,
      over: page.locator('.dv-glass'),
    });
    say(`android: the screen says now: ${(await screenWords(serial)).words.join(' / ')}`);

    // Another tab in front: the screen's stream is the tab's, and the tab is behind.
    const framesBefore = await page
      .locator('.dv-live')
      .getAttribute('data-frames')
      .catch(() => null);
    await tab('terminal').last().click();
    await page.waitForTimeout(1500);
    const mounted = async () => (await page.locator('.dv-live').count()) > 0;
    const framesHidden = (await mounted())
      ? await page.locator('.dv-live').getAttribute('data-frames')
      : null;
    say(
      `android behind: frames before ${framesBefore}; the screen drawn while behind: ${await mounted()} (${framesHidden})`,
    );
    await turn('09-android-behind-look', LOOK_NOW, null);
    const framesAfter = (await mounted())
      ? await page.locator('.dv-live').getAttribute('data-frames')
      : null;
    say(`android behind, after the look: the screen drawn ${await mounted()} (${framesAfter})`);
    await tab('device').first().click();
    await page.waitForTimeout(2500);
    await shot('10-android-front-again');

    const stopAt = Date.now();
    await bar().getByRole('button', { name: 'Stop the emulator' }).click();
    for (let waited = 0; waited < 90_000 && emulators.some((p) => alive(p.pid)); waited += 500) {
      await page.waitForTimeout(500);
    }
    say(
      `android: the tab's stop to every emulator process gone ${((Date.now() - stopAt) / 1000).toFixed(1)} s`,
    );
  }
} catch (error) {
  failed = true;
  say(`FAIL ${(error as Error).message.split('\n')[0]}`);
  await shot('failed').catch(() => undefined);
} finally {
  const r = record();
  say(
    `model: ${r.model ?? '-'}  status: ${r.status ?? '-'}${r.error ? `  error: ${r.error}` : ''}`,
  );
  // An emulator still running is stopped with the tab's own control first: it keeps its saved
  // state that way, and the app's quit is not held by it.
  if (emulators.some((p) => alive(p.pid))) {
    try {
      await tab('device').first().click();
      await bar().getByRole('button', { name: 'Stop the emulator' }).click({ timeout: 10_000 });
      for (let waited = 0; waited < 120_000 && emulators.some((p) => alive(p.pid)); waited += 500) {
        await page.waitForTimeout(500);
      }
      say(`the emulator stopped with the tab's control: ${!emulators.some((p) => alive(p.pid))}`);
    } catch (error) {
      say(`could not stop the emulator with the tab: ${String(error).split('\n')[0]}`);
    }
  }
  await page.evaluate("window.location.hash = '#/dev/dock'").catch(() => undefined);
  await quitDockApp(app, page, join(work, 'data')).catch((error: unknown) =>
    say(`quit: ${String(error)}`),
  );
  for (let waited = 0; waited < 20_000 && alive(appPid); waited += 500) {
    await new Promise((done) => setTimeout(done, 500));
  }
  if (alive(appPid)) {
    say(`the app stayed: ending the app this run started (PID ${appPid})`);
    try {
      execFileSync('taskkill', ['/PID', String(appPid), '/T', '/F'], { windowsHide: true });
    } catch {
      // gone already
    }
  }
  for (let waited = 0; waited < 60_000 && emulators.some((p) => alive(p.pid)); waited += 500) {
    await new Promise((done) => setTimeout(done, 500));
  }
  for (const item of emulators.filter((p) => alive(p.pid))) {
    say(`ending the emulator's ${item.name} (PID ${item.pid})`);
    try {
      execFileSync('taskkill', ['/PID', String(item.pid), '/T', '/F'], { windowsHide: true });
    } catch {
      // gone already
    }
  }
  for (const [port, pid] of listeners(projectPorts)) {
    if (portsBefore.get(port) === pid) continue;
    say(`ending the dev server left on port ${port} (PID ${pid})`);
    try {
      execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true });
    } catch {
      // gone already
    }
  }
  if (!bridgeBefore && listeners([5037]).size > 0) {
    say('the device bridge this run started still listens: told to end');
    await adb(['kill-server']);
  }
  say(
    `left: emulator processes ${emulators.filter((p) => alive(p.pid)).length}; project ports listening ${[...listeners(projectPorts).keys()].filter((port) => !portsBefore.has(port)).join(' ') || 'none'}`,
  );
  removeDir(work);
}
process.exit(failed ? 1 : 0);
