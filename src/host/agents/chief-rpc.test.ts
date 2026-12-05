import { mkdtempSync, rmSync } from 'node:fs';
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

const until = async (check: () => Promise<boolean>) => {
  for (let i = 0; i < 400; i++) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error('timed out');
};

describe('the chief of staff over RPC', () => {
  it('leads, briefs, lists what waits, and talks in a room through the domain', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'complot-chief-'));
    cleanup.push(() => rmSync(dataDir, { recursive: true, force: true, maxRetries: 5 }));
    setDriverLoadersForTests({
      demo: async () => ({ default: (context) => createDemoDriver(context, { delayMs: 1 }) }),
    });
    const kernel = await startKernel({ dataDir, log: silent });
    cleanup.push(() => kernel.stop());
    const client = new RpcClient<Contract>({ timeoutMs: 10_000 });
    const [a, b] = createMemoryTransportPair();
    kernel.accept(b, { id: 'test', kind: 'test' });
    client.attach(a);
    await client.call('sessions.refreshProviders');

    const writer = await client.call('agents.create', {
      name: 'Writer',
      role: 'drafts posts',
      color: null,
      faceSeed: null,
      instructions: '',
      providerId: 'demo',
      controls: {},
      browserMode: null,
      tools: null,
      folders: [],
    });
    await expect(
      client.call('agents.createPrimary', {
        providerId: 'demo',
        controls: {},
        name: null,
        briefing: { time: '25:00', timeZone: null },
      }),
    ).rejects.toThrow('time of day');
    const chief = await client.call('agents.createPrimary', {
      providerId: 'demo',
      controls: {},
      name: 'Lead',
      briefing: { time: '08:30', timeZone: 'UTC' },
    });
    expect(chief.primary).toBe(true);
    expect((await client.call('agents.list')).map((agent) => agent.id)).toEqual([
      chief.id,
      writer.id,
    ]);
    const routines = await client.call('agents.routines', { agentId: chief.id });
    expect(routines.map((r) => [r.name, r.briefing])).toEqual([['Daily briefing', true]]);
    expect(
      (await client.call('agents.briefingPreset', { time: '09:00', timeZone: 'UTC' })).id,
    ).toBe(routines[0]?.id);

    const quiet = await client.call('agents.briefNow');
    expect(quiet.state).toBe('nothingNew');
    expect((await client.call('agents.briefings', { limit: 5 })).map((x) => x.id)).toEqual([
      quiet.id,
    ]);
    expect((await client.call('agents.attention')).items).toEqual([]);
    expect(await client.call('agents.checkIns', { limit: null })).toEqual([]);
    expect(await client.call('agents.delegations', { agentId: null })).toEqual([]);
    expect(await client.call('agents.proposals', { agentId: chief.id })).toEqual([]);
    await expect(
      client.call('agents.acceptProposal', { id: 'nope', picks: [9] }),
    ).rejects.toThrow();

    const room = await client.call('agents.createRoom', {
      name: 'Launch',
      memberIds: [writer.id, chief.id],
      hostId: null,
    });
    expect(room.hostId).toBe(chief.id);
    const posted = await client.call('agents.postToRoom', {
      roomId: room.id,
      text: 'hello',
      mentions: [],
    });
    expect(posted.woken).toBe(1);
    await until(
      async () =>
        (await client.call('agents.roomMessages', { roomId: room.id, limit: 10 })).messages
          .length === 2,
    );
    const page = await client.call('agents.roomMessages', { roomId: room.id, limit: 1 });
    expect(page).toMatchObject({ hasMore: true, messages: [{ agentId: chief.id, seq: 2 }] });
    const renamed = await client.call('agents.updateRoom', {
      id: room.id,
      patch: { name: 'Launch week', memberIds: null, hostId: null },
    });
    expect(renamed.name).toBe('Launch week');
    expect((await client.call('agents.rooms')).map((r) => r.name)).toEqual(['Launch week']);

    expect(await client.call('agents.setPrimary', { id: writer.id })).toMatchObject({
      id: writer.id,
      primary: true,
    });
    expect((await client.call('agents.routines', { agentId: writer.id }))[0]?.briefing).toBe(true);
    await client.call('agents.removeRoom', { id: room.id });
    expect(await client.call('agents.rooms')).toEqual([]);
  }, 30_000);
});
