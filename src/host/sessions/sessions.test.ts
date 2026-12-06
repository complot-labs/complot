import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Logger } from '../../node/log';
import type { Contract } from '../../shared/contract';
import { RpcClient } from '../../shared/rpc/client';
import { RpcServer } from '../../shared/rpc/server';
import { createMemoryTransportPair } from '../../shared/rpc/transport';
import type { ItemOp } from '../../shared/sessions';
import { type Kernel, startKernel } from '../kernel/kernel';
import { setDriverLoadersForTests } from '.';
import { isRunning } from './drivers/contract.test-suite';
import { createDemoDriver, type DemoDriver } from './drivers/demo';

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

/** Warnings and errors, as one line each, to show that nothing is logged after a stop. */
function recordingLog(): { readonly log: Logger; readonly lines: string[] } {
  const lines: string[] = [];
  const log: Logger = {
    debug: () => undefined,
    info: () => undefined,
    warn: (message) => lines.push(`warn ${message}`),
    error: (message) => lines.push(`error ${message}`),
    child: () => log,
  };
  return { log, lines };
}

interface BootOptions {
  /** Each demo session starts a harmless idle child process. */
  readonly child?: boolean;
  readonly delayMs?: number;
  readonly log?: Logger;
  /** The demo's probes wait for this first. */
  readonly holdProbe?: Promise<void>;
  /** Receives every demo driver built. */
  readonly drivers?: DemoDriver[];
}

async function boot(
  dataDir: string,
  options: BootOptions = {},
): Promise<{ kernel: Kernel; client: RpcClient<Contract> }> {
  setDriverLoadersForTests({
    demo: async () => ({
      default: (context) => {
        const driver = createDemoDriver(context, {
          delayMs: options.delayMs ?? 1,
          child: options.child === true,
        });
        const hold = options.holdProbe;
        if (hold !== undefined) {
          const probe = driver.probe.bind(driver);
          driver.probe = async () => {
            await hold;
            return probe();
          };
        }
        options.drivers?.push(driver);
        return driver;
      },
    }),
  });
  const kernel = await startKernel({ dataDir, log: options.log ?? silent });
  const client = new RpcClient<Contract>({ timeoutMs: 5000 });
  const [a, b] = createMemoryTransportPair();
  kernel.accept(b, { id: 'test', kind: 'test' });
  client.attach(a);
  return { kernel, client };
}

// Each case starts the whole host, some of them twice: seconds on a busy machine.
describe('sessions domain over RPC', { timeout: 30_000 }, () => {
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

describe('sessions domain at quit', () => {
  const newThread = (client: RpcClient<Contract>, cwd: string) =>
    client.call('sessions.createThread', {
      scope: { kind: 'project', projectId: 'p1' },
      cwd,
      providerId: 'demo',
      controls: {},
      title: null,
      instructions: null,
    });

  it('stops with live turns within the bound, says nothing after, and leaves no process', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'complot-sessions-'));
    cleanup.push(() => rmSync(dataDir, { recursive: true, force: true }));
    const drivers: DemoDriver[] = [];
    const { log, lines } = recordingLog();
    const { kernel, client } = await boot(dataDir, { child: true, delayMs: 50, log, drivers });
    let stopped = false;
    cleanup.push(async () => {
      if (!stopped) await kernel.stop();
    });
    await client.call('sessions.refreshProviders');
    for (const thread of [await newThread(client, dataDir), await newThread(client, dataDir)]) {
      await client.call('sessions.send', {
        threadId: thread.id,
        text: 'slow',
        attachments: [],
        whenBusy: 'auto',
      });
    }
    const [driver] = drivers;
    if (driver === undefined) throw new Error('the demo driver was not built');
    await expect.poll(() => driver.pids.filter(isRunning).length, { timeout: 10_000 }).toBe(2);
    expect(await client.call('system.busy')).toEqual({ count: 2 });

    const published = vi.spyOn(RpcServer.prototype, 'publish');
    cleanup.push(() => published.mockRestore());
    const started = performance.now();
    await kernel.stop();
    stopped = true;
    // Demo sessions end their processes at once: no grace to wait out.
    expect(performance.now() - started).toBeLessThan(2_500);
    const said = published.mock.calls.length;
    const logged = lines.length;
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(published.mock.calls.length).toBe(said);
    expect(lines.slice(logged)).toEqual([]);
    expect(driver.pids.filter(isRunning)).toEqual([]);
  });

  it('asks the tools again when the language changes, and sends the plan-usage notes anew', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'complot-sessions-'));
    cleanup.push(() => rmSync(dataDir, { recursive: true, force: true }));
    const drivers: DemoDriver[] = [];
    const { kernel, client } = await boot(dataDir, { drivers });
    cleanup.push(() => kernel.stop());
    let sent = 0;
    client.on('sessions.limitsChanged', () => {
      sent++;
    });
    await client.call('sessions.refreshProviders');
    // What the first probe and its plan-usage read publish has settled.
    await new Promise((resolve) => setTimeout(resolve, 300));
    const driver = drivers.at(-1);
    if (driver === undefined) throw new Error('no demo driver');
    const probe = vi.spyOn(driver, 'probe');
    const before = sent;
    // A reason a tool gave (signed out, no plan usage) was written in the language of that moment.
    await client.call('settings.set', { key: 'general.language', value: 'es' });
    for (let waited = 0; waited < 3000 && sent === before; waited += 50) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(sent).toBeGreaterThan(before);
    expect(probe).toHaveBeenCalled();
  });

  it('a first probe still running at quit reports nothing afterwards', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'complot-sessions-'));
    cleanup.push(() => rmSync(dataDir, { recursive: true, force: true }));
    let release = () => undefined as void;
    const holdProbe = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { log, lines } = recordingLog();
    const { kernel } = await boot(dataDir, { log, holdProbe });
    const published = vi.spyOn(RpcServer.prototype, 'publish');
    cleanup.push(() => published.mockRestore());
    await kernel.stop();
    const said = published.mock.calls.length;
    const logged = lines.length;
    release();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(published.mock.calls.map(([topic]) => topic).slice(said)).toEqual([]);
    expect(lines.slice(logged)).toEqual([]);
  });
});
