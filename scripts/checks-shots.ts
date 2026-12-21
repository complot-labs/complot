/**
 * The project's own checks in the real built app, in the owner's look (1920 × 1032, dark,
 * Translucent, warm accent): a scratch project whose type check fails after a turn of the demo
 * tool, the turn's footer while they run and once they fail, their detail, the thread after
 * "Send to agent" (the demo tool mends the file and the checks pass), and the project's card in
 * Settings. Prints how long each check took and the machine's processor load around them.
 *
 *   node scripts/checks-shots.ts --out <folder> --scratch <folder> [--no-build]
 *                                [--model <a free OpenCode model's id>]
 *
 * The scratch project is made under --scratch (never a project of the owner's): a git
 * repository with a `package.json` whose scripts are a real `tsc --noEmit`, a lint stand-in that
 * takes a few seconds, a test and a dev server. Its `node_modules` is a junction to this tree's
 * own, so nothing is installed or downloaded; the junction is removed at the end.
 *
 * With --model the turns are OpenCode's on that free model, in a scratch home (every home
 * variable moved): two model turns. A permission card it raises in the scratch project is
 * answered with its first "Allow", and each one is printed. Run it by hand, never from a test.
 */
import { execFileSync, spawn } from 'node:child_process';
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  rmdirSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { availableParallelism } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Page } from '@playwright/test';
import { buildApp, launchApp, ROOT } from './lib/app.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    out: { type: 'string' },
    scratch: { type: 'string' },
    model: { type: 'string' },
    'no-build': { type: 'boolean', default: false },
  },
});
if (values.out === undefined || values.scratch === undefined) {
  process.stderr.write('Missing --out <folder> or --scratch <folder>\n');
  process.exit(2);
}
if (values.model !== undefined && !values.model.endsWith('free')) {
  process.stderr.write('--model must name a free model (its id ends in "free")\n');
  process.exit(2);
}
const real = values.model !== undefined;
/** Picture names of a real run are kept apart from the demo run's. */
const named = (name: string): string => (real ? `real-${name}` : name);
const out = resolve(values.out);
mkdirSync(out, { recursive: true });
const say = (line: string): void => {
  process.stdout.write(`${line}\n`);
};

// ---------------------------------------------------------------- the scratch project

mkdirSync(resolve(values.scratch), { recursive: true });
const project = join(mkdtempSync(join(resolve(values.scratch), 'checks-')), 'shop');
mkdirSync(join(project, 'src'), { recursive: true });
mkdirSync(join(project, 'scripts'), { recursive: true });
writeFileSync(
  join(project, 'package.json'),
  JSON.stringify(
    {
      name: 'shop',
      private: true,
      type: 'module',
      scripts: {
        dev: 'vite',
        typecheck: 'tsc --noEmit -p .',
        lint: 'node scripts/lint.mjs',
        test: 'node --test',
        'db:seed': 'node scripts/seed.mjs',
      },
    },
    null,
    2,
  ),
);
writeFileSync(
  join(project, 'package-lock.json'),
  '{"name":"shop","lockfileVersion":3,"packages":{}}',
);
writeFileSync(
  join(project, 'tsconfig.json'),
  JSON.stringify(
    {
      compilerOptions: {
        strict: true,
        noEmit: true,
        target: 'ES2022',
        module: 'ESNext',
        moduleResolution: 'Bundler',
        skipLibCheck: true,
        types: [],
      },
      include: ['src'],
    },
    null,
    2,
  ),
);
writeFileSync(join(project, 'src', 'index.ts'), "export const shop = 'shop';\n");
// A lint stand-in that takes a moment, so the running state can be seen.
writeFileSync(
  join(project, 'scripts', 'lint.mjs'),
  "setTimeout(() => console.log('lint: 2 files, no problems'), 4000);\n",
);
writeFileSync(
  join(project, 'scripts', 'seed.mjs'),
  "throw new Error('never run by the checks');\n",
);
writeFileSync(join(project, '.gitignore'), 'node_modules\n');
const git = (...args: string[]): void => {
  execFileSync('git', ['-C', project, ...args], { stdio: 'ignore', windowsHide: true });
};
git('init', '-q', '-b', 'main');
git('-c', 'user.name=Scratch', '-c', 'user.email=scratch@example.invalid', 'add', '-A');
git(
  '-c',
  'user.name=Scratch',
  '-c',
  'user.email=scratch@example.invalid',
  'commit',
  '-q',
  '-m',
  'start',
);
const modules = join(project, 'node_modules');
symlinkSync(join(ROOT, 'node_modules'), modules, 'junction');
say(`scratch project ${project}`);

// ------------------------------------------------------------------------- the app

if (!values['no-build']) buildApp();
mkdirSync(join(ROOT, '.tmp'), { recursive: true });
const work = mkdtempSync(join(ROOT, '.tmp', 'checks-shots-'));

/** The window as the screen shows it. */
async function shot(app: ElectronApplication, page: Page, name: string, ms = 600): Promise<void> {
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
  say(`picture ${name}${png === null ? ' (page only)' : ''}`);
}

interface Sample {
  readonly at: number;
  /** The machine's processor load, in percent. */
  readonly load: number;
  /** Processor time so far (ms) of each process under the app that is not the app's own nor git. */
  readonly cpu: ReadonlyMap<number, number>;
  readonly names: ReadonlyMap<number, string>;
}

/**
 * Watches, about twice a second, the machine's load and the processes the app started for the
 * checks: everything under the app's main process except the app's own processes, git (the
 * turn's pictures of the folder) and the coding tool with all it starts. Read-only; the watcher
 * is a program this script starts.
 */
function watchChecks(root: number): { stop: () => Sample[] } {
  const samples: Sample[] = [];
  const script = [
    `$root = ${root}`,
    'while ($true) {',
    '  $all = Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,Name,KernelModeTime,UserModeTime',
    '  $kids = @{}',
    '  foreach ($p in $all) { $kids[[int]$p.ParentProcessId] += @($p) }',
    '  $todo = New-Object System.Collections.Queue',
    '  $todo.Enqueue($root)',
    '  $line = ""',
    '  while ($todo.Count -gt 0) {',
    '    $id = $todo.Dequeue()',
    '    foreach ($c in $kids[[int]$id]) {',
    '      if ($c.ProcessId -eq $id) { continue }',
    // The coding tool and what it runs (its own type check too) are not the checks.
    "      if ($c.Name -like 'opencode*') { continue }",
    '      $todo.Enqueue([int]$c.ProcessId)',
    "      if ($c.Name -ne 'electron.exe' -and $c.Name -ne 'git.exe') { $line += \" $($c.ProcessId):$($c.KernelModeTime + $c.UserModeTime):$($c.Name)\" }",
    '    }',
    '  }',
    '  $load = (Get-CimInstance Win32_Processor | Measure-Object -Property LoadPercentage -Average).Average',
    '  [Console]::Out.WriteLine("S $load$line")',
    '  [Console]::Out.Flush()',
    '  Start-Sleep -Milliseconds 300',
    '}',
  ].join('\n');
  // Encoded: a script read from stdin runs line by line, and the loop spans lines.
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const child = spawn(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
    { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] },
  );
  let rest = '';
  child.stdout.on('data', (chunk: Buffer) => {
    const lines = (rest + chunk.toString('utf8')).split(/\r?\n/);
    rest = lines.pop() ?? '';
    for (const line of lines) {
      const parts = line.trim().split(' ');
      if (parts[0] !== 'S') continue;
      const cpu = new Map<number, number>();
      const names = new Map<number, string>();
      for (const part of parts.slice(2)) {
        const [pid, time, name = ''] = part.split(':');
        // Win32 counts processor time in 100 ns units.
        if (pid === undefined || time === undefined) continue;
        cpu.set(Number(pid), Number(time) / 10_000);
        names.set(Number(pid), name);
      }
      samples.push({ at: Date.now(), load: Number(parts[1]), cpu, names });
    }
  });
  return {
    stop: () => {
      if (child.pid !== undefined && child.exitCode === null) {
        try {
          execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
        } catch {
          // already gone
        }
      }
      return samples;
    },
  };
}

const average = (list: readonly number[]): string =>
  list.length === 0 ? 'n/a' : `${(list.reduce((a, b) => a + b, 0) / list.length).toFixed(0)} %`;

/**
 * Processor time the processes under the app used between two moments, in ms: for each, the
 * last value seen minus the last value seen before the window (a process alive before it counts
 * only what it did inside). A lower bound: what a process did after its last sample is not seen.
 */
function checksCpu(
  samples: readonly Sample[],
  from: number,
  to: number,
): { total: number; byName: string } {
  const start = new Map<number, number>();
  const last = new Map<number, number>();
  const names = new Map<number, string>();
  for (const sample of samples) {
    if (sample.at > to + 1500) break;
    for (const [pid, ms] of sample.cpu) {
      if (sample.at < from) start.set(pid, ms);
      else {
        last.set(pid, Math.max(last.get(pid) ?? 0, ms));
        names.set(pid, sample.names.get(pid) ?? '');
      }
    }
  }
  const byName = new Map<string, number>();
  let total = 0;
  for (const [pid, ms] of last) {
    const used = ms - (start.get(pid) ?? 0);
    total += used;
    const name = names.get(pid) ?? '';
    byName.set(name, (byName.get(name) ?? 0) + used);
  }
  return {
    total,
    byName: [...byName]
      .filter(([, ms]) => ms > 0)
      .map(([name, ms]) => `${name} ${Math.round(ms)} ms`)
      .join(', '),
  };
}

// A real run's scratch home: every variable a tool finds its home by.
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
if (real) for (const dir of Object.values(homeEnv)) mkdirSync(dir, { recursive: true });

const ledger = join(ROOT, '.tmp', 'live-ledger.jsonl');
const spent = (step: string, prompt: string): void => {
  if (!real) return;
  appendFileSync(
    ledger,
    `${JSON.stringify({ at: new Date().toISOString(), section: 'code', lane: 't15-checks', tool: 'opencode', model: values.model, step, prompt, turns: 1 })}\n`,
  );
};

const { app, page } = await launchApp({
  dataDir: join(work, 'data'),
  settings: {
    'appearance.theme': 'dark',
    'appearance.material': 'translucent',
    'appearance.accent': 'custom',
    'appearance.accentColor': '#e07a3f',
    'appearance.backdropColor': 'accent',
    ...(real
      ? {
          'code.lastProvider': 'opencode',
          'code.lastControls': { opencode: { model: values.model } },
        }
      : {}),
  },
  ...(real ? { env: { ...homeEnv, COMPLOT_PROVIDERS: 'opencode', COMPLOT_DEMO_DRIVER: '0' } } : {}),
});
const problems: string[] = [];
page.on('pageerror', (error) => problems.push(String(error)));
const appPid = app.process().pid;
const load = watchChecks(appPid ?? 0);

/** Answers each permission card of the real tool with its first "Allow", and says what it was. */
let answering = real;
const answered: string[] = [];
async function answerRequests(): Promise<void> {
  while (answering) {
    const allow = page.locator('.th-request-actions button', { hasText: /^Allow/ }).first();
    if (await allow.isVisible().catch(() => false)) {
      const card = await page
        .locator('.th-request')
        .last()
        .textContent()
        .catch(() => '');
      answered.push((card ?? '').replace(/\s+/g, ' ').slice(0, 200));
      await allow.click().catch(() => undefined);
    }
    await new Promise((done) => setTimeout(done, 1000));
  }
}
const answeringDone = answerRequests();
const FIRST_PROMPT = real
  ? "Create the file src/total.ts containing exactly this one line: export const total: number = 'twelve'; Write only that file. Do not run any command and do not change anything else."
  : 'typeerror: add the order total';
try {
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win?.unmaximize();
    win?.setBounds({ x: 0, y: 0, width: 1920, height: 1032 });
  });
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [path] })) as never;
  }, project);
  await page.evaluate("window.location.hash = '#/'");
  await page.getByRole('button', { name: 'Add project' }).first().click();
  // The thread works in the project folder, where the dependencies are.
  await page.locator('[data-control="workspace"]').click();
  await page.getByRole('menuitemradio', { name: 'Project folder' }).click();
  await page.locator('.code-main [role="textbox"]').click();
  await page.keyboard.type(FIRST_PROMPT);
  const sentAt = Date.now();
  await page.keyboard.press('Enter');
  spent('a file with a type error', FIRST_PROMPT);

  const piece = page.locator('.checks-piece');
  const turnMs = real ? 300_000 : 60_000;
  await piece.filter({ hasText: 'Checking' }).waitFor({ timeout: turnMs });
  const checkingAt = Date.now();
  await shot(app, page, named('1-checking'), 300);
  await piece.filter({ hasText: 'failed' }).waitFor({ timeout: 120_000 });
  const failedAt = Date.now();
  await shot(app, page, named('2-failed'));
  await piece.filter({ hasText: 'failed' }).click();
  await page.locator('.checks-dialog').waitFor();
  await page.locator('.checks-row-meta').first().waitFor();
  await shot(app, page, named('3-detail'));
  const metas = await page
    .locator('.checks-row')
    .evaluateAll((rows) =>
      rows.map(
        (row) =>
          `${row.querySelector('.checks-row-name')?.textContent ?? ''}: ${row.querySelector('.checks-row-meta')?.textContent ?? ''}`,
      ),
    );
  for (const meta of metas) say(`  ${meta}`);
  await page.getByRole('button', { name: 'Close' }).click();
  await page.locator('.checks-dialog').waitFor({ state: 'detached' });

  const mendSentAt = Date.now();
  await page.getByRole('button', { name: 'Send to agent' }).click();
  spent('the failure sent back', '(the checks message)');
  if (!real) await page.getByText('The total is a number now.').waitFor({ timeout: 60_000 });
  const checking2At = await piece
    .filter({ hasText: 'Checking' })
    .waitFor({ timeout: real ? turnMs : 30_000 })
    .then(
      () => Date.now(),
      () => mendSentAt,
    );
  const passedAt = await piece
    .filter({ hasText: 'Checks passed' })
    .waitFor({ timeout: 120_000 })
    .then(
      () => Date.now(),
      async (error: unknown) => {
        if (!real) throw error;
        // A real model may answer otherwise: what the footers say is what is reported.
        await shot(app, page, named('4-after-send'));
        const footers = await page.locator('.checks-piece').allTextContents();
        say(`no "Checks passed" on the next turn; the pieces read: ${footers.join(' | ')}`);
        return null;
      },
    );
  if (passedAt !== null) await shot(app, page, named('4-after-send'));
  // The message "Send to agent" made, drawn as a card: its folded lines opened.
  const more = page.locator('.checks-note-more').first();
  if (await more.isVisible().catch(() => false)) {
    await more.click();
    await shot(app, page, named('4b-card-open'));
  } else {
    say(
      `the message card: ${(await page.locator('.checks-note').count()) > 0 ? 'drawn, nothing folded' : 'not drawn'}`,
    );
  }
  if (real) {
    const file = await page.evaluate(() => document.querySelector('.code-main')?.textContent ?? '');
    say(`thread text (end): ${file.replace(/\s+/g, ' ').slice(-400)}`);
  }

  // The project's card in Settings › Code.
  if (!real) {
    await page.keyboard.press('Control+Comma');
    await page.locator('.settings-nav-item[data-page="code"]').click();
    const card = page.getByRole('heading', { name: 'Checks', exact: true });
    await card.waitFor({ timeout: 15_000 });
    await card.scrollIntoViewIfNeeded();
    await shot(app, page, '5-settings');
  }
  for (const request of answered) say(`answered "Allow" on: ${request}`);

  const samples = load.stop();
  const before = samples.filter((s) => s.at < sentAt).map((s) => s.load);
  const during = samples.filter((s) => s.at >= checkingAt && s.at <= failedAt).map((s) => s.load);
  const cores = availableParallelism();
  const wall = failedAt - checkingAt;
  const share = (used: { total: number; byName: string }, ms: number): string =>
    `  processes under the app used ${Math.round(used.total)} ms of processor (${used.byName}): ${((used.total / ms) * 100).toFixed(0)} % of one processor, ${((used.total / (ms * cores)) * 100).toFixed(1)} % of the machine`;
  say(`samples ${samples.length}, logical processors ${cores}`);
  say(`turn sent -> checks running: ${checkingAt - sentAt} ms`);
  say(`checks running -> failed piece: ${wall} ms`);
  say(share(checksCpu(samples, checkingAt, failedAt), wall));
  say(`send to agent -> next turn's checks running: ${checking2At - mendSentAt} ms`);
  if (passedAt !== null) {
    const wall2 = passedAt - checking2At;
    say(`next turn's checks running -> checks passed: ${wall2} ms`);
    say(share(checksCpu(samples, checking2At, passedAt), wall2));
  }
  say(`machine load before the turn ${average(before)}, while the checks ran ${average(during)}`);
  if (problems.length > 0) say(`page errors:\n${problems.join('\n')}`);
} finally {
  answering = false;
  await answeringDone.catch(() => undefined);
  load.stop();
  await app.close().catch(() => undefined);
  // The junction goes, never what it points at.
  try {
    rmdirSync(modules);
  } catch (error) {
    say(`could not remove the junction ${modules}: ${String(error)}`);
  }
}
