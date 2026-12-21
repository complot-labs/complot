/**
 * Times what the Code sidebar's actions cost in the real built app: from the
 * press to the first change on screen, and to the end of what the press started
 * (a row gone, a question shown, the folders gone from disk).
 *
 *   node scripts/sidebar-measure.ts [--no-build] [--label after] [--app <folder>]
 *                                   [--only actions,full] [--modules 4000]
 *                                   [--out file.json] [--shots <folder>]
 *
 * `actions`: two scratch repositories of a thousand files under `.tmp/sidebar/`,
 * each added as a project. The first gets six threads, each in a worktree of its
 * own, two of them with a `node_modules` folder of many small files and files
 * never committed, the last one waiting on a question with its session open: it
 * is removed as a project. The second gets seven threads for what is done to a
 * thread (open, rename, pin, archive, delete, several at once) and to a project
 * (rename, pin, reorder, fold).
 * `full`: twenty projects and three hundred threads written by a host started
 * here on the same data folder, then the app on it: scroll, open, fold, search.
 *
 * The window is the owner's: 1920×1032, dark, Translucent, a warm accent. Times
 * are taken inside the page: the press is stamped as it arrives, each thing
 * watched is stamped when the page's tree first shows it (and again at the frame
 * that follows); folders are watched from here every 10 ms on the same clock.
 * `--app` points at another build (a folder with its package.json and out/).
 * Run it inside the heavy-work slots of the shared machine: it takes none itself.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Locator, Page } from '@playwright/test';
import { buildApp, hostPid, launchApp, ROOT, removeDir, untilGone } from './lib/app.ts';
import { machineLoad, machineSample } from './lib/measure.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    'no-build': { type: 'boolean', default: false },
    label: { type: 'string', default: 'reading' },
    app: { type: 'string' },
    only: { type: 'string', default: 'actions,full' },
    /** Small files in each of the two `node_modules` folders. */
    modules: { type: 'string', default: '4000' },
    out: { type: 'string' },
    shots: { type: 'string' },
    /** Says where the time of the slow actions goes (a second pass; the timed one is not slowed). */
    profile: { type: 'boolean', default: false },
  },
});
const ONLY = new Set(values.only.split(',').map((part) => part.trim()));
const MODULES = Math.max(0, Number(values.modules));
const say = (text: string): void => void process.stdout.write(`${text}\n`);

const WORK = join(ROOT, '.tmp', 'sidebar');
const REPOS = join(WORK, 'repos');
mkdirSync(REPOS, { recursive: true });
const config = join(WORK, 'gitconfig');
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
const gitEnv = { GIT_CONFIG_GLOBAL: config, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };
const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, {
    cwd,
    env: { ...process.env, ...gitEnv },
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024,
  });

// ------------------------------------------------------- the repositories

const FILES = 1000;
const FOLDERS = 40;

function fileText(index: number): string {
  const lines: string[] = [];
  for (let line = 0; line < 24; line++) {
    lines.push(
      `export const value_${index}_${line} = ${(index * 7919 + line * 104729) % 1000003};`,
    );
  }
  return `${lines.join('\n')}\n`;
}

/** One stream for `git fast-import`: a thousand files and a few commits on top. */
function history(name: string): Buffer {
  const parts: Buffer[] = [];
  const push = (text: string): void => void parts.push(Buffer.from(text, 'utf8'));
  const data = (text: string): void => {
    const bytes = Buffer.from(text, 'utf8');
    push(`data ${bytes.length}\n`);
    parts.push(bytes);
    push('\n');
  };
  let when = 1_700_000_000;
  const commit = (mark: number, from: number | null, message: string): void => {
    when += 600;
    push(`commit refs/heads/main\nmark :${mark}\n`);
    push(`author Test Person <person@example.invalid> ${when} +0000\n`);
    push(`committer Test Person <person@example.invalid> ${when} +0000\n`);
    data(message);
    if (from !== null) push(`from :${from}\n`);
  };
  const inline = (path: string, text: string): void => {
    push(`M 100644 inline ${path}\n`);
    data(text);
  };
  commit(1, null, 'Initial commit');
  inline('README.md', `# ${name}\n`);
  inline('.gitignore', 'node_modules/\n');
  inline(
    'package.json',
    `{ "name": "${name}", "private": true, "scripts": { "test": "node -v" } }\n`,
  );
  for (let index = 0; index < FILES; index++) {
    inline(`src/part${index % FOLDERS}/module_${index}.ts`, fileText(index));
  }
  for (let step = 1; step <= 12; step++) {
    commit(step + 1, step, `Change ${step}`);
    const index = (step * 37) % FILES;
    inline(`src/part${index % FOLDERS}/module_${index}.ts`, `${fileText(index)}// ${step}\n`);
  }
  return Buffer.concat(parts);
}

function makeRepo(name: string): string {
  const root = join(REPOS, name);
  const marker = join(REPOS, `${name}.made`);
  if (existsSync(marker) && existsSync(join(root, '.git'))) {
    tidy(root);
    return root;
  }
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  mkdirSync(root, { recursive: true });
  git(root, 'init', '--quiet', '--initial-branch=main');
  const imported = spawnSync('git', ['fast-import', '--quiet'], {
    cwd: root,
    env: { ...process.env, ...gitEnv },
    input: history(name),
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (imported.status !== 0) throw new Error(`fast-import failed: ${imported.stderr}`);
  git(root, 'reset', '--quiet', '--hard', 'main');
  writeFileSync(marker, new Date().toISOString());
  return root;
}

/** Puts a repository back as it was made: no worktree and no branch of an earlier run. */
function tidy(root: string): void {
  const others = git(root, 'worktree', 'list', '--porcelain')
    .split(/\r?\n/)
    .filter((line) => line.startsWith('worktree '))
    .map((line) => line.slice('worktree '.length).trim())
    .slice(1);
  for (const path of others) {
    try {
      git(root, 'worktree', 'remove', '--force', '--force', path);
    } catch {
      rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
    }
  }
  git(root, 'worktree', 'prune');
  const branches = git(root, 'for-each-ref', '--format=%(refname:short)', 'refs/heads')
    .split(/\r?\n/)
    .filter((name) => name !== '' && name !== 'main');
  if (branches.length > 0) git(root, 'branch', '--quiet', '-D', ...branches);
  git(root, 'checkout', '--quiet', '--', '.');
}

/** A `node_modules` folder as an install leaves it: many small files in many folders. */
function fillModules(worktree: string, files: number): void {
  const root = join(worktree, 'node_modules');
  for (let index = 0; index < files; index++) {
    const folder = join(root, `pkg-${Math.floor(index / 10)}`, index % 10 < 3 ? '' : 'lib');
    if (index % 10 === 0 || index % 10 === 3) mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, `file-${index % 10}.js`), `module.exports = ${index};\n`);
  }
}

// ----------------------------------------------------------- in the page

interface Watch {
  readonly name: string;
  readonly selector: string;
  /** The element's text or label must contain this. */
  readonly text?: string;
  /** Met when nothing matches any more. */
  readonly gone?: boolean;
}

interface Start {
  /** `pointerup`: the release of a press on the element marked for it. */
  readonly kind: 'pointerup' | 'contextmenu' | 'keydown' | 'drop';
  readonly key?: string;
}

interface Mark {
  /** Milliseconds from the press until the page's tree showed it. */
  readonly dom: number;
  /** Until the frame that followed. */
  readonly frame: number | null;
  /** How tall the open dialog was laid out then, in pixels; null with none open. */
  readonly dialog: number | null;
}

interface Marks {
  readonly at0: number;
  readonly marks: Record<string, Mark>;
  /** Frames between the press and the last thing watched in which `blank` matched nothing. */
  readonly blank: number;
  readonly frames: number;
}

async function arm(
  page: Page,
  start: Start,
  watches: readonly Watch[],
  blank?: string,
): Promise<void> {
  await page.evaluate(
    ({ start, watches, blank }) => {
      interface State {
        t0: number | null;
        at0: number | null;
        marks: Record<string, { dom: number; frame: number | null; dialog: number | null }>;
        blank: number;
        frames: number;
        stop: () => void;
      }
      const holder = window as unknown as { __side?: State };
      holder.__side?.stop();
      const round = (value: number): number => Math.round(value * 10) / 10;
      const pending = new Set(watches.map((watch) => watch.name));
      const met = (watch: (typeof watches)[number]): boolean => {
        const found = [...document.querySelectorAll(watch.selector)].filter((element) => {
          if (watch.text === undefined) return true;
          const said = `${element.getAttribute('aria-label') ?? ''} ${element.textContent ?? ''}`;
          return said.includes(watch.text);
        });
        if (watch.gone === true) return found.length === 0;
        return found.some((element) => element.getClientRects().length > 0);
      };
      const state: State = {
        t0: null,
        at0: null,
        marks: {},
        blank: 0,
        frames: 0,
        stop: () => undefined,
      };
      const check = (): void => {
        if (state.t0 === null) return;
        const t0 = state.t0;
        const now = performance.now() - t0;
        for (const watch of watches) {
          if (!pending.has(watch.name) || !met(watch)) continue;
          pending.delete(watch.name);
          const dialog = document.querySelector<HTMLElement>('.ui-dialog');
          const mark: { dom: number; frame: number | null; dialog: number | null } = {
            dom: round(now),
            frame: null,
            dialog: dialog === null ? null : dialog.offsetHeight,
          };
          state.marks[watch.name] = mark;
          requestAnimationFrame(() => {
            mark.frame = round(performance.now() - t0);
          });
        }
      };
      const observer = new MutationObserver(check);
      observer.observe(document.documentElement, {
        subtree: true,
        childList: true,
        attributes: true,
        characterData: true,
      });
      let frame = 0;
      const tick = (): void => {
        if (state.t0 !== null && pending.size > 0) {
          state.frames += 1;
          if (blank !== undefined && document.querySelector(blank) === null) state.blank += 1;
          check();
        }
        frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
      const begin = (event: Event): void => {
        if (state.t0 !== null) return;
        if (start.kind === 'pointerup') {
          const target = event.target instanceof Element ? event.target : null;
          if (target === null || target.closest('[data-side-start]') === null) return;
        }
        if (start.kind === 'keydown' && (event as KeyboardEvent).key !== start.key) return;
        state.t0 = performance.now();
        state.at0 = Date.now();
      };
      document.addEventListener(start.kind, begin, true);
      state.stop = () => {
        observer.disconnect();
        cancelAnimationFrame(frame);
        document.removeEventListener(start.kind, begin, true);
        for (const element of document.querySelectorAll('[data-side-start]')) {
          element.removeAttribute('data-side-start');
        }
      };
      holder.__side = state;
    },
    { start, watches: [...watches], blank },
  );
}

async function read(page: Page): Promise<Marks> {
  return page.evaluate(() => {
    const state = (
      window as unknown as {
        __side: {
          at0: number | null;
          marks: Record<string, { dom: number; frame: number | null; dialog: number | null }>;
          blank: number;
          frames: number;
        };
      }
    ).__side;
    return {
      at0: state.at0 ?? 0,
      marks: JSON.parse(JSON.stringify(state.marks)) as Record<
        string,
        { dom: number; frame: number | null; dialog: number | null }
      >,
      blank: state.blank,
      frames: state.frames,
    };
  });
}

async function until(page: Page, names: readonly string[], timeoutMs: number): Promise<Marks> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const now = await read(page);
    if (names.every((name) => now.marks[name]?.frame != null)) return now;
    if (Date.now() > end) {
      const missing = names.filter((name) => now.marks[name] === undefined);
      // What the screen held when the wait ran out, for whoever reads the failure.
      const picture = join(WORK, `failure-${values.label}.png`);
      await page.screenshot({ path: picture }).catch(() => undefined);
      const main = await page
        .evaluate(() => (document.querySelector('.code-main')?.textContent ?? '').slice(0, 240))
        .catch(() => '');
      throw new Error(`never seen: ${missing.join(', ')} (picture: ${picture}; main: ${main})`);
    }
    await page.waitForTimeout(15);
  }
}

/** A press on `target`, timed from its release until everything watched was seen. */
async function press(
  page: Page,
  target: Locator,
  watches: readonly Watch[],
  options: { readonly timeoutMs?: number; readonly blank?: string; readonly ctrl?: boolean } = {},
): Promise<Marks> {
  await arm(page, { kind: 'pointerup' }, watches, options.blank);
  await target.evaluate((element) => element.setAttribute('data-side-start', ''));
  await target.click(options.ctrl === true ? { modifiers: ['Control'] } : {});
  return until(
    page,
    watches.map((watch) => watch.name),
    options.timeoutMs ?? 30_000,
  );
}

/** The secondary button on `target`, timed until its menu is there. */
async function menuOf(page: Page, target: Locator): Promise<number> {
  await arm(page, { kind: 'contextmenu' }, [{ name: 'menu', selector: '[role="menu"]' }]);
  await target.click({ button: 'right' });
  const seen = await until(page, ['menu'], 10_000);
  return seen.marks.menu?.dom ?? -1;
}

const item = (page: Page, name: string): Locator =>
  page.getByRole('menuitem', { name, exact: true });
const confirmButton = (page: Page): Locator =>
  page.locator('.ui-dialog .ui-dialog-actions .ui-btn[data-fill]');
/** The question is whole: its confirm button takes a press. */
const QUESTION_READY = '.ui-dialog .ui-dialog-actions .ui-btn[data-fill]:not([data-busy])';

/** Resolves with the moment (on this machine's clock) the last of the folders was gone. */
function whenGone(folders: readonly string[], timeoutMs = 180_000): Promise<number | null> {
  return new Promise((done) => {
    const end = Date.now() + timeoutMs;
    const timer = setInterval(() => {
      if (folders.every((folder) => !existsSync(folder))) {
        clearInterval(timer);
        done(Date.now());
      } else if (Date.now() > end) {
        clearInterval(timer);
        done(null);
      }
    }, 10);
  });
}

// ---------------------------------------------------------- the database

interface WorkspaceRow {
  readonly threadId: string;
  readonly projectId: string | null;
  readonly folder: string | null;
  readonly kind: string;
}

function workspaces(dataDir: string): WorkspaceRow[] {
  const db = new DatabaseSync(join(dataDir, 'complot.db'), { readOnly: true });
  try {
    return db
      .prepare(
        'SELECT thread_id AS threadId, project_id AS projectId, folder, kind FROM code_threads',
      )
      .all() as unknown as WorkspaceRow[];
  } finally {
    db.close();
  }
}

// ----------------------------------------------------------------- the app

const OWNER = {
  'appearance.theme': 'dark',
  'appearance.material': 'translucent',
  'appearance.accent': 'custom',
  'appearance.accentColor': '#e07a3f',
  'appearance.backdropColor': 'accent',
  'sessions.writerProvider': 'demo',
} as const;

async function start(dataDir: string): Promise<{ app: ElectronApplication; page: Page }> {
  const { app, page } = await launchApp({
    ...(values.app === undefined ? {} : { appDir: resolve(values.app) }),
    dataDir,
    settings: OWNER,
    env: gitEnv,
  });
  page.on('pageerror', (error) => say(`  PAGE ERROR: ${error.message}`));
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win?.unmaximize();
    win?.setBounds({ x: 0, y: 0, width: 1920, height: 1032 });
    win?.focus();
  });
  await page.locator('.code-main [role="textbox"]').waitFor({ timeout: 30_000 });
  // The app settles after it starts (fonts, the tools' first look) before anything is timed.
  await page.waitForTimeout(3000);
  return { app, page };
}

async function quit(app: ElectronApplication): Promise<void> {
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
  const late = new Promise<boolean>((done) => setTimeout(() => done(false), 20_000));
  if (!(await Promise.race([closed, late]))) app.process().kill();
  await untilGone(host, 15_000);
}

const threadIds = (page: Page): Promise<string[]> =>
  page.evaluate(() => [
    ...new Set(
      [...document.querySelectorAll<HTMLElement>('.code-side [data-thread]')].map(
        (row) => row.dataset.thread ?? '',
      ),
    ),
  ]);

interface Added {
  readonly id: string;
  /** From the folder chosen until its row was in the list. */
  readonly chooseToRow: number;
  /** From the press on Add project. */
  readonly pressToRow: number;
}

async function addProject(
  app: ElectronApplication,
  page: Page,
  folder: string,
  name: string,
): Promise<Added> {
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = (async () => {
      (globalThis as unknown as { __picked: number }).__picked = Date.now();
      return { canceled: false, filePaths: [path] };
    }) as typeof dialog.showOpenDialog;
  }, folder);
  const button = page.locator('.code-side').getByRole('button', { name: 'Add project' }).first();
  const seen = await press(page, button, [{ name: 'row', selector: '[data-project]', text: name }]);
  const picked = await app.evaluate(() => (globalThis as unknown as { __picked: number }).__picked);
  const row = seen.marks.row?.dom ?? 0;
  const id = await page
    .locator('.code-side [data-project]')
    .filter({ hasText: name })
    .first()
    .getAttribute('data-project');
  if (id === null) throw new Error(`no row for ${name}`);
  // What is read from the folder after the row: the new thread is set to start in a worktree.
  await page.getByRole('button', { name: 'Workspace: New worktree' }).waitFor({ timeout: 60_000 });
  return { id, chooseToRow: Math.round((seen.at0 + row - picked) * 10) / 10, pressToRow: row };
}

/** A new thread of a project in a worktree of its own; resolves with its id once its turn rests. */
async function newThread(
  page: Page,
  project: { readonly id: string; readonly name: string },
  message: string,
  rest: 'ended' | 'asked',
): Promise<string> {
  const before = new Set(await threadIds(page));
  await page.locator(`[data-project="${project.id}"] .code-project-head`).hover();
  await page.getByRole('button', { name: `New thread in ${project.name}`, exact: true }).click();
  await page.getByRole('button', { name: 'Workspace: New worktree' }).waitFor({ timeout: 60_000 });
  const editor = page.locator('.code-main [role="textbox"]');
  await editor.focus();
  await page.keyboard.type(message);
  await page.keyboard.press('Enter');
  const selector =
    rest === 'ended'
      ? '.code-main .th-item[data-kind="footer"]'
      : '.code-main .th-item[data-kind="request"]';
  await page.locator(selector).first().waitFor({ timeout: 120_000 });
  const made = (await threadIds(page)).filter((id) => !before.has(id));
  const id = made[0];
  if (id === undefined) throw new Error(`no row for the thread "${message}"`);
  return id;
}

const row = (page: Page, threadId: string): Locator =>
  page.locator(`.code-project [data-thread="${threadId}"] .ui-row-hit`).first();
const head = (page: Page, projectId: string): Locator =>
  page.locator(`[data-project="${projectId}"] .code-project-head .ui-row-hit`).first();

type Reading = Record<string, number | string | null>;
const results: Record<string, Reading> = {};
const note = (name: string, reading: Reading): void => {
  results[name] = reading;
  say(`  ${name}: ${JSON.stringify(reading)}`);
};
const dom = (marks: Marks, name: string): number | null => marks.marks[name]?.dom ?? null;
const frame = (marks: Marks, name: string): number | null => marks.marks[name]?.frame ?? null;
const tall = (marks: Marks, name: string): number | null => marks.marks[name]?.dialog ?? null;
const since = (marks: Marks, at: number | null): number | null =>
  at === null ? null : Math.round(at - marks.at0);
const median = (list: readonly number[]): number | null => {
  const sorted = [...list].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? null;
};

async function shot(page: Page, name: string): Promise<void> {
  if (values.shots === undefined) return;
  mkdirSync(resolve(values.shots), { recursive: true });
  await page.screenshot({ path: join(resolve(values.shots), `${values.label}-${name}.png`) });
}

/**
 * Where the page's time went during an action: script, style, layout, and the functions that
 * took most of the script's. Slows what it watches, so never around a timed press.
 */
async function profiled(page: Page, name: string, action: () => Promise<void>): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  const read = async (): Promise<Map<string, number>> => {
    const { metrics } = await cdp.send('Performance.getMetrics');
    return new Map(metrics.map((metric) => [metric.name, metric.value]));
  };
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
  const before = await read();
  await cdp.send('Profiler.start');
  await action();
  const { profile } = await cdp.send('Profiler.stop');
  const after = await read();
  await cdp.detach();
  const ms = (metric: string): number =>
    Math.round(((after.get(metric) ?? 0) - (before.get(metric) ?? 0)) * 10_000) / 10;
  const self = new Map<number, number>();
  const samples = profile.samples ?? [];
  const deltas = profile.timeDeltas ?? [];
  samples.forEach((id, index) => {
    self.set(id, (self.get(id) ?? 0) + (deltas[index] ?? 0) / 1000);
  });
  const byFunction = new Map<string, number>();
  for (const node of profile.nodes) {
    const spent = self.get(node.id) ?? 0;
    if (spent === 0) continue;
    const { functionName, url, lineNumber } = node.callFrame;
    const where =
      url === ''
        ? ''
        : ` ${url.split('/').pop() ?? ''}:${lineNumber + 1}:${node.callFrame.columnNumber + 1}`;
    const key = `${functionName === '' ? '(anonymous)' : functionName}${where}`;
    byFunction.set(key, (byFunction.get(key) ?? 0) + spent);
  }
  const top = [...byFunction.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 14)
    .map(([key, spent]) => `${key} ${Math.round(spent * 10) / 10}`);
  note(`where the time goes: ${name}`, {
    'script, ms': ms('ScriptDuration'),
    'style, ms': ms('RecalcStyleDuration'),
    'layout, ms': ms('LayoutDuration'),
    'all tasks, ms': ms('TaskDuration'),
    'most of the script, ms': top.join(' | '),
  });
}

// ------------------------------------------------------------ the actions

const WORDS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'] as const;

async function actions(): Promise<void> {
  const first = { name: 'side-app', root: makeRepo('side-app') };
  const second = { name: 'side-lib', root: makeRepo('side-lib') };
  const dataDir = join(WORK, `data-${values.label}-actions`);
  rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  mkdirSync(dataDir, { recursive: true });
  say(`actions (${values.label}): machine at rest ${await machineLoad(2000)} %`);
  const { app, page } = await start(dataDir);
  try {
    // ---- add a project
    const a = await addProject(app, page, first.root, first.name);
    note('add project', { 'choose → row': a.chooseToRow, 'press → row': a.pressToRow });
    const b = await addProject(app, page, second.root, second.name);
    note('add a second project', { 'choose → row': b.chooseToRow, 'press → row': b.pressToRow });
    const projectA = { id: a.id, name: first.name };
    const projectB = { id: b.id, name: second.name };

    // ---- threads: six in the first project, eight in the second
    const inA: string[] = [];
    for (let index = 0; index < 6; index++) {
      const last = index === 5;
      inA.push(
        await newThread(
          page,
          projectA,
          last
            ? `Alpha ${WORDS[index]}: a question about the cache`
            : `Alpha ${WORDS[index]}: describe the cache`,
          last ? 'asked' : 'ended',
        ),
      );
    }
    const inB: string[] = [];
    for (let index = 0; index < 8; index++) {
      inB.push(
        await newThread(page, projectB, `Bravo ${WORDS[index]}: describe the queue`, 'ended'),
      );
    }
    const folderOf = (threadId: string): string => {
      const found = workspaces(dataDir).find((entry) => entry.threadId === threadId);
      if (found === undefined || found.folder === null) throw new Error(`no folder: ${threadId}`);
      return found.folder;
    };
    // Two worktrees as an install and some work leave them.
    for (const threadId of inA.slice(0, 2)) {
      const folder = folderOf(threadId);
      fillModules(folder, MODULES);
      writeFileSync(join(folder, 'notes.md'), 'Not committed yet.\n');
      writeFileSync(join(folder, 'README.md'), '# changed, not committed\n');
    }
    writeFileSync(join(folderOf(inA[2] ?? ''), 'draft.txt'), 'Not committed yet.\n');
    say(`  threads ready: ${inA.length} + ${inB.length}`);
    await page.waitForTimeout(1500);

    const b1 = inB[0] ?? '';
    const b2 = inB[1] ?? '';
    const b3 = inB[2] ?? '';
    const b4 = inB[3] ?? '';
    const b5 = inB[4] ?? '';
    const b6 = inB[5] ?? '';
    const b7 = inB[6] ?? '';
    const user = (word: string): Watch => ({
      name: 'thread',
      selector: '.code-main .th-item[data-kind="user"]',
      text: `Bravo ${word}:`,
    });

    // ---- open a thread, switch between two
    const opens: number[] = [];
    let blank = 0;
    for (let turn = 0; turn < 8; turn++) {
      const target = turn % 2 === 0 ? b1 : b2;
      const seen = await press(page, row(page, target), [user(turn % 2 === 0 ? 'one' : 'two')], {
        blank: '.code-main .th-item',
      });
      opens.push(dom(seen, 'thread') ?? -1);
      blank += seen.blank;
      await page.waitForTimeout(250);
    }
    note('open a thread', {
      'press → conversation (first)': opens[0] ?? null,
      'press → conversation (median of the rest)': median(opens.slice(1)),
      'frames with nothing drawn': blank,
    });

    // ---- new thread
    {
      const seen = await press(page, page.locator('.code-side-top .ui-row-hit').first(), [
        { name: 'new', selector: '.code-main [data-control="project"]' },
      ]);
      note('new thread', { 'press → empty thread': dom(seen, 'new') });
      await row(page, b1).click();
    }

    // ---- rename a thread
    {
      const menu = await menuOf(page, row(page, b1));
      const field = await press(page, item(page, 'Rename'), [
        { name: 'field', selector: '.code-inline-edit' },
      ]);
      await page.waitForTimeout(350);
      await page.keyboard.press('Control+A');
      await page.keyboard.type('Renamed here');
      await arm(page, { kind: 'keydown', key: 'Enter' }, [
        { name: 'named', selector: `[data-thread="${b1}"] .ui-row-title`, text: 'Renamed here' },
      ]);
      await page.keyboard.press('Enter');
      const named = await until(page, ['named'], 10_000);
      note('rename a thread', {
        'secondary press → menu': menu,
        'Rename → field': dom(field, 'field'),
        'Enter → new name in the row': dom(named, 'named'),
      });
    }

    // ---- pin a thread
    {
      await menuOf(page, row(page, b2));
      const seen = await press(page, item(page, 'Pin'), [
        {
          name: 'pinned',
          selector: `[data-project="${projectB.id}"] > :nth-child(2)[data-thread="${b2}"]`,
        },
      ]);
      note('pin a thread', { 'Pin → first of its project': dom(seen, 'pinned') });
    }

    // ---- archive one thread (its worktree is clean: the host deletes it)
    {
      const folder = folderOf(b3);
      await menuOf(page, row(page, b3));
      const gone = whenGone([folder]);
      const seen = await press(page, item(page, 'Archive'), [
        { name: 'row', selector: `[data-thread="${b3}"]`, gone: true },
      ]);
      note('archive a thread', {
        'Archive → row gone': dom(seen, 'row'),
        'Archive → worktree gone from disk': since(seen, await gone),
      });
    }

    // ---- archive two at once
    {
      await row(page, b4).click();
      await row(page, b5).click({ modifiers: ['Control'] });
      const folders = [folderOf(b4), folderOf(b5)];
      await menuOf(page, row(page, b5));
      const gone = whenGone(folders);
      const seen = await press(page, item(page, 'Archive 2 threads'), [
        { name: 'first', selector: `[data-thread="${b4}"]`, gone: true },
        { name: 'both', selector: `[data-thread="${b4}"], [data-thread="${b5}"]`, gone: true },
      ]);
      note('archive two threads', {
        'Archive → first row gone': dom(seen, 'first'),
        'Archive → both rows gone': dom(seen, 'both'),
        'Archive → worktrees gone from disk': since(seen, await gone),
      });
    }

    // ---- delete one thread
    {
      const folder = folderOf(b6);
      writeFileSync(join(folder, 'draft.txt'), 'Not committed yet.\n');
      await menuOf(page, row(page, b6));
      const asked = await press(page, item(page, 'Delete'), [
        { name: 'question', selector: '.ui-dialog', text: 'Delete the thread' },
        { name: 'ready', selector: QUESTION_READY },
      ]);
      await shot(page, 'delete-thread-question');
      const gone = whenGone([folder]);
      const seen = await press(page, confirmButton(page), [
        { name: 'row', selector: `[data-thread="${b6}"]`, gone: true },
      ]);
      note('delete a thread', {
        'Delete → question': dom(asked, 'question'),
        'Delete → question whole': dom(asked, 'ready'),
        'the box at first, px': tall(asked, 'question'),
        'the box once whole, px': tall(asked, 'ready'),
        'confirm → row gone': dom(seen, 'row'),
        'confirm → row gone (frame)': frame(seen, 'row'),
        'confirm → worktree gone from disk': since(seen, await gone),
      });
    }

    // ---- delete two at once
    {
      await row(page, b7).click();
      await row(page, b1).click({ modifiers: ['Control'] });
      const folders = [folderOf(b7), folderOf(b1)];
      await menuOf(page, row(page, b1));
      const asked = await press(page, item(page, 'Delete 2 threads'), [
        { name: 'question', selector: '.ui-dialog', text: 'Delete 2 threads' },
        { name: 'ready', selector: QUESTION_READY },
      ]);
      const gone = whenGone(folders);
      const seen = await press(page, confirmButton(page), [
        { name: 'first', selector: `[data-thread="${b7}"]`, gone: true },
        { name: 'both', selector: `[data-thread="${b7}"], [data-thread="${b1}"]`, gone: true },
      ]);
      note('delete two threads', {
        'Delete → question': dom(asked, 'question'),
        'Delete → question whole': dom(asked, 'ready'),
        'confirm → first row gone': dom(seen, 'first'),
        'confirm → both rows gone': dom(seen, 'both'),
        'confirm → worktrees gone from disk': since(seen, await gone),
      });
    }

    // ---- a project: fold, rename, pin, reorder
    {
      const fold = await press(page, head(page, projectB.id), [
        { name: 'folded', selector: `[data-project="${projectB.id}"] .code-row`, gone: true },
      ]);
      const open = await press(page, head(page, projectB.id), [
        { name: 'open', selector: `[data-project="${projectB.id}"] .code-row` },
      ]);
      note('fold a project', {
        'press → threads folded away': dom(fold, 'folded'),
        'press → threads back': dom(open, 'open'),
      });

      await menuOf(page, head(page, projectB.id));
      await press(page, item(page, 'Rename'), [{ name: 'field', selector: '.code-inline-edit' }]);
      await page.waitForTimeout(350);
      await page.keyboard.press('Control+A');
      await page.keyboard.type('side-library');
      await arm(page, { kind: 'keydown', key: 'Enter' }, [
        {
          name: 'named',
          selector: `[data-project="${projectB.id}"] .code-project-head .ui-row-title`,
          text: 'side-library',
        },
      ]);
      await page.keyboard.press('Enter');
      const named = await until(page, ['named'], 10_000);
      note('rename a project', { 'Enter → new name in the row': dom(named, 'named') });

      await menuOf(page, head(page, projectB.id));
      const pinned = await press(page, item(page, 'Pin'), [
        { name: 'first', selector: `.code-project:first-child[data-project="${projectB.id}"]` },
      ]);
      note('pin a project', { 'Pin → first in the list': dom(pinned, 'first') });
      await menuOf(page, head(page, projectB.id));
      await press(page, item(page, 'Unpin'), [
        { name: 'back', selector: `.code-project:first-child[data-project="${projectA.id}"]` },
      ]);

      // A drag of the second project above the first, as the page hears it.
      const drag = (type: 'dragover' | 'drop'): Promise<void> =>
        page.evaluate(
          ({ type, moved, onto }) => {
            const target = document.querySelector(`[data-project="${onto}"]`);
            if (target === null) throw new Error('no project to drop on');
            const box = target.getBoundingClientRect();
            const carried = new DataTransfer();
            carried.setData('application/x-complot-project', moved);
            target.dispatchEvent(
              new DragEvent(type, {
                bubbles: true,
                cancelable: true,
                dataTransfer: carried,
                clientX: box.left + 24,
                clientY: box.top + 2,
              }),
            );
          },
          { type, moved: projectB.id, onto: projectA.id },
        );
      await drag('dragover');
      await page.waitForTimeout(100);
      await arm(page, { kind: 'drop' }, [
        { name: 'moved', selector: `.code-project:first-child[data-project="${projectB.id}"]` },
      ]);
      await drag('drop');
      const moved = await until(page, ['moved'], 10_000);
      note('reorder projects', { 'drop → new order': dom(moved, 'moved') });
    }

    // ---- remove the project with six threads in six worktrees
    {
      const folders = inA.map(folderOf);
      const filesBefore = git(first.root, 'ls-files').split('\n').length;
      const menu = await menuOf(page, head(page, projectA.id));
      const load = machineSample();
      const asked = await press(
        page,
        item(page, 'Remove'),
        [
          { name: 'question', selector: '.ui-dialog', text: 'Remove the project' },
          { name: 'ready', selector: QUESTION_READY },
        ],
        { timeoutMs: 120_000 },
      );
      const words = (await page.locator('.ui-dialog .ui-dialog-text').textContent()) ?? '';
      await shot(page, 'remove-project-question');
      const gone = whenGone(folders);
      const seen = await press(
        page,
        confirmButton(page),
        [{ name: 'row', selector: `[data-project="${projectA.id}"]`, gone: true }],
        { timeoutMs: 180_000 },
      );
      const goneAt = await gone;
      note('remove a project (6 threads, 6 worktrees)', {
        'secondary press → menu': menu,
        'Remove → question': dom(asked, 'question'),
        'Remove → question (frame)': frame(asked, 'question'),
        'Remove → question whole': dom(asked, 'ready'),
        'the box at first, px': tall(asked, 'question'),
        'the box once whole, px': tall(asked, 'ready'),
        'confirm → row gone': dom(seen, 'row'),
        'confirm → row gone (frame)': frame(seen, 'row'),
        'confirm → everything gone from disk': since(seen, goneAt),
        machine: `${load()} %`,
        question: words,
      });
      await page.waitForTimeout(1500);
      await shot(page, 'remove-project-after');
      const left = git(first.root, 'worktree', 'list', '--porcelain')
        .split(/\r?\n/)
        .filter((line) => line.startsWith('worktree ')).length;
      note('what the removal left', {
        'worktrees git still lists (the project folder is 1)': left,
        'tracked files in the project folder': git(first.root, 'ls-files').split('\n').length,
        'tracked files before': filesBefore,
        'worktree folders still on disk': folders.filter((folder) => existsSync(folder)).length,
      });
    }

    // ---- clear archived, in Settings: one of them still has its worktree, with work in it
    try {
      const b8 = inB[7] ?? '';
      const folder = folderOf(b8);
      writeFileSync(join(folder, 'kept.txt'), 'Not committed yet.\n');
      await menuOf(page, row(page, b8));
      await item(page, 'Archive').click();
      await page.locator(`[data-thread="${b8}"]`).waitFor({ state: 'detached', timeout: 10_000 });
      await page.waitForTimeout(2500);
      const kept = existsSync(folder);
      await page.locator('.shell-gear .ui-row-hit').click();
      await page.locator('button[data-page="privacy"]').click({ timeout: 10_000 });
      const all = page.locator('.ui-dialog').getByRole('button', { name: 'Delete all' });
      await all.scrollIntoViewIfNeeded({ timeout: 10_000 });
      const asked = await press(page, all, [
        { name: 'question', selector: '.ui-dialog', text: 'archived thread' },
      ]);
      const confirm = page
        .locator('.ui-dialog')
        .filter({ hasText: 'archived thread' })
        .locator('.ui-dialog-actions .ui-btn[data-fill]');
      const seen = await press(page, confirm, [
        // With none left the row is not drawn any more.
        { name: 'none', selector: '.ui-dialog button', text: 'Delete all', gone: true },
      ]);
      await page.waitForTimeout(3000);
      const listed = git(second.root, 'worktree', 'list', '--porcelain').includes(
        folder.replaceAll('\\', '/'),
      );
      note('clear archived (Settings)', {
        'Delete all → question': dom(asked, 'question'),
        'confirm → none left in Settings': dom(seen, 'none'),
        'the worktree with work in it was kept by the archive': kept ? 'yes' : 'no',
        'its folder is still on disk after the clear': existsSync(folder) ? 'yes' : 'no',
        'git still lists it as a worktree': listed ? 'yes' : 'no',
      });
      await page.keyboard.press('Escape');
      await page.waitForTimeout(500);
    } catch (error) {
      note('clear archived (Settings)', { 'not measured': String(error).slice(0, 200) });
      await page.keyboard.press('Escape').catch(() => undefined);
      await page.keyboard.press('Escape').catch(() => undefined);
    }

    // ---- remove the second project, with what is left of it
    {
      const rows = workspaces(dataDir).filter((entry) => entry.projectId === projectB.id);
      const folders = rows.flatMap((entry) => (entry.folder === null ? [] : [entry.folder]));
      await menuOf(page, head(page, projectB.id));
      const asked = await press(page, item(page, 'Remove'), [
        { name: 'question', selector: '.ui-dialog', text: 'Remove the project' },
        { name: 'ready', selector: QUESTION_READY },
      ]);
      const gone = whenGone(folders);
      const seen = await press(page, confirmButton(page), [
        { name: 'row', selector: `[data-project="${projectB.id}"]`, gone: true },
      ]);
      note('remove the second project', {
        'its threads': rows.length,
        'Remove → question': dom(asked, 'question'),
        'Remove → question whole': dom(asked, 'ready'),
        'confirm → row gone': dom(seen, 'row'),
        'confirm → everything gone from disk': since(seen, await gone),
      });
    }
  } finally {
    await quit(app);
    try {
      removeDir(dataDir);
    } catch (error) {
      say(`  the data folder stayed: ${String(error)}`);
    }
    tidy(first.root);
    tidy(second.root);
  }
}

// ------------------------------------------------------- a full sidebar

const PROJECTS = 20;
const THREADS = 15;
const TITLES = [
  'Tighten the retry policy of the sync queue',
  'Why does the cache miss on a cold start',
  'Move the settings page to the new form parts',
  'Flaky test in the upload spec',
  'Draft the release notes',
] as const;

interface Seeded {
  readonly projects: readonly { readonly id: string; readonly name: string }[];
  /** Threads of the first project that hold a conversation, with the first word of each. */
  readonly talked: readonly { readonly id: string; readonly word: string }[];
}

/** Twenty projects and three hundred threads, written by a host started here on the data folder. */
async function seed(dataDir: string): Promise<Seeded> {
  type Entry = typeof import('./lib/sidebar-entry.ts');
  const folders: { name: string; path: string }[] = [];
  for (let index = 0; index < PROJECTS; index++) {
    const name = `full-${String(index + 1).padStart(2, '0')}`;
    const path = join(REPOS, name);
    if (!existsSync(join(path, '.git'))) {
      mkdirSync(join(path, 'src'), { recursive: true });
      writeFileSync(join(path, 'README.md'), `# ${name}\n`);
      writeFileSync(join(path, 'src', 'index.ts'), 'export const value = 1;\n');
      git(path, 'init', '--quiet', '--initial-branch=main');
      git(path, 'add', '--all');
      git(path, 'commit', '--quiet', '-m', 'Initial commit');
    }
    folders.push({ name, path });
  }
  Object.assign(process.env, gitEnv);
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
    entry.setDriverLoadersForTests({
      demo: async () => ({
        default: (context) => entry.createDemoDriver(context, { delayMs: 1 }),
      }),
    });
    const quiet = { debug() {}, info() {}, warn() {}, error() {}, child: () => quiet };
    const kernel = await entry.startKernel({ dataDir, log: quiet });
    try {
      const client = new entry.RpcClient<import('../src/shared/contract.ts').Contract>({
        timeoutMs: 60_000,
      });
      const [near, far] = entry.createMemoryTransportPair();
      kernel.accept(far, { id: 'window:1', kind: 'window' });
      client.attach(near);
      const projects: { id: string; name: string }[] = [];
      const talked: { id: string; word: string }[] = [];
      for (const folder of folders) {
        const project = await client.call('projects.add', { path: folder.path, name: null });
        projects.push({ id: project.id, name: folder.name });
        for (let index = 0; index < THREADS; index++) {
          const word = WORDS[index] ?? '';
          const talks = projects.length === 1 && index < 4;
          const started = await client.call('code.startThread', {
            projectId: project.id,
            workspace: 'root',
            baseRef: null,
            providerId: 'demo',
            controls: {},
            firstMessage: talks ? `Full ${word}: describe the cache` : '',
            attachments: [],
          });
          const title = `${TITLES[index % TITLES.length] ?? ''} (${index + 1})`;
          await client.call('sessions.updateThread', {
            id: started.thread.id,
            title,
            controls: null,
            cwd: null,
            archived: null,
            unread: null,
          });
          if (!talks) continue;
          talked.push({ id: started.thread.id, word });
          for (let tries = 0; tries < 400; tries++) {
            const thread = await client.call('sessions.thread', { id: started.thread.id });
            if (thread !== null && thread.state === 'idle' && thread.unread) break;
            await new Promise((done) => setTimeout(done, 25));
          }
        }
      }
      return { projects, talked };
    } finally {
      await kernel.stop();
    }
  } finally {
    await vite.close();
  }
}

interface Frames {
  readonly count: number;
  readonly median: number;
  readonly p95: number;
  readonly worst: number;
  /** Frames that took more than two of the screen's. */
  readonly late: number;
}

/** Every frame the page drew while `work` went on. */
async function framesDuring(page: Page, work: () => Promise<void>): Promise<Frames> {
  await page.evaluate(() => {
    const holder = window as unknown as { __frames?: { list: number[]; on: boolean } };
    const state = { list: [] as number[], on: true };
    holder.__frames = state;
    let last = performance.now();
    const tick = (now: number): void => {
      state.list.push(now - last);
      last = now;
      if (state.on) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await work();
  const list = await page.evaluate(() => {
    const state = (window as unknown as { __frames: { list: number[]; on: boolean } }).__frames;
    state.on = false;
    return state.list.slice(1);
  });
  const sorted = [...list].sort((a, b) => a - b);
  const at = (share: number): number =>
    Math.round((sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))] ?? 0) * 10) /
    10;
  const one = at(0.5);
  return {
    count: list.length,
    median: one,
    p95: at(0.95),
    worst: at(1),
    late: list.filter((time) => time > one * 2 + 1).length,
  };
}

async function full(): Promise<void> {
  const dataDir = join(WORK, `data-full-${values.label}`);
  removeDir(dataDir);
  mkdirSync(dataDir, { recursive: true });
  say(`a full sidebar (${values.label})`);
  const began = Date.now();
  const seeded = await seed(dataDir);
  say(`  written: ${seeded.projects.length} projects in ${Date.now() - began} ms`);
  const { app, page } = await start(dataDir);
  try {
    const rows = await page.locator('.code-side [data-thread]').count();
    const heads = await page.locator('.code-side [data-project]').count();
    note('a full sidebar', { projects: heads, 'thread rows': rows });
    await shot(page, 'full-sidebar');

    // ---- scrolling the list with the wheel, top to bottom and back
    {
      const view = page.locator('.code-side-view');
      const box = await view.boundingBox();
      if (box === null) throw new Error('the sidebar has no list');
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      const wheel = async (delta: number): Promise<void> => {
        for (let step = 0; step < 70; step++) {
          await page.mouse.wheel(0, delta);
          await page.waitForTimeout(12);
        }
      };
      const down = await framesDuring(page, () => wheel(120));
      const up = await framesDuring(page, () => wheel(-120));
      const travelled = await view.evaluate((element) => element.scrollHeight);
      note('scroll the full list', {
        'list height, px': travelled,
        'down: frames': down.count,
        'down: median frame, ms': down.median,
        'down: 95th, ms': down.p95,
        'down: worst, ms': down.worst,
        'down: late frames': down.late,
        'up: median frame, ms': up.median,
        'up: 95th, ms': up.p95,
        'up: worst, ms': up.worst,
        'up: late frames': up.late,
      });
      await view.evaluate((element) => element.scrollTo(0, 0));
      await page.waitForTimeout(300);
    }

    // ---- open a thread and switch between two that hold a conversation
    {
      const [one, two, third] = seeded.talked;
      if (one === undefined || two === undefined || third === undefined) {
        throw new Error('no thread holds a conversation');
      }
      // From the screen of the thread not started to a conversation, so that every timed
      // switch below goes from one conversation to another and an empty frame is an empty frame.
      const warm = await press(page, row(page, third.id), [
        {
          name: 'thread',
          selector: '.code-main .th-item[data-kind="user"]',
          text: `Full ${third.word}:`,
        },
      ]);
      await page.waitForTimeout(400);
      const opens: number[] = [];
      let blank = 0;
      let fresh = 0;
      for (let turn = 0; turn < 8; turn++) {
        const target = turn % 2 === 0 ? one : two;
        const seen = await press(
          page,
          row(page, target.id),
          [
            {
              name: 'thread',
              selector: '.code-main .th-item[data-kind="user"]',
              text: `Full ${target.word}:`,
            },
          ],
          { blank: '.code-main .th-item' },
        );
        opens.push(dom(seen, 'thread') ?? -1);
        if (turn < 2) fresh += seen.blank;
        else blank += seen.blank;
        await page.waitForTimeout(250);
      }
      note('open a thread in the full list', {
        'press → conversation (from the empty screen)': dom(warm, 'thread'),
        'press → conversation (never opened, two)': `${opens[0] ?? '-'} and ${opens[1] ?? '-'}`,
        'press → conversation (in memory, median of six)': median(opens.slice(2)),
        'frames with nothing drawn (never opened)': fresh,
        'frames with nothing drawn (in memory)': blank,
      });
    }

    // ---- fold and unfold a project of fifteen threads
    {
      const project = seeded.projects[1];
      if (project === undefined) throw new Error('no second project');
      const fold = await press(page, head(page, project.id), [
        { name: 'folded', selector: `[data-project="${project.id}"] .code-row`, gone: true },
      ]);
      const open = await press(page, head(page, project.id), [
        { name: 'open', selector: `[data-project="${project.id}"] .code-row` },
      ]);
      note('fold a project in the full list', {
        'press → threads folded away': dom(fold, 'folded'),
        'press → folded (frame)': frame(fold, 'folded'),
        'press → threads back': dom(open, 'open'),
        'press → back (frame)': frame(open, 'open'),
      });
    }

    // ---- rename and pin a thread among three hundred
    {
      const target = seeded.talked[2];
      if (target === undefined) throw new Error('no third thread');
      await menuOf(page, row(page, target.id));
      await press(page, item(page, 'Rename'), [{ name: 'field', selector: '.code-inline-edit' }]);
      await page.waitForTimeout(350);
      await page.keyboard.press('Control+A');
      await page.keyboard.type('Renamed in a full list');
      await arm(page, { kind: 'keydown', key: 'Enter' }, [
        {
          name: 'named',
          selector: `[data-thread="${target.id}"] .ui-row-title`,
          text: 'Renamed in a full list',
        },
      ]);
      await page.keyboard.press('Enter');
      const named = await until(page, ['named'], 10_000);
      await menuOf(page, row(page, target.id));
      const pinned = await press(page, item(page, 'Pin'), [
        {
          name: 'pinned',
          selector: `[data-project] > :nth-child(2)[data-thread="${target.id}"]`,
        },
      ]);
      note('rename and pin in the full list', {
        'Enter → new name in the row': dom(named, 'named'),
        'Pin → first of its project': dom(pinned, 'pinned'),
      });
    }

    // ---- search three hundred threads
    {
      const search = page.locator('.code-side-top .ui-row-hit').nth(1);
      const field = await press(page, search, [{ name: 'field', selector: '.code-side input' }]);
      await page.waitForTimeout(200);
      await arm(page, { kind: 'keydown', key: 'f' }, [
        {
          name: 'results',
          selector: '#code-search-results [data-thread], #code-search-results .ui-row',
        },
      ]);
      await page.keyboard.type('flaky');
      const results = await until(page, ['results'], 10_000);
      const typing = await framesDuring(page, async () => {
        await page.keyboard.type(' test in the upload', { delay: 30 });
      });
      note('search the full list', {
        'press → field': dom(field, 'field'),
        'first key → results': dom(results, 'results'),
        'typing: median frame, ms': typing.median,
        'typing: worst frame, ms': typing.worst,
        'typing: late frames': typing.late,
      });
      await page.keyboard.press('Escape');
      await page.waitForTimeout(300);
    }

    // ---- remove a project of fifteen threads from the full list
    {
      const project = seeded.projects[2];
      if (project === undefined) throw new Error('no third project');
      await menuOf(page, head(page, project.id));
      const asked = await press(page, item(page, 'Remove'), [
        { name: 'question', selector: '.ui-dialog', text: 'Remove the project' },
        { name: 'ready', selector: QUESTION_READY },
      ]);
      const seen = await press(
        page,
        confirmButton(page),
        [{ name: 'row', selector: `[data-project="${project.id}"]`, gone: true }],
        { timeoutMs: 120_000 },
      );
      note('remove a project of 15 threads from the full list', {
        'Remove → question': dom(asked, 'question'),
        'Remove → question whole': dom(asked, 'ready'),
        'confirm → row gone': dom(seen, 'row'),
        'confirm → row gone (frame)': frame(seen, 'row'),
      });
    }

    if (values.profile) {
      await page.waitForTimeout(1500);
      {
        // The wheel over the list once more, watched: script, style and layout of a scroll.
        const view = page.locator('.code-side-view');
        const box = await view.boundingBox();
        if (box !== null) {
          await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
          await profiled(page, 'the wheel down the full list', async () => {
            for (let step = 0; step < 70; step++) {
              await page.mouse.wheel(0, 120);
              await page.waitForTimeout(12);
            }
          });
          // The same with nothing sent between the frames: one long scroll the page does
          // itself, as it is and with one thing taken away at a time, to see what a frame costs.
          const glide = async (name: string, css: string | null): Promise<void> => {
            // A sheet built in script: the page's policy refuses a style element written in.
            if (css !== null) {
              await page.evaluate((rules) => {
                const sheet = new CSSStyleSheet();
                sheet.replaceSync(rules);
                document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
                (window as unknown as { __sideSheet?: CSSStyleSheet }).__sideSheet = sheet;
              }, css);
            }
            await view.evaluate((element) => element.scrollTo(0, 0));
            await page.waitForTimeout(400);
            const alone = await framesDuring(page, async () => {
              await view.evaluate(
                (element) =>
                  new Promise<void>((done) => {
                    const end = element.scrollHeight - element.clientHeight;
                    const began = performance.now();
                    const step = (now: number): void => {
                      const share = Math.min(1, (now - began) / 1500);
                      element.scrollTop = end * share;
                      if (share < 1) requestAnimationFrame(step);
                      else done();
                    };
                    requestAnimationFrame(step);
                  }),
              );
            });
            note(`the list moved by the page itself in 1.5 s, ${name}`, {
              frames: alone.count,
              'median frame, ms': alone.median,
              '95th, ms': alone.p95,
              'worst, ms': alone.worst,
              'late frames': alone.late,
            });
            if (css !== null) {
              await page.evaluate(() => {
                const sheet = (window as unknown as { __sideSheet?: CSSStyleSheet }).__sideSheet;
                document.adoptedStyleSheets = document.adoptedStyleSheets.filter(
                  (one) => one !== sheet,
                );
              });
            }
          };
          const NO_FADE = '.code-side-view { mask-image: none !important; }';
          const NO_FROST = '* { backdrop-filter: none !important; }';
          await glide('as it is', null);
          await glide('without the fading edges', NO_FADE);
          await glide('without the frosted material', NO_FROST);
          await glide('without either', `${NO_FADE} ${NO_FROST}`);
          await glide(
            'the list on a layer of its own',
            '.code-side-view { will-change: scroll-position; }',
          );
          await glide(
            'the rows on a layer of their own',
            '.code-side-view > .ui-scroll-content { will-change: transform; }',
          );
          await glide('as it is, again', null);
          await view.evaluate((element) => element.scrollTo(0, 0));
          await page.waitForTimeout(300);
        }
      }
      const project = seeded.projects[3];
      if (project === undefined) throw new Error('no fourth project');
      await menuOf(page, head(page, project.id));
      await press(page, item(page, 'Remove'), [
        { name: 'question', selector: '.ui-dialog', text: 'Remove the project' },
        { name: 'ready', selector: QUESTION_READY },
      ]);
      await page.waitForTimeout(500);
      await profiled(page, 'confirm a project of 15 threads away', async () => {
        await press(
          page,
          confirmButton(page),
          [{ name: 'row', selector: `[data-project="${project.id}"]`, gone: true }],
          { timeoutMs: 120_000 },
        );
        await page.waitForTimeout(300);
      });
      const [one, two] = seeded.talked;
      if (one !== undefined && two !== undefined) {
        await press(page, row(page, one.id), []);
        await page.waitForTimeout(500);
        await profiled(page, 'switch to a thread in memory', async () => {
          await press(page, row(page, two.id), [
            {
              name: 'thread',
              selector: '.code-main .th-item[data-kind="user"]',
              text: `Full ${two.word}:`,
            },
          ]);
          await page.waitForTimeout(300);
        });
      }
    }
  } finally {
    await quit(app);
    try {
      removeDir(dataDir);
    } catch (error) {
      say(`  the data folder stayed: ${String(error)}`);
    }
  }
}

// ----------------------------------------------------------------- run

if (!values['no-build'] && values.app === undefined) buildApp();
if (ONLY.has('actions')) await actions();
if (ONLY.has('full')) await full();

if (values.out !== undefined) {
  const out = resolve(values.out);
  writeFileSync(out, `${JSON.stringify({ label: values.label, results }, null, 2)}\n`);
  say(`written to ${out}`);
}
process.exit(0);
