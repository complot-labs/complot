import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Contract } from '../../shared/contract';
import { RpcClient } from '../../shared/rpc/client';
import { createMemoryTransportPair } from '../../shared/rpc/transport';
import { startKernel } from '../kernel/kernel';
import { setDriverLoadersForTests } from '../sessions';
import { createDemoDriver } from '../sessions/drivers/demo';
import { silent } from '../sessions/engine/testing';

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const task of cleanup.splice(0).reverse()) await task();
  setDriverLoadersForTests(null);
});

describe('agents domain over RPC', () => {
  it('creates an agent, talks to it, and answers every read the interface needs', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'complot-agents-'));
    cleanup.push(() => rmSync(dataDir, { recursive: true, force: true, maxRetries: 5 }));
    setDriverLoadersForTests({
      demo: async () => ({ default: (context) => createDemoDriver(context, { delayMs: 1 }) }),
    });
    const kernel = await startKernel({ dataDir, log: silent });
    cleanup.push(() => kernel.stop());
    const client = new RpcClient<Contract>({ timeoutMs: 5000 });
    const [a, b] = createMemoryTransportPair();
    kernel.accept(b, { id: 'test', kind: 'test' });
    client.attach(a);
    await client.call('sessions.refreshProviders');

    const agent = await client.call('agents.create', {
      name: 'Planner',
      role: 'keeps the week in order',
      color: null,
      faceSeed: null,
      instructions: 'Be brief.',
      providerId: 'demo',
      controls: {},
      browserMode: null,
      tools: null,
      folders: [],
    });
    expect(agent.controls.access).toBe('ask');
    // The agent's workspace is a files root: listed, readable; around it stays refused.
    writeFileSync(join(agent.workspace, 'notes.txt'), 'kiwi');
    expect((await client.call('files.roots')).map((root) => root.toLowerCase())).toContain(
      agent.workspace.toLowerCase(),
    );
    const listed = await client.call('files.list', { path: agent.workspace });
    expect(listed.entries.map((entry) => entry.name)).toContain('notes.txt');
    await expect(
      client.call('files.list', { path: join(dataDir, 'agents') }),
    ).rejects.toMatchObject({ code: 'files.outside_root' });
    await expect(
      client.call('files.list', { path: join(agent.workspace, '..', '..') }),
    ).rejects.toMatchObject({ code: 'files.outside_root' });
    await expect(
      client.call('agents.create', { name: 5, providerId: 'demo' } as never),
    ).rejects.toThrow();

    const ended = new Promise<void>((resolve) => {
      client.on('sessions.itemsChanged', (change) => {
        if (change.ops.some((op) => op.op !== 'append' && op.item.kind === 'turnEnd')) resolve();
      });
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const sent = await client.call('agents.send', {
      agentId: agent.id,
      threadId: null,
      text: 'whoami',
      whenBusy: 'auto',
    });
    await ended;
    const { items } = await client.call('sessions.items', {
      threadId: sent.threadId,
      beforeSeq: null,
      limit: 50,
    });
    const told = items.flatMap((item) => (item.kind === 'text' ? [item.text] : [])).join('\n');
    expect(told).toContain('You are Planner, keeps the week in order.');
    expect(told).toContain('Be brief.');

    const [conversation] = await client.call('agents.conversations', {
      agentId: agent.id,
      archived: false,
    });
    expect(conversation).toMatchObject({ main: true, routineId: null });
    const [status] = await client.call('agents.statuses');
    expect(status?.abilities.find((ability) => ability.id === 'browser')).toMatchObject({
      available: false,
      reason: 'The browser opens only inside the app',
    });

    const preview = await client.call('agents.previewSchedule', {
      schedule: { kind: 'daily', time: '09:00' },
      timeZone: 'Europe/Madrid',
      count: 3,
    });
    expect(preview.times).toHaveLength(3);
    await expect(
      client.call('agents.previewSchedule', {
        schedule: { kind: 'interval', every: 1, unit: 'minutes', from: null, to: null, days: null },
        timeZone: null,
        count: 3,
      }),
    ).rejects.toThrow('every must be 5 minutes');
    expect(await client.call('agents.scheduler')).toMatchObject({
      nextRun: null,
      activeRoutines: 0,
      consented: false,
    });
    const listing = await client.call('agents.toolApps', { providerId: 'demo' });
    expect(listing.unavailable).toBe('The demo tool keeps no apps of its own');

    const exported = await client.call('agents.exportAgent', {
      id: agent.id,
      memories: false,
      routines: false,
      files: false,
    });
    const copy = await client.call('agents.importAgent', { content: exported.content });
    expect(copy).toMatchObject({ name: 'Planner', instructions: 'Be brief.', folders: [] });

    await client.call('agents.pause', { id: agent.id });
    await expect(
      client.call('agents.send', {
        agentId: agent.id,
        threadId: null,
        text: 'hi',
        whenBusy: 'auto',
      }),
    ).rejects.toThrow('Planner is paused');
    // The engine's own way in refuses too, with the agent's state as the words.
    await expect(
      client.call('sessions.send', {
        threadId: sent.threadId,
        text: 'hi',
        attachments: [],
        whenBusy: 'auto',
      }),
    ).rejects.toMatchObject({ code: 'agents.paused', message: 'Planner is paused' });
    await client.call('agents.remove', { id: agent.id, workspace: 'keep', clearBrowser: false });
    expect((await client.call('agents.list')).map((a) => a.id)).toEqual([copy.id]);
    // A whole host boots, runs turns and stops here: 2–9 s on a loaded machine.
  }, 30_000);

  it('takes the answer to "Keep it?" for a routine and to "Keep watching?" for a watch', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'complot-agents-'));
    cleanup.push(() => rmSync(dataDir, { recursive: true, force: true, maxRetries: 5 }));
    const kernel = await startKernel({ dataDir, log: silent });
    cleanup.push(() => kernel.stop());
    const client = new RpcClient<Contract>({ timeoutMs: 5000 });
    const [a, b] = createMemoryTransportPair();
    kernel.accept(b, { id: 'test', kind: 'test' });
    client.attach(a);
    const answer = (kind: string, id: string) =>
      client.call('agents.answerLife', {
        kind: kind as 'routine' | 'watch',
        id,
        noticeId: 'n1',
        answer: 'keep',
      });
    // Each kind reaches its own engine: the routines', and the watches' duties.
    await expect(answer('routine', 'r1')).rejects.toMatchObject({
      code: 'agents.not_found',
      message: 'No routine r1',
    });
    await expect(answer('watch', 'w1')).rejects.toMatchObject({
      code: 'agents.not_found',
      message: 'No watch w1',
    });
    await expect(answer('room', 'x1')).rejects.toThrow();
  }, 30_000);
});
