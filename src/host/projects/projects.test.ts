import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { Contract } from '../../shared/contract';
import type { GitStatus } from '../../shared/git';
import type { Project } from '../../shared/projects';
import { RpcClient } from '../../shared/rpc/client';
import { createMemoryTransportPair } from '../../shared/rpc/transport';
import { type Sandbox, sandbox, silent } from '../git/testing/sandbox';
import { type Kernel, startKernel } from '../kernel/kernel';

/**
 * The three domains booted in a real host kernel and driven over RPC, the way
 * a window would. Git runs with the sandbox's own config file.
 */

let box: Sandbox;
const saved = { global: process.env.GIT_CONFIG_GLOBAL, nosystem: process.env.GIT_CONFIG_NOSYSTEM };
const stops: (() => Promise<void>)[] = [];

beforeAll(() => {
  box = sandbox();
  process.env.GIT_CONFIG_GLOBAL = box.env.GIT_CONFIG_GLOBAL;
  process.env.GIT_CONFIG_NOSYSTEM = '1';
});
afterAll(() => {
  if (saved.global === undefined) delete process.env.GIT_CONFIG_GLOBAL;
  else process.env.GIT_CONFIG_GLOBAL = saved.global;
  if (saved.nosystem === undefined) delete process.env.GIT_CONFIG_NOSYSTEM;
  else process.env.GIT_CONFIG_NOSYSTEM = saved.nosystem;
  box.cleanup();
});
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
});

async function boot(): Promise<{ kernel: Kernel; client: RpcClient<Contract> }> {
  const dataDir = join(box.dir, `data-${stops.length}-${Date.now()}`);
  mkdirSync(dataDir, { recursive: true });
  const kernel = await startKernel({ dataDir, log: silent });
  stops.push(() => kernel.stop());
  const client = new RpcClient<Contract>({ timeoutMs: 20_000 });
  const [a, b] = createMemoryTransportPair();
  kernel.accept(b, { id: 'window:1', kind: 'window' });
  client.attach(a);
  return { kernel, client };
}

/** The project once its folder has been read: `add` answers before that. */
async function detected(client: RpcClient<Contract>, id: string): Promise<Project> {
  for (let tries = 0; tries < 200; tries++) {
    const project = await client.call('projects.get', { id });
    if (project.git.detectedAt > 0) return project;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('the project was never read');
}

describe('projects over RPC', { timeout: 60_000 }, () => {
  it('adds, orders, pins, renames, configures and removes projects without touching files', async () => {
    const { client } = await boot();
    const repo = box.repo('alpha');
    box.write(
      repo,
      'package.json',
      JSON.stringify({ packageManager: 'pnpm@10.0.0', scripts: { dev: 'vite', test: 'vitest' } }),
    );
    const plain = join(box.dir, 'notes');
    box.write(plain, 'a.md', 'a\n');

    const added = await client.call('projects.add', { path: repo, name: null });
    // The row answers at once, before its folder is read.
    expect(added).toMatchObject({ name: 'alpha', git: { isRepository: false, detectedAt: 0 } });
    const alpha = await detected(client, added.id);
    expect(alpha).toMatchObject({
      name: 'alpha',
      path: repo,
      exists: true,
      pinned: false,
      git: { isRepository: true, root: repo, defaultBranch: 'main', repo: null },
      settings: { defaultWorkspace: 'worktree', copyFiles: [], setupScript: null },
      detectedScripts: [
        { name: 'dev', command: 'pnpm run dev' },
        { name: 'test', command: 'pnpm run test' },
      ],
    });
    const notes = await detected(
      client,
      (await client.call('projects.add', { path: plain, name: 'My notes' })).id,
    );
    expect(notes).toMatchObject({
      name: 'My notes',
      git: { isRepository: false },
      settings: { defaultWorkspace: 'root' },
    });
    await expect(
      client.call('projects.add', { path: repo.toUpperCase(), name: null }),
    ).rejects.toMatchObject({
      code: 'projects.exists',
    });
    await expect(
      client.call('projects.add', { path: join(box.dir, 'missing'), name: null }),
    ).rejects.toMatchObject({
      code: 'projects.invalid_folder',
    });

    const reordered = await client.call('projects.reorder', { ids: [notes.id, alpha.id] });
    expect(reordered.map((project) => project.name)).toEqual(['My notes', 'alpha']);
    await client.call('projects.pin', { id: alpha.id, pinned: true });
    expect((await client.call('projects.list')).map((project) => project.name)).toEqual([
      'alpha',
      'My notes',
    ]);
    expect(
      (await client.call('projects.rename', { id: alpha.id, name: '  Alpha   app ' })).name,
    ).toBe('Alpha app');
    const touched = await client.call('projects.touch', { id: alpha.id });
    expect(touched.lastOpenedAt).not.toBeNull();

    const configured = await client.call('projects.updateSettings', {
      id: alpha.id,
      settings: { copyFiles: ['.env*'], setupScript: 'pnpm install', baseBranch: 'main' },
    });
    expect(configured.settings).toMatchObject({
      copyFiles: ['.env*'],
      setupScript: 'pnpm install',
      baseBranch: 'main',
    });
    await expect(
      client.call('projects.updateSettings', {
        id: alpha.id,
        settings: { copyFiles: ['../outside'] },
      }),
    ).rejects.toMatchObject({ code: 'invalid_params' });

    await client.call('projects.remove', { id: notes.id });
    expect(existsSync(join(plain, 'a.md'))).toBe(true);
    expect((await client.call('projects.list')).map((project) => project.id)).toEqual([alpha.id]);
  });

  it('serves git status, plans and watching, and hosting state', async () => {
    const { client } = await boot();
    const repo = box.repo('beta');
    expect(await client.call('git.installation')).toMatchObject({ found: true });
    expect(await client.call('git.status', { folder: repo })).toMatchObject({
      branch: 'main',
      files: [],
    });
    await expect(client.call('git.status', { folder: 'relative\\path' })).rejects.toMatchObject({
      code: 'git.invalid_folder',
    });
    await expect(client.call('git.status', { folder: box.dir })).rejects.toMatchObject({
      code: 'git.not_repository',
    });
    expect(await client.call('hosting.connection')).toEqual({
      state: 'notConnected',
      reason: 'never',
      source: null,
    });

    const changes: GitStatus[] = [];
    client.on('git.statusChanged', (status) => changes.push(status));
    await client.call('git.watch', { folders: [repo] });
    await new Promise((resolve) => setTimeout(resolve, 500));
    box.write(repo, 'watched.txt', 'hello\n');
    await expect
      .poll(
        () => changes.some((status) => status.files.some((file) => file.path === 'watched.txt')),
        { timeout: 10_000 },
      )
      .toBe(true);
    await client.call('git.watch', { folders: [] });

    const plan = await client.call('git.nextStep', { folder: repo });
    expect(plan).toMatchObject({ action: 'commit', reason: 'changesNoRemote' });
    const texts = await client.call('git.draftTexts', {
      folder: repo,
      purpose: 'commitMessage',
      paths: null,
    });
    expect(texts.source).toBe('plain');
    expect(texts.commitMessage?.subject).toContain('watched.txt');
  });
});
