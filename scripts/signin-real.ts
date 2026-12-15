/**
 * Starts a coding tool's real sign-in command exactly as the app starts it (the plan of
 * `src/host/accounts/plans.ts`, the start line of `toolUpdates/runner.ts`, the spawn options of
 * `accounts/runner.ts`: the program itself, hidden, every stream a pipe), in a scratch home made
 * under `.tmp/signin-real/<run>/`, and records what it does until it is stopped: every byte it
 * prints with its time, the processes it starts and the ports they listen on. Then it stops the
 * command the way the app's Cancel does (`killProcessTree`, by its process id) and records what is
 * left. A sign-in is never finished: nothing is typed to it, no page is opened by this script.
 *
 *   node scripts/signin-real.ts <tool> --run <name> [--added] [--seconds 15]
 *        [--env NAME=value]... [--arg <extra argument>]... [--second]
 *
 * `<tool>`: claude | codex | grok | cursor | antigravity. `--added`: the plan of an added
 * account (`homeSignInPlan`); otherwise the tool's own plan, with its home moved all the same
 * (a sign-in is never started in a tool's real home). `--env` adds a variable (Cursor's and
 * Antigravity's scratch folders, which have no home variable in the app). `--second` starts the
 * same command a second time, two seconds after the first, while the first still runs.
 * `--enter-after <ms>` presses Enter alone (an empty line, what the app's Continue types) once,
 * to see whether the tool reads its input pipe at all; nothing else is ever typed.
 *
 * Writes `chunks.json` (each piece as it arrived, base64), `raw.txt`, `procs.jsonl` and
 * `report.json` into the run's folder. Then `node scripts/signin-replay.ts <run>` puts the app's
 * own reading in front of the recorded bytes.
 */
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { createServer } from 'vite';

const root = resolve(import.meta.dirname, '..');
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    run: { type: 'string' },
    added: { type: 'boolean', default: false },
    seconds: { type: 'string', default: '15' },
    env: { type: 'string', multiple: true, default: [] },
    arg: { type: 'string', multiple: true, default: [] },
    second: { type: 'boolean', default: false },
    'enter-after': { type: 'string' },
  },
});
const tool = positionals[0] ?? '';
if (values.run === undefined || tool === '') {
  process.stderr.write('usage: node scripts/signin-real.ts <tool> --run <name> [--added]\n');
  process.exit(2);
}
const runDir = join(root, '.tmp', 'signin-real', values.run);
const home = join(runDir, 'home');
mkdirSync(home, { recursive: true });

const LOCAL = process.env.LOCALAPPDATA ?? '';
const ROAMING = process.env.APPDATA ?? '';
const CURSOR_VERSION = join(LOCAL, 'cursor-agent', 'versions', '2026.09.02-c22c1a3');
/** The file each driver reports as the tool's path on this computer (read from the drivers). */
const PATHS: Readonly<Record<string, string>> = {
  claude: join(homedir(), '.local', 'bin', 'claude.exe'),
  codex: join(
    ROAMING,
    'npm/node_modules/@openai/codex/node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe',
  ),
  grok: join(homedir(), '.grok', 'bin', 'grok.exe'),
  cursor: join(CURSOR_VERSION, 'node.exe'),
  antigravity: join(LOCAL, 'agy', 'bin', 'agy.exe'),
};
/** Where each tool's home goes for this run: its own variable, else the run's `--env`. */
const HOME_VARIABLE: Readonly<Record<string, string>> = {
  claude: 'CLAUDE_CONFIG_DIR',
  codex: 'CODEX_HOME',
  grok: 'GROK_HOME',
};

const vite = await createServer({
  configFile: false,
  logLevel: 'error',
  root,
  appType: 'custom',
  server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] },
});
const plans = (await vite.ssrLoadModule(
  join(root, 'src/host/accounts/plans.ts'),
)) as typeof import('../src/host/accounts/plans.ts');
const runnerOfUpdates = (await vite.ssrLoadModule(
  join(root, 'src/host/toolUpdates/runner.ts'),
)) as typeof import('../src/host/toolUpdates/runner.ts');
const lifecycle = (await vite.ssrLoadModule(
  join(root, 'src/host/sessions/drivers/lifecycle.ts'),
)) as typeof import('../src/host/sessions/drivers/lifecycle.ts');
await vite.close();

const path = PATHS[tool];
if (path === undefined || !existsSync(path)) {
  process.stderr.write(`no program for ${tool}\n`);
  process.exit(2);
}
const status = {
  id: tool,
  name: tool,
  state: 'signedOut',
  reason: null,
  path,
  version: null,
} as unknown as Parameters<typeof plans.signInPlan>[0];
const plan = values.added ? plans.homeSignInPlan(status, home) : plans.signInPlan(status);
if (plan === null || plan.launch === null) {
  process.stderr.write(
    `the app has no ${values.added ? 'added-account ' : ''}sign-in for ${tool}\n`,
  );
  process.exit(2);
}
const extraEnv: Record<string, string> = {};
const homeVariable = HOME_VARIABLE[tool];
if (homeVariable !== undefined) extraEnv[homeVariable] = home;
for (const pair of values.env) {
  const at = pair.indexOf('=');
  if (at <= 0) continue;
  extraEnv[pair.slice(0, at)] = pair.slice(at + 1).replaceAll('{home}', home);
}
const env = { ...plan.env, ...extraEnv };
const launch = { file: plan.launch.file, args: [...plan.launch.args, ...values.arg] };

/** Names, sizes and times of the files under a folder: never what is in them. */
function listing(dir: string, base = dir): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    let info: ReturnType<typeof statSync>;
    try {
      info = statSync(full);
    } catch {
      continue;
    }
    if (info.isDirectory()) out.push(...listing(full, base));
    else out.push(`${relative(base, full)}\t${info.size}`);
  }
  return out.sort();
}

interface Chunk {
  readonly at: number;
  readonly start: number;
  readonly stream: 'out' | 'err';
  readonly b64: string;
}
const chunks: Chunk[] = [];
const began = Date.now();

const WATCH = `
param([string]$Roots, [string]$Out, [int]$Seconds)
$end = (Get-Date).AddSeconds($Seconds)
$known = @{}
foreach ($r in $Roots.Split(',')) { if ($r) { $known[[int]$r] = 'root' } }
while ((Get-Date) -lt $end) {
  $all = Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,Name,CommandLine -ErrorAction SilentlyContinue
  $grew = $true
  while ($grew) {
    $grew = $false
    foreach ($p in $all) {
      if ($known.ContainsKey([int]$p.ParentProcessId) -and -not $known.ContainsKey([int]$p.ProcessId)) {
        $known[[int]$p.ProcessId] = 'child'
        $grew = $true
        $line = [ordered]@{ kind = 'process'; at = [DateTimeOffset]::Now.ToUnixTimeMilliseconds(); pid = [int]$p.ProcessId; parent = [int]$p.ParentProcessId; name = $p.Name; command = $p.CommandLine }
        Add-Content -LiteralPath $Out -Value ($line | ConvertTo-Json -Compress)
      }
    }
  }
  $alive = @($all | Where-Object { $known.ContainsKey([int]$_.ProcessId) } | ForEach-Object { [int]$_.ProcessId })
  $ports = @(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $alive -contains [int]$_.OwningProcess } | ForEach-Object { "$($_.LocalAddress):$($_.LocalPort)/$($_.OwningProcess)" })
  $line = [ordered]@{ kind = 'tick'; at = [DateTimeOffset]::Now.ToUnixTimeMilliseconds(); alive = $alive; ports = $ports }
  Add-Content -LiteralPath $Out -Value ($line | ConvertTo-Json -Compress)
  Start-Sleep -Milliseconds 300
}
`;
const watchFile = join(runDir, 'watch.ps1');
writeFileSync(watchFile, WATCH);
const procsFile = join(runDir, 'procs.jsonl');
writeFileSync(procsFile, '');

const homeBefore = listing(home);
const seconds = Number(values.seconds);

function start(index: number): ChildProcess {
  const line = runnerOfUpdates.startLine(launch);
  const child = spawn(line.file, line.args, {
    cwd: homedir(),
    env: { ...env },
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
    windowsVerbatimArguments: line.verbatim,
  });
  const take = (stream: 'out' | 'err') => (data: Buffer) => {
    chunks.push({ at: Date.now() - began, start: index, stream, b64: data.toString('base64') });
  };
  child.stdout?.on('data', take('out'));
  child.stderr?.on('data', take('err'));
  child.stdin?.on('error', () => undefined);
  return child;
}

const children: ChildProcess[] = [start(0)];
const exits: { start: number; code: number | null; at: number }[] = [];
const watchExit = (child: ChildProcess, index: number) =>
  child.once('exit', (code) => exits.push({ start: index, code, at: Date.now() - began }));
watchExit(children[0] as ChildProcess, 0);
const watcher = spawn(
  'powershell.exe',
  [
    '-NoProfile',
    '-ExecutionPolicy',
    'Bypass',
    '-File',
    watchFile,
    '-Roots',
    String(children[0]?.pid ?? ''),
    '-Out',
    procsFile,
    '-Seconds',
    String(seconds + 1),
  ],
  { windowsHide: true, stdio: 'ignore' },
);
const enterAfter = values['enter-after'];
if (enterAfter !== undefined) {
  setTimeout(() => {
    children[0]?.stdin?.write('\n');
    const mark = Buffer.from('<<Enter typed>>\n').toString('base64');
    chunks.push({ at: Date.now() - began, start: 0, stream: 'out', b64: mark });
  }, Number(enterAfter));
}
if (values.second) {
  await new Promise((done) => setTimeout(done, 2_000));
  const second = start(1);
  children.push(second);
  watchExit(second, 1);
  // A second watcher for the second tree.
  spawn(
    'powershell.exe',
    [
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      watchFile,
      '-Roots',
      String(second.pid ?? ''),
      '-Out',
      procsFile,
      '-Seconds',
      String(seconds - 1),
    ],
    { windowsHide: true, stdio: 'ignore' },
  );
}

await new Promise((done) => setTimeout(done, seconds * 1_000));
await new Promise<void>((done) => watcher.once('exit', () => done()));

// Stopped as the app's Cancel stops it: the tree, by the process id the app started.
const stoppedAt = Date.now() - began;
await Promise.all(children.map((child) => lifecycle.killProcessTree(child)));
await new Promise((done) => setTimeout(done, 1_500));

// What is left: every process the watcher saw, asked by id; every port they held.
const seen = new Set<number>();
const ports = new Set<string>();
for (const line of (await import('node:fs')).readFileSync(procsFile, 'utf8').split('\n')) {
  if (line.trim() === '') continue;
  const entry = JSON.parse(line) as { kind: string; pid?: number; ports?: string[] };
  if (entry.kind === 'process' && entry.pid !== undefined) seen.add(entry.pid);
  for (const port of entry.ports ?? []) ports.add(port);
}
for (const child of children) if (child.pid !== undefined) seen.add(child.pid);
const left: string[] = [];
for (const pid of seen) {
  try {
    const out = execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        `$p = Get-CimInstance Win32_Process -Filter "ProcessId=${pid}"; if ($p) { "$($p.ProcessId) $($p.Name)" }`,
      ],
      { encoding: 'utf8', windowsHide: true },
    ).trim();
    if (out !== '') left.push(out);
  } catch {
    // Asked and not there.
  }
}
const portNumbers = [...ports].map((entry) => Number(/:(\d+)\//.exec(entry)?.[1] ?? 0));
const portsLeft = execFileSync(
  'powershell.exe',
  [
    '-NoProfile',
    '-Command',
    `@(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { @(${portNumbers.join(',') || '0'}) -contains $_.LocalPort } | ForEach-Object { "$($_.LocalAddress):$($_.LocalPort)/$($_.OwningProcess)" }) -join "\`n"`,
  ],
  { encoding: 'utf8', windowsHide: true },
).trim();

const raw = Buffer.concat(chunks.map((chunk) => Buffer.from(chunk.b64, 'base64')));
writeFileSync(join(runDir, 'raw.txt'), raw);
writeFileSync(join(runDir, 'chunks.json'), JSON.stringify(chunks, null, 1));
const report = {
  tool,
  added: values.added,
  started: new Date(began).toISOString(),
  file: launch.file,
  args: launch.args,
  // Only the variables this run set or the plan adds over the app's own environment.
  env: Object.fromEntries(Object.entries(env).filter(([key, value]) => process.env[key] !== value)),
  pids: children.map((child) => child.pid ?? null),
  exits,
  stoppedAt,
  portsHeld: [...ports],
  left,
  portsLeft: portsLeft === '' ? [] : portsLeft.split('\n'),
  homeBefore,
  homeAfter: listing(home),
};
writeFileSync(join(runDir, 'report.json'), JSON.stringify(report, null, 1));
process.stdout.write(
  `${JSON.stringify({ ...report, homeAfter: report.homeAfter.length }, null, 1)}\n`,
);
