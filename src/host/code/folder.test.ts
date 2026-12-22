import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { isBeingMade, type ThreadWorkspace, type TurnRecord } from '../../shared/code';
import type { Contract } from '../../shared/contract';
import type { ShipPlan } from '../../shared/git';
import type { WatchNotice } from '../../shared/hosting';
import { RpcClient } from '../../shared/rpc/client';
import { createMemoryTransportPair } from '../../shared/rpc/transport';
import type { Item, Thread } from '../../shared/sessions';
import { type Sandbox, sandbox, silent } from '../git/testing/sandbox';
import { startKernel } from '../kernel/kernel';
import { setDriverLoadersForTests } from '../sessions';
import { createDemoDriver } from '../sessions/drivers/demo';
import { ShipWatch } from '../ship/watch';

/*
 * A thread always has its folder, and what is undone in it can be put back: a real host kernel
 * driven over RPC the way a window does, with the scripted tool and throwaway repositories.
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
  vi.restoreAllMocks();
});

type Client = RpcClient<Contract>;

/** The app's own watch of pull requests, caught as the host builds it: a merge is told through it. */
let ship: ShipWatch | null = null;

async function boot(
  dataDir?: string,
): Promise<{ client: Client; dataDir: string; stop(): Promise<void> }> {
  const dir = dataDir ?? join(box.dir, `data-${dataDirs++}`);
  mkdirSync(dir, { recursive: true });
  setDriverLoadersForTests({
    demo: async () => ({ default: (context) => createDemoDriver(context, { delayMs: 1 }) }),
  });
  const heard = ShipWatch.prototype.onSessions;
  vi.spyOn(ShipWatch.prototype, 'onSessions').mockImplementation(function (this: ShipWatch, event) {
    ship = this;
    heard.call(this, event);
  });
  const kernel = await startKernel({ dataDir: dir, log: silent });
  let stopped = false;
  const stop = async (): Promise<void> => {
    if (stopped) return;
    stopped = true;
    await kernel.stop();
  };
  stops.push(stop);
  const client = new RpcClient<Contract>({ timeoutMs: 60_000 });
  const [a, b] = createMemoryTransportPair();
  kernel.accept(b, { id: 'window:1', kind: 'window' });
  client.attach(a);
  return { client, dataDir: dir, stop };
}

async function until<T>(read: () => Promise<T | undefined>, what: string): Promise<T> {
  const deadline = Date.now() + 90_000;
  for (;;) {
    const value = await read();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

const itemsOf = async (client: Client, threadId: string): Promise<readonly Item[]> =>
  (await client.call('sessions.items', { threadId, beforeSeq: null, limit: 200 })).items;

const workspaceOf = async (client: Client, threadId: string): Promise<ThreadWorkspace> => {
  const all = await client.call('code.workspaces');
  const found = all.find((workspace) => workspace.threadId === threadId);
  if (found === undefined) throw new Error('the workspace is missing');
  return found;
};

/** Waits until the thread rests and every turn so far has both its snapshots. */
const settled = (client: Client, threadId: string, turns: number): Promise<Thread> =>
  until(async () => {
    const thread = await client.call('sessions.thread', { id: threadId });
    if (thread?.state !== 'idle' || thread.queued.length > 0) return undefined;
    const list = await client.call('code.turns', { threadId });
    return list.length >= turns && list.every((turn) => turn.after !== null) ? thread : undefined;
  }, 'the thread to settle');

const start = (
  client: Client,
  projectId: string,
  workspace: 'root' | 'worktree',
  firstMessage: string,
) =>
  client.call('code.startThread', {
    projectId,
    workspace,
    baseRef: null,
    providerId: 'demo',
    controls: {},
    firstMessage,
    attachments: [],
  });

const say = (client: Client, threadId: string, text: string) =>
  client.call('sessions.send', { threadId, text, attachments: [], whenBusy: 'queue' });

/** What the tool heard with its last message: the scripted tool says it back on this word. */
async function heardWith(client: Client, threadId: string, turns: number): Promise<string> {
  await say(client, threadId, 'whoami');
  await settled(client, threadId, turns);
  const said = (await itemsOf(client, threadId)).flatMap((item) =>
    item.kind === 'text' ? [item.text] : [],
  );
  return said.at(-1) ?? '';
}

/** A turn that writes files while it runs: the tool stops at an approval meanwhile. */
async function turnThat(
  client: Client,
  threadId: string,
  write: () => void | Promise<void>,
): Promise<void> {
  const waiting = await until(async () => {
    const thread = await client.call('sessions.thread', { id: threadId });
    return thread?.state === 'waiting' && thread.pendingRequestId !== null ? thread : undefined;
  }, 'the approval');
  await until(async () => {
    const turns = await client.call('code.turns', { threadId });
    return turns.at(-1)?.after === null ? true : undefined;
  }, 'the snapshot before the turn');
  await write();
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
}

const merged = (threadId: string, headSha: string): WatchNotice =>
  ({
    threadId,
    repo: { host: 'github', owner: 'acme', name: 'widgets' },
    number: 7,
    pullRequest: { number: 7, headSha, baseBranch: 'main' },
    event: { kind: 'merged' },
  }) as unknown as WatchNotice;

/** What the window hears of a thread's folder as it is made, and the plan it asks for at once. */
async function firstLook(client: Client, projectId: string, text: string) {
  const heard: ThreadWorkspace[] = [];
  const looked = Promise.withResolvers<ShipPlan>();
  const off = client.on('code.workspaceChanged', (workspace) => {
    const first = workspace.folder !== null && !heard.some((before) => before.folder !== null);
    heard.push(workspace);
    if (first) {
      client
        .call('git.nextStep', { folder: workspace.folder ?? '' })
        .then(looked.resolve, looked.reject);
    }
  });
  const started = await start(client, projectId, 'worktree', text);
  const threadId = started.thread.id;
  const plan = await looked.promise;
  await settled(client, threadId, 1);
  off();
  const mine = heard.filter((workspace) => workspace.threadId === threadId);
  return { threadId, plan, mine, first: mine.find((workspace) => workspace.folder !== null) };
}

describe('the first look at a new thread', { timeout: 240_000 }, () => {
  it('says it is new until its branch stands, and the plan asked for meanwhile is right', async () => {
    const { client } = await boot();
    const repo = box.repo('first');
    const project = await client.call('projects.add', { path: repo, name: null });
    const clean = await firstLook(client, project.id, 'Read the totals');
    expect(clean.first).toMatchObject({ state: 'preparing', made: 'clean' });
    // Not of a folder on no branch: git was still making it when this was asked.
    expect(clean.plan.reason).not.toBe('detached');
    expect(clean.plan.facts).toMatchObject({ baseRef: 'main', aheadOfBase: 0 });
    expect(clean.mine.map(({ branch }) => branch)).toContain(clean.plan.facts.branch);
    // Ready, a tool may commit there: from then on git says what the branch has.
    expect(clean.mine.at(-1)?.state).toBe('ready');
    expect(clean.mine.filter(({ state, made }) => state === 'ready' && made !== undefined)).toEqual(
      [],
    );

    // Work in progress in the project's folder comes along: only its status can say it.
    box.write(repo, 'README.md', 'not committed\n');
    const carrying = await firstLook(client, project.id, 'Go on from here');
    expect(carrying.first?.made).toBe('carrying');
    // The thread changed nothing: what it came with is not its work, to the lists either.
    const { threadId } = carrying;
    const changes = async () => (await workspaceOf(client, threadId)).changes;
    const counted = await until(async () => (await changes()) ?? undefined, 'the count');
    expect(counted).toMatchObject({ files: 1, brought: true });
    const { folder } = await workspaceOf(client, threadId);
    box.write(folder ?? '', 'more.txt', 'its own\n');
    await client.call('code.recountChanges', { threadId });
    expect(await changes()).toEqual({ files: 2, added: 2, removed: 3 });
  });
});

describe('a thread and its folder', { timeout: 240_000 }, () => {
  it('goes on after its pull request was merged: a folder of its own again, never the project’s', async () => {
    const { client } = await boot();
    const repo = box.repo('merge');
    box.git(repo, 'remote', 'add', 'origin', box.bare('acme', 'merge'));
    box.git(repo, 'push', '--quiet', '-u', 'origin', 'main');
    const project = await client.call('projects.add', { path: repo, name: null });
    const started = await start(client, project.id, 'worktree', 'Add a feature');
    const threadId = started.thread.id;
    await settled(client, threadId, 1);
    const folder = (await workspaceOf(client, threadId)).folder ?? '';
    box.write(folder, 'feature.txt', 'feature\n');
    box.git(folder, 'add', '--all');
    box.git(folder, 'commit', '--quiet', '-m', 'Feature');
    const head = box.git(folder, 'rev-parse', 'HEAD');
    // Merged on the remote; the project folder has not heard of it.
    box.git(folder, 'push', '--quiet', 'origin', 'HEAD:main');

    // Another thread works in the same folder: it stays, and the thread says only the merge.
    const fork = (await client.call('code.forkThread', { threadId })).thread.id;
    const mergedLines = async (): Promise<string[]> =>
      (await itemsOf(client, threadId)).flatMap((item) =>
        item.kind === 'notice' && item.notice.code === 'pullRequest.merged'
          ? [item.notice.text]
          : [],
      );
    ship?.onNotice(merged(threadId, head));
    await until(
      async () => ((await mergedLines()).length === 1 ? true : undefined),
      'the line of the merge',
    );
    expect(await mergedLines()).toEqual(['Pull request #7 was merged']);
    expect(existsSync(folder)).toBe(true);
    await client.call('code.remove', { threadIds: [fork] });

    ship?.onNotice(merged(threadId, head));
    const rested = await until(async () => {
      const now = await workspaceOf(client, threadId);
      return now.folder === null ? now : undefined;
    }, 'the worktree to go');
    expect(rested).toMatchObject({ state: 'ready', branch: null, failure: null, changes: null });
    expect(existsSync(folder)).toBe(false);

    const heard = await heardWith(client, threadId, 2);
    const back = await workspaceOf(client, threadId);
    expect(back).toMatchObject({ kind: 'worktree', folder, state: 'ready', step: null });
    expect(back.branch).not.toBeNull();
    // From the remote's base, which holds what was merged.
    expect(readFileSync(join(folder, 'feature.txt'), 'utf8')).toBe('feature\n');
    expect(existsSync(join(repo, 'feature.txt'))).toBe(false);
    expect((await client.call('sessions.thread', { id: threadId }))?.cwd).toBe(folder);
    expect(heard).toContain(`on a new branch ${back.branch} from origin/main`);
    // Said once.
    expect(await heardWith(client, threadId, 3)).not.toContain('From the app');
  });

  it('comes back from the archive to its own branch when it is written in', async () => {
    const { client } = await boot();
    const repo = box.repo('archive');
    const project = await client.call('projects.add', { path: repo, name: null });
    const started = await start(client, project.id, 'worktree', 'Work here');
    const threadId = started.thread.id;
    await settled(client, threadId, 1);
    const before = await until(async () => {
      const now = await workspaceOf(client, threadId);
      return now.branch !== null && now.branch !== '' ? now : undefined;
    }, 'the branch');
    const folder = before.folder ?? '';

    await client.call('code.archive', { threadIds: [threadId], archived: true });
    await until(async () => (existsSync(folder) ? undefined : true), 'the worktree to go');
    // Written in from the archive it is back in the list, and in a folder that stays.
    await say(client, threadId, 'One thing more');
    await settled(client, threadId, 2);
    expect((await client.call('sessions.thread', { id: threadId }))?.archivedAt).toBeNull();
    const alive = await workspaceOf(client, threadId);
    expect(alive).toMatchObject({ kind: 'worktree', state: 'ready' });
    expect(existsSync(alive.folder ?? '')).toBe(true);

    await client.call('code.archive', { threadIds: [threadId], archived: true });
    await until(async () => (existsSync(folder) ? undefined : true), 'the worktree to go again');
    await client.call('code.archive', { threadIds: [threadId], archived: false });
    const rested = await until(async () => {
      const now = await workspaceOf(client, threadId);
      return now.folder === null ? now : undefined;
    }, 'the thread to rest');
    expect(rested).toMatchObject({ state: 'ready', branch: before.branch, failure: null });

    // The branch went with the folder (nothing on it was its own): another takes its name.
    await say(client, threadId, 'Go on');
    await settled(client, threadId, 3);
    const back = await workspaceOf(client, threadId);
    expect(back).toMatchObject({ kind: 'worktree', folder, state: 'ready' });
    expect(box.git(folder, 'branch', '--show-current')).toBe(back.branch);

    // Removed from outside the app, with work of its own on the branch: the same one is back.
    box.write(folder, 'kept.txt', 'kept\n');
    box.git(folder, 'add', '--all');
    box.git(folder, 'commit', '--quiet', '-m', 'Kept');
    rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    await say(client, threadId, 'And on');
    await settled(client, threadId, 4);
    const again = await workspaceOf(client, threadId);
    expect(again.branch).toBe(back.branch);
    expect(existsSync(join(again.folder ?? '', 'kept.txt'))).toBe(true);
  });

  it('says so when the folder cannot be made, starts nowhere else, and tries again on a press', async () => {
    const { client } = await boot();
    const repo = box.repo('broken');
    const project = await client.call('projects.add', { path: repo, name: null });
    const started = await start(client, project.id, 'worktree', 'Work here');
    const threadId = started.thread.id;
    await settled(client, threadId, 1);
    const folder = (await workspaceOf(client, threadId)).folder ?? '';
    box.write(folder, 'work.txt', 'work\n');
    box.git(folder, 'add', '--all');
    box.git(folder, 'commit', '--quiet', '-m', 'Work');
    const branch = box.git(folder, 'branch', '--show-current');
    rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    box.git(repo, 'config', 'filter.fails.smudge', 'false');
    box.git(repo, 'config', 'filter.fails.required', 'true');
    mkdirSync(join(repo, '.git', 'info'), { recursive: true });
    writeFileSync(join(repo, '.git', 'info', 'attributes'), 'work.txt filter=fails\n');

    await say(client, threadId, 'Go on');
    const failed = await until(async () => {
      const now = await workspaceOf(client, threadId);
      return now.state === 'failed' ? now : undefined;
    }, 'the failure');
    expect(failed).toMatchObject({ kind: 'worktree', branch });
    const line = await until(async () => {
      const found = (await itemsOf(client, threadId)).find(
        (item) => item.kind === 'notice' && item.notice.code === 'openFailed',
      );
      return found?.kind === 'notice' ? found.notice.text : undefined;
    }, 'the notice');
    expect(line).toContain('could not be made again');
    expect(box.git(repo, 'status', '--porcelain')).toBe('');

    rmSync(join(repo, '.git', 'info', 'attributes'));
    // Written while the folder is made: after every event it is somewhere, and the thread works.
    const words = 'And then this';
    const news: string[] = [];
    let place: ThreadWorkspace = failed;
    let thread: Thread | null = null;
    let said = false;
    const note = (what: string): void => {
      const waits = place.pending?.next?.some(({ text }) => text === words) === true;
      const queued = thread?.queued.some(({ text }) => text === words) === true;
      if (!waits && news.length === 0) return;
      const works = thread?.state === 'running' || isBeingMade(place);
      if (said && thread?.state === 'idle') return;
      news.push(
        `${what}: ${works ? 'works' : 'rests'}, ${waits || queued || said ? 'there' : 'gone'}`,
      );
    };
    client.on('code.workspaceChanged', (workspace) => {
      if (workspace.threadId !== threadId) return;
      place = workspace;
      note('workspace');
    });
    client.on('sessions.threadChanged', (changed) => {
      if (changed.id !== threadId) return;
      thread = changed;
      note('thread');
    });
    client.on('sessions.itemsChanged', ({ threadId: of, ops }) => {
      if (of !== threadId) return;
      said ||= ops.some(
        (op) => op.op !== 'append' && op.item.kind === 'user' && op.item.text === words,
      );
      note('items');
    });
    const heard: ThreadWorkspace[] = [];
    client.on('code.workspaceChanged', (workspace) => heard.push(workspace));
    await client.call('code.resolveWorkspace', { threadId, workspace: 'worktree' });
    const waiting = await client.call('code.sendLater', { threadId, text: words, attachments: [] });
    const id = waiting.pending?.next?.[0]?.id;
    expect(id).toBeDefined();
    const back = await until(async () => {
      const now = await workspaceOf(client, threadId);
      return now.state === 'ready' && now.folder !== null ? now : undefined;
    }, 'the worktree');
    expect(back.branch).toBe(branch);
    expect(existsSync(join(back.folder ?? '', 'work.txt'))).toBe(true);
    // The very message that waited is the one in the conversation, once.
    const mine = await until(async () => {
      const now = await client.call('sessions.thread', { id: threadId });
      const found = (await itemsOf(client, threadId)).filter(
        (item) => item.kind === 'user' && item.text === words,
      );
      return now?.state === 'idle' && found.length > 0 ? found : undefined;
    }, 'the message that waited');
    expect(mine.map((item) => item.id)).toEqual([id]);
    expect(news.length).toBeGreaterThan(1);
    expect(news.filter((line) => !line.endsWith(': works, there'))).toEqual([]);
    // Its branch has commits: it is never said to be a new one.
    expect(heard.length).toBeGreaterThan(0);
    expect(heard.filter(({ made }) => made !== undefined)).toEqual([]);
  });

  it('says it does not know what a worktree git cannot read holds', async () => {
    const { client } = await boot();
    const repo = box.repo('unread');
    const project = await client.call('projects.add', { path: repo, name: null });
    const started = await start(client, project.id, 'worktree', 'Work here');
    const threadId = started.thread.id;
    await settled(client, threadId, 1);
    const folder = (await workspaceOf(client, threadId)).folder ?? '';
    box.write(folder, 'work.txt', 'not committed\n');
    const read = async () =>
      (await client.call('code.removalPreview', { threadIds: [threadId] }))[0]?.worktree;
    expect(await read()).toMatchObject({ path: folder, uncommitted: 1 });
    // Git hides its pointer: it is replaced, not written over.
    rmSync(join(folder, '.git'));
    writeFileSync(join(folder, '.git'), 'gitdir: C:/nowhere/at/all\n');
    expect(await read()).toMatchObject({ path: folder, uncommitted: null });
    rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    expect(await read()).toBeNull();
  });
});

describe('undoing the changes of a turn', { timeout: 240_000 }, () => {
  const undoneOf = async (client: Client, threadId: string): Promise<(string | null)[]> =>
    (await client.call('code.turns', { threadId })).map((turn: TurnRecord) => turn.undone);

  it('waits for the turn, keeps what it overwrites, tells the tool, and is put back', async () => {
    const first = await boot();
    const { client } = first;
    const repo = box.repo('undo');
    const project = await client.call('projects.add', { path: repo, name: null });
    const started = await start(client, project.id, 'root', 'Please approve this');
    const threadId = started.thread.id;
    const readme = join(repo, 'README.md');
    let turnId = '';
    await turnThat(client, threadId, async () => {
      writeFileSync(readme, 'the turn wrote this\n');
      writeFileSync(join(repo, 'made.txt'), 'made in the turn\n');
      turnId = (await client.call('code.turns', { threadId }))[0]?.turnId ?? '';
      // The agent still works in the folder: nothing is put back under it.
      await expect(client.call('code.undoTurn', { threadId, turnId })).rejects.toMatchObject({
        code: 'code.not_ready',
      });
      expect(readFileSync(readme, 'utf8')).toBe('the turn wrote this\n');
    });
    await settled(client, threadId, 1);
    // Written by the person after the turn: the undo overwrites it, and keeps it.
    writeFileSync(readme, 'the turn wrote this\nand the person this\n');

    const undone = await client.call('code.undoTurn', { threadId, turnId });
    expect(undone).toMatchObject({ restored: ['README.md'], removed: ['made.txt'] });
    expect(undone.undoId).not.toBeNull();
    expect(readFileSync(readme, 'utf8')).toBe('# Test\n\nfirst line\n');
    expect(existsSync(join(repo, 'made.txt'))).toBe(false);
    expect(await undoneOf(client, threadId)).toEqual([undone.undoId]);

    // The app starts again: the mark, what is kept and what the tool has not heard are still there.
    await first.stop();
    const { client: later } = await boot(first.dataDir);
    expect(await undoneOf(later, threadId)).toEqual([undone.undoId]);
    const heard = await heardWith(later, threadId, 2);
    expect(heard).toContain('README.md, made.txt went back to how they were before them');
    expect(await heardWith(later, threadId, 3)).not.toContain('From the app');

    const back = await later.call('code.putBack', { threadId, undoId: undone.undoId ?? '' });
    expect([...back.restored].sort()).toEqual(['README.md', 'made.txt']);
    expect(readFileSync(readme, 'utf8')).toBe('the turn wrote this\nand the person this\n');
    expect((await undoneOf(later, threadId))[0]).toBeNull();
    // Pressed twice: the second does nothing.
    const twice = await later.call('code.putBack', { threadId, undoId: undone.undoId ?? '' });
    expect(twice).toEqual({ restored: [], removed: [], undoId: null });

    // Undone again and put back before a word is said: the tool hears only of the first redo.
    const again = await later.call('code.putBack', { threadId, undoId: back.undoId ?? '' });
    expect(readFileSync(readme, 'utf8')).toBe('# Test\n\nfirst line\n');
    expect((await undoneOf(later, threadId))[0]).toBe(undone.undoId);
    await later.call('code.putBack', { threadId, undoId: again.undoId ?? '' });
    expect(readFileSync(readme, 'utf8')).toBe('the turn wrote this\nand the person this\n');
    expect(await heardWith(later, threadId, 4)).toContain('put these files back with your changes');
  });

  it('is refused while another thread works in the same folder', async () => {
    const { client } = await boot();
    const repo = box.repo('shared');
    const project = await client.call('projects.add', { path: repo, name: null });
    const one = await start(client, project.id, 'root', 'Please approve this');
    await turnThat(client, one.thread.id, () => writeFileSync(join(repo, 'one.txt'), 'one\n'));
    await settled(client, one.thread.id, 1);
    const turnId = (await client.call('code.turns', { threadId: one.thread.id }))[0]?.turnId ?? '';

    const two = await start(client, project.id, 'root', 'Please approve this');
    await turnThat(client, two.thread.id, async () => {
      await expect(
        client.call('code.undoTurn', { threadId: one.thread.id, turnId }),
      ).rejects.toMatchObject({ code: 'git.folder_busy' });
      expect(existsSync(join(repo, 'one.txt'))).toBe(true);
    });
    await settled(client, two.thread.id, 1);
    const undone = await client.call('code.undoTurn', { threadId: one.thread.id, turnId });
    expect(undone.removed).toEqual(['one.txt']);
  });
});
