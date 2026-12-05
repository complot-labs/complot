import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { Logger } from '../../node/log';
import type { Contract } from '../../shared/contract';
import { RpcClient } from '../../shared/rpc/client';
import { createMemoryTransportPair } from '../../shared/rpc/transport';
import type { SettingChange } from '../../shared/settings';
import { setDriverLoadersForTests } from '../sessions';
import { type Kernel, startKernel } from './kernel';

const silent: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => silent,
};

// The kernel is tested without starting the coding tools installed on the machine.
beforeAll(() => setDriverLoadersForTests({}));
afterAll(() => setDriverLoadersForTests(null));

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const task of cleanup.splice(0).reverse()) await task();
});

async function boot(
  dataDir?: string,
): Promise<{ kernel: Kernel; client: RpcClient<Contract>; dataDir: string }> {
  const dir = dataDir ?? mkdtempSync(join(tmpdir(), 'complot-kernel-'));
  if (dataDir === undefined) cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  const kernel = await startKernel({ dataDir: dir, log: silent });
  const client = new RpcClient<Contract>({ timeoutMs: 1000 });
  const [a, b] = createMemoryTransportPair();
  kernel.accept(b, { id: 'test', kind: 'test' });
  client.attach(a);
  return { kernel, client, dataDir: dir };
}

describe('host kernel', () => {
  it('answers system and settings methods', async () => {
    const { kernel, client } = await boot();
    cleanup.push(() => kernel.stop());
    const info = await client.call('system.info');
    expect(info.pid).toBe(process.pid);
    expect(info.sqliteVersion).toMatch(/^3\./);
    expect(await client.call('system.busy')).toEqual({ count: 0 });
    const settings = await client.call('settings.getAll');
    expect(settings['workspace.section']).toBe('code');
  });

  it('validates, persists and broadcasts setting changes', async () => {
    const first = await boot();
    const changes: SettingChange[] = [];
    first.client.on('settings.changed', (change) => changes.push(change));
    await new Promise((resolve) => setTimeout(resolve, 0));
    await first.client.call('settings.set', { key: 'general.language', value: 'es' });
    await expect(
      first.client.call('settings.set', { key: 'general.language', value: 'fr' } as never),
    ).rejects.toMatchObject({ code: 'invalid_params' });
    await expect(
      first.client.call('settings.set', { key: 'nope.nope', value: 1 } as never),
    ).rejects.toMatchObject({ code: 'invalid_params' });
    expect(changes).toEqual([{ key: 'general.language', value: 'es' }]);
    await first.kernel.stop();

    const second = await boot(first.dataDir);
    cleanup.push(() => second.kernel.stop());
    expect((await second.client.call('settings.getAll'))['general.language']).toBe('es');
    await second.client.call('settings.reset', { key: 'general.language' });
    expect((await second.client.call('settings.getAll'))['general.language']).toBe('en');
  });

  it('publishes busy count changes', async () => {
    const { kernel, client } = await boot();
    cleanup.push(() => kernel.stop());
    const counts: number[] = [];
    client.on('system.busyChanged', ({ count }) => counts.push(count));
    await new Promise((resolve) => setTimeout(resolve, 0));
    const release = kernel.busy.hold('test');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(await client.call('system.busy')).toEqual({ count: 1 });
    release();
    release();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(counts).toEqual([1, 0]);
  });
});
