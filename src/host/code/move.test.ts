import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { Contract } from '../../shared/contract';
import { RpcClient } from '../../shared/rpc/client';
import { createMemoryTransportPair } from '../../shared/rpc/transport';
import type { Item, Thread } from '../../shared/sessions';
import { type Sandbox, sandbox, silent } from '../git/testing/sandbox';
import { startKernel } from '../kernel/kernel';
import { setDriverLoadersForTests } from '../sessions';
import { createDemoDriver } from '../sessions/drivers/demo';

/**
 * A Code thread changing tool, in a real host kernel driven over RPC the way a window does: the
 * scripted tool and a stand-in of it named Beta, a throwaway repository, the code domain's
 * snapshots around each turn. The thread stays one thread; the new tool hears what was said,
 * where the work is and which files changed.
 */

let box: Sandbox;
const saved = { global: process.env.GIT_CONFIG_GLOBAL, nosystem: process.env.GIT_CONFIG_NOSYSTEM };
const stops: (() => Promise<void>)[] = [];

beforeAll(() => {
  box = sandbox();
  process.env.GIT_CONFIG_GLOBAL = box.env.GIT_CONFIG_GLOBAL;
  process.env.GIT_CONFIG_NOSYSTEM = '1';
});
afterAll(async () => {
  if (saved.global === undefined) delete process.env.GIT_CONFIG_GLOBAL;
  else process.env.GIT_CONFIG_GLOBAL = saved.global;
  if (saved.nosystem === undefined) delete process.env.GIT_CONFIG_NOSYSTEM;
  else process.env.GIT_CONFIG_NOSYSTEM = saved.nosystem;
  // Windows lets go of the stopped host's files a moment later.
  for (let attempt = 0; ; attempt++) {
    try {
      box.cleanup();
      return;
    } catch (error) {
      if (attempt >= 5) throw error;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
});
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
  setDriverLoadersForTests(null);
});

type Client = RpcClient<Contract>;

async function boot(): Promise<Client> {
  const dir = join(box.dir, 'data');
  mkdirSync(dir, { recursive: true });
  setDriverLoadersForTests({
    demo: async () => ({ default: (context) => createDemoDriver(context, { delayMs: 1 }) }),
    beta: async () => ({
      default: (context) =>
        createDemoDriver(context, { delayMs: 1, standIn: { id: 'beta', name: 'Beta' } }),
    }),
  });
  const kernel = await startKernel({ dataDir: dir, log: silent });
  stops.push(() => kernel.stop());
  const client = new RpcClient<Contract>({ timeoutMs: 30_000 });
  const [a, b] = createMemoryTransportPair();
  kernel.accept(b, { id: 'window:1', kind: 'window' });
  client.attach(a);
  return client;
}

async function until<T>(read: () => Promise<T | undefined>, what: string): Promise<T> {
  const deadline = Date.now() + 45_000;
  for (;;) {
    const value = await read();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

const itemsOf = async (client: Client, threadId: string): Promise<readonly Item[]> =>
  (await client.call('sessions.items', { threadId, beforeSeq: null, limit: 200 })).items;

const settled = (client: Client, threadId: string): Promise<Thread> =>
  until(async () => {
    const thread = await client.call('sessions.thread', { id: threadId });
    return thread?.state === 'idle' && thread.queued.length === 0 ? thread : undefined;
  }, 'the thread to settle');

describe('a Code thread that changes tool', { timeout: 120_000 }, () => {
  it('stays one thread in the same folder, and the new tool hears the conversation and the changed files', async () => {
    const client = await boot();
    const repo = box.repo('greeting');
    const project = await client.call('projects.add', { path: repo, name: null });
    const started = await client.call('code.startThread', {
      projectId: project.id,
      workspace: 'root',
      baseRef: null,
      providerId: 'demo',
      controls: {},
      firstMessage: 'Remember the codename Juniper, then please approve this',
      attachments: [],
    });
    const threadId = started.thread.id;

    // The turn stops at an approval; the files change while it waits, as a tool would change them.
    const waiting = await until(async () => {
      const thread = await client.call('sessions.thread', { id: threadId });
      return thread?.state === 'waiting' && thread.pendingRequestId !== null ? thread : undefined;
    }, 'the approval');
    await until(
      async () => ((await client.call('code.turns', { threadId })).length === 1 ? true : undefined),
      'the first snapshot',
    );
    writeFileSync(join(repo, 'notes.txt'), 'made in the turn\n');
    writeFileSync(join(repo, 'README.md'), '# Test\n\nchanged line\n');
    const request = (await itemsOf(client, threadId)).find(
      (item) => item.kind === 'request' && item.request.id === waiting.pendingRequestId,
    );
    if (request?.kind !== 'request') throw new Error('the approval is missing');
    const allow = request.request.choices.find((choice) => choice.role === 'allow');
    await client.call('sessions.answer', {
      threadId,
      requestId: request.request.id,
      answer: { choiceId: allow?.id ?? null, text: null, picks: {} },
    });
    await settled(client, threadId);
    await until(async () => {
      const turns = await client.call('code.turns', { threadId });
      return turns[0]?.after != null ? turns : undefined;
    }, 'the closing snapshot');
    const before = (await itemsOf(client, threadId)).map((item) => item.id);

    const moved = await client.call('limits.moveThread', { threadId, providerId: 'beta' });
    expect(moved).toMatchObject({ id: threadId, providerId: 'beta', cwd: repo, archivedAt: null });
    // Nothing opened, nothing archived; the workspace and its turns are the thread's still.
    const threads = await client.call('sessions.threads', { scope: null, archived: false });
    expect(threads.map((thread) => thread.id)).toEqual([threadId]);
    expect(await client.call('sessions.threads', { scope: null, archived: true })).toEqual([]);
    const workspace = (await client.call('code.workspaces', undefined)).find(
      (entry) => entry.threadId === threadId,
    );
    expect(workspace).toMatchObject({ folder: repo, state: 'ready' });
    const after = await itemsOf(client, threadId);
    expect(after.slice(0, before.length).map((item) => item.id)).toEqual(before);
    const line = after.at(-1);
    expect(line?.kind === 'notice' ? line.notice.text : null).toBe('Now on Beta · Demo Swift');

    // The next message opens Beta's session with what was said and where the work stands.
    await client.call('sessions.send', {
      threadId,
      text: 'whoami',
      attachments: [],
      whenBusy: 'queue',
    });
    await settled(client, threadId);
    const told = (await itemsOf(client, threadId))
      .flatMap((item) => (item.kind === 'text' ? [item.text] : []))
      .at(-1);
    expect(told).toContain('Until now it ran on Demo');
    expect(told).toContain('Remember the codename Juniper');
    expect(told).toContain(`Folder: ${repo}`);
    expect(told).toContain('Branch: main');
    expect(told).toContain('- notes.txt (new)');
    expect(told).toContain('- README.md');
    expect(told).toContain('do not redo it');
    expect(await client.call('code.turns', { threadId })).toHaveLength(2);
  });
});
