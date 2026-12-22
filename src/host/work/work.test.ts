import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { ThreadWorkspace } from '../../shared/code';
import type { Contract } from '../../shared/contract';
import type { Project } from '../../shared/projects';
import { RpcClient } from '../../shared/rpc/client';
import { createMemoryTransportPair } from '../../shared/rpc/transport';
import type { Thread } from '../../shared/sessions';
import type { TaskList, ThreadWork } from '../../shared/work';
import { type Sandbox, sandbox, silent } from '../git/testing/sandbox';
import { startKernel } from '../kernel/kernel';
import { setDriverLoadersForTests } from '../sessions';
import { createDemoDriver } from '../sessions/drivers/demo';

/** The domain in a real host kernel over RPC, with the scripted tool and throwaway repositories. */

let box: Sandbox;
const saved = { global: process.env.GIT_CONFIG_GLOBAL, nosystem: process.env.GIT_CONFIG_NOSYSTEM };
const stops: (() => Promise<void>)[] = [];
let made = 0;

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
  // A git that was reading when its host stopped leaves the folder a moment later.
  for (let tries = 0; ; tries++) {
    try {
      box.cleanup();
      return;
    } catch (error) {
      if (tries === 30) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
}, 60_000);
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
  setDriverLoadersForTests(null);
});

async function world() {
  const n = made++;
  const dir = join(box.dir, `work-${n}`);
  mkdirSync(dir, { recursive: true });
  setDriverLoadersForTests({
    demo: async () => ({ default: (context) => createDemoDriver(context, { delayMs: 1 }) }),
  });
  const kernel = await startKernel({ dataDir: dir, log: silent });
  stops.push(() => kernel.stop());
  const client = new RpcClient<Contract>({ timeoutMs: 200_000 });
  const [a, b] = createMemoryTransportPair();
  kernel.accept(b, { id: 'window:1', kind: 'window' });
  client.attach(a);
  await client.call('sessions.providers');
  const workspaces = new Map<string, ThreadWorkspace>();
  const threads = new Map<string, Thread>();
  const works = new Map<string, ThreadWork>();
  let tasks: TaskList = { waiting: [], hold: null };
  client.on('code.workspaceChanged', (workspace) => workspaces.set(workspace.threadId, workspace));
  client.on('sessions.threadChanged', (thread) => threads.set(thread.id, thread));
  client.on('work.changed', (work) => works.set(work.threadId, work));
  client.on('work.tasksChanged', (list) => {
    tasks = list;
  });
  async function until<T>(read: () => T | undefined, what: string): Promise<T> {
    const deadline = Date.now() + 60_000;
    for (;;) {
      const value = read();
      if (value !== undefined) return value;
      if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
  }
  const root = box.repo(`shop-${n}`);
  const project: Project = await client.call('projects.add', { path: root, name: null });
  /** A thread at rest in its own worktree, on its branch. */
  const start = async (firstMessage: string): Promise<{ id: string; folder: string }> => {
    const { thread } = await client.call('code.startThread', {
      projectId: project.id,
      workspace: 'worktree',
      baseRef: 'main',
      providerId: 'demo',
      controls: {},
      firstMessage,
      attachments: [],
    });
    const folder = await until(() => {
      const workspace = workspaces.get(thread.id);
      const now = threads.get(thread.id);
      const rests = now?.state === 'idle' && now.preview !== null;
      return workspace?.state === 'ready' && workspace.branch !== null && rests
        ? (workspace.folder ?? undefined)
        : undefined;
    }, 'the thread at rest');
    return { id: thread.id, folder };
  };
  return { client, root, project, start, until, threads, works, tasks: () => tasks };
}

const blocked = async (work: Promise<unknown>) => {
  const error = await work.then(
    () => null,
    (reason: unknown) => reason as { code: string; data: unknown },
  );
  expect(error?.code).toBe('work.blocked');
  return error?.data;
};

describe('a thread’s work going home', { timeout: 240_000 }, () => {
  it('commits what is loose, merges it into the project’s folder, and takes it back', async () => {
    const w = await world();
    const { id, folder } = await w.start('Add a page');
    box.write(folder, 'page.txt', 'a page\n');
    box.write(w.root, 'draft.txt', 'mine, not committed\n');
    const before = box.git(w.root, 'rev-parse', 'main');

    const merge = await w.client.call('work.merge', { threadId: id });
    expect(merge).toMatchObject({ base: 'main', files: 1, threadId: id });
    expect(readFileSync(join(w.root, 'page.txt'), 'utf8')).toBe('a page\n');
    expect(readFileSync(join(w.root, 'draft.txt'), 'utf8')).toBe('mine, not committed\n');
    expect(box.git(folder, 'status', '--porcelain')).toBe('');
    const home = await w.until(() => {
      const work = w.works.get(id);
      return work?.merged != null && work.ahead === 0 ? work : undefined;
    }, 'the merge on the thread');
    expect(home.merged?.id).toBe(merge.id);
    expect(await blocked(w.client.call('work.merge', { threadId: id }))).toEqual({
      block: { kind: 'nothing' },
      base: 'main',
    });

    await w.client.call('work.undoMerge', { id: merge.id });
    expect(box.git(w.root, 'rev-parse', 'main')).toBe(before);
    expect(existsSync(join(w.root, 'page.txt'))).toBe(false);
    expect(readFileSync(join(w.root, 'draft.txt'), 'utf8')).toBe('mine, not committed\n');
    // The work itself is still the thread's.
    expect(readFileSync(join(folder, 'page.txt'), 'utf8')).toBe('a page\n');
    await w.until(() => (w.works.get(id)?.merged === null ? true : undefined), 'the merge gone');
  });

  it('says what the hook of its commit lacked, then takes along only what it was asked to', async () => {
    const w = await world();
    box.write(w.root, 'package.json', '{"devDependencies":{"look":"1.0.0"}}');
    box.write(w.root, '.gitignore', 'node_modules/');
    box.git(w.root, 'add', '--all');
    box.git(w.root, 'commit', '--quiet', '-m', 'A package');
    box.write(w.root, '.git/hooks/pre-commit', '#!/bin/sh\ntest -d node_modules');
    const { id, folder } = await w.start('Add a page');
    box.write(folder, 'page.txt', 'a page');
    const refused = await w.client.call('work.merge', { threadId: id }).catch((error) => error);
    expect(refused).toMatchObject({
      code: 'work.commit_failed',
      data: {
        code: 'git.hook_failed',
        data: { what: 'commit', install: { folder, command: 'npm install' } },
      },
    });
    box.write(folder, 'node_modules/look/index.js', '');
    box.write(folder, 'package-lock.json', '{}');
    await w.client.call('work.merge', { threadId: id, paths: ['page.txt'] });
    expect(box.git(w.root, 'show', '--name-only', '--format=', 'main')).toBe('page.txt');
    expect(box.git(folder, 'status', '--porcelain')).toBe('?? package-lock.json');
  });

  it('stops at a conflict before anything moves, and goes through once it is resolved', async () => {
    const w = await world();
    const { id, folder } = await w.start('Change the first line');
    box.write(folder, 'README.md', 'the thread’s words\n');
    box.write(w.root, 'README.md', 'other words\n');
    box.git(w.root, 'commit', '--quiet', '--all', '-m', 'Other words');
    const before = box.git(w.root, 'rev-parse', 'main');
    expect(await blocked(w.client.call('work.merge', { threadId: id }))).toEqual({
      block: { kind: 'conflicts', files: ['README.md'] },
      base: 'main',
    });
    expect(box.git(w.root, 'rev-parse', 'main')).toBe(before);
    expect(box.git(w.root, 'status', '--porcelain')).toBe('');
    // What the agent is asked to do, in the thread's own worktree.
    try {
      box.git(folder, 'merge', '--quiet', 'main');
    } catch {
      // It conflicts: that is the point.
    }
    expect(await blocked(w.client.call('work.merge', { threadId: id }))).toMatchObject({
      block: { kind: 'unfinished', where: 'thread' },
    });
    box.write(folder, 'README.md', 'both words\n');
    box.git(folder, 'commit', '--quiet', '--all', '--no-edit');
    await w.client.call('work.merge', { threadId: id });
    expect(readFileSync(join(w.root, 'README.md'), 'utf8')).toBe('both words\n');
  });

  it('brings the work back whole when its thread was archived and its worktree is gone', async () => {
    const w = await world();
    const { id, folder } = await w.start('Add a page');
    box.write(folder, 'page.txt', 'a page\n');
    const merge = await w.client.call('work.merge', { threadId: id });
    const branch = box.git(folder, 'branch', '--show-current');
    await w.client.call('code.archive', { threadIds: [id], archived: true });
    const branches = (): string[] =>
      box.git(w.root, 'branch', '--format=%(refname:short)').split('\n');
    await w.until(() => (branches().includes(branch) ? undefined : true), 'the branch gone');

    await w.client.call('work.undoMerge', { id: merge.id });
    expect(existsSync(join(w.root, 'page.txt'))).toBe(false);
    expect(box.git(w.root, 'show', `${branch}:page.txt`)).toBe('a page');
    expect((await w.client.call('sessions.thread', { id }))?.archivedAt).toBeNull();
    // It rests with no folder, and goes home again from its branch alone.
    await w.client.call('work.merge', { threadId: id });
    expect(readFileSync(join(w.root, 'page.txt'), 'utf8')).toBe('a page\n');
  });

  it('waits for a thread that works in the folder', async () => {
    const w = await world();
    const { id, folder } = await w.start('Add a page');
    box.write(folder, 'page.txt', 'a page\n');
    const { thread } = await w.client.call('code.startThread', {
      projectId: w.project.id,
      workspace: 'root',
      baseRef: null,
      providerId: 'demo',
      controls: {},
      firstMessage: 'approve this',
      attachments: [],
    });
    await w.until(
      () => (w.threads.get(thread.id)?.state === 'waiting' ? true : undefined),
      'an ask',
    );
    expect(await blocked(w.client.call('work.merge', { threadId: id }))).toMatchObject({
      block: { kind: 'folderBusy' },
    });
    expect(await blocked(w.client.call('work.merge', { threadId: thread.id }))).toMatchObject({
      block: { kind: 'running' },
    });
    const ask = await w.client.call('work.ask', { threadId: thread.id });
    expect(ask).toMatchObject({ type: 'approval', state: 'pending' });
    expect(await w.client.call('work.ask', { threadId: id })).toBeNull();
  });
});

describe('several threads from one list', { timeout: 240_000 }, () => {
  it('starts each in its own worktree from the last commit, a few at a time', async () => {
    const w = await world();
    await w.client.call('settings.set', { key: 'work.together', value: 1 });
    box.write(w.root, 'README.md', 'not committed: it stays here\n');
    const list = await w.client.call('work.startList', {
      projectId: w.project.id,
      baseRef: null,
      providerId: 'demo',
      controls: {},
      tasks: [
        { text: 'First task', title: 'First' },
        { text: 'Second task', title: 'Second' },
      ],
    });
    expect(list.waiting.length).toBeGreaterThan(0);
    const both = await w.until(() => {
      const rested = [...w.threads.values()].filter(
        (thread) => thread.state === 'idle' && thread.preview !== null,
      );
      return rested.length === 2 && w.tasks().waiting.length === 0 ? rested : undefined;
    }, 'both tasks done');
    const folders = new Set(both.map((thread) => thread.cwd));
    expect(folders.size).toBe(2);
    for (const folder of folders) {
      expect(readFileSync(join(folder, 'README.md'), 'utf8')).toBe('# Test\n\nfirst line\n');
    }
  });
});

describe('finding words', { timeout: 240_000 }, () => {
  it('finds them in every conversation, accents aside, and where they stand in one', async () => {
    const w = await world();
    const { id } = await w.start('Arregla la CONFIGURACIÓN del carrito');
    const found = await w.client.call('work.find', { query: 'configuracion carrito' });
    expect(found).toMatchObject([{ threadId: id, by: 'person', match: 'CONFIGURACIÓN' }]);
    expect(await w.client.call('work.find', { query: 'nowhere at all' })).toEqual([]);
    const places = await w.client.call('work.findIn', { threadId: id, query: 'Carrito' });
    expect(places).toMatchObject([{ itemId: found[0]?.itemId, count: 1 }]);
  });
});
