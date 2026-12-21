import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Terminal } from '@xterm/headless';
import { afterEach, describe, expect, it } from 'vitest';
import type { Contract } from '../../shared/contract';
import { RpcClient } from '../../shared/rpc/client';
import { RpcError } from '../../shared/rpc/errors';
import { createMemoryTransportPair } from '../../shared/rpc/transport';
import type { TerminalInfo, TerminalOutput } from '../../shared/terminal';
import { silent } from '../git/testing/sandbox';
import { startKernel } from '../kernel/kernel';

/**
 * The terminal domain in a real host kernel, driven over RPC by a window the
 * way the renderer does: create, attach, stream with acknowledgements, resize,
 * rename, kill, close — and quitting ends every shell.
 */

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const task of cleanup.splice(0).reverse()) await task();
});

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitFor(check: () => boolean, timeoutMs: number, what: string): Promise<void> {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > timeoutMs) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

async function failure(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof RpcError) return error.code;
    throw error;
  }
  throw new Error('expected the call to fail');
}

describe('terminal over RPC', () => {
  it('runs a shell for a window and ends every shell when the host stops', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'complot-terminal-rpc-'));
    const dataDir = join(dir, 'data');
    mkdirSync(dataDir);
    cleanup.push(() =>
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }),
    );
    const kernel = await startKernel({ dataDir, log: silent });
    let stopped = false;
    cleanup.push(async () => {
      if (!stopped) await kernel.stop();
    });
    const client = new RpcClient<Contract>({ timeoutMs: 30_000 });
    const [a, b] = createMemoryTransportPair();
    kernel.accept(b, { id: 'window:1', kind: 'window' });
    client.attach(a);
    await client.call('settings.set', { key: 'terminal.shell', value: 'powershell' });

    const { shells, defaultId } = await client.call('terminal.shells');
    expect(defaultId).toBe('powershell');
    expect(shells.map((shell) => shell.id)).toEqual(expect.arrayContaining(['powershell', 'cmd']));

    expect(await failure(client.call('terminal.create', { cwd: join(dir, 'missing') }))).toBe(
      'terminal.invalid_cwd',
    );
    expect(await failure(client.call('terminal.create', { cwd: dir, shellId: 'nope' }))).toBe(
      'terminal.unknown_shell',
    );
    expect(await failure(client.call('terminal.create', { cwd: dir, cols: 0 }))).toBe(
      'invalid_params',
    );
    expect(await failure(client.call('terminal.write', { id: 'nope', data: 'x' }))).toBe(
      'terminal.not_found',
    );
    // A terminal is given only the variables that say where a tool is, and only as full paths.
    expect(await failure(client.call('terminal.create', { cwd: dir, env: { PATH: dir } }))).toBe(
      'invalid_params',
    );
    expect(
      await failure(
        client.call('terminal.create', { cwd: dir, env: { ANDROID_HOME: 'Android/Sdk' } }),
      ),
    ).toBe('invalid_params');

    const infos = new Map<string, TerminalInfo>();
    const output: string[] = [];
    let lastSeq = 0;
    client.on('terminal.changed', (info) => infos.set(info.id, info));
    client.on('terminal.output', (chunk: TerminalOutput) => {
      if (chunk.seq <= lastSeq) return; // already in the snapshot
      output.push(chunk.data);
      lastSeq = chunk.seq;
      void client.call('terminal.ack', { id: chunk.id, seq: chunk.seq });
    });

    const created = await client.call('terminal.create', {
      cwd: dir,
      cols: 90,
      rows: 20,
      title: 'Build',
      owner: 'thread:1',
      env: { ANDROID_HOME: dir },
    });
    expect(created).toMatchObject({
      title: 'Build',
      owner: 'thread:1',
      status: 'running',
      cols: 90,
    });
    const attached = await client.call('terminal.attach', { id: created.id });
    lastSeq = attached.seq;
    await waitFor(() => infos.get(created.id)?.currentCwd != null, 20_000, 'the first prompt');

    await client.call('terminal.write', {
      id: created.id,
      data: 'Write-Output ("over" + "-rpc")\r',
    });
    await waitFor(() => infos.get(created.id)?.lastCommand != null, 20_000, 'the command');
    expect(output.join('')).toContain('over-rpc');
    expect(infos.get(created.id)?.lastCommand).toMatchObject({ exitCode: 0 });
    await client.call('terminal.write', {
      id: created.id,
      data: 'Write-Output ("sdk=" + $env:ANDROID_HOME)\r',
    });
    await waitFor(() => output.join('').includes(`sdk=${dir}`), 20_000, 'the variable given');

    expect(await client.call('terminal.resize', { id: created.id, cols: 120, rows: 30 })).toEqual({
      cols: 120,
      rows: 30,
    });
    expect(await client.call('terminal.rename', { id: created.id, title: 'Server' })).toMatchObject(
      {
        title: 'Server',
      },
    );
    expect((await client.call('terminal.list', { owner: 'thread:1' })).map((t) => t.id)).toEqual([
      created.id,
    ]);
    expect(await client.call('terminal.list', { owner: 'thread:2' })).toEqual([]);

    // A second window gets the screen so far as one snapshot.
    const again = await client.call('terminal.attach', { id: created.id });
    const view = new Terminal({ cols: 120, rows: 30, allowProposedApi: true });
    await new Promise<void>((resolve) => view.write(again.snapshot, resolve));
    const screen: string[] = [];
    for (let y = 0; y < view.buffer.active.length; y++) {
      screen.push(view.buffer.active.getLine(y)?.translateToString(true) ?? '');
    }
    expect(screen.join('\n')).toContain('over-rpc');
    view.dispose();

    // Cleared lines do not come back to a window that attaches later.
    await client.call('terminal.clear', { id: created.id });
    const cleared = await client.call('terminal.attach', { id: created.id });
    expect(cleared.snapshot).not.toContain('over-rpc');

    // Project scripts run as tasks.
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { hello: 'echo hi' } }));
    const scripts = await client.call('terminal.scripts', { root: dir });
    expect(scripts.map((script) => script.name)).toEqual(['hello']);
    expect(await failure(client.call('terminal.runScript', { root: dir, name: 'missing' }))).toBe(
      'terminal.unknown_script',
    );
    const task = await client.call('terminal.runScript', { root: dir, name: 'hello' });
    expect(task).toMatchObject({ kind: 'task', task: 'hello', title: 'hello' });

    const pids = (await client.call('terminal.list', {})).map((info) => info.pid);
    expect(pids).toHaveLength(2);
    stopped = true;
    await kernel.stop();
    for (const pid of pids) expect(alive(pid)).toBe(false);
  }, 90_000);

  it('kills and closes a terminal', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'complot-terminal-rpc-'));
    const dataDir = join(dir, 'data');
    mkdirSync(dataDir);
    cleanup.push(() =>
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }),
    );
    const kernel = await startKernel({ dataDir, log: silent });
    cleanup.push(() => kernel.stop());
    const client = new RpcClient<Contract>({ timeoutMs: 30_000 });
    const [a, b] = createMemoryTransportPair();
    kernel.accept(b, { id: 'window:1', kind: 'window' });
    client.attach(a);
    const exits: { id: string; exitCode: number | null }[] = [];
    const removed: string[] = [];
    client.on('terminal.exited', (event) => exits.push(event));
    client.on('terminal.removed', (event) => removed.push(event.id));

    const { id, pid } = await client.call('terminal.create', { cwd: dir, shellId: 'cmd' });
    await client.call('terminal.kill', { id });
    expect(alive(pid)).toBe(false);
    await waitFor(() => exits.some((exit) => exit.id === id), 5000, 'the exit event');
    expect((await client.call('terminal.list', {}))[0]).toMatchObject({ id, status: 'exited' });
    await client.call('terminal.close', { id });
    await waitFor(() => removed.includes(id), 5000, 'the removed event');
    expect(await client.call('terminal.list', {})).toEqual([]);
  }, 60_000);
});
