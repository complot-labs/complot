import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import type { Contract } from '../../shared/contract';
import { DESK_ALL, DESK_LIMITS, DESK_TOOLS, type DeskTerminal, phoneLeaf } from '../../shared/desk';
import { RpcClient } from '../../shared/rpc/client';
import { createMemoryTransportPair } from '../../shared/rpc/transport';
import { type Sandbox, sandbox, silent } from '../git/testing/sandbox';
import { type Kernel, startKernel } from '../kernel/kernel';
import { setDriverLoadersForTests } from '../sessions';

/** The domain as the window meets it, in a whole host with no coding tool. */

const globalConfig = process.env.GIT_CONFIG_GLOBAL;
let box: Sandbox;
let folder: string;
let kernel: Kernel;
let client: RpcClient<Contract>;

beforeAll(async () => {
  setDriverLoadersForTests({});
  box = sandbox();
  process.env.GIT_CONFIG_GLOBAL = box.env.GIT_CONFIG_GLOBAL;
  const data = join(box.dir, 'data');
  folder = join(box.dir, 'shop');
  for (const made of [folder, data]) mkdirSync(made);
  kernel = await startKernel({ dataDir: data, log: silent });
  client = new RpcClient<Contract>({ timeoutMs: 10_000 });
  const [a, b] = createMemoryTransportPair();
  kernel.accept(b, { id: 'test', kind: 'test' });
  client.attach(a);
}, 30_000);
afterAll(async () => {
  await kernel.stop();
  setDriverLoadersForTests(null);
  if (globalConfig === undefined) delete process.env.GIT_CONFIG_GLOBAL;
  else process.env.GIT_CONFIG_GLOBAL = globalConfig;
  box.cleanup();
});

it('names every tool, refuses what is no call, and keeps each place as it was left', async () => {
  const tools = await client.call('desk.tools');
  expect(tools.map((tool) => tool.id)).toEqual([...DESK_TOOLS]);
  expect(await client.call('desk.list')).toEqual([]);
  const project = await client.call('projects.add', { path: folder, name: null });
  const bad = { code: 'invalid_params' };
  await expect(
    client.call('desk.open', { projectId: project.id, tool: 'other' as 'claude' }),
  ).rejects.toMatchObject(bad);
  await expect(
    client.call('desk.open', { projectId: project.id, tool: null, cols: 1 }),
  ).rejects.toMatchObject(bad);
  await expect(client.call('desk.wake', { id: '' })).rejects.toMatchObject(bad);
  await expect(client.call('desk.close', { id: 'none' })).rejects.toMatchObject({
    code: 'desk.not_found',
  });
  await expect(
    client.call('desk.saveLayout', { place: DESK_ALL, layout: { pages: [{}], at: 0 } as never }),
  ).rejects.toMatchObject(bad);

  const { id } = await client.call('desk.open', { projectId: project.id, tool: null });
  const tab = `tab:${project.id}/t1`;
  const layout = {
    pages: [
      { tree: { dir: 'row' as const, kids: [id, tab], sizes: [2, 1] }, auto: false, focus: id },
      { tree: 'tab:gone/t2', auto: true, focus: null },
    ],
    at: 1,
  };
  expect(await client.call('desk.layout', { place: project.id })).toBeNull();
  await client.call('desk.saveLayout', { place: project.id, layout });
  expect(await client.call('desk.layout', { place: project.id })).toEqual({
    pages: [layout.pages[0]],
    at: 0,
  });
  // A phone of a project there is, three of them at most, and nothing that only looks like one.
  const phones = ['1', '2', '3', '4'].map((name) => phoneLeaf(project.id, name));
  const kids = [id, ...phones, phoneLeaf('gone', '1'), 'phone:', `phone:${project.id}`];
  await client.call('desk.saveLayout', {
    place: DESK_ALL,
    layout: {
      pages: [{ tree: { dir: 'row', kids, sizes: kids.map(() => 1) }, auto: true, focus: null }],
      at: 0,
    },
  });
  expect((await client.call('desk.layout', { place: DESK_ALL }))?.pages[0]?.tree).toMatchObject({
    kids: [id, ...phones.slice(0, 3)],
  });
  expect((await client.call('desk.rename', { id, title: '  my   shell ' })).title).toBe('my shell');
  await expect(client.call('desk.hide', { id, hidden: 'yes' as never })).rejects.toMatchObject(bad);
  expect((await client.call('desk.hide', { id, hidden: true })).hidden).toBe(true);
  expect(await client.call('desk.close', { id })).toEqual({ kept: null });
  expect(await client.call('desk.layout', { place: project.id })).toEqual({
    pages: [{ tree: tab, auto: false, focus: tab }],
    at: 0,
  });
}, 30_000);

it('takes what was typed early as one plain line, and only a conversation the tool lists', async () => {
  const path = join(box.dir, 'notes');
  mkdirSync(path);
  const project = await client.call('projects.add', { path, name: null });
  const { id } = await client.call('desk.open', { projectId: project.id, tool: null });
  const ends = String.fromCharCode(13);
  const escapes = String.fromCharCode(27);
  for (const text of ['', `a${ends}`, 'a\nb', `${escapes}[A`, 'x'.repeat(DESK_LIMITS.early + 1)]) {
    await expect(client.call('desk.early', { id, text })).rejects.toMatchObject({
      code: 'invalid_params',
    });
  }
  await expect(client.call('desk.early', { id: 'none', text: 'a' })).rejects.toMatchObject({
    code: 'desk.not_found',
  });
  await expect(
    client.call('desk.open', { projectId: project.id, tool: 'claude', earlier: '--print' }),
  ).rejects.toMatchObject({ code: 'desk.no_conversation' });
  expect(await client.call('desk.earlier', { projectId: project.id, tool: 'codex' })).toEqual([]);
  // One that runs is not one that waits to come back: it answers as it is.
  const now = await client.call('desk.comeBack', { id });
  expect(now.returns).toBeUndefined();
  await client.call('desk.close', { id });
  await expect(client.call('desk.comeBack', { id })).rejects.toMatchObject({
    code: 'desk.not_found',
  });
}, 30_000);

it("a copy of its own is made as a thread's, and goes only when nothing in it would be lost", async () => {
  const repo = box.repo('widgets');
  box.write(repo, 'README.md', 'not committed\n');
  const project = await client.call('projects.add', { path: repo, name: null });
  const open = async (): Promise<DeskTerminal> => {
    const { id } = await client.call('desk.open', {
      projectId: project.id,
      tool: null,
      worktree: true,
    });
    return vi.waitFor(
      async () => {
        const found = (await client.call('desk.list')).find((terminal) => terminal.id === id);
        if (found?.terminalId == null) throw new Error(`not yet: ${JSON.stringify(found)}`);
        return found;
      },
      { timeout: 60_000, interval: 50 },
    );
  };
  const one = await open();
  expect(one.branch).toMatch(/terminal$/);
  expect(one.cwd).not.toBe(repo);
  expect(readFileSync(join(one.cwd, 'README.md'), 'utf8')).toContain('not committed');
  // Only what came from the project's folder is in it, and that folder still has it.
  expect(await client.call('desk.close', { id: one.id })).toEqual({ kept: null });
  await vi.waitFor(() => expect(existsSync(one.cwd)).toBe(false), { timeout: 20_000 });

  const two = await open();
  box.write(two.cwd, 'made-here.txt', 'its own\n');
  expect(await client.call('desk.close', { id: two.id })).toEqual({ kept: two.cwd });
  expect(existsSync(join(two.cwd, 'made-here.txt'))).toBe(true);
}, 120_000);
