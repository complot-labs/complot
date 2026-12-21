/**
 * The preview, seen with a real tool in the real built app: OpenCode on a free model, in a
 * scratch home (every home variable moved), in the owner's look (1920 × 1032, dark, translucent,
 * a warm custom accent with the background's colour set to it), over three scratch projects
 * made under `--work`:
 *
 *  1. `bakery`, an empty folder: "make a small page", no server. The side panel opens by itself
 *     on the page.
 *  2. `menu`, a project whose own `dev` script is a tiny server with no dependencies: a turn
 *     changes its page and starts nothing. The preview offers Start; Start is pressed and the
 *     page is shown once the server answers.
 *  3. `harbor`, the same kind of project: the agent is asked to start the server itself. What
 *     the panel shows at the turn's end, and whether the server is still alive after it.
 *
 *   node scripts/preview-live.ts --model <a free model's id> --work <scratch dir> [--shots dir] [--no-build]
 *
 * Spends free model turns only (three): run it by hand, never from a test.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ElectronApplication } from '@playwright/test';
import { buildApp, hostPid, launchApp, ROOT, untilGone } from './lib/app.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    model: { type: 'string' },
    work: { type: 'string' },
    shots: { type: 'string' },
    'no-build': { type: 'boolean', default: false },
    /** Some of the three only, by name: page, start, server. */
    only: { type: 'string' },
  },
});
if (values.model === undefined || !values.model.endsWith('free')) {
  throw new Error('--model must name a free model (its id ends in "free")');
}
if (values.work === undefined) throw new Error('--work names the scratch folder');
const wanted = (name: string): boolean =>
  values.only === undefined || values.only.split(',').includes(name);
const say = (text: string): void => void process.stdout.write(`${text}\n`);
if (!values['no-build']) buildApp();

const work = resolve(values.work, `run-${Date.now().toString(36)}`);
const shots = resolve(values.shots ?? join(ROOT, '.tmp', 'live-shots', 'preview'));
mkdirSync(shots, { recursive: true });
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

// ------------------------------------------------------------------ the projects

const PORTS = { menu: 4317, harbor: 4318 } as const;

/** A project whose `dev` script is a tiny server of its own, on loopback only (no firewall question). */
function tinyServerProject(name: keyof typeof PORTS, heading: string): string {
  const dir = join(work, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 'package.json'),
    `${JSON.stringify({ name, private: true, scripts: { dev: 'node server.js' } }, null, 2)}\n`,
  );
  writeFileSync(
    join(dir, 'server.js'),
    `const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const port = Number(process.env.PORT) || ${PORTS[name]};
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript' };

http
  .createServer((req, res) => {
    const name = req.url === '/' ? 'index.html' : decodeURIComponent(req.url.split('?')[0]).slice(1);
    const file = path.join(__dirname, name);
    if (!file.startsWith(__dirname)) return res.writeHead(403).end();
    fs.readFile(file, (error, data) => {
      if (error) return res.writeHead(404).end('Not found');
      res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' });
      res.end(data);
    });
  })
  .listen(port, '127.0.0.1', () => console.log('Server running at http://localhost:' + port + '/'));
`,
  );
  writeFileSync(
    join(dir, 'index.html'),
    `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>${heading}</title>
    <link rel="stylesheet" href="style.css" />
  </head>
  <body>
    <h1>${heading}</h1>
    <p>Fresh bread every morning.</p>
  </body>
</html>
`,
  );
  writeFileSync(
    join(dir, 'style.css'),
    'body { font: 18px system-ui; margin: 48px; color: #2b2118; background: #fbf4ea; }\n',
  );
  return dir;
}

const bakery = join(work, 'bakery');
mkdirSync(bakery, { recursive: true });
const menu = tinyServerProject('menu', 'Menu');
const harbor = tinyServerProject('harbor', 'Harbor');

function listening(port: number): Promise<boolean> {
  return new Promise((done) => {
    const socket = createConnection({ port, host: '127.0.0.1' });
    socket.once('connect', () => {
      socket.destroy();
      done(true);
    });
    socket.once('error', () => done(false));
  });
}
for (const port of Object.values(PORTS)) {
  if (await listening(port)) throw new Error(`port ${port} is taken before the run`);
}

/** The PIDs holding a port, from netstat (listening rows: the far end is empty). */
function holders(port: number): number[] {
  const text = execFileSync(
    join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'netstat.exe'),
    ['-ano'],
    {
      encoding: 'utf8',
    },
  );
  const pids = new Set<number>();
  for (const line of text.split(/\r?\n/)) {
    const cells = line.trim().split(/\s+/);
    if (cells[0] !== 'TCP' || cells.length < 5) continue;
    if (!/^(0\.0\.0\.0:0|\[::\]:0)$/.test(cells[2] ?? '')) continue;
    if (!(cells[1] ?? '').endsWith(`:${port}`)) continue;
    const pid = Number(cells.at(-1));
    if (pid > 0) pids.add(pid);
  }
  return [...pids];
}

/** The programs from a port's holder up to the app: how the server was started. */
function chainOf(port: number): string[] {
  const [holder] = holders(port);
  if (holder === undefined) return [];
  const script =
    'Get-CimInstance Win32_Process | ForEach-Object { "{0} {1} {2}" -f $_.ProcessId, $_.ParentProcessId, $_.Name }';
  const text = execFileSync('powershell.exe', ['-NoProfile', '-Command', script], {
    encoding: 'utf8',
    windowsHide: true,
  });
  const rows = new Map<number, { parent: number; name: string }>();
  for (const line of text.split(/\r?\n/)) {
    const [pid, parent, ...name] = line.trim().split(/\s+/);
    rows.set(Number(pid), { parent: Number(parent), name: name.join(' ') });
  }
  const chain: string[] = [];
  let at: number | undefined = holder;
  while (at !== undefined && rows.has(at) && chain.length < 12) {
    const row = rows.get(at);
    chain.push(`${row?.name} ${at}`);
    at = row?.parent;
  }
  return chain;
}

// ------------------------------------------------------------------ the app

const { app, page } = await launchApp({
  dataDir: join(ROOT, '.tmp', `preview-live-${Date.now().toString(36)}`),
  settings: {
    'general.language': 'en',
    'appearance.theme': 'dark',
    'appearance.material': 'translucent',
    'appearance.accent': 'custom',
    'appearance.accentColor': '#e07a3f',
    'appearance.backdropColor': 'accent',
    'workspace.section': 'code',
    'code.lastProvider': 'opencode',
    'code.lastControls': { opencode: { model: values.model, permissionMode: 'config' } },
  },
  env: {
    ...homeEnv,
    COMPLOT_PROVIDERS: 'opencode',
    COMPLOT_DEMO_DRIVER: '0',
    OPENCODE_DISABLE_CLAUDE_CODE: '1',
  },
});
const pid = await hostPid(app);
const problems: string[] = [];
page.on('pageerror', (error) => problems.push(error.message));

/** The window as the screen shows it, native views included. */
async function shot(electron: ElectronApplication, name: string): Promise<void> {
  await page.waitForTimeout(700);
  const png = await electron.evaluate(async ({ BrowserWindow, desktopCapturer }) => {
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
  const file = join(shots, `${name}.png`);
  if (png === null) await page.screenshot({ path: file });
  else writeFileSync(file, Buffer.from(png, 'base64'));
  say(`  picture ${name}`);
}

const ledger = join(ROOT, '.tmp', 'live-ledger.jsonl');
const spent = (step: string, prompt: string): void =>
  appendFileSync(
    ledger,
    `${JSON.stringify({ at: new Date().toISOString(), section: 'code', lane: 't15-preview', tool: 'opencode', model: values.model, step, prompt, turns: 1 })}\n`,
  );

const editor = () => page.locator('.code-main [role="textbox"]');
const lastRow = () => page.locator('.code-main .th-item').last();
async function lastFooterKey(): Promise<string | null> {
  const row = lastRow();
  if ((await row.count()) === 0) return null;
  if ((await row.getAttribute('data-kind')) !== 'footer') return null;
  return row.getAttribute('data-key');
}

/** A thread in a new project, the way a person adds one; the first message is its first turn. */
async function threadIn(folder: string, prompt: string, step: string): Promise<string> {
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [path] })) as never;
  }, folder);
  await page.evaluate("window.location.hash = '#/'");
  await page.getByRole('button', { name: 'Add project' }).first().click();
  await page.waitForTimeout(800);
  await editor().waitFor({ timeout: 30_000 });
  await editor().click();
  await page.keyboard.insertText(prompt);
  spent(step, prompt);
  await page.keyboard.press('Enter');
  const sent = await panel();
  say(
    `  focus when sent: app ${sent.appFocused} window ${sent.windowFocused} composer ${sent.typingStays}`,
  );
  return untilTurnEnds(null);
}

async function untilTurnEnds(before: string | null): Promise<string> {
  const deadline = Date.now() + 600_000;
  await page.waitForTimeout(2000);
  for (;;) {
    if (Date.now() > deadline) throw new Error('the turn did not end in 600 s');
    // A request of the tool is allowed once (a throwaway home and project).
    const allow = page
      .locator('.code-main .th-request .th-request-actions button:enabled')
      .filter({ hasText: /^(allow|yes|approve|run)\b/i })
      .first();
    if ((await allow.count()) > 0 && (await allow.isVisible())) {
      say(`  allowed: ${(await allow.textContent())?.trim()}`);
      await allow.click();
    }
    const working = await page.locator('.code-main [data-kind="working"]').count();
    const key = await lastFooterKey().catch(() => null);
    if (working === 0 && key !== null && key !== before) break;
    await page.waitForTimeout(500);
  }
  const footer = ((await page.locator('.code-main .th-footer').last().textContent()) ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  say(`  turn ended: ${footer}`);
  return footer;
}

/** The steps the turn took, as the thread shows them. */
async function steps(): Promise<string[]> {
  return (await page.locator('.code-main .th-item[data-kind="tool"]').allTextContents()).map(
    (text) => text.replace(/\s+/g, ' ').trim().slice(0, 160),
  );
}

interface PanelLook {
  readonly panelOpen: boolean;
  readonly front: string | null;
  readonly frontKind: string | null;
  readonly start: boolean;
  readonly typingStays: boolean;
  readonly pages: { url: string; title: string; focused: boolean }[];
  /** The app's own page holds the keyboard (no page view took it). */
  readonly appFocused: boolean;
  /** The window is the one the system gives the keyboard to. */
  readonly windowFocused: boolean;
}

/** What the side panel shows now, and which page the app's own browser has loaded. */
async function panel(): Promise<PanelLook> {
  const front = page.locator('.dock-tab[aria-selected="true"]').first();
  const look = {
    panelOpen: (await page.locator('.shell-panel #dock-body').count()) > 0,
    front: (await front.count()) > 0 ? ((await front.textContent()) ?? '').trim() : null,
    frontKind: (await front.count()) > 0 ? await front.getAttribute('data-kind') : null,
    start: (await page.locator('#dock-body .pv-root button', { hasText: 'Start' }).count()) > 0,
    typingStays: await page.evaluate(
      () => document.activeElement?.closest('.code-main [role="textbox"]') != null,
    ),
  };
  const pages = await app.evaluate(({ webContents }) =>
    webContents
      .getAllWebContents()
      .filter((contents) => /^https?:\/\/(127\.0\.0\.1|localhost)[:/]/.test(contents.getURL()))
      .map((contents) => ({
        url: contents.getURL(),
        title: contents.getTitle(),
        focused: contents.isFocused(),
      })),
  );
  const { appFocused, windowFocused } = await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    return {
      appFocused: win?.webContents.isFocused() ?? false,
      windowFocused: win?.isFocused() ?? false,
    };
  });
  return { ...look, pages, appFocused, windowFocused };
}

async function untilPanel(test: (look: PanelLook) => boolean, ms: number): Promise<PanelLook> {
  const deadline = Date.now() + ms;
  let look = await panel();
  while (!test(look) && Date.now() < deadline) {
    await page.waitForTimeout(500);
    look = await panel();
  }
  say(`  panel: ${JSON.stringify(look)}`);
  return look;
}

const onPage = (look: PanelLook, part: string) =>
  look.panelOpen && look.frontKind === 'browser' && look.pages.some((p) => p.url.includes(part));

let failed = false;
const ran: Record<string, unknown> = {};
try {
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win?.unmaximize();
    win?.setBounds({ x: 0, y: 0, width: 1920, height: 1032 });
  });
  await page.waitForTimeout(1500);

  // 1. A small page, no server: the panel opens by itself on it.
  if (wanted('page')) {
    say('1. bakery: make a small page');
    ran.bakery = await threadIn(
      bakery,
      'Make a small one-page website for a bakery called Harbor Bakery in this folder: an index.html with a heading and a short paragraph, and a style.css it links to. Write only these two files, then stop: no server, no other checks.',
      'preview 1 page',
    );
    ran.bakerySteps = await steps();
    ran.bakeryPanel = await untilPanel((look) => onPage(look, '127.0.0.1'), 20_000);
    for (const ms of [1000, 3000]) {
      await page.waitForTimeout(ms);
      const look = await panel();
      say(
        `  focus +${ms} ms: app ${look.appFocused} window ${look.windowFocused} composer ${look.typingStays} page ${look.pages.map((p) => p.focused).join(',')}`,
      );
    }
    await page.waitForTimeout(1500);
    await shot(app, '01-page-opens-by-itself');
  }

  // 2. A web project whose server is not running: one Start, then the page.
  if (wanted('start')) {
    say('2. menu: a change, no server');
    ran.menu = await threadIn(
      menu,
      "In index.html, change the heading text to 'Today's menu'. Only edit the file: do not run any command and do not start any server.",
      'preview 2 start',
    );
    ran.menuSteps = await steps();
    ran.menuPanel = await untilPanel((look) => look.panelOpen && look.start, 20_000);
    await shot(app, '02-start-offered');
    if ((ran.menuPanel as PanelLook).start) {
      await page.locator('#dock-body .pv-root button', { hasText: 'Start' }).click();
      await page.locator('.dock-tab[data-kind="terminal"]').first().waitFor({ timeout: 30_000 });
      await page.waitForTimeout(2500);
      await shot(app, '03-start-runs-in-a-terminal');
      ran.menuAfterStart = await untilPanel((look) => onPage(look, `:${PORTS.menu}`), 40_000);
      await page.waitForTimeout(1500);
      await shot(app, '04-start-then-page');
    }
  }

  // 3. The agent starts the project's server itself.
  if (wanted('server')) {
    say('3. harbor: the agent starts the server');
    ran.harbor = await threadIn(
      harbor,
      "Start this project's dev server (npm run dev) so I can see the page, then tell me its address.",
      'preview 3 server',
    );
    ran.harborSteps = await steps();
    ran.harborPanel = await untilPanel(
      (look) => look.panelOpen && (onPage(look, `:${PORTS.harbor}`) || look.start),
      25_000,
    );
    await shot(app, '05-agent-server-at-turn-end');
    ran.harborAliveAtEnd = await listening(PORTS.harbor);
    ran.harborChain = chainOf(PORTS.harbor);
    await page.waitForTimeout(20_000);
    ran.harborAliveAfter20s = await listening(PORTS.harbor);
    ran.harborPanelAfter20s = await panel();
    await shot(app, '06-agent-server-20s-later');
  }
} catch (error) {
  failed = true;
  say(`FAIL ${(error as Error).message}`);
  await shot(app, 'failed').catch(() => undefined);
} finally {
  say(JSON.stringify(ran, null, 1));
  if (problems.length > 0) say(`page errors: ${problems.join(' | ')}`);
  await app
    .evaluate(({ dialog }) => {
      dialog.showMessageBox = (async () => ({ response: 0, checkboxChecked: false })) as never;
    })
    .catch(() => undefined);
  await app.close().catch(() => undefined);
  await untilGone(pid);
  // Servers of this run's own projects that outlived the app: their ports were free before it.
  for (const port of Object.values(PORTS)) {
    for (const holder of holders(port)) {
      say(`port ${port} still held after the app quit, by ${holder}: stopped`);
      try {
        process.kill(holder);
      } catch {
        // Already gone.
      }
    }
  }
  say(`work folder: ${work}${existsSync(work) ? '' : ' (gone)'}`);
}
process.exit(failed ? 1 : 0);
