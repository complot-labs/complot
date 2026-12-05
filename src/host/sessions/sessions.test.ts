import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Logger } from '../../node/log';
import type { Contract } from '../../shared/contract';
import { RpcClient } from '../../shared/rpc/client';
import { createMemoryTransportPair } from '../../shared/rpc/transport';
import type { ItemOp } from '../../shared/sessions';
import { type Kernel, startKernel } from '../kernel/kernel';
import { setDriverLoadersForTests } from '.';
import { createDemoDriver } from './drivers/demo';

const silent: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => silent,
};

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const task of cleanup.splice(0).reverse()) await task();
  setDriverLoadersForTests(null);
});

async function boot(dataDir: string): Promise<{ kernel: Kernel; client: RpcClient<Contract> }> {
  setDriverLoadersForTests({
    demo: async () => ({ default: (context) => createDemoDriver(context, { delayMs: 1 }) }),
  });
  const kernel = await startKernel({ dataDir, log: silent });
  const client = new RpcClient<Contract>({ timeoutMs: 5000 });
  const [a, b] = createMemoryTransportPair();
  kernel.accept(b, { id: 'test', kind: 'test' });
  client.attach(a);
  return { kernel, client };
}

describe('sessions domain over RPC', () => {
  it('runs a turn end to end, holds the app busy meanwhile, and keeps it after a restart', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'complot-sessions-'));
    cleanup.push(() => rmSync(dataDir, { recursive: true, force: true }));
    const first = await boot(dataDir);
    let stopped = false;
    cleanup.push(async () => {
      if (!stopped) await first.kernel.stop();
    });
    const { client } = first;

    const providers = await client.call('sessions.refreshProviders');
    expect(providers.map((p) => [p.id, p.state])).toEqual([['demo', 'ready']]);
    const controls = await client.call('sessions.controls', { providerId: 'demo', values: {} });
    expect(controls.map((c) => c.role)).toEqual(['model', 'effort', 'access']);

    const thread = await client.call('sessions.createThread', {
      scope: { kind: 'project', projectId: 'p1' },
      cwd: dataDir,
      providerId: 'demo',
      controls: {},
      title: null,
      instructions: null,
    });
    const ops: ItemOp[] = [];
    const ended = new Promise<void>((resolve) => {
      client.on('sessions.itemsChanged', (change) => {
        if (change.threadId !== thread.id) return;
        ops.push(...change.ops);
        if (change.ops.some((op) => op.op !== 'append' && op.item.kind === 'turnEnd')) resolve();
      });
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const sent = await client.call('sessions.send', {
      threadId: thread.id,
      text: 'Show me the tools',
      attachments: [],
      whenBusy: 'auto',
    });
    expect(sent.turnId).not.toBeNull();
    expect(await client.call('system.busy')).toEqual({ count: 1 });
    await ended;
    expect(await client.call('system.busy')).toEqual({ count: 0 });
    await expect
      .poll(async () => (await client.call('sessions.thread', { id: thread.id }))?.titleSource)
      .toBe('generated');

    await expect(
      client.call('sessions.send', {
        threadId: thread.id,
        text: 'x',
        attachments: [],
        whenBusy: 'later',
      } as never),
    ).rejects.toMatchObject({ code: 'invalid_params' });
    await expect(
      client.call('sessions.answer', {
        threadId: thread.id,
        requestId: 'nope',
        answer: { choiceId: 'allow', text: null, picks: {} },
      }),
    ).rejects.toMatchObject({ code: 'sessions.not_found' });

    const before = await client.call('sessions.items', {
      threadId: thread.id,
      beforeSeq: null,
      limit: 500,
    });
    await first.kernel.stop();
    stopped = true;

    const second = await boot(dataDir);
    cleanup.push(() => second.kernel.stop());
    const threads = await second.client.call('sessions.threads', {
      scope: { kind: 'project', projectId: 'p1' },
      archived: false,
    });
    expect(threads.map((t) => [t.id, t.state])).toEqual([[thread.id, 'idle']]);
    const after = await second.client.call('sessions.items', {
      threadId: thread.id,
      beforeSeq: null,
      limit: 500,
    });
    expect(after.items).toEqual(before.items);
    expect(after.items.at(-1)).toMatchObject({ kind: 'turnEnd', summary: { status: 'completed' } });
    expect(ops.filter((op) => op.op === 'add').length).toBe(after.items.length);
  });
});
