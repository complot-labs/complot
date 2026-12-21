import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { ThreadWorkspace } from '../../shared/code';
import type { RunChoice, RunGroup } from '../../shared/code-groups';
import type { Contract } from '../../shared/contract';
import { RpcClient } from '../../shared/rpc/client';
import { createMemoryTransportPair } from '../../shared/rpc/transport';
import type { Thread } from '../../shared/sessions';
import { type Sandbox, sandbox, silent } from '../git/testing/sandbox';
import { startKernel } from '../kernel/kernel';
import { setDriverLoadersForTests } from '../sessions';
import { createDemoDriver } from '../sessions/drivers/demo';
import type { StandIn } from '../sessions/drivers/demo/stand-ins';
import { modelLabel, refusalOf, requestTitle } from './groups';

/**
 * One request on several tools, in a real host kernel over RPC: the scripted
 * tool, and the scripted tool standing in for two others (one of them signed
 * out), over throwaway repositories.
 */

let box: Sandbox;
const saved = { global: process.env.GIT_CONFIG_GLOBAL, nosystem: process.env.GIT_CONFIG_NOSYSTEM };
const stops: (() => Promise<void>)[] = [];
let dataDirs = 0;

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
  setDriverLoadersForTests(null);
});

type Client = RpcClient<Contract>;

const standIn = (id: string, spec: StandIn) => async () => ({
  default: (context: Parameters<typeof createDemoDriver>[0]) =>
    createDemoDriver(context, { delayMs: 1, standIn: { id, ...spec } }),
});

async function boot(): Promise<Client> {
  const dir = join(box.dir, `groups-${dataDirs++}`);
  mkdirSync(dir, { recursive: true });
  setDriverLoadersForTests({
    demo: async () => ({ default: (context) => createDemoDriver(context, { delayMs: 1 }) }),
    codex: standIn('codex', { name: 'Codex' }),
    grok: standIn('grok', { name: 'Grok', state: 'signedOut', reason: 'Not signed in' }),
  });
  const kernel = await startKernel({ dataDir: dir, log: silent });
  stops.push(() => kernel.stop());
  const client = new RpcClient<Contract>({ timeoutMs: 30_000 });
  const [a, b] = createMemoryTransportPair();
  kernel.accept(b, { id: 'window:1', kind: 'window' });
  client.attach(a);
  // Every tool has had its first look: who is ready is known.
  await client.call('sessions.providers');
  return client;
}

function follow(client: Client) {
  const workspaces = new Map<string, ThreadWorkspace>();
  const threads = new Map<string, Thread>();
  const groups = new Map<string, RunGroup>();
  client.on('code.workspaceChanged', (workspace) => workspaces.set(workspace.threadId, workspace));
  client.on('sessions.threadChanged', (thread) => threads.set(thread.id, thread));
  client.on('code.groupChanged', (group) => groups.set(group.id, group));
  async function until<T>(read: () => T | undefined, what: string): Promise<T> {
    const deadline = Date.now() + 45_000;
    for (;;) {
      const value = read();
      if (value !== undefined) return value;
      if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
  return { workspaces, threads, groups, until };
}

const head = (folder: string): string => box.git(folder, 'rev-parse', 'HEAD').trim();

describe('one request on several tools', { timeout: 120_000 }, () => {
  it('cuts every run from one commit, with each tool its own values, and keeps the refused one with its reason', async () => {
    const client = await boot();
    const seen = follow(client);
    const repo = box.repo('several');
    const project = await client.call('projects.add', { path: repo, name: null });
    const base = head(repo);

    const chosen: RunChoice[] = [
      { providerId: 'demo', controls: { model: 'demo-deep', effort: 'high', access: 'ask' } },
      { providerId: 'codex', controls: { model: 'demo-swift', effort: 'low', access: 'edits' } },
      // The same tool twice, another model: allowed, and nothing is shared between the two.
      {
        providerId: 'demo',
        controls: { model: 'demo-swift', effort: 'medium', access: 'never-ask' },
      },
      { providerId: 'grok', controls: {} },
    ];
    const group = await client.call('code.startGroup', {
      projectId: project.id,
      baseRef: null,
      runs: chosen,
      firstMessage: 'Add a health check\nwith a test',
      attachments: [],
    });

    expect(group.title).toBe('Add a health check');
    expect(group.baseCommit).toBe(base);
    expect(group.runs.map((run) => run.providerId)).toEqual(['demo', 'codex', 'demo', 'grok']);
    expect(group.runs.map((run) => run.model)).toEqual([
      'Demo Deep',
      'Demo Swift',
      'Demo Swift',
      expect.anything(),
    ]);
    // The signed-out tool did not start; the other three did.
    const refused = group.runs[3];
    expect(refused?.threadId).toBeNull();
    expect(refused?.failure?.code).toBe('notReady');
    const started = group.runs.slice(0, 3);
    for (const run of started) expect(run.threadId).not.toBeNull();

    const folders: string[] = [];
    for (const [index, run] of started.entries()) {
      const threadId = run.threadId as string;
      const workspace = await seen.until(() => {
        const now = seen.workspaces.get(threadId);
        return now?.state === 'ready' && now.folder !== null ? now : undefined;
      }, `run ${index}'s worktree`);
      expect(workspace.kind).toBe('worktree');
      folders.push(workspace.folder as string);
      // Cut from the group's commit, in a worktree of its own.
      expect(head(workspace.folder as string)).toBe(group.baseCommit);
      const thread = await seen.until(() => {
        const now = seen.threads.get(threadId);
        return now !== undefined && now.state === 'idle' && now.preview !== null ? now : undefined;
      }, `run ${index}'s first answer`);
      // Each run is in its own tool's values exactly as they were chosen for it.
      for (const [id, value] of Object.entries(chosen[index]?.controls ?? {})) {
        expect(thread.controls[id]).toBe(value);
      }
      expect(thread.providerId).toBe(chosen[index]?.providerId);
    }
    expect(new Set(folders.map((folder) => folder.toLowerCase())).size).toBe(3);
    const modes = started.map((run) => seen.threads.get(run.threadId as string)?.controls.access);
    expect(modes).toEqual(['ask', 'edits', 'never-ask']);

    // What each run changed is measured against the group's commit.
    writeFileSync(join(folders[1] as string, 'health.ts'), 'export const ok = true;\n');
    const results = await client.call('code.groupResults', { groupId: group.id });
    expect(results).toHaveLength(3);
    const second = results.find((result) => result.runId === started[1]?.id);
    expect(second?.files.map((file) => file.path)).toEqual(['health.ts']);
    expect(second?.totals).toMatchObject({ files: 1, added: 1, removed: 0 });
    const first = results.find((result) => result.runId === started[0]?.id);
    expect(first?.answer).not.toBeNull();

    expect((await client.call('code.groups')).map((entry) => entry.id)).toEqual([group.id]);
  });

  it('keeps the chosen run and archives the others with their worktrees, and only those', async () => {
    const client = await boot();
    const seen = follow(client);
    const repo = box.repo('keep');
    const project = await client.call('projects.add', { path: repo, name: null });
    const group = await client.call('code.startGroup', {
      projectId: project.id,
      baseRef: null,
      runs: [
        { providerId: 'demo', controls: {} },
        { providerId: 'codex', controls: {} },
        { providerId: 'demo', controls: {} },
      ],
      firstMessage: 'Rename the loader',
      attachments: [],
    });
    const folders = new Map<string, string>();
    for (const run of group.runs) {
      const threadId = run.threadId as string;
      const workspace = await seen.until(() => {
        const now = seen.workspaces.get(threadId);
        return now?.state === 'ready' && now.folder !== null ? now : undefined;
      }, 'a ready worktree');
      folders.set(run.id, workspace.folder as string);
      await seen.until(() => {
        const now = seen.threads.get(threadId);
        return now !== undefined && now.state === 'idle' && now.preview !== null ? now : undefined;
      }, 'the first answer');
    }
    const [kept, ...others] = group.runs;
    if (kept === undefined) throw new Error('no run');
    // Work nobody committed in one that goes: the preview names it before anything is deleted.
    const leaving = others[0];
    if (leaving === undefined) throw new Error('no second run');
    writeFileSync(join(folders.get(leaving.id) as string, 'draft.txt'), 'not committed\n');
    const preview = await client.call('code.discardPreview', {
      groupId: group.id,
      keep: [kept.id],
    });
    expect(preview.map((entry) => entry.runId).sort()).toEqual(others.map((run) => run.id).sort());
    expect(preview.find((entry) => entry.runId === leaving.id)).toMatchObject({
      path: folders.get(leaving.id),
      files: 1,
    });
    for (const entry of preview) expect(existsSync(entry.path as string)).toBe(true);

    await client.call('code.keepRuns', { groupId: group.id, keep: [kept.id] });

    // The kept run goes on as an ordinary thread, in its worktree.
    expect(existsSync(folders.get(kept.id) as string)).toBe(true);
    const keptThread = await client.call('sessions.thread', { id: kept.threadId as string });
    expect(keptThread?.archivedAt).toBeNull();
    // The others are archived and their worktrees are gone, uncommitted work included.
    for (const run of others) {
      expect(existsSync(folders.get(run.id) as string)).toBe(false);
      const thread = await client.call('sessions.thread', { id: run.threadId as string });
      expect(thread?.archivedAt).not.toBeNull();
    }
    // The group is over: no longer listed, its kept run marked.
    expect(await client.call('code.groups')).toEqual([]);
    const settled = await seen.until(() => {
      const now = seen.groups.get(group.id);
      return now?.settledAt != null ? now : undefined;
    }, 'the group to be over');
    expect(settled.runs.filter((run) => run.kept).map((run) => run.id)).toEqual([kept.id]);
  });

  it('refuses a project with no repository, and a group of one', async () => {
    const client = await boot();
    const folder = join(box.dir, 'plain-folder');
    mkdirSync(folder, { recursive: true });
    const plain = await client.call('projects.add', { path: folder, name: null });
    const runs = [
      { providerId: 'demo', controls: {} },
      { providerId: 'codex', controls: {} },
    ];
    await expect(
      client.call('code.startGroup', {
        projectId: plain.id,
        baseRef: null,
        runs,
        firstMessage: 'Anything',
        attachments: [],
      }),
    ).rejects.toMatchObject({ code: 'code.not_repository' });
    const repo = await client.call('projects.add', { path: box.repo('one'), name: null });
    await expect(
      client.call('code.startGroup', {
        projectId: repo.id,
        baseRef: null,
        runs: runs.slice(0, 1),
        firstMessage: 'Anything',
        attachments: [],
      }),
    ).rejects.toMatchObject({ code: 'invalid_params' });
  });
});

describe('group helpers', () => {
  it('names a group by the first line of its request', () => {
    expect(requestTitle('\n  Fix the build  \nand more')).toBe('Fix the build');
    expect(requestTitle('')).toBe('');
    expect(requestTitle('x'.repeat(200)).length).toBe(120);
  });

  it('reads the model by the tool’s own label', () => {
    expect(
      modelLabel([
        {
          id: 'model',
          role: 'model',
          label: 'Model',
          value: 'm2',
          defaultValue: 'm1',
          applies: 'now',
          options: [
            { id: 'm1', label: 'One', hint: null, risk: 'none', group: null, unavailable: null },
            { id: 'm2', label: 'Two 1M', hint: null, risk: 'none', group: null, unavailable: null },
          ],
        },
      ]),
    ).toBe('Two 1M');
    expect(modelLabel([])).toBeNull();
  });

  it('offers no run to a tool that is not ready or at its limit', () => {
    expect(refusalOf('codex', false, [])).toEqual({ code: 'notReady', message: 'codex' });
    const limits = [
      {
        providerId: 'claude',
        account: null,
        state: 'reached' as const,
        windows: [],
        updatedAt: null,
        unavailable: null,
      },
      {
        providerId: 'opencode',
        account: null,
        state: 'unknown' as const,
        windows: [],
        updatedAt: null,
        unavailable: null,
        refusal: { text: 'Free usage limit reached.', at: 1 },
      },
    ];
    expect(refusalOf('claude', true, limits)?.code).toBe('limit');
    expect(refusalOf('opencode', true, limits)).toEqual({
      code: 'limit',
      message: 'Free usage limit reached.',
    });
    expect(refusalOf('codex', true, limits)).toBeNull();
  });
});
