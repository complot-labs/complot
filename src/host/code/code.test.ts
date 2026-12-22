import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { isBeingMade, type ThreadWorkspace } from '../../shared/code';
import type { Contract } from '../../shared/contract';
import { RpcClient } from '../../shared/rpc/client';
import { createMemoryTransportPair } from '../../shared/rpc/transport';
import type { DrawnIds, Item, Thread } from '../../shared/sessions';
import { GitService } from '../git/service';
import { type Sandbox, sandbox, silent } from '../git/testing/sandbox';
import { type Kernel, startKernel } from '../kernel/kernel';
import { setDriverLoadersForTests } from '../sessions';
import { createDemoDriver } from '../sessions/drivers/demo';
import { SessionEngine } from '../sessions/engine/engine';

/**
 * The code domain in a real host kernel, driven over RPC the way a window
 * does, with the scripted tool and throwaway repositories. Git runs with the
 * sandbox's own config file.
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
  vi.restoreAllMocks();
});

/** Holds git right before it makes the branch of a thread that has its worktree, or renames it. */
function hold(step: 'folderChanges' | 'branchSpare' | 'renameWorktreeBranch'): {
  readonly reached: Promise<void>;
  readonly release: () => void;
} {
  const reached = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<void>();
  const real = GitService.prototype[step] as (...args: never[]) => Promise<never>;
  vi.spyOn(GitService.prototype, step).mockImplementation(async function (
    this: GitService,
    ...args: unknown[]
  ) {
    reached.resolve();
    await gate.promise;
    return real.apply(this, args as never[]);
  });
  return { reached: reached.promise, release: gate.resolve };
}

type Client = RpcClient<Contract>;

/** One thing a window hears of a thread that starts, as it stands after it. */
interface Heard {
  readonly what: 'workspace' | 'thread' | 'items';
  readonly workspace: ThreadWorkspace | undefined;
  readonly thread: Thread | undefined;
  readonly items: readonly Item[];
}

/** Every event of a client's threads in the order it came, with what the window knows after each. */
function hearAll(client: Client): readonly Heard[] {
  const heard: Heard[] = [];
  const known = new Map<string, Omit<Heard, 'what'>>();
  const add = (what: Heard['what'], threadId: string, news: Partial<Heard>): void => {
    const before = known.get(threadId) ?? { workspace: undefined, thread: undefined, items: [] };
    const after = { ...before, ...news };
    known.set(threadId, after);
    heard.push({ ...after, what });
  };
  client.on('code.workspaceChanged', (workspace) =>
    add('workspace', workspace.threadId, { workspace }),
  );
  client.on('sessions.threadChanged', (thread) => add('thread', thread.id, { thread }));
  client.on('sessions.itemsChanged', ({ threadId, ops }) => {
    const items = [...(known.get(threadId)?.items ?? [])];
    for (const op of ops) {
      if (op.op === 'append') continue;
      const at = items.findIndex((item) => item.id === op.item.id);
      if (at < 0) items.push(op.item);
      else items[at] = op.item;
    }
    add('items', threadId, { items });
  });
  return heard;
}

/**
 * What must be true after every one of them: a thread in the lists has the person's words for a
 * name and the sign that it works, and its message is there exactly once.
 */
function expectWhole(heard: readonly Heard[], words: string, itemId: string): void {
  const upTo = heard.findIndex(({ items }) => items.some((item) => item.kind === 'turnEnd'));
  for (const [at, { what, workspace, thread, items }] of heard.slice(0, upTo).entries()) {
    if (thread === undefined) continue;
    const pending = workspace?.pending ?? null;
    const making = workspace !== undefined && isBeingMade(workspace);
    const said = items.filter((item) => item.kind === 'user').map((item) => item.id);
    expect([at, what, thread.title]).toEqual([at, what, words]);
    expect([at, what, thread.state === 'running' || making]).toEqual([at, what, true]);
    // In the conversation under the window's id, or still waiting under the same one.
    expect([at, what, said.length > 0 ? said : [pending?.drawn?.itemId]]).toEqual([
      at,
      what,
      [itemId],
    ]);
  }
}

async function boot(
  dataDir?: string,
  options: { readonly onSend?: () => void } = {},
): Promise<{ kernel: Kernel; client: Client; dataDir: string }> {
  const dir = dataDir ?? join(box.dir, `data-${dataDirs++}`);
  mkdirSync(dir, { recursive: true });
  setDriverLoadersForTests({
    demo: async () => ({
      default: (context) => {
        const driver = createDemoDriver(context, { delayMs: 1 });
        const { onSend } = options;
        if (onSend === undefined) return driver;
        const open = driver.open.bind(driver);
        driver.open = async (...args) => {
          const session = await open(...args);
          const send = session.send.bind(session);
          session.send = (input) => {
            onSend();
            return send(input);
          };
          return session;
        };
        return driver;
      },
    }),
  });
  const kernel = await startKernel({ dataDir: dir, log: silent });
  let stopped = false;
  const stop = async (): Promise<void> => {
    if (stopped) return;
    stopped = true;
    await kernel.stop();
  };
  stops.push(stop);
  const client = new RpcClient<Contract>({ timeoutMs: 30_000 });
  const [a, b] = createMemoryTransportPair();
  kernel.accept(b, { id: 'window:1', kind: 'window' });
  client.attach(a);
  return { kernel: { ...kernel, stop }, client, dataDir: dir };
}

/** Everything a client hears about workspaces and threads, with waits that end on an event. */
function follow(client: Client) {
  const workspaces = new Map<string, ThreadWorkspace>();
  const threads = new Map<string, Thread>();
  const removed = new Set<string>();
  const waiters = new Set<() => void>();
  const wake = (): void => {
    for (const waiter of [...waiters]) waiter();
  };
  client.on('code.workspaceChanged', (workspace) => {
    workspaces.set(workspace.threadId, workspace);
    wake();
  });
  client.on('code.workspaceRemoved', ({ threadId }) => {
    workspaces.delete(threadId);
    removed.add(threadId);
    wake();
  });
  client.on('sessions.threadChanged', (thread) => {
    threads.set(thread.id, thread);
    wake();
  });
  client.on('code.turnsChanged', wake);
  /** Waits for a value that an event brings; says what it was waiting for when it never comes. */
  async function until<T>(
    read: () => T | undefined | Promise<T | undefined>,
    what = 'a change',
  ): Promise<T> {
    const deadline = Date.now() + 45_000;
    for (;;) {
      const value = await read();
      if (value !== undefined) return value;
      if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
      await new Promise<void>((resolve) => {
        const done = (): void => {
          clearTimeout(timer);
          waiters.delete(done);
          resolve();
        };
        const timer = setTimeout(done, 1000);
        waiters.add(done);
      });
    }
  }
  return {
    workspaces,
    threads,
    removed,
    until,
    workspace: (threadId: string, test: (workspace: ThreadWorkspace) => boolean) =>
      until(
        () => {
          const workspace = workspaces.get(threadId);
          return workspace !== undefined && test(workspace) ? workspace : undefined;
        },
        `the workspace to pass ${test} (it is ${JSON.stringify(workspaces.get(threadId))})`,
      ),
    thread: (threadId: string, test: (thread: Thread) => boolean) =>
      until(
        () => {
          const thread = threads.get(threadId);
          return thread !== undefined && test(thread) ? thread : undefined;
        },
        `the thread to pass ${test} (its state is ${threads.get(threadId)?.state})`,
      ),
  };
}

/**
 * Resolves once nothing a deleted or archived thread left on disk is waiting to be done: the
 * calls answer before that, and the folders go behind (`removals.ts`). Read beside the host.
 */
async function behind(dataDir: string): Promise<void> {
  const deadline = Date.now() + 45_000;
  for (;;) {
    const db = new DatabaseSync(join(dataDir, 'complot.db'), { readOnly: true });
    let waiting: number;
    try {
      const row = db
        .prepare("SELECT COUNT(*) AS n FROM code_removals WHERE state = 'waiting'")
        .get() as { n: number };
      waiting = row.n;
    } finally {
      db.close();
    }
    if (waiting === 0) return;
    if (Date.now() > deadline) throw new Error('Timed out waiting for the folders to be deleted');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

async function itemsOf(client: Client, threadId: string): Promise<readonly Item[]> {
  return (await client.call('sessions.items', { threadId, beforeSeq: null, limit: 200 })).items;
}

const start = (
  client: Client,
  projectId: string | null,
  workspace: 'root' | 'worktree' | 'default',
  firstMessage: string,
  baseRef: string | null = null,
  drawn?: DrawnIds,
) =>
  client.call('code.startThread', {
    projectId,
    workspace,
    baseRef,
    providerId: 'demo',
    controls: {},
    firstMessage,
    attachments: [],
    ...(drawn === undefined ? {} : { drawn }),
  });

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

describe('code over RPC', { timeout: 120_000 }, () => {
  it('runs a thread in the project folder, snapshots around its turn and undoes what the turn changed', async () => {
    const { client } = await boot();
    const seen = follow(client);
    const repo = box.repo('alpha');
    const project = await client.call('projects.add', { path: repo, name: null });

    const started = await start(client, project.id, 'root', 'Please approve this');
    expect(started.workspace).toMatchObject({
      kind: 'root',
      folder: repo,
      repository: true,
      state: 'ready',
      pending: null,
    });
    const threadId = started.thread.id;

    // The turn stops at an approval: the files change while it waits, as a tool would change them.
    const waiting = await seen.thread(threadId, (thread) => thread.state === 'waiting');
    await seen.until(async () =>
      (await client.call('code.turns', { threadId })).length === 1 ? true : undefined,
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
    await seen.thread(threadId, (thread) => thread.state === 'idle');
    const turns = await seen.until(async () => {
      const list = await client.call('code.turns', { threadId });
      return list[0]?.after != null ? list : undefined;
    });
    expect(turns).toHaveLength(1);
    const turnId = turns[0]?.turnId ?? '';

    const changes = await client.call('code.turnChanges', { threadId, turnId });
    expect(changes?.files.map((file) => [file.path, file.status]).sort()).toEqual([
      ['README.md', 'modified'],
      ['notes.txt', 'added'],
    ]);
    expect(changes?.totals.files).toBe(2);
    // The same totals stay on the turn, so a list of turns needs no diff of its own.
    expect(turns[0]?.changes).toEqual(changes?.totals);
    expect(turns[0]?.changes).toMatchObject({ files: 2, added: 2, removed: 1 });

    const undone = await client.call('code.undoTurn', { threadId, turnId });
    expect(undone.restored).toEqual(['README.md']);
    expect(undone.removed).toEqual(['notes.txt']);
    expect(existsSync(join(repo, 'notes.txt'))).toBe(false);
    expect(readFileSync(join(repo, 'README.md'), 'utf8')).toBe('# Test\n\nfirst line\n');

    // A project with uncommitted changes is something real to start from.
    writeFileSync(join(repo, 'todo.md'), 'left over\n');
    expect(await client.call('code.suggestions', { projectId: project.id })).toEqual([
      { kind: 'review', files: 1 },
    ]);
  });

  it('counts only the files an undo will put back, before it is confirmed', async () => {
    const { client } = await boot();
    const seen = follow(client);
    const repo = box.repo('undo-count');
    const project = await client.call('projects.add', { path: repo, name: null });

    /** One turn that stops at an approval; `edit` changes the files while it waits. */
    const turn = async (count: number, edit: () => void): Promise<string> => {
      const waiting = await seen.thread(
        threadId,
        (thread) => thread.state === 'waiting' && thread.pendingRequestId !== null,
      );
      await seen.until(async () =>
        (await client.call('code.turns', { threadId })).length === count ? true : undefined,
      );
      edit();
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
      await seen.thread(threadId, (thread) => thread.state === 'idle');
      const turns = await seen.until(async () => {
        const list = await client.call('code.turns', { threadId });
        return list.length === count && list.at(-1)?.after != null ? list : undefined;
      });
      return turns.at(-1)?.turnId ?? '';
    };

    const started = await start(client, project.id, 'root', 'Please approve this');
    const threadId = started.thread.id;
    const first = await turn(1, () => {
      writeFileSync(join(repo, 'notes.txt'), 'made in the turn\n');
      writeFileSync(join(repo, 'README.md'), '# Test\n\nchanged line\n');
    });
    expect(
      (await client.call('code.turnChanges', { threadId, turnId: first }))?.files,
    ).toHaveLength(2);

    // Discarded by hand since the turn: undoing has nothing to put back for it.
    rmSync(join(repo, 'notes.txt'));
    const preview = await client.call('code.undoPreview', { threadId, turnId: first });
    expect(preview).toEqual({ restored: ['README.md'], removed: [] });
    expect(readFileSync(join(repo, 'README.md'), 'utf8')).toBe('# Test\n\nchanged line\n');

    // A later turn touches the same file again and makes one more.
    await client.call('sessions.send', {
      threadId,
      text: 'Please approve this too',
      attachments: [],
      whenBusy: 'auto',
    });
    const second = await turn(2, () => {
      writeFileSync(join(repo, 'README.md'), '# Test\n\nchanged twice\n');
      writeFileSync(join(repo, 'later.txt'), 'later\n');
    });
    expect(second).not.toBe(first);

    // From the first turn on, each file is counted once, and the undo does what was counted.
    const since = await client.call('code.undoPreview', { threadId, turnId: first, since: true });
    expect(since).toEqual({ restored: ['README.md'], removed: ['later.txt'] });
    const undone = await client.call('code.undoTurn', { threadId, turnId: first, since: true });
    expect(undone).toMatchObject(since);
    expect(readFileSync(join(repo, 'README.md'), 'utf8')).toBe('# Test\n\nfirst line\n');
    expect(existsSync(join(repo, 'later.txt'))).toBe(false);
  });

  it('makes the copy from what the folder shows, with its environment files and uncommitted work, and keeps what is written meanwhile', async () => {
    const { client, dataDir } = await boot();
    const seen = follow(client);
    const steps: string[] = [];
    client.on('code.workspaceChanged', (workspace) => {
      if (workspace.step !== null && steps.at(-1) !== workspace.step) steps.push(workspace.step);
    });
    // The folder is on a branch of its own that was never pushed, with work in progress.
    const repo = box.repo('shop');
    box.git(repo, 'switch', '--quiet', '-c', 'feat/shop');
    box.write(repo, '.gitignore', '.env\n');
    box.write(repo, 'app.js', 'one\n');
    box.write(repo, 'old.js', 'old\n');
    box.git(repo, 'add', '-A');
    box.git(repo, 'commit', '--quiet', '-m', 'The app');
    box.write(repo, '.env', 'KEY=not-a-real-value\n');
    box.write(repo, 'app.js', 'two\n');
    box.write(repo, 'draft.md', 'draft\n');
    rmSync(join(repo, 'old.js'));
    const before = box.git(repo, 'status', '--porcelain');
    const project = await client.call('projects.add', { path: repo, name: null });

    const started = await start(client, project.id, 'worktree', 'Add a health check');
    const threadId = started.thread.id;
    // Written while the copy is made: it waits behind the first message.
    const waiting = await client.call('code.sendLater', {
      threadId,
      text: 'Then run the tests',
      attachments: [],
    });
    expect(waiting.pending?.text).toBe('Add a health check');
    expect(waiting.pending?.next?.map((message) => message.text)).toEqual(['Then run the tests']);
    const second = await client.call('code.sendLater', {
      threadId,
      text: 'A third thing',
      attachments: [],
    });
    const third = second.pending?.next?.[1]?.id ?? '';
    const edited = await client.call('code.editLater', { threadId, id: third, text: null });
    expect(edited.pending?.next?.map((message) => message.text)).toEqual(['Then run the tests']);
    // Rewritten whole; and one that is gone refuses the new words instead of dropping them.
    const tests = edited.pending?.next?.[0]?.id ?? '';
    const shot = { kind: 'image', path: 'C:/pictures/shot.png', name: 'shot.png' } as const;
    const rewrite = { threadId, id: tests, text: 'Then run\nthe tests', attachments: [shot] };
    expect((await client.call('code.editLater', rewrite)).pending?.next).toEqual([
      { id: tests, text: 'Then run\nthe tests', attachments: [shot] },
    ]);
    const kept = { threadId, id: tests, text: 'Then run the tests' };
    expect((await client.call('code.editLater', kept)).pending?.next?.[0]).toMatchObject({
      attachments: [shot],
    });
    await expect(client.call('code.editLater', { ...kept, id: third })).rejects.toMatchObject({
      code: 'code.not_found',
    });

    const ready = await seen.workspace(threadId, (workspace) => workspace.state === 'ready');
    expect(ready.baseRef).toBe('feat/shop');
    expect(ready.pending).toBeNull();
    const folder = ready.folder ?? '';
    // The copy is of the folder's branch at its commit, with what was not committed there.
    expect(box.git(folder, 'log', '-1', '--format=%s')).toBe('The app');
    expect(readFileSync(join(folder, 'app.js'), 'utf8')).toBe('two\n');
    expect(readFileSync(join(folder, 'draft.md'), 'utf8')).toBe('draft\n');
    expect(existsSync(join(folder, 'old.js'))).toBe(false);
    expect(readFileSync(join(folder, '.env'), 'utf8')).toBe('KEY=not-a-real-value\n');
    // Each step was said, in order, and no fetch stood in the way.
    expect(steps).toEqual(['worktree', 'files', 'changes']);
    // The project folder is exactly as it was.
    expect(box.git(repo, 'status', '--porcelain')).toBe(before);
    expect(box.git(repo, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('feat/shop');

    // Both messages reach the tool, in the order they were written.
    const texts = await seen.until(async () => {
      const users = (await itemsOf(client, threadId)).flatMap((item) =>
        item.kind === 'user' ? [item.text] : [],
      );
      return users.length >= 2 ? users : undefined;
    }, 'both messages to be sent');
    expect(texts).toEqual(['Add a health check', 'Then run the tests']);
    // Both turns end before the folder is looked at again.
    await seen.until(async () => {
      const ended = (await itemsOf(client, threadId)).filter((item) => item.kind === 'turnEnd');
      return ended.length >= 2 ? ended : undefined;
    }, 'both turns to end');
    await seen.thread(threadId, (item) => item.state === 'idle' && item.queued.length === 0);

    // What a start there would find: packages listed, none installed.
    box.write(folder, 'package.json', '{"name":"shop","dependencies":{"left-pad":"1.0.0"}}\n');
    box.write(folder, 'pnpm-lock.yaml', 'lockfileVersion: 9\n');
    expect(await client.call('code.dependencies', { folder })).toEqual({
      missing: true,
      manager: 'pnpm',
      command: 'pnpm install',
    });
    mkdirSync(join(folder, 'node_modules'));
    expect((await client.call('code.dependencies', { folder }))?.missing).toBe(false);
    expect(await client.call('code.dependencies', { folder: join(folder, 'node_modules') })).toBe(
      null,
    );
    await client.call('code.remove', { threadIds: [threadId] });
    // The thread is gone when the call answers; its folder is deleted behind.
    await behind(dataDir);
    expect(existsSync(folder)).toBe(false);
  });

  it('prepares a worktree per thread, sends the first message there and removes it with the thread', async () => {
    const { client, dataDir } = await boot();
    const seen = follow(client);
    const repo = box.repo('beta');
    const project = await client.call('projects.add', { path: repo, name: null });

    // Two threads at once: each gets a worktree and a branch of its own.
    const drawn = { itemId: crypto.randomUUID(), turnId: crypto.randomUUID() };
    const [one, two] = await Promise.all([
      start(client, project.id, 'worktree', 'Add a health check', null, drawn),
      start(client, project.id, 'worktree', 'Rename the config loader'),
    ]);
    expect(one.workspace).toMatchObject({ kind: 'worktree', state: 'preparing', folder: null });
    expect(one.workspace.pending?.text).toBe('Add a health check');
    // Ready, and the name the model wrote follows within seconds.
    const first = await seen.workspace(
      one.thread.id,
      (workspace) => workspace.state === 'ready' && workspace.branch?.startsWith('demo-') === true,
    );
    const second = await seen.workspace(two.thread.id, (workspace) => workspace.state === 'ready');
    expect(first.folder).not.toBeNull();
    expect(first.folder).not.toBe(second.folder);
    expect(first.branch).not.toBe(second.branch);
    expect(first.branch).toMatch(/health/);
    expect(first.pending).toBeNull();
    const folder = first.folder ?? '';
    expect(folder.startsWith(join(dataDir, 'worktrees'))).toBe(true);
    expect(box.git(folder, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe(first.branch);

    const thread = await seen.thread(one.thread.id, (item) => item.state === 'idle' && item.unread);
    expect(thread.cwd).toBe(folder);
    const items = await itemsOf(client, one.thread.id);
    // The very item the window drew when it was sent, kept through the making of the copy.
    expect(items[0]).toMatchObject({
      kind: 'user',
      text: 'Add a health check',
      id: drawn.itemId,
      turnId: drawn.turnId,
    });
    expect(items.at(-1)?.kind).toBe('turnEnd');

    expect(await client.call('code.suggestions', { projectId: project.id })).toContainEqual({
      kind: 'continue',
      threadId: expect.any(String),
      branch: expect.any(String),
    });

    // A fork works in the same folder, so the folder stays until both are gone.
    await seen.thread(two.thread.id, (item) => item.state === 'idle' && item.unread);
    const fork = await client.call('code.forkThread', { threadId: one.thread.id });
    expect(fork.workspace).toMatchObject({ folder, branch: first.branch, kind: 'worktree' });
    writeFileSync(join(folder, 'draft.txt'), 'not committed\n');
    expect(await client.call('code.removalPreview', { threadIds: [one.thread.id] })).toEqual([
      { threadId: one.thread.id, worktree: null },
    ]);
    expect(
      await client.call('code.removalPreview', { threadIds: [one.thread.id, fork.thread.id] }),
    ).toEqual([
      {
        threadId: one.thread.id,
        worktree: { path: folder, branch: first.branch, uncommitted: 1 },
      },
      { threadId: fork.thread.id, worktree: null },
    ]);

    await client.call('code.remove', { threadIds: [one.thread.id] });
    // Out of every list by the time the call answers; the folder is looked at behind.
    expect(await client.call('sessions.thread', { id: one.thread.id })).toBeNull();
    expect(seen.removed.has(one.thread.id)).toBe(true);
    await behind(dataDir);
    expect(existsSync(folder)).toBe(true);
    await client.call('code.remove', { threadIds: [fork.thread.id] });
    await behind(dataDir);
    expect(existsSync(folder)).toBe(false);
    expect(await client.call('code.removalFailures')).toEqual([]);
    const left = await client.call('code.workspaces');
    expect(left.map((workspace) => workspace.threadId)).toEqual([two.thread.id]);
    expect(await client.call('sessions.thread', { id: one.thread.id })).toBeNull();
  });

  it('keeps the thread when the worktree cannot be made and starts in the project folder instead', async () => {
    const { client, dataDir } = await boot();
    const seen = follow(client);
    const repo = box.repo('gamma');
    const plain = join(box.dir, 'plain-folder');
    mkdirSync(plain, { recursive: true });
    const project = await client.call('projects.add', { path: repo, name: null });
    const folder = await client.call('projects.add', { path: plain, name: null });

    await expect(start(client, folder.id, 'worktree', 'Anything')).rejects.toMatchObject({
      code: 'code.not_repository',
    });

    const started = await start(client, project.id, 'worktree', 'Fix the tests', 'no-such-branch');
    const failed = await seen.workspace(
      started.thread.id,
      (workspace) => workspace.state === 'failed',
    );
    expect(failed.failure?.code).toBe('git.branch_not_found');
    expect(failed.pending?.text).toBe('Fix the tests');
    expect(await itemsOf(client, started.thread.id)).toEqual([]);

    const resolved = await client.call('code.resolveWorkspace', {
      threadId: started.thread.id,
      workspace: 'root',
    });
    expect(resolved).toMatchObject({ kind: 'root', folder: repo, state: 'ready', pending: null });
    await seen.thread(started.thread.id, (thread) => thread.state === 'idle' && thread.unread);
    expect((await itemsOf(client, started.thread.id))[0]).toMatchObject({
      kind: 'user',
      text: 'Fix the tests',
    });

    // A thread with no project works in a folder of its own.
    const scratch = await start(client, null, 'root', 'Just say hello');
    expect(scratch.workspace).toMatchObject({ kind: 'scratch', repository: false });
    const scratchFolder = scratch.workspace.folder ?? '';
    expect(existsSync(scratchFolder)).toBe(true);
    await seen.thread(scratch.thread.id, (thread) => thread.state === 'idle' && thread.unread);
    expect(await client.call('code.turns', { threadId: scratch.thread.id })).toEqual([]);
    await client.call('code.remove', { threadIds: [scratch.thread.id] });
    await behind(dataDir);
    expect(existsSync(scratchFolder)).toBe(false);
  });

  it('archiving removes a worktree only when nothing would be lost', async () => {
    const { client, dataDir } = await boot();
    const seen = follow(client);
    const repo = box.repo('delta');
    const project = await client.call('projects.add', { path: repo, name: null });
    const clean = await start(client, project.id, 'worktree', 'A clean one');
    const dirty = await start(client, project.id, 'worktree', 'A dirty one');
    for (const id of [clean.thread.id, dirty.thread.id]) {
      await seen.thread(id, (thread) => thread.state === 'idle' && thread.unread);
      await seen.until(async () =>
        (await client.call('code.turns', { threadId: id }))[0]?.after != null ? true : undefined,
      );
    }
    const cleanFolder = seen.workspaces.get(clean.thread.id)?.folder ?? '';
    const dirtyFolder = seen.workspaces.get(dirty.thread.id)?.folder ?? '';
    writeFileSync(join(dirtyFolder, 'work.txt'), 'not committed\n');

    await client.call('code.archive', {
      threadIds: [clean.thread.id, dirty.thread.id],
      archived: true,
    });
    // Both archived by the time the call answers; the worktrees are looked at behind.
    for (const id of [clean.thread.id, dirty.thread.id]) {
      expect((await client.call('sessions.thread', { id }))?.archivedAt).not.toBeNull();
    }
    await behind(dataDir);
    expect(existsSync(cleanFolder)).toBe(false);
    expect(existsSync(dirtyFolder)).toBe(true);

    await client.call('code.archive', {
      threadIds: [clean.thread.id, dirty.thread.id],
      archived: false,
    });
    const workspaces = await client.call('code.workspaces');
    // Its worktree is gone, which stops nothing: its next message makes it again.
    expect(workspaces.find((workspace) => workspace.threadId === clean.thread.id)).toMatchObject({
      state: 'ready',
      folder: null,
      branch: seen.workspaces.get(clean.thread.id)?.branch,
      failure: null,
    });
    expect(workspaces.find((workspace) => workspace.threadId === dirty.thread.id)).toMatchObject({
      state: 'ready',
      folder: dirtyFolder,
    });
  });

  it('waits for the setup script, can start without it, can be stopped, and recovers after a restart', async () => {
    const first = await boot();
    const { client, dataDir } = first;
    const seen = follow(client);
    const repo = box.repo('epsilon');
    const project = await client.call('projects.add', { path: repo, name: null });
    // A setup script that runs until the test lets it go, so no process outlives the test.
    const release = join(box.dir, 'release-setup');
    box.write(
      box.dir,
      'setup.cjs',
      "const fs = require('node:fs');\nsetInterval(() => { if (fs.existsSync(process.argv[2])) process.exit(0); }, 50);\n",
    );
    await client.call('projects.updateSettings', {
      id: project.id,
      settings: { setupScript: `node "${join(box.dir, 'setup.cjs')}" "${release}"` },
    });

    // Start now: the message goes out while the script keeps running.
    const eager = await start(client, project.id, 'worktree', 'Start without waiting');
    await seen.workspace(eager.thread.id, (workspace) => workspace.step === 'setup');
    expect(await itemsOf(client, eager.thread.id)).toEqual([]);
    await client.call('code.stopPreparation', { threadId: eager.thread.id, startNow: true });
    await seen.workspace(eager.thread.id, (workspace) => workspace.state === 'ready');
    await seen.thread(eager.thread.id, (thread) => thread.state === 'idle' && thread.unread);

    // Stop: the thread stays, the new worktree goes.
    const stopped = await start(client, project.id, 'worktree', 'Stop this one');
    const preparing = await seen.workspace(
      stopped.thread.id,
      (workspace) => workspace.step === 'setup',
    );
    const folder = preparing.folder ?? '';
    expect(existsSync(folder)).toBe(true);
    await client.call('code.stopPreparation', { threadId: stopped.thread.id, startNow: false });
    const cancelled = await seen.workspace(
      stopped.thread.id,
      (workspace) => workspace.state === 'failed',
    );
    expect(cancelled.failure?.code).toBe('code.cancelled');
    expect(cancelled.pending?.text).toBe('Stop this one');
    expect(existsSync(folder)).toBe(false);
    expect((await client.call('sessions.thread', { id: stopped.thread.id }))?.cwd).toBe(repo);

    // The app stops in the middle: after the restart the thread says so and can be tried again.
    const interrupted = await start(client, project.id, 'worktree', 'Survive a restart');
    await seen.workspace(interrupted.thread.id, (workspace) => workspace.step === 'setup');
    await first.kernel.stop();
    writeFileSync(release, '');
    const again = await boot(dataDir);
    const after = (await again.client.call('code.workspaces')).find(
      (workspace) => workspace.threadId === interrupted.thread.id,
    );
    expect(after).toMatchObject({ state: 'failed', failure: { code: 'code.interrupted' } });
    expect(after?.pending?.text).toBe('Survive a restart');
  });

  it('says a thread that starts whole at every step: its words, its sign and its message, once', async () => {
    const { client } = await boot();
    const seen = follow(client);
    const repo = box.repo('steps');
    const project = await client.call('projects.add', { path: repo, name: null });
    for (const where of ['worktree', 'root'] as const) {
      const heard = hearAll(client);
      const drawn = { itemId: crypto.randomUUID(), turnId: crypto.randomUUID() };
      const started = await start(client, project.id, where, 'Add a health check', null, drawn);
      const own = (): readonly Heard[] =>
        heard.filter((one) => one.thread?.id === started.thread.id);
      await seen.thread(started.thread.id, (item) => item.state === 'idle' && item.unread);
      await seen.workspace(started.thread.id, (workspace) => workspace.state === 'ready');
      expect(own()[0]?.thread?.title).toBe('Add a health check');
      expectWhole(own(), 'Add a health check', drawn.itemId);
      // The window hears that nothing waits any more once it has the rest.
      const works = own().findIndex(({ thread }) => thread?.state === 'running');
      const given = own().findIndex(({ workspace }) => workspace?.pending === null);
      expect(works).toBeGreaterThanOrEqual(0);
      expect(given).toBeGreaterThanOrEqual(works);
    }
  });

  it('writes that nothing waits before the tool has the message, so a crash never sends it twice', async () => {
    const written: (string | null)[] = [];
    let dir = '';
    const { client, dataDir } = await boot(undefined, {
      onSend: () => {
        const db = new DatabaseSync(join(dir, 'complot.db'), { readOnly: true });
        const rows = db.prepare('SELECT pending FROM code_threads').all();
        db.close();
        written.push(...rows.map((row) => row.pending as string | null));
      },
    });
    dir = dataDir;
    const seen = follow(client);
    const project = await client.call('projects.add', { path: box.repo('order'), name: null });
    const started = await start(client, project.id, 'worktree', 'Add a health check');
    expect(started.workspace.pending?.text).toBe('Add a health check');
    await seen.thread(started.thread.id, (item) => item.state === 'idle' && item.unread);
    expect(written).toEqual([null]);
  });

  it('keeps a message the tool did not get, and leaves no empty thread where the folder was there', async () => {
    const { client } = await boot();
    const seen = follow(client);
    const project = await client.call('projects.add', { path: box.repo('refused'), name: null });
    const send = vi.spyOn(SessionEngine.prototype, 'send');
    send.mockRejectedValueOnce(new Error('Not now'));
    await expect(start(client, project.id, 'root', 'Add a health check')).rejects.toThrow();
    expect(await client.call('sessions.threads', { scope: null, archived: false })).toEqual([]);

    send.mockRejectedValueOnce(new Error('Not now'));
    const started = await start(client, project.id, 'worktree', 'Add a health check');
    // Said once its copy is taken away: what the person picks then is not undone behind them.
    const failed = await seen.workspace(started.thread.id, ({ state }) => state === 'failed');
    expect(failed).toMatchObject({
      folder: null,
      pending: { text: 'Add a health check' },
      // Not that the worktree could not be made: the tool did not take it, and why.
      failure: { code: 'code.not_sent', message: 'Not now' },
    });
    // Tried again, it goes once.
    await client.call('code.resolveWorkspace', { threadId: started.thread.id, workspace: 'root' });
    await seen.thread(started.thread.id, (item) => item.state === 'idle' && item.unread);
    const items = await itemsOf(client, started.thread.id);
    expect(items.filter((item) => item.kind === 'user')).toHaveLength(1);
  });

  it('keeps working on the first message when one written meanwhile is refused, and keeps its words', async () => {
    const copies = hold('folderChanges');
    const { client } = await boot();
    const seen = follow(client);
    const project = await client.call('projects.add', { path: box.repo('second'), name: null });
    const { thread } = await start(client, project.id, 'worktree', 'Add a health check');
    await copies.reached;
    const later = { threadId: thread.id, text: 'And a test for it', attachments: [] };
    await client.call('code.sendLater', later);
    const real = SessionEngine.prototype.send;
    const send = vi.spyOn(SessionEngine.prototype, 'send');
    send.mockImplementation(function (this: SessionEngine, params) {
      if (params.text === later.text) return Promise.reject(new Error('Not now'));
      return real.call(this, params);
    });
    copies.release();

    await seen.thread(thread.id, (item) => item.state === 'idle' && item.unread);
    const ready = await seen.workspace(thread.id, (item) => item.state === 'ready');
    expect(existsSync(ready.folder ?? '')).toBe(true);
    expect(ready.pending).toBeNull();
    const items = await itemsOf(client, thread.id);
    expect(items.filter((item) => item.kind === 'user')).toHaveLength(1);
    expect(JSON.stringify(items.filter((item) => item.kind === 'notice'))).toContain(later.text);
  });

  it('is ready once its branch is there, and its tool does not wait for that', async () => {
    const branches = hold('branchSpare');
    const { client } = await boot();
    const seen = follow(client);
    const project = await client.call('projects.add', { path: box.repo('held'), name: null });
    const { thread } = await start(client, project.id, 'worktree', 'Please approve a health check');
    await branches.reached;

    // Git has not made the branch: the tool has the message all the same and asks its question.
    await seen.thread(thread.id, (item) => item.state === 'waiting');
    const during = await seen.workspace(thread.id, (item) => item.pending === null);
    const folder = during.folder ?? '';
    expect(box.git(folder, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('HEAD');
    expect(during.state).toBe('preparing');
    expect(isBeingMade(during)).toBe(false);
    // What is written now waits behind the turn, not behind the branch.
    await client.call('code.sendLater', {
      threadId: thread.id,
      text: 'And a test for it',
      attachments: [],
    });
    const queued = await seen.thread(thread.id, (item) => item.queued.length === 1);
    expect(queued.queued[0]?.text).toBe('And a test for it');
    // Stop is for the turn: the copy the tool works in stays.
    await client.call('code.stopPreparation', { threadId: thread.id, startNow: false });
    await seen.thread(thread.id, (item) => item.state === 'idle');
    expect(seen.workspaces.get(thread.id)?.state).toBe('preparing');
    expect(existsSync(folder)).toBe(true);

    branches.release();
    await seen.workspace(thread.id, (item) => item.state === 'ready');
    expect(box.git(folder, 'rev-parse', '--abbrev-ref', 'HEAD')).not.toBe('HEAD');
    // Whoever hears a ready thread's branch finds the folder on it.
    const named = await seen.workspace(
      thread.id,
      (item) => item.state === 'ready' && item.branch?.startsWith('demo-') === true,
    );
    expect(box.git(folder, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe(named.branch);
  });

  it('counts what a turn changed when it ended before the branch had its name', async () => {
    const naming = hold('renameWorktreeBranch');
    const { client } = await boot();
    const seen = follow(client);
    const project = await client.call('projects.add', { path: box.repo('quick'), name: null });
    const { thread } = await start(client, project.id, 'worktree', 'Please approve a draft');
    await seen.thread(thread.id, (item) => item.state === 'waiting');
    const folder = seen.workspaces.get(thread.id)?.folder ?? '';
    // Git took the turn's first picture of the folder; then the tool leaves a file in it.
    await seen.until(async () => {
      const turns = await client.call('code.turns', { threadId: thread.id });
      return turns.length === 1 ? turns : undefined;
    }, 'the opening snapshot');
    writeFileSync(join(folder, 'draft.txt'), 'a draft\n');
    await client.call('sessions.interrupt', { threadId: thread.id });
    const counted = await seen.workspace(thread.id, (item) => item.changes !== null);
    expect(counted.changes?.files).toBe(1);
    naming.release();
    await seen.workspace(thread.id, (item) => item.state === 'ready');
  });

  it('goes on after a restart that came before its branch was there', async () => {
    const branches = hold('branchSpare');
    const first = await boot();
    const seen = follow(first.client);
    const project = await first.client.call('projects.add', { path: box.repo('cut'), name: null });
    const { thread } = await start(first.client, project.id, 'worktree', 'Add a health check');
    await branches.reached;
    await seen.thread(thread.id, (item) => item.state === 'idle' && item.unread);
    const stopping = first.kernel.stop();
    branches.release();
    await stopping;

    const again = await boot(first.dataDir);
    const after = (await again.client.call('code.workspaces')).find(
      (workspace) => workspace.threadId === thread.id,
    );
    // Nothing failed and nothing is said of a branch nobody saw being made.
    expect(after).toMatchObject({ state: 'ready', failure: null, branch: null });
    expect(existsSync(after?.folder ?? '')).toBe(true);
  });

  it('starts a thread in the worktree made ahead, and lets it go when the choice changes or the project goes', async () => {
    const { client } = await boot();
    const seen = follow(client);
    const repo = box.repo('spare');
    box.git(repo, 'remote', 'add', 'origin', box.bare('acme', 'spare'));
    box.git(repo, 'push', '--quiet', '-u', 'origin', 'main');
    const added = await client.call('projects.add', { path: repo, name: null });
    // Answered before the folder is read; a thread started now gets what the settings say once it is.
    expect(added.git.detectedAt).toBe(0);
    const spares = async (): Promise<string[]> =>
      (await client.call('git.worktrees', { folder: repo }))
        .filter((item) => item.managed && item.threadId === null)
        .map((item) => item.path);

    await client.call('code.prepareSpare', { projectId: added.id, baseRef: null });
    const [spare] = await seen.until(async () => {
      const list = await spares();
      return list.length === 1 && existsSync(join(list[0] ?? '', 'README.md')) ? list : undefined;
    }, 'a spare worktree');
    // Made ahead, it is not work in progress.
    expect((await client.call('system.busy')).count).toBe(0);

    const started = await start(client, added.id, 'default', 'Tighten the retry policy');
    expect(started.workspace).toMatchObject({ kind: 'worktree', state: 'preparing' });
    const ready = await seen.workspace(started.thread.id, (item) => item.state === 'ready');
    expect(ready.folder).toBe(spare);
    // On a branch, whichever of its two names it has by now.
    expect(box.git(spare ?? '', 'rev-parse', '--abbrev-ref', 'HEAD')).not.toBe('HEAD');
    const thread = await seen.thread(
      started.thread.id,
      (item) => item.state === 'idle' && item.unread,
    );
    expect(thread.cwd).toBe(spare);
    expect((await itemsOf(client, started.thread.id))[0]).toMatchObject({
      kind: 'user',
      text: 'Tighten the retry policy',
    });
    // The name the writer gave arrives after the message went out, and the branch takes it.
    const renamed = await seen.workspace(started.thread.id, (item) =>
      (item.branch ?? '').startsWith('demo-'),
    );
    expect(box.git(spare ?? '', 'rev-parse', '--abbrev-ref', 'HEAD')).toBe(renamed.branch);
    expect(await spares()).toEqual([]);

    // The project folder chosen instead: the one made ahead goes.
    await client.call('code.prepareSpare', { projectId: added.id, baseRef: null });
    const [another] = await seen.until(async () => {
      const list = await spares();
      return list.length === 1 ? list : undefined;
    }, 'another spare');
    await client.call('code.releaseSpare', { projectId: added.id });
    await seen.until(async () => ((await spares()).length === 0 ? true : undefined), 'no spare');
    expect(existsSync(another ?? '')).toBe(false);

    // The project removed: its spare goes with it, its files stay.
    await client.call('code.prepareSpare', { projectId: added.id, baseRef: null });
    const [last] = await seen.until(async () => {
      const list = await spares();
      return list.length === 1 && existsSync(join(list[0] ?? '', 'README.md')) ? list : undefined;
    }, 'a last spare');
    await client.call('projects.remove', { id: added.id });
    await seen.until(async () => ((await spares()).length === 0 ? true : undefined), 'no spare');
    expect(existsSync(last ?? '')).toBe(false);
    expect(existsSync(join(repo, 'README.md'))).toBe(true);
  });

  it('removes a project at once, deletes its threads and their worktrees behind, and leaves its folder alone', async () => {
    const { client, dataDir } = await boot();
    const seen = follow(client);
    const repo = box.repo('eta');
    const project = await client.call('projects.add', { path: repo, name: null });
    const other = await client.call('projects.add', { path: box.repo('theta'), name: null });
    const one = await start(client, project.id, 'worktree', 'A first piece');
    const two = await start(client, project.id, 'worktree', 'A second piece');
    const inFolder = await start(client, project.id, 'root', 'In the folder itself');
    const stays = await start(client, other.id, 'worktree', 'Another project');
    const all = [one, two, inFolder, stays].map((started) => started.thread.id);
    for (const id of all) {
      await seen.thread(id, (thread) => thread.state === 'idle' && thread.unread);
      await seen.until(async () =>
        (await client.call('code.turns', { threadId: id }))[0]?.after != null ? true : undefined,
      );
    }
    const folderOne = seen.workspaces.get(one.thread.id)?.folder ?? '';
    const folderTwo = seen.workspaces.get(two.thread.id)?.folder ?? '';
    const folderStays = seen.workspaces.get(stays.thread.id)?.folder ?? '';
    writeFileSync(join(folderOne, 'work.txt'), 'not committed\n');
    writeFileSync(join(repo, 'mine.txt'), 'the person’s own, not committed\n');
    const tracked = box.git(repo, 'ls-files');

    await client.call('code.removeProject', { projectId: project.id });
    // By the time the call answers the project and its threads are out of every list.
    expect((await client.call('projects.list')).map((item) => item.id)).toEqual([other.id]);
    expect((await client.call('code.workspaces')).map((item) => item.threadId)).toEqual([
      stays.thread.id,
    ]);
    for (const id of [one.thread.id, two.thread.id, inFolder.thread.id]) {
      expect(await client.call('sessions.thread', { id })).toBeNull();
    }

    await behind(dataDir);
    expect(existsSync(folderOne)).toBe(false);
    expect(existsSync(folderTwo)).toBe(false);
    expect(await client.call('code.removalFailures')).toEqual([]);
    const listed = box.git(repo, 'worktree', 'list', '--porcelain');
    expect(listed).not.toContain(folderOne.replaceAll('\\', '/'));
    expect(listed).not.toContain(folderTwo.replaceAll('\\', '/'));
    // The project's own folder is never touched: what was there is there, committed or not.
    expect(box.git(repo, 'ls-files')).toBe(tracked);
    expect(readFileSync(join(repo, 'README.md'), 'utf8')).toContain('first line');
    expect(readFileSync(join(repo, 'mine.txt'), 'utf8')).toContain('not committed');
    // And nothing of another project went with it.
    expect(existsSync(join(folderStays, 'README.md'))).toBe(true);
    expect(await client.call('sessions.thread', { id: stays.thread.id })).not.toBeNull();
  });

  it('finishes at the next start a deletion the app stopped in the middle of', async () => {
    const first = await boot();
    const { client, dataDir } = first;
    const seen = follow(client);
    const repo = box.repo('iota');
    const project = await client.call('projects.add', { path: repo, name: null });
    const started = await start(client, project.id, 'worktree', 'Cut short');
    await seen.thread(started.thread.id, (thread) => thread.state === 'idle' && thread.unread);
    await seen.until(async () =>
      (await client.call('code.turns', { threadId: started.thread.id }))[0]?.after != null
        ? true
        : undefined,
    );
    const folder = seen.workspaces.get(started.thread.id)?.folder ?? '';
    writeFileSync(join(folder, 'work.txt'), 'not committed\n');
    await first.kernel.stop();

    // What the app writes down before a thread goes, and nothing after it: it stopped there.
    const db = new DatabaseSync(join(dataDir, 'complot.db'));
    db.prepare(
      `INSERT INTO code_removals (thread_id, mode, kind, folder, repository, drop_folder, created_at)
       VALUES (?, 'delete', 'worktree', ?, 1, 1, ?)`,
    ).run(started.thread.id, folder, Date.now());
    db.close();
    expect(existsSync(join(folder, 'work.txt'))).toBe(true);

    const again = await boot(dataDir);
    await behind(dataDir);
    expect(existsSync(folder)).toBe(false);
    expect(await again.client.call('sessions.thread', { id: started.thread.id })).toBeNull();
    expect(await again.client.call('code.workspaces')).toEqual([]);
    expect(await again.client.call('code.removalFailures')).toEqual([]);
    expect(existsSync(join(repo, 'README.md'))).toBe(true);
  });

  it('keeps drafts across a restart and stores pasted pictures under the data folder', async () => {
    const first = await boot();
    const { client, dataDir } = first;
    await client.call('code.setDraft', {
      key: 'new',
      draft: { text: 'half a thought', chips: [] },
    });
    await client.call('code.setDraft', { key: 'gone', draft: { text: 'x', chips: [] } });
    await client.call('code.setDraft', { key: 'gone', draft: null });

    const stored = await client.call('code.storeImage', {
      name: 'shot: 1.png',
      data: PNG.toString('base64'),
    });
    expect(stored.name).toBe('shot 1.png');
    expect(stored.path.startsWith(join(dataDir, 'attachments'))).toBe(true);
    expect(readFileSync(stored.path).equals(PNG)).toBe(true);
    const read = await client.call('files.readImage', { path: stored.path });
    expect(read.mime).toBe('image/png');
    await expect(
      client.call('code.storeImage', {
        name: 'x.png',
        data: Buffer.from('not a picture at all').toString('base64'),
      }),
    ).rejects.toMatchObject({ code: 'code.bad_image' });

    await first.kernel.stop();
    const again = await boot(dataDir);
    expect(await again.client.call('code.drafts')).toEqual({
      new: { text: 'half a thought', chips: [] },
    });
  });
});
