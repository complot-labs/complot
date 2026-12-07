/**
 * Times the two waits of the Code section in the real built app, step by step:
 * adding a project until it is usable, and the first message of a thread in a
 * new worktree until the turn has started. Two repositories are made once under
 * `.tmp/speed/` (a small one and a large one, each with a bare repository on the
 * same disk as its remote, so a fetch is real and offline) and kept for later
 * runs; every take starts the app on a fresh data folder there.
 *
 *   node scripts/speed-measure.ts [--no-build] [--takes 3] [--repos small,large] [--label before]
 *   node scripts/speed-measure.ts --live claude --model "Claude Haiku 4.5" --repos small --takes 1
 *
 * What the window shows is timed in the page (a mutation observer stamps the
 * moment each thing first appears, against the moment of the click or the key);
 * what the host does is read from its own log lines. Each reading is printed
 * with the load of the whole machine meanwhile. The scripted tool does all the
 * app's own work; `--live <id>` sends the message to that installed tool (one
 * word, its cheapest model) and is written to `.tmp/live-ledger.jsonl`: run it
 * by hand, never from a test. Takes the heavy-work lock of the shared machine.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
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
    takes: { type: 'string', default: '3' },
    repos: { type: 'string', default: 'small,large' },
    label: { type: 'string', default: 'reading' },
    /** Seconds between the screen being ready and Send, as a person typing; `0` sends at once. */
    pause: { type: 'string', default: '8' },
    live: { type: 'string' },
    model: { type: 'string' },
    level: { type: 'string' },
    prompt: { type: 'string', default: 'Hello' },
    why: { type: 'string', default: 'time from Send until the installed tool answers' },
    out: { type: 'string' },
    /** Makes the repositories again. */
    fresh: { type: 'boolean', default: false },
    /** Large repository size (files across folders, commits). */
    files: { type: 'string', default: '30000' },
    commits: { type: 'string', default: '300' },
    /** Writes every host log line after Send to `.tmp/speed/trace-<label>-<repo>-<take>.txt`. */
    trace: { type: 'boolean', default: false },
    /** Waits until the worktree made ahead is ready before typing (the app as it is after a while). */
    'wait-spare': { type: 'boolean', default: false },
    /**
     * Another build (a folder with its package.json and out/): each take runs it
     * first, labelled `before`, then this one, back to back on the same machine.
     */
    against: { type: 'string' },
  },
});
const TAKES = Math.max(1, Number(values.takes));
const PAUSE_MS = Math.max(0, Number(values.pause) * 1000);
const live = values.live ?? null;
if (live !== null && (!/^[a-z]+$/.test(live) || values.model === undefined)) {
  process.stderr.write('--live needs a tool id and --model "<label>"\n');
  process.exit(2);
}
const say = (text: string): void => void process.stdout.write(`${text}\n`);

// ------------------------------------------------------------- the lock

const LOCK = 'D:/Complot/research/tmp/heavy.lock';
const lockText = (): string => {
  try {
    return readFileSync(LOCK, 'utf8');
  } catch {
    return '';
  }
};
// Already held by this lane (a batch run under one lock): left to its holder.
const held = lockText().startsWith('scope-speed');
if (!held && existsSync(LOCK) && Date.now() - statSync(LOCK).mtimeMs < 30 * 60_000) {
  say(`The heavy-work lock is taken: ${lockText().trim()}`);
  process.exit(3);
}
if (!held) {
  mkdirSync('D:/Complot/research/tmp', { recursive: true });
  writeFileSync(LOCK, `scope-speed, speed-measure ${values.label}, ${new Date().toISOString()}\n`);
  process.on('exit', () => {
    if (lockText().startsWith('scope-speed')) rmSync(LOCK, { force: true });
  });
}
process.on('SIGINT', () => process.exit(130));

// ------------------------------------------------------- the repositories

const WORK = join(ROOT, '.tmp', 'speed');
const REPOS = join(WORK, 'repos');
const config = join(WORK, 'gitconfig');
mkdirSync(REPOS, { recursive: true });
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

interface RepoSpec {
  readonly key: 'small' | 'large';
  readonly name: string;
  readonly files: number;
  readonly folders: number;
  readonly commits: number;
}

const SPECS: Record<string, RepoSpec> = {
  small: { key: 'small', name: 'speed-small', files: 12, folders: 3, commits: 20 },
  large: {
    key: 'large',
    name: 'speed-large',
    files: Number(values.files),
    folders: Math.max(1, Math.round(Number(values.files) / 50)),
    commits: Number(values.commits),
  },
};
const BRANCHES = ['feature/search', 'feature/export', 'release/1.0', 'fix/login'];

function fileText(index: number, version: number): string {
  const lines: string[] = [];
  for (let line = 0; line < 24; line++) {
    lines.push(
      `export const value_${index}_${line} = ${(index * 7919 + line * 104729 + version) % 1000003};`,
    );
  }
  return `${lines.join('\n')}\n`;
}

function filePath(spec: RepoSpec, index: number): string {
  const folder = index % spec.folders;
  return `pkg${folder % 60}/part${Math.floor(folder / 60)}/module_${index}.ts`;
}

/** One stream for `git fast-import`: the whole tree, then small commits, then a few branches. */
function history(spec: RepoSpec): Buffer {
  const parts: Buffer[] = [];
  const push = (text: string): void => void parts.push(Buffer.from(text, 'utf8'));
  const data = (text: string): void => {
    const bytes = Buffer.from(text, 'utf8');
    push(`data ${bytes.length}\n`);
    parts.push(bytes);
    push('\n');
  };
  let when = 1_700_000_000;
  const commit = (ref: string, mark: number, from: number | null, message: string): void => {
    when += 600;
    push(`commit ${ref}\nmark :${mark}\n`);
    push(`author Test Person <person@example.invalid> ${when} +0000\n`);
    push(`committer Test Person <person@example.invalid> ${when} +0000\n`);
    data(message);
    if (from !== null) push(`from :${from}\n`);
  };
  commit('refs/heads/main', 1, null, 'Initial commit');
  const inline = (path: string, text: string): void => {
    push(`M 100644 inline ${path}\n`);
    data(text);
  };
  inline('README.md', `# ${spec.name}\n`);
  inline(
    'package.json',
    '{ "name": "speed", "private": true, "scripts": { "test": "node -v" } }\n',
  );
  for (let index = 0; index < spec.files; index++)
    inline(filePath(spec, index), fileText(index, 0));
  for (let step = 1; step <= spec.commits; step++) {
    commit('refs/heads/main', step + 1, step, `Change ${step}`);
    for (let touch = 0; touch < 3; touch++) {
      const index = (step * 37 + touch * 101) % spec.files;
      inline(filePath(spec, index), fileText(index, step));
    }
  }
  BRANCHES.forEach((branch, at) => {
    const base = Math.max(1, Math.round(((at + 1) * spec.commits) / (BRANCHES.length + 1)));
    const mark = spec.commits + 10 + at;
    commit(`refs/heads/${branch}`, mark, base, `Work on ${branch}`);
    inline(`notes/${branch.replace('/', '-')}.md`, `${branch}\n`);
  });
  return Buffer.concat(parts);
}

interface Repo {
  readonly spec: RepoSpec;
  readonly root: string;
  readonly bare: string;
}

function makeRepo(spec: RepoSpec): Repo {
  const root = join(REPOS, spec.name);
  const bare = join(REPOS, `${spec.name}.git`);
  const marker = join(REPOS, `${spec.name}.json`);
  const wanted = JSON.stringify(spec);
  if (!values.fresh && existsSync(marker) && readFileSync(marker, 'utf8') === wanted) {
    return { spec, root, bare };
  }
  for (const folder of [root, bare]) {
    rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  const started = performance.now();
  mkdirSync(root, { recursive: true });
  git(root, 'init', '--quiet', '--initial-branch=main');
  const imported = spawnSync('git', ['fast-import', '--quiet'], {
    cwd: root,
    env: { ...process.env, ...gitEnv },
    input: history(spec),
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (imported.status !== 0) throw new Error(`fast-import failed: ${imported.stderr}`);
  git(root, 'reset', '--quiet', '--hard', 'main');
  mkdirSync(bare, { recursive: true });
  git(bare, 'init', '--quiet', '--bare', '--initial-branch=main');
  git(root, 'remote', 'add', 'origin', bare);
  git(root, 'push', '--quiet', '--all', 'origin');
  git(root, 'fetch', '--quiet', 'origin');
  git(root, 'branch', '--quiet', '--set-upstream-to=origin/main', 'main');
  git(root, 'remote', 'set-head', 'origin', 'main');
  writeFileSync(marker, wanted);
  say(
    `made ${spec.name}: ${spec.files} files in ${spec.folders} folders, ${spec.commits + 1} commits, ${BRANCHES.length + 1} branches, in ${Math.round(performance.now() - started)} ms`,
  );
  return { spec, root, bare };
}

/** What the person left uncommitted in the project folder: a few edits and new files. */
function dirty(repo: Repo): void {
  const edits = repo.spec.key === 'large' ? 5 : 1;
  for (let index = 0; index < edits; index++) {
    const path = join(repo.root, filePath(repo.spec, index));
    writeFileSync(path, `${fileText(index, 0)}// edited by the person\n`);
  }
  writeFileSync(join(repo.root, 'scratch-notes.md'), 'Not committed yet.\n');
}

/** Puts the repository back as it was made: no worktree, no branch of an earlier take. */
function tidy(repo: Repo): void {
  // Worktrees an earlier take left (an app that did not finish, one still locked) go first.
  const others = git(repo.root, 'worktree', 'list', '--porcelain')
    .split(/\r?\n/)
    .filter((line) => line.startsWith('worktree '))
    .map((line) => line.slice('worktree '.length).trim())
    .slice(1);
  for (const path of others) {
    try {
      git(repo.root, 'worktree', 'remove', '--force', '--force', path);
    } catch {
      rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
    }
  }
  git(repo.root, 'worktree', 'prune');
  const keep = new Set(['main', ...BRANCHES]);
  const branches = git(repo.root, 'for-each-ref', '--format=%(refname:short)', 'refs/heads')
    .split(/\r?\n/)
    .filter((name) => name !== '' && !keep.has(name));
  if (branches.length > 0) git(repo.root, 'branch', '--quiet', '-D', ...branches);
  git(
    repo.root,
    'update-ref',
    'refs/remotes/origin/main',
    git(repo.bare, 'rev-parse', 'main').trim(),
  );
}

// ------------------------------------------------------------- the page

interface Watch {
  readonly name: string;
  readonly selector: string;
  /** The element's text or label must contain this. */
  readonly text?: string;
  /** The editor must hold the caret as well. */
  readonly focused?: boolean;
}

/** Stamps, in the page, when each watched thing first appears after the start event. */
async function arm(page: Page, start: 'click' | 'enter', watches: readonly Watch[]): Promise<void> {
  await page.evaluate(
    ({ start, watches }) => {
      type Marks = { t0: number | null; at0: number | null; marks: Record<string, number> };
      const state: Marks = { t0: null, at0: null, marks: {} };
      (window as unknown as { __speed: Marks }).__speed = state;
      const prep: { text: string; at: number }[] = [];
      (window as unknown as { __speedPrep: typeof prep }).__speedPrep = prep;
      const check = (): void => {
        if (state.t0 === null) return;
        const now = performance.now() - state.t0;
        for (const watch of watches) {
          if (state.marks[watch.name] !== undefined) continue;
          const found = [...document.querySelectorAll(watch.selector)].some((element) => {
            if (element.getClientRects().length === 0) return false;
            if (watch.text !== undefined) {
              const said = `${element.getAttribute('aria-label') ?? ''} ${element.textContent ?? ''}`;
              if (!said.includes(watch.text)) return false;
            }
            if (watch.focused === true) {
              const editor = document.querySelector('.code-main [role="textbox"]');
              if (editor === null || !editor.contains(document.activeElement)) return false;
            }
            return true;
          });
          if (found) state.marks[watch.name] = Math.round(now);
        }
        const line = document.querySelector('.code-main .code-prep-text')?.textContent ?? '';
        if (line !== (prep.at(-1)?.text ?? '')) prep.push({ text: line, at: Math.round(now) });
      };
      const observer = new MutationObserver(check);
      observer.observe(document.documentElement, {
        subtree: true,
        childList: true,
        attributes: true,
        characterData: true,
      });
      document.addEventListener('focusin', check, true);
      const begin = (): void => {
        if (state.t0 !== null) return;
        state.t0 = performance.now();
        state.at0 = Date.now();
        queueMicrotask(check);
      };
      if (start === 'click') {
        document.addEventListener(
          'click',
          (event) => {
            if ((event.target as Element | null)?.closest('[data-speed-start]')) begin();
          },
          true,
        );
      } else {
        document.addEventListener(
          'keydown',
          (event) => {
            const editor = document.querySelector('.code-main [role="textbox"]');
            if (event.key === 'Enter' && editor?.contains(event.target as Node)) begin();
          },
          true,
        );
      }
    },
    { start, watches },
  );
}

async function marks(
  page: Page,
): Promise<{ at0: number; marks: Record<string, number>; prep: { text: string; at: number }[] }> {
  return page.evaluate(() => {
    const state = (
      window as unknown as {
        __speed: { at0: number | null; marks: Record<string, number> };
        __speedPrep: { text: string; at: number }[];
      }
    ).__speed;
    return {
      at0: state.at0 ?? 0,
      marks: { ...state.marks },
      prep: [...(window as unknown as { __speedPrep: { text: string; at: number }[] }).__speedPrep],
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

function spareReadyAfter(dataDir: string, from: number): number | null {
  const line = hostLog(dataDir, from).find((entry) => entry.msg === 'spare worktree ready');
  return line === undefined ? null : line.at - from;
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

// ------------------------------------------------------------- one take

interface Build {
  readonly label: string;
  readonly appDir?: string;
}

interface Take {
  readonly repo: string;
  readonly take: number;
  readonly build: string;
  /** The machine over 2 s before the app starts: what everything else costs. */
  readonly restLoad: number;
  readonly add: Record<string, number | null>;
  readonly addLoad: number;
  readonly send: Record<string, number | null>;
  readonly sendLoad: number;
  readonly prep: readonly { text: string; at: number }[];
  readonly host: readonly { msg: string; afterSend: number; fields: Record<string, unknown> }[];
}

const MESSAGE = live === null ? 'Explain the retry policy' : values.prompt;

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

/** Picks the live tool's model (and level) by the tool's own words, before the first message. */
async function chooseModel(page: Page): Promise<void> {
  if (values.model === undefined) return;
  const model = page.locator('.code-main [data-control="model"]');
  await model.waitFor({ timeout: 90_000 });
  await model.click();
  const picker = page.locator('.composer-picker');
  await picker.waitFor();
  const names = (await picker.getByRole('option').allTextContents()).map((text) => text.trim());
  say(`  models: ${names.join(' | ')}`);
  // The tool names its models itself: the one asked for, by its words in any form.
  const words = values.model.toLowerCase().split(/\s+/);
  const name =
    names.find((text) => text === values.model) ??
    names.find((text) => words.every((word) => text.toLowerCase().includes(word))) ??
    names.find((text) => words.slice(1).every((word) => text.toLowerCase().includes(word)));
  if (name === undefined) throw new Error(`no model named ${values.model}`);
  await picker.getByRole('option').filter({ hasText: name }).first().click();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(1500);
  if (values.level !== undefined) {
    if ((await picker.count()) === 0) await model.click();
    await picker.getByRole('radio', { name: values.level, exact: true }).click({ timeout: 5000 });
    await page.keyboard.press('Escape');
  }
  say(`  chosen: ${(await model.getAttribute('aria-label')) ?? ''}`);
}

async function take(repo: Repo, index: number, build: Build): Promise<Take> {
  tidy(repo);
  dirty(repo);
  const dataDir = join(WORK, `data-${build.label}-${repo.spec.key}-${index}`);
  rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  mkdirSync(dataDir, { recursive: true });
  const restLoad = await machineLoad(2000);
  const { app, page } = await launchApp({
    ...(build.appDir === undefined ? {} : { appDir: build.appDir }),
    dataDir,
    settings: {
      'appearance.theme': 'dark',
      'sessions.writerProvider': 'demo',
      ...(live === null ? {} : { 'code.lastProvider': live }),
    },
    env: {
      ...gitEnv,
      ...(live === null ? {} : { COMPLOT_PROVIDERS: `demo,${live}` }),
    },
  });
  try {
    page.on('pageerror', (error) => say(`  PAGE ERROR: ${error.message}`));
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      win?.unmaximize();
      win?.setSize(1280, 800);
      win?.center();
      win?.focus();
    });
    await page.locator('.code-main [role="textbox"]').waitFor({ timeout: 30_000 });
    await app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = (async () => ({
        canceled: false,
        filePaths: [folder],
      })) as typeof dialog.showOpenDialog;
    }, repo.root);
    // The app settles after it starts (fonts, the tools' first look) before anything is timed.
    await page.waitForTimeout(live === null ? 4000 : 8000);

    // ---- add project
    const name = repo.spec.name;
    await arm(page, 'click', [
      { name: 'row', selector: '[data-project]', text: name },
      { name: 'composer', selector: '.code-main [data-control="project"]', text: `: ${name}` },
      {
        name: 'caret',
        selector: '.code-main [data-control="project"]',
        text: `: ${name}`,
        focused: true,
      },
      { name: 'workspace', selector: '.code-main [data-control="workspace"]' },
      { name: 'branch', selector: '.code-main [data-control="branch"]', text: 'main' },
      { name: 'status', selector: '.code-main .th-suggestion' },
    ]);
    const addButton = page
      .locator('.code-side')
      .getByRole('button', { name: 'Add project' })
      .first();
    await addButton.evaluate((element) => element.setAttribute('data-speed-start', ''));
    const addLoad = machineSample();
    await addButton.click();
    await waitMark(page, 'branch', 60_000);
    await waitMark(page, 'status', 30_000);
    // Branches are read when their menu opens: opened as soon as the control is there.
    const branchControl = page.locator('.code-main [data-control="branch"]');
    const opened = performance.now();
    await branchControl.click();
    await page.getByRole('menuitemradio').first().waitFor({ timeout: 30_000 });
    const branchesMs = Math.round(performance.now() - opened);
    await page.keyboard.press('Escape');
    const added = await marks(page);
    const addLoadNow = addLoad();
    const add: Record<string, number | null> = {
      row: added.marks.row ?? null,
      composer: added.marks.composer ?? null,
      caret: added.marks.caret ?? null,
      workspace: added.marks.workspace ?? null,
      branch: added.marks.branch ?? null,
      status: added.marks.status ?? null,
      branchList: branchesMs,
    };
    const detected = hostLog(dataDir, added.at0).find((line) => line.msg === 'project detected');
    add.hostDetect = typeof detected?.fields.ms === 'number' ? detected.fields.ms : null;
    // The worktree made ahead, when the build has one: how long after the click it was ready.
    const spareReady = (): number | null => {
      const line = hostLog(dataDir, added.at0).find(
        (entry) => entry.msg === 'spare worktree ready',
      );
      return line === undefined ? null : line.at - added.at0;
    };
    if (values['wait-spare']) {
      const deadline = Date.now() + 10 * 60_000;
      while (spareReady() === null && Date.now() < deadline) await page.waitForTimeout(250);
    }
    add.spareReady = spareReady();

    // ---- the first message, in a new worktree
    await page.getByRole('button', { name: 'Workspace: New worktree' }).waitFor();
    if (live !== null) await chooseModel(page);
    const editor = page.locator('.code-main [role="textbox"]');
    // Focused, not clicked: a click lands on whatever moved under it (a suggestion
    // that starts a thread of its own did, once, with an installed tool).
    await editor.focus();
    await page.keyboard.type(MESSAGE);
    if (PAUSE_MS > 0) await page.waitForTimeout(PAUSE_MS);
    const typed = (await editor.textContent())?.trim() ?? '';
    const started = await page.locator('.code-main .th-item[data-kind="user"]').count();
    if (typed !== MESSAGE || started > 0) {
      // What the app did on its own is kept, to be read and written down by hand.
      writeFileSync(
        join(WORK, `refused-${build.label}-${repo.spec.key}-${index}.txt`),
        hostLog(dataDir, 0)
          .map((line) => `${line.at} ${line.msg} ${JSON.stringify(line.fields).slice(0, 200)}`)
          .join('\n'),
      );
      throw new Error(
        `not sent: the box holds "${typed}", ${started} message(s) already on screen`,
      );
    }
    await arm(page, 'enter', [
      { name: 'message', selector: '.code-main .th-item[data-kind="user"]' },
      { name: 'running', selector: '.code-main .th-item[data-kind="working"]' },
      {
        name: 'output',
        selector:
          '.code-main .th-item[data-kind="text"], .code-main .th-item[data-kind="work"], .code-main .th-item[data-kind="request"], .code-main .th-item[data-kind="notice"]',
      },
      { name: 'ended', selector: '.code-main .th-item[data-kind="footer"]' },
    ]);
    const sendLoad = machineSample();
    await page.keyboard.press('Enter');
    // A worktree of the large repository on a busy machine can take minutes.
    await waitMark(page, 'running', 10 * 60_000);
    await waitMark(page, 'output', live === null ? 60_000 : 180_000);
    const sendLoadNow = sendLoad();
    await waitMark(page, 'ended', live === null ? 60_000 : 180_000);
    const sent = await marks(page);
    const send: Record<string, number | null> = {
      message: sent.marks.message ?? null,
      running: sent.marks.running ?? null,
      output: sent.marks.output ?? null,
      ended: sent.marks.ended ?? null,
    };
    const host = hostLog(dataDir, sent.at0)
      .filter((line) =>
        /^(worktree prepared|worktree created|spare|first message|branch renamed|session opened)/.test(
          line.msg,
        ),
      )
      .map((line) => ({ msg: line.msg, afterSend: line.at - sent.at0, fields: line.fields }));
    // The turn started: the session is open and the message handed to the tool, in the worktree.
    send.started = host.find((line) => line.msg === 'session opened')?.afterSend ?? null;
    if (add.spareReady === null) add.spareReady = spareReadyAfter(dataDir, added.at0);
    if (values.trace) {
      writeFileSync(
        join(WORK, `trace-${build.label}-${repo.spec.key}-${index}.txt`),
        hostLog(dataDir, 0)
          .map(
            (line) =>
              `${String(line.at - sent.at0).padStart(7)} ${line.msg} ${JSON.stringify(line.fields).slice(0, 200)}`,
          )
          .join('\n'),
      );
    }
    // The scripted tool rehearses a live take; only an installed tool's turn is written down.
    if (live !== null && live !== 'demo') {
      appendFileSync(
        join(ROOT, '.tmp', 'live-ledger.jsonl'),
        `${JSON.stringify({
          at: new Date().toISOString(),
          section: 'code',
          tool: live,
          model: values.model ?? null,
          level: values.level ?? null,
          step: `speed-${build.label}-${repo.spec.key}`,
          prompt: MESSAGE,
          why: values.why,
          result: `running ${send.running} ms, first output ${send.output} ms after Send`,
          turns: 1,
        })}\n`,
      );
    }
    return {
      repo: repo.spec.key,
      take: index,
      build: build.label,
      restLoad,
      add,
      addLoad: addLoadNow,
      send,
      sendLoad: sendLoadNow,
      prep: sent.prep,
      host,
    };
  } finally {
    await quit(app);
    try {
      removeDir(dataDir);
    } catch (error) {
      say(`  the data folder stayed: ${String(error)}`);
    }
    git(repo.root, 'checkout', '--quiet', '--', '.');
    rmSync(join(repo.root, 'scratch-notes.md'), { force: true });
  }
}

// ----------------------------------------------------------------- run

const median = (list: readonly (number | null)[]): number | null => {
  const numbers = list.filter((value): value is number => value !== null).sort((a, b) => a - b);
  if (numbers.length === 0) return null;
  return numbers[Math.floor(numbers.length / 2)] ?? null;
};

if (!values['no-build']) buildApp();
const wanted = values.repos.split(',').map((key) => key.trim());
const repos = wanted.map((key) => {
  const spec = SPECS[key];
  if (spec === undefined) throw new Error(`unknown repository ${key}`);
  return makeRepo(spec);
});
for (const leftover of readdirSync(WORK).filter((entry) => entry.startsWith('data-'))) {
  rmSync(join(WORK, leftover), { recursive: true, force: true, maxRetries: 3 });
}

const builds: readonly Build[] =
  values.against === undefined
    ? [{ label: values.label }]
    : [{ label: 'before', appDir: resolve(values.against) }, { label: values.label }];
const takes: Take[] = [];
for (const repo of repos) {
  for (let index = 1; index <= TAKES; index++) {
    for (const build of builds) {
      say(`${repo.spec.name}, take ${index}, ${build.label}`);
      const result = await take(repo, index, build);
      takes.push(result);
      say(`  machine at rest ${result.restLoad} %`);
      say(`  add  ${JSON.stringify(result.add)}  machine ${result.addLoad} %`);
      say(`  send ${JSON.stringify(result.send)}  machine ${result.sendLoad} %`);
      say(
        `  line ${result.prep.map((entry) => `${entry.at} ${entry.text || '(none)'}`).join(' > ')}`,
      );
      for (const line of result.host) {
        say(`  host +${line.afterSend} ms ${line.msg} ${JSON.stringify(line.fields)}`);
      }
    }
  }
}

const waited = values['wait-spare'] ? ', worktree made ahead ready' : '';
say(`\nmedians (pause ${PAUSE_MS / 1000} s${waited}, ${TAKES} takes)`);
for (const repo of repos) {
  for (const build of builds) {
    const mine = takes.filter(
      (entry) => entry.repo === repo.spec.key && entry.build === build.label,
    );
    const row = (pick: (entry: Take) => Record<string, number | null>, keys: readonly string[]) =>
      keys
        .map((key) => `${key} ${median(mine.map((entry) => pick(entry)[key] ?? null))}`)
        .join(', ');
    const loads = (pick: (entry: Take) => number) =>
      `${Math.min(...mine.map(pick))}–${Math.max(...mine.map(pick))} %`;
    say(`${repo.spec.name}, ${build.label}: machine at rest ${loads((entry) => entry.restLoad)}`);
    say(
      `${repo.spec.name} add:  ${row((entry) => entry.add, ['hostDetect', 'row', 'composer', 'caret', 'workspace', 'branch', 'status', 'branchList', 'spareReady'])} ms (machine ${loads((entry) => entry.addLoad)})`,
    );
    say(
      `${repo.spec.name} send: ${row((entry) => entry.send, ['message', 'running', 'started', 'output', 'ended'])} ms (machine ${loads((entry) => entry.sendLoad)})`,
    );
  }
}

if (values.out !== undefined) {
  const out = resolve(values.out);
  writeFileSync(
    out,
    `${JSON.stringify({ label: values.label, pauseMs: PAUSE_MS, takes }, null, 2)}\n`,
  );
  say(`written to ${out}`);
}
