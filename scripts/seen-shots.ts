/**
 * Pictures of what an earlier round fixed and checked only in unit tests, taken from the real
 * built app in one theme and one language per run:
 *
 *   failures   a browser tab's failure page: refused, name not found, unsafe port, timed out,
 *              offline, certificate (how each is produced is printed beside its picture)
 *   ask-again  Codex's "Ask again" on the line "Not now" leaves, and on a failed setup, in a Code
 *              thread played from the Codex driver's recordings (`COMPLOT_TEST_CODEX_REPLAY`)
 *   voice      Settings › Voice: the reset of a chosen mouse button and of a chosen chord
 *   chip       the usage line beside the pill at a warning and at the limit
 *   viewer     the file viewer's glyphs stepping into More as the side panel narrows
 *   take-over  a room's notice of a member's take-over, waiting and then settled
 *   restore    "Since this message": editing an earlier message puts the files back
 *   update     Settings › About after an update that could not be verified
 *
 *   node scripts/seen-shots.ts --out <folder> [--theme dark|light] [--language en|es]
 *                              [--acts failures,ask-again,…] [--no-build]
 *
 * Pictures go to `<out>/<act>/<theme>-<language>-<name>.png`. Everything is throwaway: data
 * folders, repositories, Git config, the local pages, the certificate and the update feed. No
 * installed coding tool starts: the scripted tool, and for `ask-again` the Codex driver playing
 * a recording, with every connection it opens answered by that recording. Every page loads from
 * this computer; the one name looked up is a `.invalid` one, which never resolves.
 */
import './lib/ts-hooks.ts';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { createServer as createHttps } from 'node:https';
import type { AddressInfo } from 'node:net';
import { createServer as createTcp, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Locator, Page } from '@playwright/test';
import { fillAgent } from './lib/agent-moves.ts';
import { buildApp, launchApp, ROOT, removeDir, tempDataDir } from './lib/app.ts';
import { serveTestSite } from './lib/browser-site.ts';

const ALL = 'failures,ask-again,voice,chip,viewer,take-over,restore,update';
const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    out: { type: 'string' },
    theme: { type: 'string', default: 'dark' },
    language: { type: 'string', default: 'en' },
    acts: { type: 'string', default: ALL },
    'no-build': { type: 'boolean', default: false },
    'text-size': { type: 'string', default: '100' },
  },
});
if (values.out === undefined) {
  process.stderr.write('Missing --out <folder>\n');
  process.exit(2);
}
if (values.language !== 'en' && values.language !== 'es') {
  process.stderr.write('--language is en or es\n');
  process.exit(2);
}
const THEME = values.theme === 'light' ? 'light' : 'dark';
const LANGUAGE = values.language;
const TAG = `${THEME}-${LANGUAGE}${values['text-size'] === '100' ? '' : `-text-${values['text-size']}`}`;
const ACTS = new Set(values.acts.split(','));
const OUT = resolve(values.out);
const WIDTH = 1280;
const HEIGHT = 800;
if (!values['no-build']) buildApp();
mkdirSync(join(ROOT, '.tmp'), { recursive: true });

// The app's own words, so the same script finds its way in either language.
const { codeStrings } = await import('../src/renderer/features/code/strings.ts');
const { shellStrings } = await import('../src/renderer/features/shell/strings.ts');
const { composerStrings } = await import('../src/renderer/features/composer/strings.ts');
const { browserTabStrings } = await import('../src/renderer/features/dock/browser/strings.ts');
const { browserViewStrings } = await import('../src/renderer/features/browser/strings.ts');
const { failureWords } = await import('../src/renderer/features/browser/failure.ts');
const { voiceStrings } = await import('../src/renderer/features/voice/strings.ts');
const { viewerStrings } = await import('../src/renderer/features/dock/viewer/strings.ts');
const { updateStrings } = await import('../src/renderer/features/updates/strings.ts');
const { threadStrings } = await import('../src/renderer/features/thread/strings.ts');
const { chiefStrings } = await import('../src/renderer/features/agents/chief/strings.ts');
const { codexStrings } = await import('../src/host/sessions/drivers/codex/strings.ts');
const { shipStrings } = await import('../src/renderer/features/ship/strings.ts');
const { SETUP_UNELEVATED } = await import('../src/host/sessions/drivers/codex/session.ts');
const code = codeStrings[LANGUAGE];
const shell = shellStrings[LANGUAGE];
const composer = composerStrings[LANGUAGE];
const tabWords = browserTabStrings[LANGUAGE];
const viewWords = browserViewStrings[LANGUAGE];
const voice = voiceStrings[LANGUAGE];
const viewer = viewerStrings[LANGUAGE];
const updates = updateStrings[LANGUAGE];
const thread = threadStrings[LANGUAGE];
const chief = chiefStrings[LANGUAGE];
const codex = codexStrings[LANGUAGE];
const ship = shipStrings[LANGUAGE];

const log = (text: string): void => void process.stdout.write(`${text}\n`);
let failed = false;
let app: ElectronApplication;
let page: Page;
let folder = OUT;

// ── What every act uses ────────────────────────────────────────────────────

async function shot(name: string, part?: Locator): Promise<void> {
  await page.waitForTimeout(450);
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
  const path = join(folder, `${TAG}-${name}.png`);
  if (part === undefined) await page.screenshot({ path });
  else await part.screenshot({ path });
  log(`shot ${TAG}-${name}`);
}

async function size(width: number, height: number): Promise<void> {
  await app.evaluate(
    ({ BrowserWindow }, s) => {
      const win = BrowserWindow.getAllWindows()[0];
      win?.unmaximize();
      win?.setMinimumSize(320, 400);
      win?.setSize(s.width, s.height);
      win?.center();
    },
    { width, height },
  );
  await page.waitForTimeout(500);
}

async function rest(): Promise<void> {
  for (let n = 0; n < 3; n++) {
    const open = await page
      .locator('[role="menu"], [role="dialog"], [role="alertdialog"], [role="listbox"]')
      .count();
    if (open === 0) break;
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);
  }
  await page.evaluate('document.activeElement && document.activeElement.blur()');
  await away();
}

/** The pointer where it hovers nothing. */
async function away(): Promise<void> {
  const view = page.viewportSize() ?? { width: WIDTH, height: HEIGHT };
  await page.mouse.move(Math.round(view.width * 0.36), 2);
  await page.waitForTimeout(150);
}

async function clearToasts(): Promise<void> {
  const close = page.locator('.ui-toast-close');
  for (let turn = 0; turn < 40 && (await close.count()) > 0; turn++) {
    await close
      .first()
      .click({ timeout: 2000 })
      .catch(() => undefined);
    await page.waitForTimeout(350);
  }
}

function watch(target: Page): void {
  target.on('pageerror', (error) => {
    failed = true;
    log(`PAGE ERROR: ${error.message}`);
  });
  target.on('console', (message) => {
    if (message.type() === 'error' && !message.text().includes('Content Security Policy')) {
      log(`console.error: ${message.text().slice(0, 300)}`);
    }
  });
}

async function quit(running: ElectronApplication): Promise<void> {
  // Quitting asks first while something works: the script says yes.
  await running
    .evaluate(({ dialog }) => {
      dialog.showMessageBox = (async () => ({
        response: 0,
        checkboxChecked: false,
      })) as typeof dialog.showMessageBox;
    })
    .catch(() => undefined);
  const closed = running.close().then(
    () => true,
    () => true,
  );
  const late = new Promise<boolean>((done) => setTimeout(() => done(false), 20_000));
  if (!(await Promise.race([closed, late]))) {
    log('the app did not close in time: ending the process this script started');
    running.process().kill();
  }
}

interface Kit {
  readonly box: string;
  readonly env: Record<string, string>;
  repo(name: string, files?: Readonly<Record<string, string>>): string;
}

function gitKit(): Kit {
  const box = mkdtempSync(join(tmpdir(), 'complot-seen-'));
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
  const git = (cwd: string, ...args: string[]): string =>
    execFileSync('git', args, {
      cwd,
      env: { ...process.env, ...env },
      encoding: 'utf8',
      windowsHide: true,
    });
  const repo = (name: string, files: Readonly<Record<string, string>> = {}): string => {
    const root = join(box, name);
    mkdirSync(join(root, 'src'), { recursive: true });
    git(root, 'init', '--quiet', '--initial-branch=main');
    writeFileSync(join(root, 'README.md'), `# ${name}\n`);
    writeFileSync(join(root, 'src', 'app.ts'), 'export const answer = 42;\n');
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(join(root, path, '..'), { recursive: true });
      writeFileSync(join(root, path), text);
    }
    git(root, 'add', '--all');
    git(root, 'commit', '--quiet', '-m', 'Initial commit');
    return root;
  };
  return { box, env, repo };
}

const TEXT_SIZE = Number(values['text-size']);
const settings = {
  'appearance.theme': THEME,
  'general.language': LANGUAGE,
  ...(TEXT_SIZE === 100 ? {} : { 'appearance.textSize': TEXT_SIZE }),
};

/** One app per act, on its own data folder; the act's pictures in its own folder. */
async function act(
  id: string,
  options: { settings?: Record<string, unknown>; env?: Record<string, string> },
  play: (kit: Kit) => Promise<void>,
): Promise<void> {
  if (!ACTS.has(id)) return;
  log(`── ${id}`);
  folder = join(OUT, id);
  mkdirSync(folder, { recursive: true });
  const kit = gitKit();
  const dataDir = tempDataDir();
  const feed = options.env?.COMPLOT_TEST_UPDATE_FEED;
  if (feed !== undefined) {
    // It has answered before: the updates row is there from the start.
    writeFileSync(join(dataDir, 'update-feed.json'), JSON.stringify({ feed, checkedAt: null }));
  }
  try {
    ({ app, page } = await launchApp({
      dataDir,
      settings: { ...settings, ...options.settings },
      env: { ...kit.env, ...options.env },
    }));
  } catch (error) {
    failed = true;
    log(`FAILED ${id}: the app did not start: ${String(error).split('\n')[0]}`);
    removeDir(kit.box);
    return;
  }
  watch(page);
  try {
    await size(WIDTH, HEIGHT);
    await play(kit);
  } catch (error) {
    failed = true;
    log(`FAILED ${id}: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
    await page.screenshot({ path: join(folder, `${TAG}-FAILED.png`) }).catch(() => undefined);
  }
  await quit(app);
  removeDir(dataDir);
  removeDir(kit.box);
}

// ── The Code section ───────────────────────────────────────────────────────

const main = () => page.locator('.code-main');
const editor = () => page.locator('.code-main [role="textbox"]');

async function send(text: string): Promise<void> {
  await editor().click();
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
}

/** Waits until the open thread is at rest. */
async function ended(): Promise<void> {
  const busy = page.locator('.code-main [data-control="stop"]');
  await busy
    .first()
    .waitFor({ timeout: 6000 })
    .catch(() => undefined);
  const deadline = Date.now() + 90_000;
  for (let quiet = 0; quiet < 3; ) {
    if (Date.now() > deadline) throw new Error('the turn did not come to rest');
    await page.waitForTimeout(400);
    quiet = (await busy.count()) === 0 ? quiet + 1 : 0;
  }
}

async function toEnd(): Promise<void> {
  await page
    .locator('.code-main .th-scroll')
    .first()
    .evaluate((view) => {
      view.scrollTop = view.scrollHeight;
    })
    .catch(() => undefined);
  await page.waitForTimeout(300);
}

async function addProject(path: string, name: string): Promise<void> {
  await app.evaluate(({ dialog }, chosen) => {
    dialog.showOpenDialog = (async () => ({
      canceled: false,
      filePaths: [chosen],
    })) as typeof dialog.showOpenDialog;
  }, path);
  await page.locator('.code-side').getByRole('button', { name: code.addProject }).first().click();
  await page.locator('[data-project]', { hasText: name }).waitFor();
  await page.waitForTimeout(800);
}

/** The next thread works in the project folder itself: no worktree to wait for. */
async function inProjectFolder(): Promise<void> {
  const control = main().locator('[data-control="workspace"]');
  if ((await control.count()) === 0) return;
  await control.click();
  await page.getByRole('menuitemradio', { name: composer.workspaceRoot }).click();
  await page.waitForTimeout(300);
}

async function openPanel(): Promise<void> {
  if (!(await page.locator('.shell-panel').isVisible())) {
    await page.locator('.code-head').getByRole('button', { name: shell.togglePanel }).click();
  }
  await page.locator('.shell-panel .dock-strip').waitFor();
  await page.waitForTimeout(800);
}

// ── 1. The browser tab's failure page ──────────────────────────────────────

/** A local HTTPS page with a certificate made here for this run, signed by nobody. */
function httpsWithOwnCertificate(dir: string): Promise<Server> {
  const key = join(dir, 'key.pem');
  const cert = join(dir, 'cert.pem');
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-keyout',
      key,
      '-out',
      cert,
      '-days',
      '1',
      '-subj',
      '/CN=127.0.0.1',
    ],
    { stdio: 'ignore', windowsHide: true },
  );
  const server = createHttps(
    { key: readFileSync(key), cert: readFileSync(cert) },
    (_request, response) => {
      response.writeHead(200, { 'content-type': 'text/html' });
      response.end('<!doctype html><title>Own certificate</title><p>Signed by nobody</p>');
    },
  );
  return new Promise((done) => server.listen(0, '127.0.0.1', () => done(server as Server)));
}

/** A port that was free a moment ago and is closed now: connecting is refused. */
async function closedPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as AddressInfo;
  await new Promise<void>((done) => server.close(() => done()));
  return port;
}

/** Accepts every connection and never answers a byte. */
async function silentServer(): Promise<{ port: number; close(): Promise<void> }> {
  const sockets = new Set<Socket>();
  const server = createTcp((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return {
    port: (server.address() as AddressInfo).port,
    close: () =>
      new Promise((done) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => done());
      }),
  };
}

/**
 * Talks to the person's browser tab through the protocol of its debugger, from this script and
 * only in a development build (Playwright reaches main there): a network condition of Chromium's
 * own, or one address the network layer fails with a given error.
 */
async function onTheTab(what: {
  readonly offline?: boolean;
  readonly fail?: { readonly pattern: string; readonly reason: string };
}): Promise<string> {
  return app.evaluate(async ({ session, webContents }, wanted) => {
    const person = session.fromPartition('persist:browser-person');
    const tab = webContents
      .getAllWebContents()
      .find((contents) => contents.session === person && !contents.isDestroyed());
    if (tab === undefined) return 'no tab of the person';
    try {
      if (!tab.debugger.isAttached()) tab.debugger.attach('1.3');
    } catch (error) {
      return `debugger: ${String(error)}`;
    }
    if (wanted.offline === true) {
      await tab.debugger.sendCommand('Network.enable');
      await tab.debugger.sendCommand('Network.emulateNetworkConditions', {
        offline: true,
        latency: 0,
        downloadThroughput: -1,
        uploadThroughput: -1,
      });
    }
    const fail = wanted.fail;
    if (fail !== undefined) {
      tab.debugger.on('message', (_event, method, params) => {
        if (method !== 'Fetch.requestPaused') return;
        void tab.debugger
          .sendCommand('Fetch.failRequest', {
            requestId: (params as { requestId: string }).requestId,
            errorReason: fail.reason,
          })
          .catch(() => undefined);
      });
      await tab.debugger.sendCommand('Fetch.enable', {
        patterns: [{ urlPattern: fail.pattern, requestStage: 'Request' }],
      });
    }
    return 'ok';
  }, what);
}

/** Lets go of the tab: every condition set through its debugger ends with it. */
async function offTheTab(): Promise<void> {
  await app.evaluate(({ session, webContents }) => {
    const person = session.fromPartition('persist:browser-person');
    for (const contents of webContents.getAllWebContents()) {
      if (contents.session !== person || contents.isDestroyed()) continue;
      if (contents.debugger.isAttached()) contents.debugger.detach();
    }
  });
}

await act('failures', { settings: { 'workspace.panelOpen': true } }, async (kit) => {
  const site = await serveTestSite();
  const certDir = mkdtempSync(join(ROOT, '.tmp', 'seen-cert-'));
  const https = await httpsWithOwnCertificate(certDir);
  const silent = await silentServer();
  try {
    const repo = kit.repo('storefront');
    await addProject(repo, 'storefront');
    await inProjectFolder();
    await send('Describe the project');
    await ended();
    await openPanel();
    await page.locator('.shell-panel .dock-tab[data-kind="browser"]').first().click();
    const panel = page.locator('.shell-panel');
    const address = panel.getByLabel(tabWords.address);
    await address.waitFor();
    await page.waitForTimeout(600);

    const open = async (url: string): Promise<void> => {
      await address.click();
      await address.fill(url);
      await page.keyboard.press('Enter');
    };
    const failure = (words: string) => panel.getByText(words, { exact: true });
    /** Opens `url` and waits for the failure page that says `kind`; false when it never came. */
    const fails = async (
      url: string,
      kind: Parameters<typeof failureWords>[0],
      waitMs: number,
    ): Promise<boolean> => {
      await open(url);
      return failure(failureWords(kind, viewWords))
        .waitFor({ timeout: waitMs })
        .then(
          () => true,
          () => false,
        );
    };
    const picture = async (name: string, how: string): Promise<void> => {
      await rest();
      await shot(name);
      log(`  ${name}: ${how}`);
    };

    // A page that opens, so the address field has somewhere to come back from.
    await open(`${site.origin}/table.html`);
    await page.waitForTimeout(1500);

    const refused = await closedPort();
    if (await fails(`http://127.0.0.1:${refused}/`, 'refused', 20_000)) {
      await picture('1-refused', `real: a closed local port (127.0.0.1:${refused})`);
    } else log('  refused: the failure page did not come');

    if (await fails('http://complot-check.invalid/', 'notFound', 30_000)) {
      await picture('2-not-found', 'real: a .invalid host, which never resolves');
    } else log('  not found: the failure page did not come');

    if (await fails('http://127.0.0.1:6000/', 'unsafePort', 20_000)) {
      await picture('3-unsafe-port', 'real: port 6000, one Chromium refuses to open');
    } else log('  unsafe port: the failure page did not come');

    // Timed out: first a server that accepts and never answers, as long as a person waits.
    if (await fails(`http://127.0.0.1:${silent.port}/`, 'timedOut', 45_000)) {
      await picture('4-timed-out', 'real: a local server that accepts and never answers');
    } else {
      log('  timed out: Chromium was still waiting on the silent server after 45 s');
      // The network layer answers this one address with Chromium's own "timed out" code,
      // through the protocol of the tab's debugger: nothing of the app is changed.
      const injected = await onTheTab({
        fail: { pattern: `http://127.0.0.1:${silent.port}/timed-out*`, reason: 'TimedOut' },
      });
      if (injected !== 'ok') log(`  timed out: could not inject (${injected})`);
      else if (await fails(`http://127.0.0.1:${silent.port}/timed-out`, 'timedOut', 20_000)) {
        await picture(
          '4-timed-out',
          'injected: the network layer failed the request with ERR_TIMED_OUT (Fetch.failRequest on the tab, from this script)',
        );
      } else log('  timed out: the injected failure did not show');
      await offTheTab();
    }

    // Offline: Chromium's own network emulation on the tab (the session-wide one of Electron
    // leaves this machine's own addresses online), from this script.
    const offline = await onTheTab({ offline: true });
    if (offline !== 'ok') log(`  offline: could not emulate (${offline})`);
    else if (await fails(`${site.origin}/forms.html`, 'offline', 20_000)) {
      await picture(
        '5-offline',
        "real condition: Chromium's own offline emulation on the tab (Network.emulateNetworkConditions, from this script)",
      );
    } else log('  offline: the failure page did not come');
    await offTheTab();

    const { port } = https.address() as AddressInfo;
    if (await fails(`https://127.0.0.1:${port}/`, 'certificate', 20_000)) {
      await picture('6-certificate', 'real: a local HTTPS server with a certificate made here');
    } else log('  certificate: the failure page did not come');
  } finally {
    await silent.close();
    await new Promise<void>((done) => https.close(() => done()));
    await site.close();
    removeDir(certDir);
  }
});

// ── 2. Codex's "Ask again", played from the Codex driver's recordings ───────

const FIXTURES = join(ROOT, 'src', 'host', 'sessions', 'drivers', 'codex', 'fixtures');

interface Line {
  readonly conn: number;
  readonly dir: 'in' | 'out';
  readonly msg: Record<string, unknown>;
}

const fixture = (name: string): Line[] =>
  readFileSync(join(FIXTURES, `${name}.jsonl`), 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as Line);

/**
 * A new thread's recording (`one-word`) with the sandbox readiness Codex reported in the
 * `resume` recording (`updateRequired`), so Codex's question comes before the first message;
 * with `failed`, Codex's answer to a setup that failed is added after it, in the shapes of its
 * protocol, as the replay tests add it.
 */
function askingRecording(failed: string | null): string {
  const lines = fixture('one-word');
  const readiness = (all: Line[]) => {
    const asked = all.find((line) => line.msg.method === 'windowsSandbox/readiness');
    const at = all.findIndex(
      (line) =>
        line.conn === asked?.conn &&
        line.dir === 'in' &&
        line.msg.method === undefined &&
        line.msg.id === asked?.msg.id,
    );
    return { asked, at };
  };
  const here = readiness(lines);
  const there = readiness(fixture('resume'));
  const reported = fixture('resume')[there.at];
  if (here.asked === undefined || here.at < 0 || reported === undefined) {
    throw new Error('the recordings no longer hold the sandbox readiness');
  }
  lines[here.at] = { ...lines[here.at], msg: { ...reported.msg, id: here.asked.msg.id } } as Line;
  if (failed !== null) {
    const conn = here.asked.conn;
    lines.splice(
      here.at + 1,
      0,
      { conn, dir: 'out', msg: { id: 9001, method: 'windowsSandbox/setupStart', params: {} } },
      { conn, dir: 'in', msg: { id: 9001, result: { started: true } } },
      {
        conn,
        dir: 'in',
        msg: {
          method: 'windowsSandbox/setupCompleted',
          params: { mode: 'unelevated', success: false, error: failed },
        },
      },
    );
  }
  const file = join(ROOT, '.tmp', `seen-codex-${failed === null ? 'not-now' : 'failed'}.jsonl`);
  writeFileSync(file, `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`);
  return file;
}

/** The built app plays a recording only if the build has the hook: never start Codex itself. */
function buildReplays(): boolean {
  const chunks = join(ROOT, 'out', 'main', 'chunks');
  return readdirSync(chunks).some((name) =>
    readFileSync(join(chunks, name), 'utf8').includes('COMPLOT_TEST_CODEX_REPLAY'),
  );
}

for (const variant of ['not-now', 'failed'] as const) {
  if (!ACTS.has('ask-again')) break;
  if (!buildReplays()) {
    failed = true;
    log('FAILED ask-again: this build cannot play a recording, and Codex itself is never started');
    break;
  }
  const declined = 'The administrator prompt was declined';
  const recording = askingRecording(variant === 'failed' ? declined : null);
  await act(
    'ask-again',
    {
      settings: { 'code.lastProvider': 'codex' },
      env: { COMPLOT_PROVIDERS: 'codex', COMPLOT_TEST_CODEX_REPLAY: recording },
    },
    async (kit) => {
      const repo = kit.repo('storefront');
      await addProject(repo, 'storefront');
      await inProjectFolder();
      await send('Reply with the single word: ok');
      const card = page.locator('.th-request').last();
      await card.waitFor({ timeout: 60_000 });
      await toEnd();
      await rest();
      const again = main().getByRole('button', { name: code.setupAgain, exact: true });
      if (variant === 'not-now') {
        await shot('1-asked-before-the-first-message');
        await card.getByRole('button', { name: codex.sandboxLater, exact: true }).click();
        await ended();
        await toEnd();
        await rest();
        await again.waitFor({ timeout: 10_000 });
        await shot('2-not-now-offers-ask-again');
        await again.hover();
        await page.waitForTimeout(600);
        await shot('3-ask-again-under-the-pointer');
        await again.click();
        await main().getByText(codex.sandboxAgain).waitFor({ timeout: 10_000 });
        await toEnd();
        await rest();
        await shot('4-asked-again');
        await send('Reply with one word.');
        await page.locator('.th-request').last().waitFor({ timeout: 30_000 });
        await page.waitForTimeout(800);
        await toEnd();
        await rest();
        await shot('5-the-next-message-asks-first');
        // Stopped while asked: nothing reaches the recording, and nothing is set up.
        await page.keyboard.press('Control+.');
        await ended();
      } else {
        await card.getByRole('button', { name: SETUP_UNELEVATED, exact: true }).click();
        await ended();
        await toEnd();
        await rest();
        await again.waitFor({ timeout: 10_000 });
        await shot('6-failed-setup-offers-ask-again');
        await again.click();
        await main().getByText(codex.sandboxAgain).waitFor({ timeout: 10_000 });
        await toEnd();
        await rest();
        await shot('7-failed-then-asked-again');
      }
    },
  );
}

// ── 3. Settings › Voice: the reset of a chosen mouse button and of a chosen chord ──

await act('voice', {}, async () => {
  await page.evaluate("window.location.hash = '#/settings/voice'");
  await page.getByRole('dialog').first().waitFor();
  await page.waitForTimeout(900);
  const row = (id: string) => page.locator(`[id="settings-row-voice-${id}"]`);
  // Escape would close Settings: only the focus and the pointer are moved away.
  const still = async (): Promise<void> => {
    await page.evaluate('document.activeElement && document.activeElement.blur()');
    await away();
  };
  const resetOf = (id: string) => row(id).locator('.ui-settings-name button');
  const steps = async (id: string, prefix: string): Promise<void> => {
    const reset = resetOf(id);
    await reset.waitFor({ timeout: 5000 });
    await still();
    await shot(`${prefix}-1-chosen`);
    await reset.hover();
    await page.locator('.ui-tip').first().waitFor({ timeout: 3000 });
    await shot(`${prefix}-2-reset-under-the-pointer`);
    const box = await reset.boundingBox();
    if (box === null) throw new Error('the reset glyph has no box');
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(150);
    await shot(`${prefix}-3-reset-pressed`);
    await page.mouse.up();
    await reset.waitFor({ state: 'detached', timeout: 5000 });
    await still();
    await shot(`${prefix}-4-back-at-its-default`);
  };

  // A mouse button, chosen in the row's own list.
  await row('mouse-button').locator('.ui-select').click();
  await page.getByRole('menuitemradio', { name: voice.mouse4, exact: true }).click();
  await page.waitForTimeout(400);
  await steps('mouse-button', 'mouse');

  // A chord, recorded by the row's own field. The shortcut outside Complot stays off: the keys
  // are recorded in this window only and never registered with the system.
  await row('global-shortcut').getByRole('button', { name: voice.globalKeysRecord }).click();
  await page.keyboard.press('Control+Alt+J');
  await page.waitForTimeout(500);
  await steps('global-shortcut', 'chord');
});

// ── 4. The usage line beside the pill at a warning and at the limit ─────────

await act('chip', {}, async (kit) => {
  const repo = kit.repo('storefront');
  await addProject(repo, 'storefront');
  await inProjectFolder();
  await send('You will reach the limit now');
  await ended();
  await toEnd();
  await rest();
  await shot('1-warning');
  await page.keyboard.press('Control+n');
  await page.locator('.th-greeting').waitFor();
  await send('You have reached the limit now');
  await ended();
  await clearToasts();
  await toEnd();
  await rest();
  await shot('2-at-the-limit');
  // Once the person writes again the notice belongs to an older turn: the chip says the hour.
  await send('Thanks');
  await ended();
  await clearToasts();
  await toEnd();
  await rest();
  await shot('3-after-the-next-message');
});

// ── 4. The file viewer's glyphs stepping into More ──────────────────────────

await act('viewer', { settings: { 'workspace.panelOpen': true } }, async (kit) => {
  // A path short enough to stand whole (cutting its end would cut the name), a long one cut in
  // the middle, and a drawing shown as a picture with its details beside it.
  const short = 'quarterly-review.md';
  const long = 'quarterly-planning-review-notes.md';
  const drawing = 'brand-mark-illustration.svg';
  const repo = kit.repo('storefront', {
    [`docs/${short}`]: `# Quarterly review\n\n${'- A line of the review, long enough to wrap when the panel is narrow.\n'.repeat(12)}`,
    [`docs/${long}`]: `# Quarterly planning\n\n${'- A line of the notes.\n'.repeat(6)}`,
    [`docs/${drawing}`]:
      '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800" viewBox="0 0 1200 800">' +
      '<rect width="1200" height="800" fill="#2b3a55"/><circle cx="600" cy="400" r="240" fill="#e8b04a"/></svg>\n',
  });
  await addProject(repo, 'storefront');
  await inProjectFolder();
  await send('Describe the project');
  await ended();
  await openPanel();
  const panel = page.locator('.shell-panel');
  const grip = page.locator('.shell-panel-grip');
  const tree = panel.getByRole('tree');
  const openFile = async (name: string): Promise<Locator> => {
    await panel.locator('.dock-tab[data-kind="files"]').first().click();
    await tree.waitFor();
    const docs = tree.getByRole('treeitem', { name: /^docs/ }).first();
    if ((await docs.getAttribute('aria-expanded')) !== 'true') await docs.click();
    await tree
      .getByRole('treeitem', { name: new RegExp(`^${name.replace(/[.]/g, '[.]')}`) })
      .first()
      .click();
    const bar = panel
      .locator('.dock-bar:visible')
      .filter({ has: page.locator('.dv-title', { hasText: name.slice(0, 9) }) });
    await bar.waitFor();
    await page.waitForTimeout(700);
    return bar;
  };
  /** Drags the panel's own edge until the panel is `width` wide, as a person would. */
  const narrowTo = async (width: number): Promise<void> => {
    const box = await grip.boundingBox();
    const now = await panel.evaluate((element) => element.getBoundingClientRect().width);
    if (box === null) throw new Error('the panel has no edge to drag');
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + (now - width) / 2, y, { steps: 4 });
    await page.mouse.move(x + (now - width), y, { steps: 4 });
    await page.mouse.up();
    await page.waitForTimeout(500);
  };
  let last = -1;
  /** A picture each time the count of glyphs in the row changes (or when `always`). */
  const look = async (bar: Locator, phase: string, always = false): Promise<void> => {
    const got = await panel.evaluate((element) =>
      Math.round(element.getBoundingClientRect().width),
    );
    const standing = await bar.locator('[data-optional]').count();
    const title = ((await bar.locator('.dv-title').textContent()) ?? '').replace(/\s+/g, ' ');
    log(`  ${phase}: panel ${got} px, ${standing} glyphs in the row, title "${title}"`);
    if (standing === last && !always) return;
    last = standing;
    await page.evaluate('document.activeElement && document.activeElement.blur()');
    await away();
    await shot(`${phase}-panel-${got}-${standing}-in-row`, bar);
    await shot(`${phase}-panel-${got}-${standing}-in-row-whole`);
  };
  // The sidebar away, so the panel can be dragged wide and then narrowed one step at a time.
  await page.keyboard.press('Control+b');
  await page.waitForTimeout(800);

  const review = await openFile(short);
  for (const width of [720, 560, 480, 440, 420, 400, 380, 360, 340]) {
    await narrowTo(width);
    await look(review, 'a-saved');
  }
  // Unsaved words add their sign and Save to what the row keeps: less room for the glyphs.
  await review.getByRole('button', { name: viewer.edit, exact: true }).click();
  await page.waitForTimeout(400);
  await page.keyboard.press('Control+End');
  await page.keyboard.type('- One more line.');
  await review.getByRole('button', { name: viewer.save, exact: true }).waitFor();
  await look(review, 'b-unsaved', true);
  await review.locator('[data-more]').click();
  await page.getByRole('menu').waitFor();
  await page.waitForTimeout(400);
  await shot('c-more-holds-what-stepped-out');
  await page.keyboard.press('Escape');
  // Wider, every glyph comes back; narrowed again, they step into More one by one.
  last = -1;
  for (const width of [480, 460, 440, 420, 410, 400, 390, 380, 370, 360, 350, 340]) {
    await narrowTo(width);
    await look(review, 'd-unsaved-narrowing');
  }

  // A long name at the narrowest panel: the head of the path gives way, the end of the name stays.
  await narrowTo(340);
  last = -1;
  await look(await openFile(long), 'e-long-name', true);

  // A drawing shown as a picture: its size and weight stand beside Preview.
  last = -1;
  const picture = await openFile(drawing);
  for (const width of [560, 340]) {
    await narrowTo(width);
    await look(picture, 'f-drawing', true);
  }
});

// ── 4. A room's notice of a member's take-over, waiting and then settled ─────

await act('take-over', { settings: { 'workspace.section': 'agents' } }, async () => {
  const site = await serveTestSite();
  try {
    const room = '.ag-room';
    const idle = (timeout = 90_000) =>
      page.waitForSelector(`${room}[data-busy]`, { state: 'detached', timeout });
    const create = async (name: string, role: string, body: string, color: string) => {
      await page.locator('[data-action="new-agent"]').first().click();
      const form = page.locator('[data-form="create-agent"]');
      await form.waitFor();
      await fillAgent(form, { name: name, role: role, say: `You are ${name}. Be brief.` });
      await form.locator(`button[data-body="${body}"]`).click();
      await form.locator(`button[data-color="${color}"]`).click();
      await form.locator('[data-action="create"]').click();
      await page.waitForSelector(`.ag-head-name:has-text("${name}")`);
      await page.waitForSelector(`${room}[data-busy]`, { timeout: 15_000 }).catch(() => undefined);
      await idle();
    };
    const sendHere = async (text: string) => {
      await page.locator(`${room} .composer-editor`).click();
      await page.keyboard.insertText(text);
      await page.keyboard.press('Enter');
    };
    await page.locator('[data-action="new-agent"]').first().waitFor({ timeout: 20_000 });
    await create('Research', 'Finds and checks sources', 'kite', 'blue');
    // Its browser opens a page of its own first: a take-over is asked about a page.
    await sendHere(`call complot-browser.navigate {"url":"${site.origin}/forms.html"}`);
    await page.waitForSelector(`${room}[data-busy]`, { timeout: 15_000 }).catch(() => undefined);
    const allow = page.locator('.th-request-actions button').first();
    if (await allow.isVisible().catch(() => false)) await allow.click();
    await idle();
    await create('Writer', 'Drafts and edits', 'cloud', 'green');

    await page.locator('[data-action="new-room"]').click();
    const form = page.locator('[data-form="room"]');
    await form.waitFor();
    await form.locator('input').first().fill('Launch');
    await form.locator('[data-action="save-room"]').click();
    const view = page.locator('.rm-room');
    await view.waitFor();
    // The call on a line of its own, the member named on the next.
    await view.locator('.composer-editor').click();
    await page.keyboard.insertText(
      'call complot-browser.ask_person {"reason":"Please sign in to this page."}',
    );
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.insertText('@Research');
    await page.waitForTimeout(400);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Enter');
    const notice = view.locator('.rm-notice[data-notice="request"]');
    await notice.first().waitFor({ timeout: 60_000 });
    await page.waitForTimeout(800);
    await rest();
    await shot('1-room-notice-waiting');
    await notice.first().locator('[data-action="open-own"]').click();
    const take = page.locator('.ag-takeover [data-action="take-over"]');
    await take.waitFor({ timeout: 15_000 });
    await rest();
    await shot('2-its-own-conversation-asks');
    await take.click();
    await page.locator('.ag-cs-pill[data-held]').waitFor({ timeout: 15_000 });
    await page.waitForTimeout(800);
    await page.locator('[data-action="hand-back"]').click();
    await page.locator('.ag-cs-pill[data-held]').waitFor({ state: 'detached', timeout: 15_000 });
    await page.locator('[data-action="back-to-chat"]').click();
    await page.waitForTimeout(1500);
    await page.locator('.rm-row[data-room]').first().click();
    await view.waitFor();
    await notice.first().waitFor();
    await page
      .waitForFunction(
        () =>
          document
            .querySelector('.rm-notice[data-notice="request"]')
            ?.hasAttribute('data-settled') === true,
        undefined,
        { timeout: 30_000 },
      )
      .catch(() => log('  the room notice did not settle'));
    await page.waitForTimeout(600);
    await rest();
    await shot('3-room-notice-settled');
    const words = (await notice.first().textContent()) ?? '';
    log(`  the notice reads: ${words.replace(/\s+/g, ' ')}`);
    if (!words.includes(chief.noticeRequestSettled('Research'))) {
      log('  the settled notice does not read as the app words it');
    }
  } finally {
    await site.close();
  }
});

// ── 4. "Since this message": editing an earlier message puts the files back ──

await act('restore', {}, async (kit) => {
  const repo = kit.repo('ledger');
  await addProject(repo, 'ledger');
  await inProjectFolder();
  await send('Please approve this command');
  const card = page.locator('.th-request').last();
  await card.waitFor({ timeout: 30_000 });
  // What is written while the turn works is the turn's.
  await page.waitForTimeout(1500);
  writeFileSync(join(repo, 'ledger.md'), 'written during the turn\n');
  await card.locator('.th-request-actions button').first().click();
  await ended();
  await page.locator('.th-footer button').first().waitFor({ timeout: 15_000 });
  await send('Now describe the project');
  await ended();
  await toEnd();
  await rest();
  await shot('1-thread-before');
  const message = main().getByText('Please approve this command', { exact: true }).first();
  await message.scrollIntoViewIfNeeded();
  await message.hover();
  await page.waitForTimeout(500);
  await shot('2-message-under-the-pointer');
  await main().getByRole('button', { name: thread.editMessage }).first().click();
  const confirm = page.getByRole('alertdialog');
  await confirm.waitFor({ timeout: 10_000 });
  await page.waitForTimeout(500);
  await away();
  await shot('3-confirm');
  await confirm.getByRole('button', { name: code.restoreFiles, exact: true }).click();
  await page.getByText(code.filesPutBack(1)).waitFor({ timeout: 15_000 });
  await away();
  await shot('4-files-put-back');
  // Putting the files back holds the repository a moment: the header's git action comes back after.
  await page.waitForTimeout(3000);
  await away();
  await shot('5-a-moment-later');
  log(`  git still busy a moment later: ${String(await page.getByText(ship.gitBusy).isVisible())}`);
  log(
    `  ledger.md after: ${String(readdirSync(repo).includes('ledger.md') ? 'still there' : 'gone')}`,
  );
});

// ── 4. Settings › About after an update that could not be verified ─────────

if (ACTS.has('update')) {
  // A feed on this computer that offers a newer version and then serves other bytes than it
  // promised: the download is thrown away and nothing is installed (the run is dry besides).
  const version = '99.0.0';
  const file = `Complot-Setup-${version}.exe`;
  const promised = createHash('sha512')
    .update(randomBytes(64 * 1024))
    .digest('base64');
  const feed = createServer((request, response) => {
    if (request.url === '/latest.yml') {
      response.writeHead(200, { 'content-type': 'text/yaml' });
      response.end(
        [
          `version: ${version}`,
          'files:',
          `  - url: ${file}`,
          `    sha512: ${promised}`,
          `    size: ${64 * 1024}`,
          `path: ${file}`,
          `sha512: ${promised}`,
          "releaseDate: '2026-12-05T00:00:00.000Z'",
          '',
        ].join('\n'),
      );
      return;
    }
    if (request.url === `/${file}`) {
      const body = randomBytes(64 * 1024);
      response.writeHead(200, { 'content-length': String(body.length) });
      response.end(body);
      return;
    }
    response.writeHead(404).end();
  });
  await new Promise<void>((done) => feed.listen(0, '127.0.0.1', done));
  const url = `http://127.0.0.1:${(feed.address() as AddressInfo).port}/`;
  try {
    await act(
      'update',
      { env: { COMPLOT_TEST_UPDATE_FEED: url, COMPLOT_TEST_UPDATE_DRY: '1' } },
      async () => {
        await page.evaluate("window.location.hash = '#/settings/about'");
        const row = page.locator('[id="settings-row-about-updates"]');
        await row.waitFor({ timeout: 10_000 });
        await page.waitForTimeout(600);
        await page.evaluate('document.activeElement && document.activeElement.blur()');
        await away();
        await shot('1-about-before');
        await row.getByRole('button', { name: updates.check, exact: true }).click();
        await row.getByText(updates.failed).waitFor({ timeout: 30_000 });
        await page.waitForTimeout(600);
        await page.evaluate('document.activeElement && document.activeElement.blur()');
        await away();
        await shot('2-could-not-update');
        // The updater's reason is on hover over the line, when it gave one.
        await row.getByText(updates.failed).hover();
        const why = await page
          .locator('.ui-tip')
          .first()
          .waitFor({ timeout: 2500 })
          .then(
            () => true,
            () => false,
          );
        if (why) await shot('3-reason-under-the-pointer');
        else log('  no reason on hover over the failure line');
        await away();
        for (const [n, button] of (await row.getByRole('button').all()).entries()) {
          await button.hover();
          const shown = await page
            .locator('.ui-tip')
            .first()
            .waitFor({ timeout: 2500 })
            .then(
              () => true,
              () => false,
            );
          if (shown) await shot(`4-action-${n + 1}-under-the-pointer`);
          await away();
        }
      },
    );
  } finally {
    await new Promise<void>((done) => feed.close(() => done()));
  }
}

log(failed ? 'finished with failures' : 'done');
process.exit(failed ? 1 : 0);
