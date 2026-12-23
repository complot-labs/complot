/**
 * A thread's copy of a project, timed and looked at in the real built app, in
 * a large window (1920 × 1032, dark, Translucent, warm accent). Two scratch
 * repositories are made once under `.tmp/env/repos/` and kept:
 *
 *   app    a default branch with one small commit, pushed to a bare repository
 *          beside it; a feature branch far ahead that holds a small Expo app,
 *          checked out in the folder; `node_modules` and environment files
 *          ignored and present on disk
 *   large  the same shape with about a thousand files and three hundred commits
 *
 * Each take starts the app on a fresh data folder, adds the repository as a
 * project and sends a first message, in a copy or in the project folder, with
 * the copy made ahead ready or not. What the window shows is stamped in the
 * page against the key that sent; what the host did is read from its log.
 *
 *   node scripts/env-measure.ts [--no-build] [--label after] [--against <build>]
 *        [--repos app,large] [--places copy,folder] [--spares ready,none]
 *        [--takes 1] [--shots <folder>] [--device] [--out <file.json>]
 *
 * `--device` presses the Device tab's Start in the copy (only a build that
 * checks the copy's dependencies first: nothing may be downloaded here, and the
 * run's package manager is told to stay offline either way).
 * Slots of the shared machine are taken by the caller, not here.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Page } from '@playwright/test';
import { buildApp, launchApp, ROOT, removeDir } from './lib/app.ts';
import { machineLoad, machineSample } from './lib/measure.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    'no-build': { type: 'boolean', default: false },
    takes: { type: 'string', default: '1' },
    repos: { type: 'string', default: 'app,large' },
    places: { type: 'string', default: 'copy,folder' },
    spares: { type: 'string', default: 'ready,none' },
    label: { type: 'string', default: 'reading' },
    against: { type: 'string' },
    // Only the build named by --against runs (its pictures, on their own).
    'against-only': { type: 'boolean', default: false },
    shots: { type: 'string' },
    device: { type: 'boolean', default: false },
    out: { type: 'string' },
    fresh: { type: 'boolean', default: false },
    /** An installed tool instead of the scripted one (its id), with `--model`. */
    live: { type: 'string' },
    model: { type: 'string' },
    /** A folder that stands in for the tool's home (every home variable points into it). */
    home: { type: 'string' },
    prompt: { type: 'string', default: 'Explain the retry policy' },
    // A second message written while the copy is made: it waits its turn.
    second: { type: 'string' },
  },
});
const TAKES = Math.max(1, Number(values.takes));
const say = (text: string): void => void process.stdout.write(`${text}\n`);
process.on('SIGINT', () => process.exit(130));

// ------------------------------------------------------- the repositories

const WORK = join(ROOT, '.tmp', 'env');
const REPOS = join(WORK, 'repos');
const config = join(WORK, 'gitconfig');
mkdirSync(REPOS, { recursive: true });
writeFileSync(
  config,
  [
    '[user]\n\tname = Test Person\n\temail = person@example.invalid',
    '[init]\n\tdefaultBranch = master',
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

interface Shape {
  readonly key: 'app' | 'large';
  readonly name: string;
  /** Source files beside the app's own. */
  readonly files: number;
  readonly commits: number;
}
const SHAPES: Record<string, Shape> = {
  app: { key: 'app', name: 'shop-app', files: 40, commits: 30 },
  large: { key: 'large', name: 'shop-large', files: 1000, commits: 300 },
};
const DEFAULT_BRANCH = 'master';
const FEATURE = 'feat/shop-phase1';
/** A small Expo app to take the files from, when one is given; short stand-ins otherwise. */
const EXPO = process.env.COMPLOT_EXPO_APP;

function appFile(name: string, fallback: string): string {
  const file = EXPO === undefined ? null : join(EXPO, name);
  return file !== null && existsSync(file) ? readFileSync(file, 'utf8') : fallback;
}

function sourceText(index: number, version: number): string {
  const lines = [`// Part ${index} of the shop.`];
  for (let line = 0; line < 22; line++) {
    lines.push(
      `export const value_${index}_${line} = ${(index * 7919 + line * 104729 + version) % 1000003};`,
    );
  }
  return `${lines.join('\n')}\n`;
}

const sourcePath = (index: number): string =>
  `src/${['screens', 'components', 'hooks', 'data', 'theme'][index % 5]}/part${Math.floor(index / 50)}/module_${index}.js`;

/** One stream for `git fast-import`: a first commit, then the app and its history on a branch. */
function history(shape: Shape): Buffer {
  const parts: Buffer[] = [];
  const push = (text: string): void => void parts.push(Buffer.from(text, 'utf8'));
  const data = (text: string): void => {
    const bytes = Buffer.from(text, 'utf8');
    push(`data ${bytes.length}\n`);
    parts.push(bytes);
    push('\n');
  };
  let when = 1_760_000_000;
  const commit = (ref: string, mark: number, from: number | null, message: string): void => {
    when += 900;
    push(`commit ${ref}\nmark :${mark}\n`);
    push(`author Test Person <person@example.invalid> ${when} +0000\n`);
    push(`committer Test Person <person@example.invalid> ${when} +0000\n`);
    data(message);
    if (from !== null) push(`from :${from}\n`);
  };
  const inline = (path: string, text: string): void => {
    push(`M 100644 inline ${path}\n`);
    data(text);
  };
  commit(`refs/heads/${DEFAULT_BRANCH}`, 1, null, 'First commit');
  inline('.gitignore', 'node_modules/\n.env\n.env.*\n.expo/\ndist/\n');
  inline('.editorconfig', 'root = true\n\n[*]\nindent_style = space\nindent_size = 2\n');
  inline('README.md', `# ${shape.name}\n\nA shop for phones.\n`);
  inline('docs/plan.md', '# Plan\n\nPhase one: the catalogue.\n');

  commit(`refs/heads/${FEATURE}`, 2, 1, 'Add the app');
  inline(
    'App.js',
    appFile(
      'App.js',
      "import { Text } from 'react-native';\nexport default () => <Text>Shop</Text>;\n",
    ),
  );
  inline(
    'app.json',
    '{\n  "expo": { "name": "Shop", "slug": "shop", "version": "1.0.0", "orientation": "portrait" }\n}\n',
  );
  inline(
    'index.js',
    "import { registerRootComponent } from 'expo';\nimport App from './App';\n\nregisterRootComponent(App);\n",
  );
  inline(
    'package.json',
    `${JSON.stringify(
      {
        name: shape.name,
        version: '1.0.0',
        private: true,
        main: 'index.js',
        scripts: { start: 'expo start --port 8095' },
        dependencies: {
          expo: '~54.0.36',
          react: '19.1.0',
          'react-native': '0.81.5',
          'react-dom': '19.1.0',
          'react-native-web': '0.21.2',
          '@expo/metro-runtime': '6.1.2',
        },
      },
      null,
      2,
    )}\n`,
  );
  inline(
    'package-lock.json',
    `${JSON.stringify({ name: shape.name, version: '1.0.0', lockfileVersion: 3, requires: true, packages: {} }, null, 2)}\n`,
  );
  for (let index = 0; index < shape.files; index++) inline(sourcePath(index), sourceText(index, 0));
  for (let step = 1; step <= shape.commits; step++) {
    commit(`refs/heads/${FEATURE}`, step + 2, step + 1, `Change ${step}`);
    for (let touch = 0; touch < 3; touch++) {
      const index = (step * 37 + touch * 101) % shape.files;
      inline(sourcePath(index), sourceText(index, step));
    }
  }
  return Buffer.concat(parts);
}

interface Repo {
  readonly shape: Shape;
  readonly root: string;
  readonly bare: string;
}

function makeRepo(shape: Shape): Repo {
  const root = join(REPOS, shape.name);
  const bare = join(REPOS, `${shape.name}.git`);
  const marker = join(REPOS, `${shape.name}.json`);
  const wanted = JSON.stringify({ ...shape, version: 2 });
  if (!values.fresh && existsSync(marker) && readFileSync(marker, 'utf8') === wanted) {
    return { shape, root, bare };
  }
  for (const folder of [root, bare]) {
    rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  const started = performance.now();
  mkdirSync(root, { recursive: true });
  git(root, 'init', '--quiet', `--initial-branch=${DEFAULT_BRANCH}`);
  const imported = spawnSync('git', ['fast-import', '--quiet'], {
    cwd: root,
    env: { ...process.env, ...gitEnv },
    input: history(shape),
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (imported.status !== 0) throw new Error(`fast-import failed: ${imported.stderr}`);
  git(root, 'checkout', '--quiet', '--force', FEATURE);
  mkdirSync(bare, { recursive: true });
  git(bare, 'init', '--quiet', '--bare', `--initial-branch=${DEFAULT_BRANCH}`);
  git(root, 'remote', 'add', 'origin', bare);
  // Only the first commit is published: the work lives on the branch in the folder.
  git(root, 'push', '--quiet', 'origin', DEFAULT_BRANCH);
  git(root, 'fetch', '--quiet', 'origin');
  git(root, 'remote', 'set-head', 'origin', DEFAULT_BRANCH);
  // What git ignores and the app needs: dependencies (a stand-in tree) and environment files.
  for (let pack = 0; pack < 30; pack++) {
    const folder = join(root, 'node_modules', `package-${pack}`, 'lib');
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      join(root, 'node_modules', `package-${pack}`, 'package.json'),
      `{ "name": "package-${pack}", "version": "1.0.0" }\n`,
    );
    for (let file = 0; file < 10; file++) {
      writeFileSync(join(folder, `file_${file}.js`), `module.exports = ${pack * 100 + file};\n`);
    }
  }
  writeFileSync(join(root, '.env'), 'API_URL=http://localhost:4000\nSHOP_KEY=not-a-real-value\n');
  writeFileSync(join(root, '.env.local'), 'SHOP_DEBUG=1\n');
  writeFileSync(marker, wanted);
  say(
    `made ${shape.name}: ${shape.files + 9} files, ${shape.commits + 2} commits, on ${FEATURE}, in ${Math.round(performance.now() - started)} ms`,
  );
  return { shape, root, bare };
}

const EDITED = sourcePath(0);
const NEW_FILE = 'notes-draft.md';

/** What the person left uncommitted in the project folder: an edit and a new file. */
function dirty(repo: Repo): void {
  writeFileSync(join(repo.root, EDITED), `${sourceText(0, 0)}// edited by the person\n`);
  writeFileSync(join(repo.root, NEW_FILE), 'Not committed yet.\n');
}

function clean(repo: Repo): void {
  git(repo.root, 'checkout', '--quiet', '--', '.');
  rmSync(join(repo.root, NEW_FILE), { force: true });
}

const worktreesOf = (repo: Repo): string[] =>
  git(repo.root, 'worktree', 'list', '--porcelain')
    .split(/\r?\n/)
    .filter((line) => line.startsWith('worktree '))
    .map((line) => line.slice('worktree '.length).trim())
    .slice(1);

/**
 * The thread's own worktree: the one on a branch. The copy made ahead for the
 * next thread stands beside it, on no branch yet.
 */
function threadWorktree(repo: Repo): string | null {
  const blocks = git(repo.root, 'worktree', 'list', '--porcelain')
    .split(/\r?\n\r?\n/)
    .slice(1);
  const path = (block: string): string | null =>
    /^worktree (.+)$/m.exec(block)?.[1]?.trim() ?? null;
  const branched = blocks.find((block) => /^branch /m.test(block));
  return path(branched ?? blocks[0] ?? '');
}

/** Puts the repository back as it was made: no worktree, no branch of an earlier take. */
function tidy(repo: Repo): void {
  for (const path of worktreesOf(repo)) {
    try {
      git(repo.root, 'worktree', 'remove', '--force', '--force', path);
    } catch {
      rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
    }
  }
  git(repo.root, 'worktree', 'prune');
  const keep = new Set([DEFAULT_BRANCH, FEATURE]);
  const branches = git(repo.root, 'for-each-ref', '--format=%(refname:short)', 'refs/heads')
    .split(/\r?\n/)
    .filter((name) => name !== '' && !keep.has(name));
  if (branches.length > 0) git(repo.root, 'branch', '--quiet', '-D', ...branches);
  if (git(repo.root, 'branch', '--show-current').trim() !== FEATURE) {
    git(repo.root, 'checkout', '--quiet', '--force', FEATURE);
  }
  clean(repo);
}

// ------------------------------------------------------------- the page

interface Watch {
  readonly name: string;
  readonly selector: string;
}

/** Stamps, in the page, when each watched thing first appears after the Enter that sends. */
async function arm(page: Page, watches: readonly Watch[]): Promise<void> {
  await page.evaluate(
    ({ watches }) => {
      type Marks = { t0: number | null; at0: number | null; marks: Record<string, number> };
      const state: Marks = { t0: null, at0: null, marks: {} };
      const lines: { text: string; at: number }[] = [];
      const frames: number[] = [];
      Object.assign(window, { __env: state, __envLines: lines, __envFrames: frames });
      const check = (): void => {
        if (state.t0 === null) return;
        const now = performance.now() - state.t0;
        for (const watch of watches) {
          if (state.marks[watch.name] !== undefined) continue;
          const found = [...document.querySelectorAll(watch.selector)].some(
            (element) => element.getClientRects().length > 0,
          );
          if (found) state.marks[watch.name] = Math.round(now);
        }
        // The first thing a press of Send changes: the box is empty again.
        if (state.marks.cleared === undefined) {
          const box = document.querySelector('.code-main [role="textbox"]');
          if (box !== null && (box.textContent ?? '').trim() === '') {
            state.marks.cleared = Math.round(now);
          }
        }
        // What the thread says it is doing, each time the words change.
        const said = [
          ...document.querySelectorAll(
            '.code-main .code-prep-text, .code-main [data-prep-step], .code-main .th-item[data-kind="working"] .th-row-name',
          ),
        ]
          .map((element) => {
            const state = element.getAttribute('data-state');
            return `${state === null ? '' : `[${state}] `}${(element.textContent ?? '').trim()}`;
          })
          .join(' | ');
        if (said !== (lines.at(-1)?.text ?? '')) lines.push({ text: said, at: Math.round(now) });
      };
      const observer = new MutationObserver(check);
      observer.observe(document.documentElement, {
        subtree: true,
        childList: true,
        attributes: true,
        characterData: true,
      });
      document.addEventListener(
        'keydown',
        (event) => {
          const editor = document.querySelector('.code-main [role="textbox"]');
          if (event.key !== 'Enter' || !editor?.contains(event.target as Node)) return;
          if (state.t0 !== null) return;
          state.t0 = performance.now();
          state.at0 = Date.now();
          // The frames drawn after the press: the first one that shows the message is the answer.
          const tick = (): void => {
            if (state.t0 === null || frames.length > 600) return;
            frames.push(Math.round(performance.now() - state.t0));
            check();
            requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
          queueMicrotask(check);
        },
        true,
      );
    },
    { watches },
  );
}

interface PageMarks {
  readonly at0: number;
  readonly marks: Record<string, number>;
  readonly lines: { text: string; at: number }[];
}

async function marks(page: Page): Promise<PageMarks> {
  return page.evaluate(() => {
    const view = window as unknown as {
      __env: { at0: number | null; marks: Record<string, number> };
      __envLines: { text: string; at: number }[];
    };
    return {
      at0: view.__env.at0 ?? 0,
      marks: { ...view.__env.marks },
      lines: [...view.__envLines],
    };
  });
}

async function waitMark(page: Page, name: string, timeoutMs: number): Promise<number | null> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const current = (await marks(page)).marks[name];
    if (current !== undefined) return current;
    await page.waitForTimeout(50);
  }
  return null;
}

// ------------------------------------------------------------ host log

interface LogLine {
  readonly at: number;
  readonly msg: string;
  readonly fields: Record<string, unknown>;
}

function hostLog(dataDir: string, from: number): LogLine[] {
  const file = join(dataDir, 'logs', 'host.log');
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .filter((line) => line.startsWith('{'))
    .map(
      (line) => JSON.parse(line) as { time: string; msg: string; fields?: Record<string, unknown> },
    )
    .map((entry) => ({ at: Date.parse(entry.time), msg: entry.msg, fields: entry.fields ?? {} }))
    .filter((entry) => entry.at >= from - 5);
}

// ------------------------------------------------------------ pictures

const shotsDir = values.shots === undefined ? null : resolve(values.shots);
if (shotsDir !== null) mkdirSync(shotsDir, { recursive: true });

/** The window as the screen shows it. */
async function shot(app: ElectronApplication, page: Page, name: string): Promise<void> {
  if (shotsDir === null) return;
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
  const file = join(shotsDir, `${name}.png`);
  if (png === null) await page.screenshot({ path: file });
  else writeFileSync(file, Buffer.from(png, 'base64'));
  say(`  picture ${name}`);
}

// ------------------------------------------------------------- one take

interface Build {
  readonly label: string;
  readonly appDir?: string;
}

interface Take {
  readonly repo: string;
  readonly place: string;
  readonly spare: string;
  readonly take: number;
  readonly build: string;
  readonly restLoad: number;
  readonly sendLoad: number;
  /** After Send, in milliseconds: the message, the first line of what happens, the tool. */
  readonly send: Record<string, number | null>;
  /** How long the copy made ahead took, by step (the host's own figures). */
  readonly making: Record<string, unknown> | null;
  readonly lines: readonly { text: string; at: number }[];
  readonly host: readonly { msg: string; afterSend: number; fields: Record<string, unknown> }[];
  /** What the thread's folder holds and what the window shows of it. */
  readonly seen: Record<string, unknown>;
}

const live = values.live ?? null;
// A real tool runs only away from the person's own home, and only on a model it gives away.
if (live !== null && (values.home === undefined || values.model === undefined)) {
  throw new Error('a live take needs --home (a scratch home) and --model (a free model)');
}
const MESSAGE = values.prompt;
const body = (page: Page) => page.locator('#dock-body');
const tab = (page: Page, kind: string) => page.locator(`.dock-tab[data-kind="${kind}"]`);

async function quit(app: ElectronApplication): Promise<void> {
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

/** Every home variable of a tool moved into a scratch folder, so nothing of the person's is read. */
function scratchHome(): Record<string, string> {
  if (values.home === undefined) return {};
  const home = resolve(values.home);
  const env: Record<string, string> = {
    HOME: home,
    USERPROFILE: home,
    APPDATA: join(home, 'AppData', 'Roaming'),
    LOCALAPPDATA: join(home, 'AppData', 'Local'),
    XDG_CONFIG_HOME: join(home, '.config'),
    XDG_DATA_HOME: join(home, '.local', 'share'),
    XDG_CACHE_HOME: join(home, '.cache'),
    XDG_STATE_HOME: join(home, '.local', 'state'),
  };
  for (const folder of Object.values(env)) mkdirSync(folder, { recursive: true });
  return env;
}

/** The model a live take runs on, as its picker names it. */
let chosenModel = '';

async function chooseModel(page: Page): Promise<void> {
  if (values.model === undefined) return;
  const model = page.locator('.code-main [data-control="model"]');
  await model.waitFor({ timeout: 120_000 });
  await model.click();
  const picker = page.locator('.composer-picker');
  await picker.waitFor();
  // Each option carries the model's own id: a real turn is spent only on one the tool gives away.
  const options = await picker.getByRole('option').evaluateAll((rows) =>
    rows.map((row) => ({
      id: row.getAttribute('data-option') ?? '',
      name: (row.textContent ?? '').trim(),
    })),
  );
  say(`  models: ${options.map((option) => `${option.name} [${option.id}]`).join(' | ')}`);
  const wanted = values.model.toLowerCase();
  const found = options.find(
    (option) => option.id.toLowerCase().includes(wanted) && /free$/i.test(option.id),
  );
  if (found === undefined) throw new Error(`no free model whose id holds "${values.model}"`);
  chosenModel = found.id;
  await picker.locator(`[role="option"][data-option="${found.id}"]`).first().click();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(1000);
  say(`  chosen: ${(await model.getAttribute('aria-label')) ?? ''}`);
}

async function take(
  repo: Repo,
  place: 'copy' | 'folder',
  spare: 'ready' | 'none',
  index: number,
  build: Build,
): Promise<Take> {
  tidy(repo);
  dirty(repo);
  const tag = `${build.label}-${repo.shape.key}-${place}-${spare}`;
  const dataDir = join(WORK, `data-${tag}-${index}`);
  rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  mkdirSync(dataDir, { recursive: true });
  const restLoad = await machineLoad(1500);
  const { app, page } = await launchApp({
    ...(build.appDir === undefined ? {} : { appDir: build.appDir }),
    dataDir,
    settings: {
      'appearance.theme': 'dark',
      'appearance.material': 'translucent',
      'appearance.accent': 'custom',
      'appearance.accentColor': '#e07a3f',
      'appearance.backdropColor': 'accent',
      'sessions.writerProvider': 'demo',
      ...(live === null ? {} : { 'code.lastProvider': live }),
    },
    env: {
      ...gitEnv,
      ...scratchHome(),
      // Nothing is downloaded on this machine, whatever a press starts.
      npm_config_offline: 'true',
      npm_config_cache: join(WORK, 'npm-cache-empty'),
      ...(live === null ? {} : { COMPLOT_PROVIDERS: `demo,${live}` }),
    },
  });
  try {
    page.on('pageerror', (error) => say(`  PAGE ERROR: ${error.message}`));
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      win?.unmaximize();
      win?.setBounds({ x: 0, y: 0, width: 1920, height: 1032 });
      win?.focus();
    });
    await page.locator('.code-main [role="textbox"]').waitFor({ timeout: 30_000 });
    await app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = (async () => ({
        canceled: false,
        filePaths: [folder],
      })) as typeof dialog.showOpenDialog;
    }, repo.root);
    await page.waitForTimeout(live === null ? 3000 : 8000);

    // ---- the project
    const added = Date.now();
    await page.locator('.code-side').getByRole('button', { name: 'Add project' }).first().click();
    await page
      .locator(`.code-main [data-control="project"][aria-label$=": ${repo.shape.name}"]`)
      .waitFor({ timeout: 60_000 });
    const workspace = page.locator('.code-main [data-control="workspace"]');
    await workspace.waitFor({ timeout: 60_000 });
    const wanted = place === 'copy' ? 'New worktree' : 'Project folder';
    if (!((await workspace.getAttribute('aria-label')) ?? '').endsWith(wanted)) {
      await workspace.click();
      await page.getByRole('menuitemradio', { name: wanted }).click();
      await page
        .locator(`.code-main [data-control="workspace"][aria-label$="${wanted}"]`)
        .waitFor();
    }
    const baseControl = page.locator('.code-main [data-control="branch"]');
    const baseFirst =
      place === 'copy'
        ? await baseControl.getAttribute('aria-label', { timeout: 10_000 }).catch(() => null)
        : null;
    if (live !== null) await chooseModel(page);

    const spareLine = (): LogLine | undefined =>
      hostLog(dataDir, added).find((entry) => entry.msg === 'spare worktree ready');
    if (place === 'copy' && spare === 'ready') {
      const deadline = Date.now() + 5 * 60_000;
      while (spareLine() === undefined && Date.now() < deadline) await page.waitForTimeout(100);
      // A person reads the screen for a moment before typing.
      await page.waitForTimeout(1500);
    }
    // A second message is written while the copy is made: no picture holds the first one back.
    const early = shotsDir !== null && index === 1 && values.second === undefined;
    if (early) await shot(app, page, `${tag}-0-new-thread`);
    // What the control said first and what it says when the person sends: the same, or it guessed.
    const baseNow =
      place === 'copy' ? await baseControl.getAttribute('aria-label').catch(() => null) : null;
    const base = baseNow === baseFirst ? baseNow : `${baseFirst} -> ${baseNow}`;

    // ---- the first message
    const editor = page.locator('.code-main [role="textbox"]');
    await editor.focus();
    await page.keyboard.insertText(MESSAGE);
    await arm(page, [
      { name: 'message', selector: '.code-main .th-item[data-kind="user"]' },
      {
        name: 'line',
        selector:
          '.code-main .code-prep-text, .code-main [data-prep-step], .code-main .th-item[data-kind="working"]',
      },
      { name: 'working', selector: '.code-main .th-item[data-kind="working"]' },
      {
        name: 'output',
        selector:
          '.code-main .th-item[data-kind="text"], .code-main .th-item[data-kind="work"], .code-main .th-item[data-kind="request"], .code-main .th-item[data-kind="notice"]',
      },
      { name: 'ended', selector: '.code-main .th-item[data-kind="footer"]' },
    ]);
    const sendLoad = machineSample();
    await page.keyboard.press('Enter');
    if (early) {
      await page.waitForTimeout(250);
      await shot(app, page, `${tag}-1-sent`);
      if (spare === 'none' && place === 'copy') {
        await page.waitForTimeout(900);
        await shot(app, page, `${tag}-2-making`);
      } else if (live !== null && place === 'copy') {
        // A real tool takes seconds to start: the copy's steps are done, the tool's is running.
        await page.waitForTimeout(1200);
        await shot(app, page, `${tag}-2-starting`);
      }
    }
    let waitingShown: string | null = null;
    if (values.second !== undefined) {
      // As a person does: the first message is on screen, then the next one is written.
      await page.locator('.code-main .th-item[data-kind="user"]').first().waitFor();
      await page.waitForTimeout(400);
      await page.keyboard.insertText(values.second);
      await page.keyboard.press('Enter');
      await page
        .locator('.code-main .th-status')
        .filter({ hasText: /1/ })
        .first()
        .waitFor({ timeout: 3000 })
        .catch(() => undefined);
      await page.waitForTimeout(200);
      waitingShown = (
        (await page
          .locator('.code-main .th-status')
          .first()
          .textContent()
          .catch(() => null)) ?? ''
      ).trim();
      await shot(app, page, `${tag}-2b-waiting`);
    }
    await waitMark(page, 'output', live === null ? 5 * 60_000 : 8 * 60_000);
    const sendLoadNow = sendLoad();
    await waitMark(page, 'ended', live === null ? 60_000 : 5 * 60_000);
    if (live !== null) {
      // Every real turn is one line of the tree's ledger.
      appendFileSync(
        join(ROOT, '.tmp', 'live-ledger.jsonl'),
        `${JSON.stringify({
          at: new Date().toISOString(),
          section: 'code',
          tool: live,
          model: chosenModel,
          step: tag,
          prompt: MESSAGE,
          why: 'one real turn in a new thread whose copy was made from the branch the project folder is on',
          turns: 1,
        })}\n`,
      );
    }
    const sent = await marks(page);
    const host = hostLog(dataDir, sent.at0)
      .filter((line) =>
        /^(worktree prepared|worktree created|spare|branch renamed|session opened|uncommitted|environment)/.test(
          line.msg,
        ),
      )
      .map((line) => ({ msg: line.msg, afterSend: line.at - sent.at0, fields: line.fields }));
    const send: Record<string, number | null> = {
      cleared: sent.marks.cleared ?? null,
      message: sent.marks.message ?? null,
      line: sent.marks.line ?? null,
      working: sent.marks.working ?? null,
      toolStarted: host.find((line) => line.msg === 'session opened')?.afterSend ?? null,
      output: sent.marks.output ?? null,
      ended: sent.marks.ended ?? null,
    };

    // ---- what the thread's folder holds, and what the window shows of it
    const seen: Record<string, unknown> = { base };
    const folder = place === 'copy' ? threadWorktree(repo) : repo.root;
    if (folder !== null && existsSync(folder)) {
      const names = readdirSync(folder).filter((name) => name !== '.git');
      seen.entries = names.length;
      seen.packageJson = names.includes('package.json');
      seen.envFiles = names.filter((name) => name.startsWith('.env')).length;
      seen.nodeModules = names.includes('node_modules');
      seen.editCarried =
        existsSync(join(folder, EDITED)) &&
        readFileSync(join(folder, EDITED), 'utf8').includes('edited by the person');
      seen.newFileCarried = names.includes(NEW_FILE);
      seen.folderLeaf = folder.split(/[\\/]/).at(-1);
      seen.head = git(folder, 'log', '-1', '--format=%s').trim();
      seen.branch = git(folder, 'branch', '--show-current').trim();
    }
    await page.waitForTimeout(600);
    if ((await tab(page, 'files').count()) === 0) {
      const toggle = page.getByRole('button', { name: 'Toggle side panel' }).first();
      const branchWord = page.locator('.code-main [data-control="place-branch"]').first();
      if ((await toggle.count()) > 0) await toggle.click().catch(() => undefined);
      else if ((await branchWord.count()) > 0) await branchWord.click().catch(() => undefined);
      await page.waitForTimeout(800);
    }
    seen.deviceTab = (await tab(page, 'device').count()) > 0;
    if ((await tab(page, 'files').count()) > 0) {
      await tab(page, 'files').first().click();
      await page.locator('.df-root .dock-bar').waitFor({ timeout: 10_000 });
      await page
        .locator('.df-root [role="treeitem"]')
        .first()
        .waitFor({ timeout: 10_000 })
        .catch(() => undefined);
      await page.waitForTimeout(300);
      seen.filesTitle = (await page.locator('.df-root .dock-bar').first().textContent())?.trim();
      seen.filesRows = await page.locator('.df-root [role="treeitem"]').count();
      if (index === 1) await shot(app, page, `${tag}-3-files`);
    }
    seen.placeRow = (
      await page
        .locator('.code-main .composer-under-place')
        .first()
        .textContent()
        .catch(() => null)
    )?.trim();
    if (values.second !== undefined) {
      // The second message went to the tool after the first, in its turn.
      await page
        .locator('.code-main .th-item[data-kind="user"]')
        .nth(1)
        .waitFor({ timeout: 60_000 })
        .catch(() => undefined);
      seen.waitingShown = waitingShown;
      seen.messages = (
        await page.locator('.code-main .th-item[data-kind="user"]').allTextContents()
      ).map((text) => text.trim());
    }
    // biome-ignore lint/performance/useDomNodeTextContent: the rendered text is what the person reads
    const everything = (await page.locator('body').innerText()).replace(/\s+/g, ' ');
    // The copy's folder is the app's own: neither its old name nor its name now is on screen.
    seen.rawFolderNameOnScreen =
      /\bwork-[0-9a-f]{6}\b/.test(everything) ||
      (place === 'copy' &&
        typeof seen.folderLeaf === 'string' &&
        everything.includes(seen.folderLeaf));
    if (seen.deviceTab === true) {
      await tab(page, 'device').first().click();
      await page.waitForTimeout(800);
      if (index === 1) await shot(app, page, `${tag}-4-device`);
      if (values.device && place === 'copy') {
        // Where Start would stand: a copy without its packages offers the install instead.
        // Nothing is pressed: the proof stops at the offer.
        await page.waitForTimeout(900);
        seen.installOffer =
          (await body(page).getByRole('button', { name: 'Install dependencies' }).count()) > 0;
        seen.startOffered = (await body(page).getByRole('button', { name: 'Start' }).count()) > 0;
        // biome-ignore lint/performance/useDomNodeTextContent: the rendered text is what the person reads
        seen.deviceWords = (await body(page).innerText()).replace(/\s+/g, ' ').slice(0, 200);
        if (index === 1) await shot(app, page, `${tag}-5-device-offer`);
      }
    }
    const made = spareLine();
    return {
      repo: repo.shape.key,
      place,
      spare,
      take: index,
      build: build.label,
      restLoad,
      sendLoad: sendLoadNow,
      send,
      making: made === undefined ? null : { ...made.fields, readyAfterAdd: made.at - added },
      lines: sent.lines,
      host,
      seen,
    };
  } finally {
    await quit(app);
    try {
      removeDir(dataDir);
    } catch (error) {
      say(`  the data folder stayed: ${String(error)}`);
    }
    tidy(repo);
  }
}

// ----------------------------------------------------------------- run

const median = (list: readonly (number | null)[]): number | null => {
  const numbers = list.filter((value): value is number => value !== null).sort((a, b) => a - b);
  if (numbers.length === 0) return null;
  return numbers[Math.floor(numbers.length / 2)] ?? null;
};

if (!values['no-build']) buildApp();
const repos = values.repos.split(',').map((key) => {
  const shape = SHAPES[key.trim()];
  if (shape === undefined) throw new Error(`unknown repository ${key}`);
  return makeRepo(shape);
});
const places = values.places.split(',').map((entry) => entry.trim()) as ('copy' | 'folder')[];
const spares = values.spares.split(',').map((entry) => entry.trim()) as ('ready' | 'none')[];
for (const leftover of readdirSync(WORK).filter((entry) => entry.startsWith('data-'))) {
  rmSync(join(WORK, leftover), { recursive: true, force: true, maxRetries: 3 });
}

const builds: readonly Build[] =
  values.against === undefined
    ? [{ label: values.label }]
    : values['against-only']
      ? [{ label: 'before', appDir: resolve(values.against) }]
      : [{ label: 'before', appDir: resolve(values.against) }, { label: values.label }];
const takes: Take[] = [];
for (const repo of repos) {
  for (const place of places) {
    // In the project folder there is no copy to have ready or not.
    for (const spare of place === 'folder' ? (['ready'] as const) : spares) {
      for (let index = 1; index <= TAKES; index++) {
        for (const build of builds) {
          say(
            `${repo.shape.name}, ${place}, copy made ahead ${spare}, take ${index}, ${build.label}`,
          );
          const result = await take(repo, place, spare, index, build);
          takes.push(result);
          say(`  machine at rest ${result.restLoad} %, sending ${result.sendLoad} %`);
          say(`  send ${JSON.stringify(result.send)}`);
          if (result.making !== null) say(`  made ahead ${JSON.stringify(result.making)}`);
          say(
            `  said ${result.lines.map((entry) => `${entry.at} ${entry.text || '(nothing)'}`).join(' > ')}`,
          );
          for (const line of result.host) {
            say(`  host +${line.afterSend} ms ${line.msg} ${JSON.stringify(line.fields)}`);
          }
          say(`  seen ${JSON.stringify(result.seen)}`);
        }
      }
    }
  }
}

say(`\nmedians (${TAKES} takes)`);
const keys = ['cleared', 'message', 'line', 'working', 'toolStarted', 'output'] as const;
for (const repo of repos) {
  for (const place of places) {
    for (const spare of place === 'folder' ? (['ready'] as const) : spares) {
      for (const build of builds) {
        const mine = takes.filter(
          (entry) =>
            entry.repo === repo.shape.key &&
            entry.place === place &&
            entry.spare === spare &&
            entry.build === build.label,
        );
        if (mine.length === 0) continue;
        const row = keys
          .map((key) => `${key} ${median(mine.map((entry) => entry.send[key] ?? null))}`)
          .join(', ');
        const load = `${Math.min(...mine.map((entry) => entry.sendLoad))}–${Math.max(...mine.map((entry) => entry.sendLoad))} %`;
        say(
          `${repo.shape.name} ${place}${place === 'copy' ? ` (made ahead: ${spare})` : ''} ${build.label}: ${row} ms (machine ${load})`,
        );
      }
    }
  }
}

if (values.out !== undefined) {
  const out = resolve(values.out);
  writeFileSync(out, `${JSON.stringify({ label: values.label, takes }, null, 2)}\n`);
  say(`written to ${out}`);
}
