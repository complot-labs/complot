import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { isRunning } from './contract.test-suite';
import { DriverLife, killProcessTree } from './lifecycle';

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const task of cleanup.splice(0).reverse()) task();
});

/**
 * A harmless tool with a child of its own: a command shell (which keeps no
 * hold on what it starts) running an idle script that writes its PID. Both
 * ignore every gentle stop.
 */
async function toolWithChild(): Promise<{ root: ChildProcess; grandchild: number }> {
  const dir = mkdtempSync(join(tmpdir(), 'complot-tree-'));
  const pidFile = join(dir, 'child.pid');
  const idle = join(dir, 'idle.js');
  writeFileSync(
    idle,
    "require('node:fs').writeFileSync(process.argv[2], String(process.pid)); setInterval(() => {}, 1000);",
  );
  const batch = join(dir, 'run.cmd');
  writeFileSync(batch, `@"${process.execPath}" "${idle}" "${pidFile}"\r\n`);
  const root = spawn('cmd.exe', ['/d', '/c', batch], { stdio: 'pipe', windowsHide: true });
  cleanup.push(() => {
    const pid = existsSync(pidFile) ? Number(readFileSync(pidFile, 'utf8')) : 0;
    if (pid > 0 && isRunning(pid)) process.kill(pid);
    if (root.pid !== undefined && isRunning(root.pid)) process.kill(root.pid);
    rmSync(dir, { recursive: true, force: true });
  });
  // Starting the stand-in is not what is tested: on a busy machine it takes seconds.
  await expect
    .poll(() => existsSync(pidFile) && readFileSync(pidFile, 'utf8') !== '', { timeout: 20_000 })
    .toBe(true);
  return { root, grandchild: Number(readFileSync(pidFile, 'utf8')) };
}

describe.runIf(process.platform === 'win32')(
  'stopping a tool and its tree',
  { timeout: 60_000 },
  () => {
    it('resolves once the tool has exited, with the processes it started ended too', async () => {
      const { root, grandchild } = await toolWithChild();
      const pid = root.pid ?? 0;
      expect(isRunning(pid)).toBe(true);
      await killProcessTree(root);
      expect(isRunning(pid)).toBe(false);
      await expect.poll(() => isRunning(grandchild)).toBe(false);
    });

    it('dispose resolves only when a tool that ignores the gentle stop has exited', async () => {
      const { root, grandchild } = await toolWithChild();
      const life = new DriverLife('Stand-in', { graceMs: 100 });
      const asked: string[] = [];
      life.hold({
        stop: () => {
          asked.push('stop');
          root.stdin?.end();
          return new Promise<void>(() => undefined);
        },
        kill: () => {
          asked.push('kill');
          return killProcessTree(root);
        },
      });
      await life.dispose();
      expect(asked).toEqual(['stop', 'kill']);
      expect(isRunning(root.pid ?? 0)).toBe(false);
      await expect.poll(() => isRunning(grandchild)).toBe(false);
    });
  },
);
