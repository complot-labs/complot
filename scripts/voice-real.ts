/**
 * Voice with real input, in the real built app: the system-wide shortcut sent
 * as operating-system key presses, a side mouse button pressed through the
 * test driver's pointer, the 5-second microphone test, and the fall back to the
 * processor after the speech engine dies on the graphics processor.
 *
 *   node scripts/voice-real.ts --models <speech-models folder> --wav <16 kHz mono WAV>
 *        [--steps status,mictest,mouse,global,gpu] [--shots <folder>] [--work <folder>] [--no-build]
 *
 * A WAV file stands in for the microphone (`COMPLOT_TEST_FAKE_MIC`), and the
 * window's sound is muted, so nothing is recorded from the room and nothing is
 * played aloud. The model is one already on this computer, put in the run's data
 * folder; nothing is downloaded.
 *
 * The `global` step is the only one that reaches outside the app. When
 * another program holds the shortcut's keys it pictures what Settings says,
 * then chooses other keys in that same row (inside the app's window:
 * Ctrl+Alt+Shift+F9, else F10, else F11). It sends the chord the app holds to
 * the system only when the app reports it registered (a registered hot key
 * goes to the program that holds it and never to the window in front), at
 * most four times in a run, and no other key. Registered nowhere: nothing is
 * sent.
 */
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Page } from '@playwright/test';
import { buildApp, launchApp, ROOT } from './lib/app.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    models: { type: 'string' },
    wav: { type: 'string' },
    steps: { type: 'string', default: 'status,mictest,mouse,global,gpu' },
    shots: { type: 'string' },
    work: { type: 'string' },
    'no-build': { type: 'boolean', default: false },
  },
});

const MODEL = 'canary-180m-flash';
const models = values.models === undefined ? '' : resolve(values.models);
const wavSource = values.wav === undefined ? '' : resolve(values.wav);
if (!existsSync(join(models, MODEL)) || !existsSync(join(models, 'vad'))) {
  process.stderr.write(`Give --models <a speech-models folder holding ${MODEL} and vad>\n`);
  process.exit(2);
}
if (!existsSync(wavSource)) {
  process.stderr.write('Give --wav <a 16 kHz mono WAV file>\n');
  process.exit(2);
}
const steps = values.steps.split(',').map((step) => step.trim());
const work = resolve(values.work ?? join(ROOT, '.tmp', 'voice-real'));
const dataDir = join(work, 'data');
const project = join(work, 'voice-project');
const shots = resolve(values.shots ?? join(work, 'shots'));
const wav = join(work, 'stand-in.wav');
const WIN = join(ROOT, 'scripts', 'package', 'win.ps1');
mkdirSync(shots, { recursive: true });
mkdirSync(project, { recursive: true });
if (!existsSync(join(project, 'README.md'))) writeFileSync(join(project, 'README.md'), '# voice\n');
cpSync(wavSource, wav);
for (const folder of [MODEL, 'vad']) {
  const target = join(dataDir, 'speech-models', folder);
  if (!existsSync(target)) cpSync(join(models, folder), target, { recursive: true });
}

const say = (text: string): void => void process.stdout.write(`${text}\n`);
let failed = false;
const check = (what: string, ok: boolean, detail = ''): void => {
  say(`${ok ? 'ok  ' : 'FAIL'} ${what}${detail === '' ? '' : ` · ${detail}`}`);
  if (!ok) failed = true;
};

// ------------------------------------------------------------------ the app

if (!values['no-build']) buildApp();

let app!: ElectronApplication;
let page!: Page;
/** Lines of main's log written before this run (the data folder is kept between runs). */
let logStart = 0;

async function start(): Promise<void> {
  logStart = mainLog().length;
  ({ app, page } = await launchApp({
    dataDir,
    settings: {
      'appearance.theme': 'dark',
      'voice.enabled': true,
      'voice.globalShortcut': true,
      // Every run starts from the default keys, whatever an earlier run chose.
      'voice.globalKeys': 'Ctrl+Alt+Space',
      'voice.model': MODEL,
      'voice.languages': ['en'],
      // The stand-in file plays once per opened stream: open it only for a take.
      'voice.micReady': 'dictating',
      'voice.mouseButton': 'mouse4',
    },
    env: { COMPLOT_PROVIDERS: 'demo', COMPLOT_TEST_FAKE_MIC: wav },
  }));
  page.on('pageerror', (error) => say(`PAGE ERROR: ${error.message}`));
  mainPid = await app.evaluate(() => process.pid);
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win?.unmaximize();
    win?.setSize(1280, 800);
    win?.center();
    // The test plays the take back: never aloud on this computer.
    win?.webContents.setAudioMuted(true);
  });
}

async function quit(): Promise<void> {
  await app
    .evaluate(({ dialog }) => {
      dialog.showMessageBox = (async () => ({
        response: 0,
        checkboxChecked: false,
      })) as typeof dialog.showMessageBox;
    })
    .catch(() => undefined);
  const closed = app.close().then(() => true);
  const late = new Promise<boolean>((done) => setTimeout(() => done(false), 20_000));
  if (!(await Promise.race([closed, late]))) app.process().kill();
}

const shot = async (name: string): Promise<void> => {
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(shots, `${name}.png`) });
  say(`  shot ${name}.png`);
};

async function until<T>(
  what: string,
  read: () => Promise<T | null | undefined | false>,
  ms: number,
): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const value = await read().catch(() => null);
    if (value !== null && value !== undefined && value !== false) return value;
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await page.waitForTimeout(200);
  }
}

// ------------------------------------------------------------------ Windows

function win(...args: string[]): string {
  const result = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', WIN, ...args],
    { encoding: 'utf8', timeout: 60_000, windowsHide: true },
  );
  if (result.status !== 0) throw new Error(`win.ps1 ${args[0]}: ${result.stderr || result.error}`);
  return result.stdout.trim();
}

/** The process id of the window in front of everything. */
const frontPid = (): number => Number(win('front'));

/**
 * The app's main process, which owns its window. The process the test driver
 * launched is not it (measured: another id, owning no window).
 */
let mainPid = 0;

/** Where the app's window is on the screen, in physical pixels. */
function windowRect(): { x: number; y: number; width: number; height: number } | null {
  const text = win('rects', String(mainPid));
  const list = text === '' ? [] : (JSON.parse(text) as Record<string, unknown>[]);
  const main = list
    .filter((w) => w.class === 'Chrome_WidgetWin_1')
    .sort((a, b) => Number(b.width) * Number(b.height) - Number(a.width) * Number(a.height))[0];
  if (main === undefined) return null;
  return {
    x: Number(main.x),
    y: Number(main.y),
    width: Number(main.width),
    height: Number(main.height),
  };
}

/** A picture of the screen where the app's window is: what a person sees there. */
function grabWindow(name: string): void {
  const rect = windowRect();
  if (rect === null) return;
  const file = join(shots, `${name}.png`);
  win('grab', String(rect.x), String(rect.y), String(rect.width), String(rect.height), file);
  say(`  screen ${name}.png`);
}

const CHORD_LIMIT = 4;
let chords = 0;

/** Virtual-key code and scan code of each key a chord here may hold. */
const KEYS: Readonly<Record<string, readonly [number, number]>> = {
  Ctrl: [0x11, 0x1d],
  Alt: [0x12, 0x38],
  Shift: [0x10, 0x2a],
  Space: [0x20, 0x39],
  F9: [0x78, 0x43],
  F10: [0x79, 0x44],
  F11: [0x7a, 0x57],
};

/**
 * A chord (`Ctrl+Alt+Shift+F9`) as operating-system input: modifiers down,
 * the key down and up, then the modifiers up with Ctrl last, so the window in
 * front never sees a lone Alt release (which would open its menu).
 */
function sendChord(chord: string): void {
  if (chords >= CHORD_LIMIT) throw new Error('the chord was already sent four times');
  const parts = chord.split('+');
  const codes = parts.map((part) => KEYS[part]);
  if (codes.some((code) => code === undefined)) throw new Error(`not a chord this sends: ${chord}`);
  chords++;
  const event = (code: readonly [number, number] | undefined, up: boolean): string =>
    `[VoiceReal.Keys]::keybd_event(${code?.[0]}, ${code?.[1]}, ${up ? 2 : 0}, [UIntPtr]::Zero)`;
  const script = [
    'Add-Type -Namespace VoiceReal -Name Keys -MemberDefinition \'[DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, System.UIntPtr extra);\'',
    ...codes.map((code) => event(code, false)),
    'Start-Sleep -Milliseconds 40',
    ...[...codes].reverse().map((code) => event(code, true)),
  ].join('; ');
  const result = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', script],
    {
      encoding: 'utf8',
      timeout: 60_000,
      windowsHide: true,
    },
  );
  if (result.status !== 0) throw new Error(`the chord was not sent: ${result.stderr}`);
  say(`  sent ${chord} (${chords} of at most ${CHORD_LIMIT})`);
}

// ------------------------------------------------------------- app readings

/** What main says about the system-wide shortcut: off, registered or taken. */
function shortcutStatus(): Promise<string> {
  return page.evaluate(
    () =>
      new Promise<string>((done) => {
        const voice = (
          window as unknown as {
            complot: {
              voice: {
                onShortcut(listener: (status: string) => void): () => void;
                queryShortcut(): void;
              };
            };
          }
        ).complot.voice;
        const off = voice.onShortcut((status) => {
          off();
          done(status);
        });
        voice.queryShortcut();
      }),
  );
}

interface WindowState {
  readonly visible: boolean;
  readonly focused: boolean;
}
const windowState = (): Promise<WindowState> =>
  app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    return { visible: win?.isVisible() ?? false, focused: win?.isFocused() ?? false };
  });

/** Lines of main's log, as JSON. */
function mainLog(): Record<string, unknown>[] {
  const file = join(dataDir, 'logs', 'main.log');
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '')
    .map((line) => {
      try {
        return JSON.parse(line) as Record<string, unknown>;
      } catch {
        return {};
      }
    });
}
const logged = (pattern: RegExp): Record<string, unknown>[] =>
  mainLog()
    .slice(logStart)
    .filter((line) => pattern.test(JSON.stringify(line)));

const speechPid = (): Promise<number | null> =>
  app.evaluate(
    ({ app: electronApp }) =>
      electronApp
        .getAppMetrics()
        .find(
          (metric) => metric.name === 'Complot Speech' || metric.serviceName === 'Complot Speech',
        )?.pid ?? null,
  );

// ------------------------------------------------------------------ screens

const composer = () => page.locator('.code-main [role="textbox"]');
const strip = () => page.locator('.code-main .voice-strip');
const sidebar = () => page.getByRole('navigation', { name: 'Threads' });

async function ensureProject(): Promise<void> {
  await sidebar().locator('.code-group').first().waitFor({ timeout: 30_000 });
  if ((await page.locator('[data-project]', { hasText: 'voice-project' }).count()) === 0) {
    await app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = (async () => ({
        canceled: false,
        filePaths: [folder],
      })) as typeof dialog.showOpenDialog;
    }, project);
    await sidebar().getByRole('button', { name: 'Add project' }).first().click();
    await page.locator('[data-project]', { hasText: 'voice-project' }).waitFor();
  }
  await composer().waitFor({ timeout: 30_000 });
}

async function clearComposer(): Promise<void> {
  await composer().click();
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Delete');
}

const composerText = async (): Promise<string> =>
  ((await composer().textContent()) ?? '').replace(/\s+/g, ' ').trim();

async function openVoiceSettings(): Promise<ReturnType<Page['getByRole']>> {
  await page.evaluate(() => {
    window.location.hash = '#/settings/voice';
  });
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await dialog.waitFor();
  await page.waitForTimeout(800);
  return dialog;
}

const SPOKEN = /settings file/i;

// -------------------------------------------------------------------- steps

async function status(): Promise<void> {
  const said = await shortcutStatus();
  say(`the system-wide shortcut: ${said}`);
  check('main reports the shortcut', said === 'registered' || said === 'taken', said);
  const dialog = await openVoiceSettings();
  const row = dialog.locator('.ui-settings-row', { hasText: 'Shortcut outside Complot' });
  say(`  Settings says: ${((await row.textContent()) ?? '').replace(/\s+/g, ' ').trim()}`);
  await shot('01-settings-dictation');
  await page.keyboard.press('Escape');
}

async function micTest(): Promise<void> {
  const dialog = await openVoiceSettings();
  const meter = dialog.locator('[role="meter"][aria-label="Microphone level"]');
  await meter.waitFor();
  const levels: number[] = [];
  for (let i = 0; i < 12; i++) {
    levels.push(Number((await meter.getAttribute('aria-valuenow')) ?? '0'));
    await page.waitForTimeout(250);
  }
  say(`  the device row's meter over 3 s: ${levels.join(' ')}`);
  check(
    'the meter moves with the stand-in microphone',
    new Set(levels).size > 2 && Math.max(...levels) > 0,
  );
  await shot('02-mictest-meter');
  const button = dialog.getByRole('button', { name: 'Test', exact: true });
  await button.scrollIntoViewIfNeeded();
  const started = Date.now();
  await button.click();
  const row = dialog
    .locator('.ui-settings-row')
    .filter({ has: page.locator('.ui-settings-name', { hasText: /^Test$/ }) });
  await row.getByText('Speak now').waitFor({ timeout: 5000 });
  await shot('03-mictest-recording');
  await row.getByText('Playing back').waitFor({ timeout: 10_000 });
  const recorded = Date.now() - started;
  await shot('04-mictest-playing');
  const heard = row.locator('[role="status"]', { hasText: /^Heard/ });
  await heard.waitFor({ timeout: 90_000 });
  const said = ((await heard.textContent()) ?? '').trim();
  say(`  recorded for ${(recorded / 1000).toFixed(1)} s; the row says: ${said}`);
  check('the test records about 5 s', recorded > 4500 && recorded < 8000);
  check('the result is said', /^Heard: .*(settings|tests)/i.test(said), said);
  await heard.hover();
  await shot('05-mictest-heard');
  await page.keyboard.press('Escape');
}

async function mouse(): Promise<void> {
  await ensureProject();
  await clearComposer();
  const box = await composer().boundingBox();
  if (box === null) throw new Error('no composer');
  const x = Math.round(box.x + box.width / 2);
  const y = Math.round(box.y + box.height / 2);
  // The test driver's own pointer: the browser's input layer, as a real button press.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' });
  await cdp.send('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x,
    y,
    button: 'back',
    buttons: 8,
    clickCount: 1,
  });
  try {
    await strip().waitFor({ timeout: 10_000 });
    await until(
      'the level moves while the button is held',
      async () =>
        Number(
          (await strip()
            .locator('[role="meter"]')
            .getAttribute('aria-valuenow')
            .catch(() => '0')) ?? '0',
        ) > 0,
      10_000,
    );
    await shot('06-mouse-held');
    check('holding the back button dictates', true);
    // The stand-in clip is about 10 s long.
    await page.waitForTimeout(10_500);
  } finally {
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x,
      y,
      button: 'back',
      buttons: 0,
      clickCount: 1,
    });
  }
  const text = await until(
    'the text lands in the message box',
    async () => {
      const value = await composerText();
      return SPOKEN.test(value) ? value : null;
    },
    60_000,
  );
  say(`  the message box holds: ${text}`);
  check('letting go stops it and the text lands in the message box', SPOKEN.test(text));
  await shot('07-mouse-text');
  await cdp.detach();
}

/** Keys nothing on this computer is expected to hold, tried in order. */
const FREE_CHORDS = ['Ctrl+Alt+Shift+F9', 'Ctrl+Alt+Shift+F10', 'Ctrl+Alt+Shift+F11'];

/** Chooses keys in Settings › Voice, the way a person does, and says what main reports. */
async function chooseKeys(chord: string): Promise<string> {
  const dialog = await openVoiceSettings();
  const row = dialog.locator('[id="settings-row-voice-global-shortcut"]');
  await row.locator('.settings-recorder').click();
  // Keys pressed in the app's own window (the test driver's input), not the system's.
  await page.keyboard.press(chord.replace('Ctrl', 'Control'));
  await until(
    'the keys are shown',
    async () => ((await row.textContent()) ?? '').includes(chord.split('+').at(-1) ?? ''),
    5000,
  );
  // The new keys reach main through the settings: its answer can take a moment.
  let said = await shortcutStatus();
  const end = Date.now() + 4000;
  while (said !== 'registered' && Date.now() < end) {
    await page.waitForTimeout(400);
    said = await shortcutStatus();
  }
  say(
    `  chose ${chord}: ${said} · the row says: ${((await row.textContent()) ?? '').replace(/\s+/g, ' ').trim()}`,
  );
  return said;
}

async function global(): Promise<void> {
  let said = await shortcutStatus();
  say(`the system-wide shortcut: ${said}`);
  let chord = 'Ctrl+Alt+Space';
  if (said !== 'registered') {
    const dialog = await openVoiceSettings();
    const row = dialog.locator('[id="settings-row-voice-global-shortcut"]');
    say(`  Settings says: ${((await row.textContent()) ?? '').replace(/\s+/g, ' ').trim()}`);
    await shot('08-global-taken');
    for (const next of FREE_CHORDS) {
      said = await chooseKeys(next);
      if (said === 'registered') {
        chord = next;
        break;
      }
    }
    await shot('08-global-chosen');
    await page.keyboard.press('Escape');
  }
  if (said !== 'registered') {
    say('  no keys registered: nothing is sent');
    check('keys the app holds were found', false);
    return;
  }
  await ensureProject();
  await clearComposer();
  // Close hides to the tray.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close());
  await until('the window hides', async () => !(await windowState()).visible, 10_000);
  const pid = mainPid;
  const before = frontPid();
  check('hidden to the tray, another window is in front', before !== pid, `front ${before}`);

  sendChord(chord);
  await until(
    'the window comes back and takes the focus',
    async () => {
      const state = await windowState();
      return state.visible && state.focused;
    },
    10_000,
  );
  await strip().waitFor({ timeout: 10_000 });
  const front = frontPid();
  check('the window comes to the front', front === pid, `front ${front}, app ${pid}`);
  check('dictation starts', (await strip().count()) === 1);
  await page.waitForTimeout(1500);
  grabWindow('08-global-front');
  await shot('09-global-recording');
  await page.waitForTimeout(9000);

  sendChord(chord);
  const text = await until(
    'the text lands in the message box',
    async () => {
      const value = await composerText();
      return SPOKEN.test(value) ? value : null;
    },
    60_000,
  );
  say(`  the message box holds: ${text}`);
  check('the second press stops it and the text lands in the message box', SPOKEN.test(text));
  await shot('10-global-text');
  grabWindow('10-global-text-screen');
}

async function gpu(): Promise<void> {
  if (existsSync(join(dataDir, 'voice', 'gpu-failed.json'))) {
    throw new Error(
      'this data folder remembers a graphics failure already: start from one without',
    );
  }
  await ensureProject();
  await clearComposer();
  const seenBefore = logged(/speech engine device/).length;
  const mic = page.locator('.code-main').getByRole('button', { name: 'Dictate' });
  await mic.click();
  await strip().waitFor({ timeout: 10_000 });
  // The engine reports its device before its first compute; the model may be loaded already.
  const device = await until(
    'the engine says where it runs',
    async () => {
      const lines = logged(/speech engine device/);
      return lines.at(-1) ?? null;
    },
    60_000,
  );
  say(`  the engine runs on: ${JSON.stringify(device.fields ?? device)}`);
  const onGpu = /"backend":"gpu"/.test(JSON.stringify(device));
  check('the engine started on the graphics processor', onGpu, `${seenBefore} earlier reports`);
  if (!onGpu) return;
  await page.waitForTimeout(5000);
  // The graphics driver failing: the speech process dies after it reported the device.
  const pid = await speechPid();
  if (pid === null) throw new Error('no speech process');
  await app.evaluate((_electron, target) => process.kill(target), pid);
  say(`  ended the speech process ${pid} (started by this app)`);
  const stopped = strip().getByText('The speech engine stopped');
  await stopped.waitFor({ timeout: 20_000 });
  await shot('11-gpu-stopped');
  const recorded = await until(
    'the failure is recorded',
    async () => existsSync(join(dataDir, 'voice', 'gpu-failed.json')),
    10_000,
  );
  check('the graphics failure is remembered', recorded);
  await strip().getByRole('button', { name: 'Try again' }).click();
  const text = await until(
    'the take is written on the processor',
    async () => {
      const value = await composerText();
      return SPOKEN.test(value) ? value : null;
    },
    120_000,
  );
  say(`  the message box holds: ${text}`);
  const last = logged(/speech engine device/).at(-1);
  check(
    'the retry ran on the processor',
    /"backend":"cpu"/.test(JSON.stringify(last)),
    JSON.stringify(last?.fields ?? last),
  );
  check('the take kept its audio and was written', SPOKEN.test(text));
  check(
    'one line about it in the composer, gone after the retry',
    (await page.getByText('The speech engine stopped').count()) === 0,
  );
  await shot('12-gpu-retried');
  const dialog = await openVoiceSettings();
  const row = dialog.locator('.ui-settings-row', { hasText: 'Use graphics processor' });
  await row.scrollIntoViewIfNeeded();
  const warning = row.locator('[role="img"]');
  const label = (await warning.getAttribute('aria-label').catch(() => null)) ?? '';
  say(`  Settings › Voice says: ${label}`);
  check('Settings says the engine runs on the processor and why', /processor/i.test(label), label);
  await warning.hover();
  await page.locator('.ui-tip').waitFor({ timeout: 5000 });
  await shot('13-gpu-settings');
  await page.keyboard.press('Escape');
  // A second take: no second message, and no new failure.
  await clearComposer();
  await mic.click();
  await strip().waitFor({ timeout: 10_000 });
  await page.waitForTimeout(10_500);
  await page.locator('.code-main').getByRole('button', { name: 'Stop and insert' }).click();
  const again = await until(
    'a second take is written',
    async () => {
      const value = await composerText();
      return SPOKEN.test(value) ? value : null;
    },
    120_000,
  );
  check('the next take works with nothing more said', SPOKEN.test(again));
  check(
    'the failure was said once',
    (await page.getByText('The speech engine stopped').count()) === 0,
  );
  await shot('14-gpu-next-take');
}

// ---------------------------------------------------------------------- run

try {
  await start();
  for (const step of steps) {
    say(`— ${step}`);
    if (step === 'status') await status();
    else if (step === 'mictest') await micTest();
    else if (step === 'mouse') await mouse();
    else if (step === 'global') await global();
    else if (step === 'gpu') await gpu();
    else throw new Error(`unknown step ${step}`);
  }
} catch (error) {
  failed = true;
  say(`STOPPED: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
  await page?.screenshot({ path: join(shots, 'zz-stopped.png') }).catch(() => undefined);
} finally {
  if (app !== undefined) await quit();
}
say(`chords sent: ${chords}`);
process.exit(failed ? 1 : 0);
