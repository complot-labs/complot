/**
 * The pictures of the README and of the link (`.github/media/`): the real
 * built app at twice its size, in the dark look, over invented projects
 * (`lib/media-story.ts`). A stand-in takes each tool's place: no installed
 * tool starts, nothing is asked of the network, and no folder, name or account
 * of this computer is drawn.
 *
 *   node scripts/readme-media.ts [--no-build] [--only chat,terminals,agents,phone,pocket,cover,film]
 *                                [--draw] [--out <folder>] [--keep] [--work <folder>]
 *
 * `cover` makes `hero.webp` and `social.png`. The shots stay in `.tmp/media`:
 * `--draw` makes the pictures again from them, without the app. The frames are drawn in the browser
 * that comes with Windows; `film` needs `ffmpeg` on the PATH.
 */
import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import {
  type Browser,
  chromium,
  type ElectronApplication,
  type Locator,
  type Page,
} from '@playwright/test';
import type { DriverSession, SessionOptions } from '../src/host/sessions/driver.ts';
import {
  MARK,
  markCorners,
  markDisc,
  markSide,
} from '../src/renderer/features/motif/mark/definition.ts';
import type { Contract } from '../src/shared/contract.ts';
import { buildApp, launchApp, ROOT, removeDir } from './lib/app.ts';
import {
  AGENTS,
  COVER_TERMINALS,
  PHONE_PAGE,
  PROJECTS,
  stepOf,
  TERMINALS,
  THREADS,
  TOOLS,
  type Turn,
} from './lib/media-story.ts';

const { values } = parseArgs({
  options: {
    'no-build': { type: 'boolean', default: false },
    only: { type: 'string', default: 'chat,terminals,agents,phone,pocket,cover,film' },
    out: { type: 'string', default: join(ROOT, '.github', 'media') },
    /** Only the frames, over the shots an earlier run left in `.tmp/media`. */
    draw: { type: 'boolean', default: false },
    keep: { type: 'boolean', default: false },
    /** The folder an earlier run kept: its story is used as it stands. */
    work: { type: 'string' },
  },
});
const ONLY = new Set(values.only.split(','));
const OUT = resolve(values.out);
/** The window's own pictures, before their frame. */
const RAW = join(ROOT, '.tmp', 'media');
mkdirSync(OUT, { recursive: true });
mkdirSync(RAW, { recursive: true });
const say = (text: string): void => void process.stdout.write(`${text}\n`);
const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

const WIDTH = 1440;
const HEIGHT = 900;

// ------------------------------------------------------------- the projects

const work = values.work ?? mkdtempSync(join(tmpdir(), 'complot-media-'));
const dataDir = join(work, 'data');
/** The data as the story left it: each scene starts from a copy, so none sees what another did. */
const seeded = join(work, 'seeded');
mkdirSync(dataDir, { recursive: true });
const config = join(work, 'gitconfig');
writeFileSync(
  config,
  '[user]\n\tname = Ana\n\temail = ana@example.test\n[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = false\n',
);
process.env.GIT_CONFIG_GLOBAL = config;
process.env.GIT_CONFIG_NOSYSTEM = '1';
const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
const folderOf = (project: string): string => join(work, project);

for (const [name, files] of values.work === undefined ? Object.entries(PROJECTS) : []) {
  const folder = folderOf(name);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), text);
  }
  git(folder, 'init', '--quiet');
  git(folder, 'add', '--all');
  git(folder, 'commit', '--quiet', '-m', 'First commit');
}
const page_ = join(work, 'field-notes.html');
writeFileSync(page_, PHONE_PAGE);
const expo = join(folderOf('field-notes'), 'node_modules', '.bin', 'expo.cmd');
mkdirSync(dirname(expo), { recursive: true });
writeFileSync(
  expo,
  `@ECHO off\r\nnode "${join(ROOT, 'scripts', 'lib', 'standin-expo.mjs')}" %* --page "${page_}"\r\n`,
);

// ------------------------------------------- the tools' stand-ins, as programs

const story = join(work, 'terminals.json');

/** A small program per tool that runs the stand-in in the same console, made with Windows' own compiler. */
function program(tool: string): string {
  const source = join(work, `${tool}.cs`);
  const made = join(work, 'bin', `${tool}.exe`);
  mkdirSync(dirname(made), { recursive: true });
  const quote = (text: string): string => JSON.stringify(text);
  writeFileSync(
    source,
    `using System.Diagnostics; public static class P { public static int Main(string[] a) {
  var s = new ProcessStartInfo(${quote(process.execPath)}, "\\"" + ${quote(join(ROOT, 'scripts', 'lib', 'media-terminal.mjs'))} + "\\" \\"" + ${quote(story)} + "\\" ${tool} " + string.Join(" ", a));
  s.UseShellExecute = false; System.Console.CancelKeyPress += (o, e) => { e.Cancel = true; };
  var p = Process.Start(s); p.WaitForExit(); return p.ExitCode; } }`,
  );
  execFileSync(
    join(process.env.SystemRoot ?? 'C:\\Windows', 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'),
    ['/nologo', '/target:exe', `/out:${made}`, source],
    { stdio: 'pipe', windowsHide: true },
  );
  return made;
}

// ------------------------------------------------------------- what was said

const HELLO = new Map(AGENTS.map((agent) => [agent.name, agent.hello]));
const TURNS = new Map<string, Turn>(
  [...THREADS.flatMap((one) => one.turns), ...AGENTS.flatMap((one) => one.turns)].map((turn) => [
    turn.asked,
    turn,
  ]),
);

/** Plays the story's turns: the steps, the files they write and the answer. */
function session(options: SessionOptions, model: string): DriverSession {
  const { onEvent } = options;
  let count = 0;
  const play = async (text: string): Promise<void> => {
    const turn = [...TURNS.values()].find((one) => text.includes(one.asked));
    onEvent({ type: 'turnStarted', model });
    await sleep(20);
    const named = [...HELLO].find(([name]) => (options.instructions ?? '').includes(name));
    for (const move of turn?.moves ?? [{ do: 'say' as const, text: named?.[1] ?? 'Ready.' }]) {
      count += 1;
      const id = `m${count}-${Date.now().toString(36)}`;
      if (move.do === 'say') {
        onEvent({ type: 'text', id, delta: move.text });
        onEvent({ type: 'textDone', id, text: move.text });
        continue;
      }
      let before = '';
      if (move.do === 'write') {
        const target = join(options.cwd, move.path);
        before = existsSync(target) ? readFileSync(target, 'utf8') : '';
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, move.text);
      }
      const startedAt = Date.now();
      const step = stepOf(move, before);
      onEvent({
        type: 'tool',
        id,
        tool: { ...step, status: 'running', startedAt, endedAt: null, parentItemId: null },
      });
      await sleep(10);
      onEvent({
        type: 'tool',
        id,
        tool: { ...step, status: 'done', startedAt, endedAt: Date.now(), parentItemId: null },
      });
    }
    onEvent({ type: 'context', usedTokens: 31_000, windowTokens: 200_000 });
    onEvent({ type: 'turnEnded', status: 'completed', model, error: null });
  };
  onEvent({ type: 'session', providerSessionId: options.resume ?? crypto.randomUUID() });
  return {
    send: async (input) => void play(input.text),
    interrupt: async () => undefined,
    setControl: async () => 'applied',
    close: async () => onEvent({ type: 'closed', error: null }),
  };
}

/** Writes the projects, the threads and the agents through a host of the app's own, started here. */
async function seed(): Promise<void> {
  type Entry = typeof import('./lib/sidebar-entry.ts');
  process.env.COMPLOT_PROVIDERS = Object.keys(TOOLS).join(',');
  process.env.COMPLOT_DEMO_DRIVER = '1';
  process.env.COMPLOT_DATA_DIR = dataDir;
  const { createServer } = await import('vite');
  const vite = await createServer({
    configFile: false,
    logLevel: 'error',
    root: ROOT,
    appType: 'custom',
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  try {
    const entry = (await vite.ssrLoadModule(join(ROOT, 'scripts/lib/sidebar-entry.ts'))) as Entry;
    entry.setDriverLoadersForTests(
      Object.fromEntries(
        Object.entries(TOOLS).map(([id, { name, models }]) => [
          id,
          async () => ({
            default: (context: Parameters<Entry['createDemoDriver']>[0]) => {
              const driver = entry.createDemoDriver(context, {
                delayMs: 0,
                standIn: { id, name, models: [...models] },
              });
              driver.open = (async (options: SessionOptions) =>
                session(options, models[0])) as unknown as typeof driver.open;
              // The names a tool gives a thread and its branch.
              driver.generate = async ({ purpose, input }) => {
                const known = THREADS.find((one) => input.includes(one.turns[0]?.asked ?? '\n'));
                const title = purpose === 'branchName' ? known?.branch : known?.title;
                return { title: title ?? 'Work', body: '' };
              };
              return driver;
            },
          }),
        ]),
      ),
    );
    const quiet = { debug() {}, info() {}, warn() {}, error() {}, child: () => quiet };
    const kernel = await entry.startKernel({ dataDir, log: quiet });
    try {
      const client = new entry.RpcClient<Contract>({ timeoutMs: 60_000 });
      const [near, far] = entry.createMemoryTransportPair();
      kernel.accept(far, { id: 'window:1', kind: 'window' });
      client.attach(near);
      const settled = async (id: string): Promise<void> => {
        for (let tries = 0; tries < 3000; tries++) {
          const thread = await client.call('sessions.thread', { id });
          if (thread !== null && thread.state === 'idle') return;
          await sleep(20);
        }
        throw new Error(`thread ${id} never rested`);
      };
      const projects = new Map<string, string>();
      for (const name of [...Object.keys(PROJECTS)]) {
        const made = await client.call('projects.add', { path: folderOf(name), name });
        projects.set(name, made.id);
      }
      await sleep(1500);
      for (const one of THREADS) {
        const started = await client.call('code.startThread', {
          projectId: projects.get(one.project) ?? null,
          workspace: one.root === true ? 'root' : 'worktree',
          baseRef: null,
          providerId: one.tool,
          controls: { effort: 'high' },
          firstMessage: one.turns[0]?.asked ?? '',
          attachments: [],
        });
        const id = started.thread.id;
        await sleep(2500);
        await settled(id);
        for (const turn of one.turns.slice(1)) {
          await client.call('sessions.send', {
            threadId: id,
            text: turn.asked,
            attachments: [],
            whenBusy: 'queue',
          });
          await sleep(400);
          await settled(id);
        }
        await client.call('sessions.updateThread', {
          id,
          title: one.title,
          controls: null,
          cwd: null,
          archived: null,
          unread: false,
        });
        say(`  thread: ${one.title}`);
      }
      for (const [index, one] of AGENTS.entries()) {
        const agent =
          index === 0
            ? await client.call('agents.createPrimary', {
                providerId: 'claude',
                controls: {},
                name: one.name,
              })
            : await client.call('agents.create', {
                name: one.name,
                role: one.role,
                color: one.color,
                faceSeed: one.face,
                instructions: `You are ${one.name}. ${one.role}. Be brief.`,
                providerId: 'claude',
                controls: {},
                browserMode: null,
                tools: null,
                folders: [],
              });
        for (const turn of one.turns) {
          const sent = await client.call('agents.send', {
            agentId: agent.id,
            threadId: null,
            text: turn.asked,
            whenBusy: 'queue',
          });
          await sleep(400);
          await settled(sent.threadId);
        }
        say(`  agent: ${one.name}`);
      }
      await sleep(1000);
    } finally {
      await kernel.stop();
    }
  } finally {
    await vite.close();
  }
  backdate();
}

/** The turns took a moment here: they are given the time they are said to have taken. */
function backdate(): void {
  const db = new DatabaseSync(join(dataDir, 'complot.db'));
  try {
    const threads = db.prepare('SELECT id, title FROM sessions_threads').all() as {
      id: string;
      title: string;
    }[];
    for (const { id, title } of threads) {
      const known = THREADS.find((one) => one.title === title);
      const told = known?.turns ?? AGENTS.find((one) => one.turns.length > 0)?.turns ?? [];
      const ago = (known?.minutesAgo ?? 6) * 60_000;
      const turns = db
        .prepare('SELECT id FROM sessions_turns WHERE thread_id = ? ORDER BY started_at')
        .all(id) as { id: string }[];
      let end = Date.now() - ago;
      for (const [at, turn] of [...turns.entries()].reverse()) {
        const seconds = told[at]?.seconds ?? 4;
        const start = end - seconds * 1000;
        db.prepare('UPDATE sessions_turns SET started_at = ?, ended_at = ? WHERE id = ?').run(
          start,
          end,
          turn.id,
        );
        const items = db
          .prepare('SELECT seq, data FROM sessions_items WHERE turn_id = ? ORDER BY seq')
          .all(turn.id) as { seq: number; data: string }[];
        for (const [index, item] of items.entries()) {
          const data = JSON.parse(item.data) as {
            at?: number;
            tool?: { startedAt: number; endedAt: number };
            summary?: { durationMs: number };
          };
          if (data.summary !== undefined) data.summary.durationMs = seconds * 1000;
          const at_ = Math.round(start + ((index + 0.5) / items.length) * (end - start));
          data.at = index === 0 ? start : at_;
          if (data.tool !== undefined) {
            data.tool.startedAt = at_ - 900;
            data.tool.endedAt = at_;
          }
          db.prepare('UPDATE sessions_items SET data = ? WHERE turn_id = ? AND seq = ?').run(
            JSON.stringify(data),
            turn.id,
            item.seq,
          );
        }
        end = start - 95_000;
      }
      if (known !== undefined) {
        const last = Date.now() - ago;
        db.prepare('UPDATE sessions_threads SET updated_at = ? WHERE id = ?').run(last, id);
        db.prepare('UPDATE code_threads SET active_at = ? WHERE thread_id = ?').run(last, id);
      }
    }
  } finally {
    db.close();
  }
}

// ------------------------------------------------------------- the pictures

/** The page at twice its size, with what native views draw over it put where they stand. */
async function shot(app: ElectronApplication, page: Page, name: string): Promise<void> {
  await page.waitForTimeout(900);
  const views = await app.evaluate(async ({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    const found: { x: number; y: number; width: number; height: number; png: string }[] = [];
    const walk = async (view: Electron.View, x: number, y: number): Promise<void> => {
      for (const child of view.children) {
        const at = child.getBounds();
        if (!child.getVisible() || at.width === 0 || at.height === 0) continue;
        const contents = (child as Electron.WebContentsView).webContents;
        if (contents !== undefined && contents !== win?.webContents) {
          const own = contents.debugger.isAttached();
          if (!own) contents.debugger.attach();
          // The page has a size of its own: a phone's, drawn smaller.
          const { cssVisualViewport: view_ } =
            await contents.debugger.sendCommand('Page.getLayoutMetrics');
          const seen = { width: view_.clientWidth, height: view_.clientHeight };
          const { data } = await contents.debugger.sendCommand('Page.captureScreenshot', {
            format: 'png',
            clip: { x: 0, y: 0, ...seen, scale: (2 * at.width) / seen.width },
          });
          if (!own) contents.debugger.detach();
          found.push({
            x: x + at.x,
            y: y + at.y,
            width: at.width,
            height: at.height,
            png: data as string,
          });
        }
        await walk(child, x + at.x, y + at.y);
      }
    };
    if (win !== undefined) await walk(win.contentView, 0, 0);
    return found;
  });
  const asked = await page.context().newCDPSession(page);
  const size = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  const { data } = await asked.send('Page.captureScreenshot', {
    format: 'png',
    clip: { x: 0, y: 0, ...size, scale: 2 },
  });
  await asked.detach();
  // A native view has the corners of the element it stands on.
  const rounds = await page.evaluate(
    (all) =>
      all.map(({ x, y, width, height }) => {
        const under = [...document.querySelectorAll<HTMLElement>('#dock-body *')].filter((one) => {
          const box = one.getBoundingClientRect();
          const near = (a: number, b: number): boolean => Math.abs(a - b) < 3;
          return (
            near(box.x, x) && near(box.y, y) && near(box.width, width) && near(box.height, height)
          );
        });
        const round = under.map((one) => getComputedStyle(one).borderRadius);
        return round.find((one) => one !== '0px' && one !== '') ?? '0px';
      }),
    views.map(({ x, y, width, height }) => ({ x, y, width, height })),
  );
  writeFileSync(join(RAW, `${name}.png`), Buffer.from(data, 'base64'));
  writeFileSync(
    join(RAW, `${name}.json`),
    JSON.stringify({ size, views: views.map((view, at) => ({ ...view, round: rounds[at] })) }),
  );
  say(`shot ${name}${views.length > 0 ? ` with ${views.length} native view(s)` : ''}`);
}

async function open(
  settings: Readonly<Record<string, unknown>>,
  size: { readonly width: number; readonly height: number } = { width: WIDTH, height: HEIGHT },
): Promise<{ app: ElectronApplication; page: Page }> {
  removeDir(dataDir);
  cpSync(seeded, dataDir, { recursive: true });
  const { app, page } = await launchApp({
    dataDir,
    settings: {
      'appearance.theme': 'dark',
      'appearance.material': 'translucent',
      'appearance.accent': 'custom',
      'appearance.accentColor': '#e07a3f',
      'appearance.backdropColor': 'accent',
      'general.language': 'en',
      ...settings,
    },
    env: {
      GIT_CONFIG_GLOBAL: config,
      GIT_CONFIG_NOSYSTEM: '1',
      COMPLOT_PROVIDERS: Object.keys(TOOLS).join(','),
      COMPLOT_TEST_STAND_INS: JSON.stringify(
        Object.fromEntries(
          Object.entries(TOOLS).map(([id, tool]) => [
            id,
            {
              name: tool.name,
              models: tool.models,
              used: 34,
              program: join(work, 'bin', `${id}.exe`),
            },
          ]),
        ),
      ),
    },
  });
  await app.evaluate(({ BrowserWindow }, wanted) => {
    const win = BrowserWindow.getAllWindows()[0];
    win?.unmaximize();
    win?.setContentSize(wanted.width, wanted.height);
  }, size);
  // The terminals are drawn as text here, not on a canvas: a canvas has the pixels of the screen
  // it is on, and these pictures are drawn again at twice that.
  await page.evaluate(`{
    const own = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
      return kind.startsWith('webgl') ? null : own.call(this, kind, ...rest);
    };
  }`);
  await page.waitForTimeout(1500);
  return { app, page };
}

const still = async (page: Page): Promise<void> => {
  await page.evaluate('document.activeElement && document.activeElement.blur()');
  await page.mouse.move(WIDTH / 2, 4);
};

/** Runs one scene; one that fails leaves a picture of where it stopped. */
async function scene(
  name: string,
  opened: Promise<{ app: ElectronApplication; page: Page }>,
  play: (page: Page) => Promise<void>,
): Promise<void> {
  const { app, page } = await opened;
  try {
    await play(page);
    await shot(app, page, name);
  } catch (error) {
    await page.screenshot({ path: join(RAW, `failed-${name}.png`) }).catch(() => undefined);
    throw error;
  } finally {
    await app.close();
  }
}

async function openThread(page: Page, title: string): Promise<void> {
  // Code opens on the view it was left on.
  await page.getByRole('tab', { name: 'Chat' }).click();
  await page.locator('[data-thread]', { hasText: title }).first().click();
  await page.waitForTimeout(1500);
}

const chat = (): Promise<void> =>
  scene('chat', open({ 'workspace.section': 'code' }), async (page) => {
    await openThread(page, 'Two discount codes at once');
    await page.locator('.code-head').getByText('+38').click();
    await page.waitForTimeout(3000);
    await still(page);
  });

const agents = (): Promise<void> =>
  scene('agents', open({ 'workspace.section': 'agents' }), async (page) => {
    await page.locator('.ag-row[data-agent]', { hasText: 'Ivy' }).first().click();
    await page.waitForTimeout(2500);
    await still(page);
  });

/** Opens these terminals side by side and has each asked its question. */
async function openTerminals(
  page: Page,
  all: readonly (typeof TERMINALS)[number][],
): Promise<void> {
  await page.getByRole('tab', { name: 'Terminals' }).click();
  await page.waitForTimeout(1500);
  const view = page.locator('.code-view[data-view="terminals"] .desk');
  let project = '';
  for (const one of all) {
    // Each project has its own places on the screen.
    if (one.project !== project) {
      project = one.project;
      await page.locator('.desk-side').getByText(project, { exact: true }).first().click();
      await page.waitForTimeout(800);
    } else await page.keyboard.press('Control+Shift+N');
    const before = await page.locator('.desk-term .xterm:visible').count();
    await view.locator(`[data-tool="${one.tool}"]:visible`).last().click();
    await page.waitForFunction(
      (count) =>
        [...document.querySelectorAll<HTMLElement>('.desk-term .xterm')].filter(
          (one_) => one_.offsetParent !== null,
        ).length > count,
      before,
      { timeout: 60_000 },
    );
    await page.waitForTimeout(3000);
    await page.keyboard.type(one.asked);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(3000);
  }
  await page.mouse.move(400, 4);
  await page.waitForTimeout(1500);
}

const terminals = (): Promise<void> => {
  writeFileSync(story, JSON.stringify(TERMINALS));
  for (const tool of Object.keys(TOOLS)) program(tool);
  return scene('terminals', open({ 'workspace.section': 'code' }), (page) =>
    openTerminals(page, TERMINALS),
  );
};

/** The cover's own shot: a smaller window with larger type, so it reads where it is shown small. */
const cover = (): Promise<void> => {
  writeFileSync(story, JSON.stringify(COVER_TERMINALS));
  for (const tool of Object.keys(TOOLS)) program(tool);
  return scene(
    'cover',
    open({ 'workspace.section': 'code', 'terminal.fontSize': 15 }, { width: 1000, height: 700 }),
    (page) => openTerminals(page, COVER_TERMINALS),
  );
};

const phone = (): Promise<void> =>
  scene('phone', open({ 'workspace.section': 'code' }), async (page) => {
    await openThread(page, 'A screen for one walk');
    // The project is an Expo app: its phone is a tab of the panel, and one press starts it.
    await page.locator('.dock-tab[data-kind="device"]').first().click();
    await page.locator('#dock-body').getByRole('button', { name: 'Start' }).click();
    await page.locator('.dv-phone').waitFor({ timeout: 90_000 });
    await page.waitForTimeout(6000);
    await still(page);
  });

// ------------------------------------------------------------- the moving one

const FILM = { width: 1080, height: 680 };
const FILM_SCALE = 4 / 3;
/** One picture of the film, in ms, and how much slower the app's motion runs while it is taken. */
const FRAME = 40;
const SLOWER = 10;

/**
 * Some seconds of the Terminals view: a third terminal opens, is carried beside the first, and
 * one goes to its full size and back. The app's motion is slowed down while each picture is
 * taken and the film plays it at its own pace, so nothing depends on how fast this computer is.
 */
const film = (): Promise<void> => {
  for (const tool of Object.keys(TOOLS)) program(tool);
  const all = COVER_TERMINALS.map((one) => ({ ...one, project: 'storefront' }));
  writeFileSync(story, JSON.stringify(all));
  const folder = join(RAW, 'film');
  mkdirSync(folder, { recursive: true });
  const taken: { readonly file: string; ms: number }[] = [];
  return scene('film', open({ 'workspace.section': 'code' }, FILM), async (page) => {
    const cdp = await page.context().newCDPSession(page);
    const [asks, claude, codex] = all as [(typeof all)[0], (typeof all)[0], (typeof all)[0]];
    await openTerminals(page, [claude, codex]);
    await page.evaluate(() => {
      const arrow = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      arrow.id = 'film-pointer';
      arrow.setAttribute('viewBox', '0 0 24 24');
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', 'M4 2l15 11.5-6.8.9 3.9 7.1-2.9 1.5-3.8-7.2L4 20.6z');
      path.setAttribute('fill', '#fff');
      path.setAttribute('stroke', '#000');
      path.setAttribute('stroke-width', '1.3');
      arrow.append(path);
      Object.assign(arrow.style, {
        position: 'fixed',
        width: '22px',
        height: '22px',
        zIndex: '2147483647',
        pointerEvents: 'none',
      });
      document.body.append(arrow);
    });
    let at = { x: 560, y: 430 };
    const point = async (x: number, y: number): Promise<void> => {
      at = { x, y };
      await page.mouse.move(x, y);
      await page.evaluate(
        ([left, top]) => {
          const arrow = document.getElementById('film-pointer');
          if (arrow === null) return;
          arrow.style.left = `${left - 4}px`;
          arrow.style.top = `${top - 2}px`;
        },
        [x, y] as const,
      );
    };
    const take = async (ms = FRAME): Promise<void> => {
      const { data } = await cdp.send('Page.captureScreenshot', {
        format: 'png',
        clip: { x: 0, y: 0, ...FILM, scale: FILM_SCALE },
      });
      const file = join(folder, `${String(taken.length).padStart(4, '0')}.png`);
      writeFileSync(file, Buffer.from(data, 'base64'));
      taken.push({ file, ms });
    };
    /** The app's own motion after a press, picture by picture. */
    const watch = async (frames: number): Promise<void> => {
      const began = performance.now();
      for (let index = 0; index < frames; index++) {
        const due = began + index * FRAME * SLOWER;
        await page.waitForTimeout(Math.max(0, due - performance.now()));
        await take();
      }
    };
    const glide = async (x: number, y: number, frames: number): Promise<void> => {
      const from = at;
      for (let index = 1; index <= frames; index++) {
        const t = index / frames;
        const eased = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
        await point(from.x + (x - from.x) * eased, from.y + (y - from.y) * eased);
        await take();
      }
    };
    const middle = async (selector: Locator): Promise<{ x: number; y: number }> => {
      const box = await selector.boundingBox();
      if (box === null) throw new Error('nothing to press');
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    const to = async (selector: Locator, frames: number): Promise<void> => {
      const { x, y } = await middle(selector);
      await glide(x, y, frames);
    };
    const pane = (title: string): Locator =>
      page.locator('.desk-pane:not([data-away])', {
        has: page.locator('.desk-head', { hasText: title }),
      });
    const press = async (): Promise<void> => {
      await page.mouse.down();
      await page.mouse.up();
    };

    await point(at.x, at.y);
    await cdp.send('Animation.enable');
    await page.waitForTimeout(1200);
    await take(900);
    // A third one, under the second.
    await point(at.x, at.y);
    await to(pane(codex.topic).locator('.desk-head'), 9);
    const split = pane(codex.topic).getByRole('button', { name: 'Split down' });
    await to(split, 5);
    await cdp.send('Animation.setPlaybackRate', { playbackRate: 1 / SLOWER });
    await press();
    await watch(11);
    const choice = page.locator(`.desk [data-tool="${asks.tool}"]:visible`).last();
    await to(choice, 9);
    await press();
    await cdp.send('Animation.setPlaybackRate', { playbackRate: 1 });
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll<HTMLElement>('.desk-term .xterm')].filter(
          (one) => one.offsetParent !== null,
        ).length > 2,
      undefined,
      { timeout: 60_000 },
    );
    await page.waitForTimeout(3000);
    await take(200);
    for (let index = 0; index < asks.asked.length; index += 3) {
      await page.keyboard.type(asks.asked.slice(index, index + 3));
      await page.waitForTimeout(120);
      await take(FRAME * 1.5);
    }
    await page.keyboard.press('Enter');
    await page.waitForTimeout(4000);
    await take(700);
    // Carried beside the first.
    const head = pane(asks.topic).locator('.desk-title');
    await to(head, 9);
    await page.mouse.down();
    await cdp.send('Animation.setPlaybackRate', { playbackRate: 1 / SLOWER });
    const first = await pane(claude.topic).boundingBox();
    if (first === null) throw new Error('the first terminal is not on screen');
    await glide(first.x + 60, first.y + first.height * 0.55, 20);
    await watch(6);
    await page.mouse.up();
    await watch(12);
    await take(400);
    // One at its full size, and back.
    await to(pane(claude.topic).locator('.desk-title'), 7);
    await to(pane(claude.topic).getByRole('button', { name: 'Full size' }), 7);
    await press();
    await watch(12);
    await take(700);
    await to(pane(claude.topic).getByRole('button', { name: 'Back to all' }), 4);
    await press();
    await watch(12);
    await cdp.send('Animation.setPlaybackRate', { playbackRate: 1 });
    await take(1100);
    writeFileSync(join(folder, 'taken.json'), JSON.stringify(taken));
    say(
      `film: ${taken.length} pictures, ${(taken.reduce((sum, one) => sum + one.ms, 0) / 1000).toFixed(1)} s`,
    );
  });
};

/** The film as one looping picture, in the window's frame; it goes back to its start in a blend. */
async function drawFilm(browser: Browser): Promise<void> {
  const folder = join(RAW, 'film');
  const taken = JSON.parse(readFileSync(join(folder, 'taken.json'), 'utf8')) as {
    file: string;
    ms: number;
  }[];
  const page = await browser.newPage({ viewport: FILM, deviceScaleFactor: FILM_SCALE });
  const plate = async (file: string, html: string): Promise<string> => {
    await page.setContent(`<style>${STYLE}</style>${html}`);
    const path = join(folder, file);
    await page.screenshot({ path, omitBackground: true });
    return path;
  };
  const whole = `position:absolute;inset:0;border-radius:12px;`;
  const frame = await plate(
    'frame.png',
    `<div style="${whole}overflow:hidden">${CAPTION}<div class="edge"></div></div>`,
  );
  const shape = await plate(
    'shape.png',
    `<div style="position:absolute;inset:0;background:#000"><div style="${whole}background:#fff"></div></div>`,
  );
  // The way back to the first picture.
  const [first, last] = [taken[0], taken.at(-1)];
  if (first === undefined || last === undefined) throw new Error('no pictures of the film');
  const back: { file: string; ms: number }[] = [];
  for (let step = 1; step <= 6; step++) {
    const png = (file: string): string => dataUrl(file, 'image/png');
    const file = await plate(
      `back-${step}.png`,
      `<img src="${png(last.file)}" style="${whole}width:100%;height:100%"><img src="${png(first.file)}" style="${whole}width:100%;height:100%;opacity:${step / 7}">`,
    );
    back.push({ file, ms: FRAME });
  }
  await page.close();
  const list = join(folder, 'film.txt');
  const all = [...taken, ...back];
  writeFileSync(
    list,
    `${all.map(({ file, ms }) => `file '${file.replaceAll('\\', '/')}'\nduration ${ms / 1000}`).join('\n')}\nfile '${back.at(-1)?.file.replaceAll('\\', '/')}'\n`,
  );
  const target = join(OUT, 'terminals-moving.webp');
  execFileSync(
    'ffmpeg',
    [
      ...['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list],
      ...['-i', shape, '-i', frame, '-filter_complex'],
      '[1]format=gray[s];[0]format=rgba[p];[p][s]alphamerge[c];[c][2]overlay=format=auto,format=yuva420p',
      ...['-fps_mode', 'vfr', '-c:v', 'libwebp_anim', '-quality', '82', '-compression_level', '6'],
      ...['-loop', '0', target],
    ],
    { stdio: 'inherit' },
  );
  say(`terminals-moving.webp: ${Math.round(statSync(target).size / 1024)} kB`);
}

// ------------------------------------------------- the frames and the covers

const INK = '#0c0c0d';
const ORANGE = '#e07a3f';
const PAPER = '#f5f3f0';

const dataUrl = (file: string, type: string): string =>
  `data:${type};base64,${readFileSync(file).toString('base64')}`;
const FONT = dataUrl(
  join(ROOT, 'node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2'),
  'font/woff2',
);
const STYLE = `@font-face{font-family:Geist;src:url(${FONT}) format('woff2');font-weight:100 900}
*{box-sizing:border-box;margin:0}body{font-family:Geist,sans-serif;-webkit-font-smoothing:antialiased;background:transparent;overflow:hidden}
.window{position:relative;overflow:hidden;background:#0e0e0e}.window img{position:absolute}
.window .shot{inset:0;width:100%;height:100%}.edge{position:absolute;inset:0;border-radius:inherit;box-shadow:inset 0 0 0 1px rgba(255,255,255,.13);pointer-events:none}
.caption{position:absolute;top:0;right:0;display:flex;height:40px}.caption svg{width:46px;height:40px;stroke:#d8d6d3;fill:none;stroke-width:1}
h1{font-weight:560;letter-spacing:-.045em;line-height:1.02;color:${PAPER}}h1 b{font-weight:inherit;color:${ORANGE}}`;

/** The window's own buttons, which the system draws and a picture of the page leaves out. */
const CAPTION = `<div class="caption">${[
  'M18 20.5h10',
  'M18.5 15.5h9v9h-9z',
  'M18 15l10 10M28 15l-10 10',
]
  .map((path) => `<svg viewBox="0 0 46 40"><path d="${path}"/></svg>`)
  .join('')}</div>`;

/** The app's window as a picture: the page, the native views in their place, and its buttons. */
function windowOf(name: string, radius = 12): string {
  const { size, views } = JSON.parse(readFileSync(join(RAW, `${name}.json`), 'utf8')) as {
    size: { width: number; height: number };
    views: { x: number; y: number; width: number; height: number; round: string; png: string }[];
  };
  const over = views
    .map(
      (view) =>
        `<img src="data:image/png;base64,${view.png}" style="left:${view.x}px;top:${view.y}px;width:${view.width}px;height:${view.height}px;border-radius:${view.round}">`,
    )
    .join('');
  return `<div class="window" style="width:${size.width}px;height:${size.height}px;border-radius:${radius}px"><img class="shot" src="${dataUrl(join(RAW, `${name}.png`), 'image/png')}">${over}${CAPTION}<div class="edge"></div></div>`;
}

/** The mark on its box of 24, the piece in one ink and the disc in another. */
function markOf(size: number, piece: string, disc: string): string {
  const { outer, end, inner } = markCorners(MARK);
  const { cx, cy, r } = markDisc(MARK);
  const { x, y, arm } = MARK;
  const side = markSide(MARK);
  const far = x + side;
  const path = [
    `M${x} ${y + outer}A${outer} ${outer} 0 0 1 ${x + outer} ${y}H${far - outer}`,
    `A${outer} ${outer} 0 0 1 ${far} ${y + outer}V${y + arm - end}A${end} ${end} 0 0 1 ${far - end} ${y + arm}`,
    `H${x + arm + inner}A${inner} ${inner} 0 0 0 ${x + arm} ${y + arm + inner}V${y + side - end}`,
    `A${end} ${end} 0 0 1 ${x + arm - end} ${y + side}H${x + outer}A${outer} ${outer} 0 0 1 ${x} ${y + side - outer}Z`,
  ].join('');
  return `<svg width="${size}" height="${size}" viewBox="2 2 20.1 20.1"><path d="${path}" fill="${piece}"/><circle cx="${cx}" cy="${cy}" r="${r}" fill="${disc}"/></svg>`;
}

interface Picture {
  readonly file: string;
  readonly width: number;
  readonly height: number;
  /** Pixels for each of its own. */
  readonly scale: number;
  readonly html: string;
  /** For a webp, 0 to 1. */
  readonly quality?: number;
}

async function draw(browser: Browser, picture: Picture): Promise<void> {
  const page = await browser.newPage({
    viewport: { width: picture.width, height: picture.height },
    deviceScaleFactor: picture.scale,
  });
  await page.setContent(`<style>${STYLE}</style>${picture.html}`);
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images].map((one) => one.decode()));
  });
  const png = await page.screenshot({ omitBackground: true });
  let bytes = png;
  if (picture.file.endsWith('.webp')) {
    const encoded = await page.evaluate(
      async ({ from, quality }) => {
        const image = new Image();
        image.src = `data:image/png;base64,${from}`;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        canvas.getContext('2d')?.drawImage(image, 0, 0);
        return canvas.toDataURL('image/webp', quality).split(',')[1] ?? '';
      },
      { from: png.toString('base64'), quality: picture.quality ?? 0.9 },
    );
    bytes = Buffer.from(encoded, 'base64');
  }
  writeFileSync(join(OUT, picture.file), bytes);
  await page.close();
  say(
    `${picture.file}: ${picture.width * picture.scale}×${picture.height * picture.scale}, ${Math.round(bytes.length / 1024)} kB`,
  );
}

const framed = (name: string): Picture => ({
  file: `${name}.webp`,
  width: WIDTH,
  height: HEIGHT,
  scale: 2,
  quality: 0.88,
  html: windowOf(name),
});

/** A fine grain, so the light falls without bands. */
const GRAIN = `<svg style="position:absolute;inset:0;width:100%;height:100%;mix-blend-mode:overlay;opacity:.32"><filter id="grain"><feTurbulence type="fractalNoise" baseFrequency=".85" numOctaves="2" stitchTiles="stitch"/><feColorMatrix type="saturate" values="0"/></filter><rect width="100%" height="100%" filter="url(#grain)"/></svg>`;

/** One warm light on black, standing behind the window's nearest corner. */
const light = (x: number, y: number, size: number): string =>
  `<div style="position:absolute;left:${x - size / 2}px;top:${y - size / 2}px;width:${size}px;height:${size}px;background:radial-gradient(closest-side,rgba(255,166,104,.95) 0%,rgba(224,122,63,.72) 22%,rgba(170,74,32,.38) 48%,rgba(90,38,18,.14) 72%,transparent 100%)"></div>${GRAIN}`;

/** The window as an object under that light: its edge catches it. */
const lit = (window: string, x: number, y: number, scale: number): string =>
  `<div style="position:absolute;left:${x}px;top:${y}px;transform:scale(${scale});transform-origin:0 0;border-radius:14px;padding:1px;background:linear-gradient(135deg,rgba(255,206,170,.85) 0%,rgba(255,170,120,.28) 22%,rgba(255,255,255,.10) 50%);box-shadow:0 40px 120px rgba(0,0,0,.72),0 8px 28px rgba(0,0,0,.5)">${window}</div>`;

/** The screen of an iPhone, in its own points. */
const IPHONE = { width: 402, height: 874 };

/**
 * The page a paired phone opens, on three of its screens: the development page of it, with a
 * computer held in the page (`scripts/pocket-page.ts`), so nothing listens for a phone here.
 */
async function pocketShots(browser: Browser): Promise<void> {
  const { createServer } = await import('vite');
  const { pocketConfig } = await import('./build/pocket.ts');
  const server = await createServer({
    ...pocketConfig({ root: ROOT, out: join(ROOT, 'out'), dev: true }),
    logLevel: 'error',
    server: { host: '127.0.0.1', port: 4197, strictPort: true, hmr: false },
  });
  await server.listen();
  try {
    const screens: Readonly<Record<string, (page: Page) => Promise<void>>> = {
      now: async () => undefined,
      thread: (page) => page.getByText('Cart totals are off by a cent').first().click(),
      terminal: (page) => page.getByRole('button', { name: 'Open the terminal' }).click(),
    };
    for (const [name, go] of Object.entries(screens)) {
      const page = await browser.newPage({
        viewport: IPHONE,
        deviceScaleFactor: 3,
        isMobile: true,
        hasTouch: true,
        colorScheme: 'dark',
      });
      const cdp = await page.context().newCDPSession(page);
      await cdp.send(
        'Emulation.setSafeAreaInsetsOverride' as never,
        {
          insets: { top: 59, bottom: 34, left: 0, right: 0 },
        } as never,
      );
      await page.goto('http://127.0.0.1:4197/stand.html?accent=coral');
      await page.getByText('Studio PC').first().waitFor({ timeout: 60_000 });
      await page.waitForTimeout(2500);
      await go(page);
      await page.waitForTimeout(2500);
      await page.screenshot({ path: join(RAW, `pocket-${name}.png`) });
      await page.close();
    }
  } finally {
    await server.close();
  }
}

/** An iPhone around one of those screens, with what the system draws over it. */
function phoneAround(name: string): string {
  const { width, height } = IPHONE;
  const bars = [4, 6, 8.5, 11]
    .map((tall, at) => `<rect x="${at * 5}" y="${11 - tall}" width="3" height="${tall}" rx="1"/>`)
    .join('');
  return `<div style="position:relative;width:${width + 24}px;height:${height + 24}px;border-radius:68px;background:#060606;box-shadow:inset 0 0 0 1.5px #3b3a39,inset 0 0 0 4px #161616,0 40px 90px rgba(0,0,0,.6)">
<div style="position:absolute;left:12px;top:12px;width:${width}px;height:${height}px;border-radius:56px;overflow:hidden;background:#0c0c0d"><img src="${dataUrl(join(RAW, `pocket-${name}.png`), 'image/png')}" style="width:100%;height:100%;display:block">
<div style="position:absolute;left:50%;top:13px;width:124px;height:36px;margin-left:-62px;border-radius:18px;background:#000"></div>
<span style="position:absolute;left:52px;top:20px;font-size:17px;font-weight:600;color:#fff">9:41</span>
<svg style="position:absolute;right:34px;top:25px" width="62" height="14" viewBox="0 0 62 14" fill="#fff">${bars}<rect x="28.5" y=".5" width="25" height="11.5" rx="3.6" fill="none" stroke="#fff" stroke-opacity=".5"/><rect x="30.5" y="2.5" width="18" height="7.5" rx="2"/><rect x="55" y="4" width="1.6" height="4.5" rx=".8" fill-opacity=".5"/></svg>
<div style="position:absolute;left:50%;bottom:8px;width:138px;height:5px;margin-left:-69px;border-radius:3px;background:rgba(255,255,255,.86)"></div></div></div>`;
}

/** Complot on the phone: what waits, a terminal and a thread. */
const pocket = (): Picture => ({
  file: 'pocket.webp',
  width: 1440,
  height: 900,
  scale: 2,
  quality: 0.88,
  html: `<div style="position:relative;width:1440px;height:900px;border-radius:12px;overflow:hidden;background:${INK}">${light(720, 210, 1180)}
${['thread', 'now', 'terminal']
  .map(
    (name, at) =>
      `<div style="position:absolute;left:${[118, 537, 956][at]}px;top:${at === 1 ? 44 : 84}px;transform:scale(.86);transform-origin:0 0">${phoneAround(name)}</div>`,
  )
  .join('')}</div>`,
});

/** The picture of the README's top: the mark and the line over the app. */
const hero = (): Picture => ({
  file: 'hero.webp',
  width: 1280,
  height: 640,
  scale: 2,
  quality: 0.9,
  html: `<div style="position:relative;width:1280px;height:640px;border-radius:16px;overflow:hidden;background:${INK}">${light(1010, 250, 900)}
<div style="position:absolute;left:64px;top:60px;display:flex;align-items:center;gap:16px">${markOf(44, PAPER, ORANGE)}<span style="font-size:32px;font-weight:560;letter-spacing:-.035em;color:${PAPER}">Complot</span></div>
<h1 style="position:absolute;left:64px;top:132px;font-size:72px;white-space:nowrap">Every agent, in on the <b>plot.</b></h1>
${lit(windowOf('terminals', 13), 64, 252, 0.8)}</div>`,
});

/**
 * What a link to the repository shows, read small on a phone: the mark and its
 * name, the line, one quiet line and the app. Nothing that matters stands in
 * the lowest fifth, where some places write the page's title over it.
 */
const social = (): Picture => ({
  file: 'social.png',
  width: 1280,
  height: 640,
  scale: 1,
  html: `<div style="position:relative;width:1280px;height:640px;overflow:hidden;background:${INK}">${light(812, 128, 940)}
<div style="position:absolute;inset:0;background:linear-gradient(90deg,${INK} 36%,rgba(12,12,13,.6) 48%,transparent 62%)"></div>
<div style="position:absolute;left:72px;top:72px;display:flex;align-items:center;gap:18px">${markOf(54, PAPER, ORANGE)}<span style="font-size:42px;font-weight:560;letter-spacing:-.04em;color:${PAPER}">Complot</span></div>
<h1 style="position:absolute;left:69px;top:196px;font-size:94px">Every agent,<br>in on the <b>plot.</b></h1>
<p style="position:absolute;left:72px;top:418px;font-size:32px;font-weight:440;letter-spacing:-.018em;color:#aeaaa6">Your AI coding agents, in one app</p>
${lit(windowOf('cover', 13), 700, 104, 1)}</div>`,
});

// ----------------------------------------------------------------- the run

if (!values['no-build'] && !values.draw) buildApp();
let browser: Browser | undefined;
try {
  const scenes = ['seed', 'chat', 'terminals', 'agents', 'phone', 'cover', 'film'];
  if (!values.draw && scenes.some((name) => ONLY.has(name))) {
    if (values.work === undefined) {
      say('writing the story');
      await seed();
      cpSync(dataDir, seeded, { recursive: true });
    }
    if (ONLY.has('chat')) await chat();
    if (ONLY.has('terminals')) await terminals();
    if (ONLY.has('agents')) await agents();
    if (ONLY.has('cover')) await cover();
    if (ONLY.has('phone')) await phone();
    if (ONLY.has('film')) await film();
  }
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  for (const name of ['chat', 'terminals', 'agents', 'phone']) {
    if (ONLY.has(name)) await draw(browser, framed(name));
  }
  if (ONLY.has('pocket')) {
    if (!values.draw) await pocketShots(browser);
    await draw(browser, pocket());
  }
  if (ONLY.has('film')) await drawFilm(browser);
  if (ONLY.has('cover')) {
    await draw(browser, hero());
    await draw(browser, social());
  }
} finally {
  await browser?.close();
  if (values.keep) say(`kept ${work}`);
  else {
    removeDir(work);
    rmSync(work, { recursive: true, force: true });
  }
}
