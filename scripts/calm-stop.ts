/**
 * What stopping a tool costs, step by step, when the tool ignores the gentle
 * stop: the path every driver's `dispose` takes at quit.
 *
 * A harmless stand-in (a command shell that starts an idle script, both
 * ignoring their input closing) is held by a driver lifeline with the real
 * grace. The clock starts when `dispose` is called and notes when the forced
 * stop begins, when the stand-in has exited, when the process it started is
 * gone and when `dispose` resolves. No installed tool is started; only the
 * stand-in's own PIDs are ever looked at or ended.
 *
 *   node scripts/calm-stop.ts [--rounds 5]
 */
import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { DriverLife, killProcessTree } from '../src/host/sessions/drivers/lifecycle.ts';
import { machineSample } from './lib/measure.ts';

const { values } = parseArgs({ options: { rounds: { type: 'string', default: '5' } } });
const rounds = Number(values.rounds);

const running = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
};
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function standIn(dir: string): Promise<{ root: ChildProcess; grandchild: number }> {
  const pidFile = join(dir, 'child.pid');
  const idle = join(dir, 'idle.js');
  writeFileSync(
    idle,
    "require('node:fs').writeFileSync(process.argv[2], String(process.pid)); setInterval(() => {}, 1000);",
  );
  const batch = join(dir, 'run.cmd');
  writeFileSync(batch, `@"${process.execPath}" "${idle}" "${pidFile}"\r\n`);
  const root = spawn('cmd.exe', ['/d', '/c', batch], { stdio: 'pipe', windowsHide: true });
  while (!existsSync(pidFile) || readFileSync(pidFile, 'utf8') === '') await sleep(20);
  return { root, grandchild: Number(readFileSync(pidFile, 'utf8')) };
}

const rows: string[] = [];
for (let round = 1; round <= rounds; round++) {
  const dir = mkdtempSync(join(tmpdir(), 'calm-stop-'));
  const { root, grandchild } = await standIn(dir);
  const life = new DriverLife('Stand-in');
  const marks: Record<string, number> = {};
  let start = 0;
  const mark = (what: string) => {
    marks[what] ??= Math.round(performance.now() - start);
  };
  life.hold({
    stop: () => {
      root.stdin?.end();
      return new Promise<void>(() => undefined);
    },
    kill: () => {
      mark('forced stop asked');
      return killProcessTree(root);
    },
  });
  root.once('exit', () => mark('tool exited'));
  const load = machineSample();
  start = performance.now();
  const watching = (async () => {
    while (running(grandchild)) await sleep(5);
    mark('its child gone');
  })();
  await life.dispose();
  mark('dispose resolved');
  await Promise.race([watching, sleep(5000)]);
  const machine = load();
  const left = [root.pid ?? 0, grandchild].filter(running);
  for (const pid of left) process.kill(pid);
  rmSync(dir, { recursive: true, force: true });
  const steps = Object.entries(marks)
    .sort((a, b) => a[1] - b[1])
    .map(([what, ms]) => `${what} +${ms} ms`)
    .join(' · ');
  rows.push(
    `round ${round}: ${steps} · machine ${machine} %${left.length > 0 ? ` · LEFT RUNNING ${left.join(', ')}` : ''}`,
  );
  console.log(rows.at(-1));
}
