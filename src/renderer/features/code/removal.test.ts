import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ThreadWorkspace } from '../../../shared/code';
import type { Project } from '../../../shared/projects';
import type { Thread } from '../../../shared/sessions';
import {
  archiveThreads,
  deleteThreads,
  followRemovals,
  removeProject,
  renameThread,
} from './actions';
import type { RemovalAsk } from './sidebar/RemovalQuestion';
import { codeData, followHost } from './state';

/*
 * Removing from the sidebar: the list answers before the host does, nothing the host still
 * says about what is leaving puts it back, and a refusal brings back what stayed and says why.
 * The question waits for the disk only when a worktree goes.
 */

interface Call {
  readonly method: string;
  readonly params: unknown;
}

const state = {
  calls: [] as Call[],
  answers: new Map<string, (params: unknown) => Promise<unknown>>(),
  handlers: new Map<string, (payload: unknown) => void>(),
  asked: [] as RemovalAsk[],
  confirm: true,
  toasts: [] as {
    text: string;
    about?: string;
    tone?: string;
    sticky?: boolean;
    action?: { label: string; run: () => void };
  }[],
};

vi.mock('../../lib/bridge', () => ({ bridge: {} }));
vi.mock('../../lib/errors', () => ({ reportError: () => undefined }));
vi.mock('../../lib/host', () => ({
  host: {
    call: (method: string, params: unknown) => {
      state.calls.push({ method, params });
      const answer = state.answers.get(method);
      return answer === undefined ? Promise.resolve(undefined) : answer(params);
    },
    on: (event: string, handler: (payload: unknown) => void) => {
      state.handlers.set(event, handler);
      return () => undefined;
    },
    onStatus: () => () => undefined,
    status: 'disconnected',
  },
}));
vi.mock('../../lib/settings', () => ({
  getSetting: (key: string) => (key === 'general.language' ? 'en' : ''),
  setSetting: async () => undefined,
}));
vi.mock('../../ui/Toast', () => ({
  toast: (input: (typeof state.toasts)[number] | string) => {
    state.toasts.push(typeof input === 'string' ? { text: input } : input);
    return 'toast';
  },
}));
vi.mock('./sidebar/RemovalQuestion', () => ({
  askRemoval: async (ask: RemovalAsk) => {
    state.asked.push(ask);
    return state.confirm;
  },
}));

const project = (id: string, order: number): Project =>
  ({
    id,
    name: id,
    path: `C:/projects/${id}`,
    pinned: false,
    order,
    createdAt: order,
    lastOpenedAt: null,
    exists: true,
    git: { isRepository: true, detectedAt: 1 },
    settings: {},
    detectedScripts: [],
  }) as unknown as Project;

const thread = (id: string, projectId: string, change: Partial<Thread> = {}): Thread =>
  ({
    id,
    scope: { kind: 'project', projectId },
    title: `Thread ${id}`,
    titleSource: 'person',
    providerId: 'demo',
    controls: {},
    cwd: 'C:/somewhere',
    state: 'idle',
    pendingRequestId: null,
    unread: false,
    preview: null,
    queued: [],
    context: null,
    createdAt: 1,
    updatedAt: 1,
    archivedAt: null,
    ...change,
  }) as unknown as Thread;

const workspace = (
  threadId: string,
  projectId: string,
  kind: ThreadWorkspace['kind'],
  folder: string,
): ThreadWorkspace =>
  ({
    threadId,
    projectId,
    kind,
    folder,
    branch: kind === 'worktree' ? `branch-${threadId}` : null,
    repository: true,
    state: 'ready',
    pinned: false,
    changes: null,
  }) as unknown as ThreadWorkspace;

const one = project('p1', 0);
const two = project('p2', 1);
const threads = [thread('t1', 'p1'), thread('t2', 'p1'), thread('t3', 'p2')];
const workspaces = [
  workspace('t1', 'p1', 'worktree', 'C:/data/worktrees/p1/one'),
  workspace('t2', 'p1', 'root', 'C:/projects/p1'),
  workspace('t3', 'p2', 'worktree', 'C:/data/worktrees/p2/three'),
];

const shown = () => ({
  projects: codeData.get().projects.map((entry) => entry.id),
  threads: [...codeData.get().threads.keys()],
  workspaces: [...codeData.get().workspaces.keys()],
});
const called = (method: string): Call[] => state.calls.filter((call) => call.method === method);
const tell = (event: string, payload: unknown): void => state.handlers.get(event)?.(payload);

beforeEach(() => {
  followHost();
  state.calls.length = 0;
  state.answers.clear();
  state.asked.length = 0;
  state.toasts.length = 0;
  state.confirm = true;
  // What the host answers when everything is read again.
  state.answers.set('projects.list', async () => [one, two]);
  state.answers.set('sessions.threads', async (params) =>
    (params as { archived: boolean }).archived ? [] : threads,
  );
  state.answers.set('code.workspaces', async () => workspaces);
  state.answers.set('sessions.providers', async () => []);
  state.answers.set('code.drafts', async () => ({}));
  state.answers.set('hosting.links', async () => []);
  codeData.set({
    ...codeData.get(),
    ready: true,
    projects: [one, two],
    threads: new Map(threads.map((entry) => [entry.id, entry])),
    workspaces: new Map(workspaces.map((entry) => [entry.threadId, entry])),
  });
});

describe('removing from the sidebar', () => {
  it('a project and its threads leave the list before the host answers, and nothing puts them back', async () => {
    let answer: () => void = () => undefined;
    state.answers.set('code.removalPreview', async () => [
      {
        threadId: 't1',
        worktree: { path: 'C:/data/worktrees/p1/one', branch: 'b', uncommitted: 2 },
      },
      { threadId: 't2', worktree: null },
    ]);
    state.answers.set(
      'code.removeProject',
      () =>
        new Promise<void>((resolve) => {
          answer = resolve;
        }),
    );

    const done = removeProject(one);
    await vi.waitFor(() => expect(called('code.removeProject')).toHaveLength(1));
    // The host has not answered: the list already has.
    expect(shown()).toEqual({ projects: ['p2'], threads: ['t3'], workspaces: ['t3'] });
    expect(called('code.removeProject')[0]?.params).toEqual({ projectId: 'p1' });

    // The question knew the worktree at once and read what it holds from disk.
    const ask = state.asked[0];
    expect(ask?.worktrees).toBe(1);
    expect(await ask?.check).toEqual({ worktrees: 1, files: 2, unknown: 0 });
    expect(ask?.body(1)).toContain('Its 2 threads are deleted, with 1 worktree');
    const lost = (files: number, unknown: number) =>
      ask?.lost({ worktrees: 1 + unknown, files, unknown });
    expect(lost(2, 0)).toBe('2 uncommitted files are lost with it');
    // A worktree git cannot read is never said to hold nothing.
    expect(lost(0, 1)).toBe('One worktree could not be read: it may hold uncommitted files');
    expect(lost(2, 1)).toBe(
      '2 uncommitted files are lost with them. One worktree could not be read: it may hold uncommitted files.',
    );

    // A turn that ends as its thread goes, a reading that lands late: they stay gone.
    tell('sessions.threadChanged', { ...threads[0], state: 'failed' });
    tell('code.workspaceChanged', workspaces[0]);
    tell('projects.changed', one);
    expect(shown()).toEqual({ projects: ['p2'], threads: ['t3'], workspaces: ['t3'] });

    answer();
    await done;
    tell('projects.removed', { id: 'p1' });
    tell('sessions.threadRemoved', { id: 't1' });
    tell('code.workspaceRemoved', { threadId: 't1' });
    expect(shown()).toEqual({ projects: ['p2'], threads: ['t3'], workspaces: ['t3'] });
    expect(state.toasts).toEqual([]);
  });

  it('a disk that cannot be read is said in the question, not in a notice', async () => {
    state.confirm = false;
    state.answers.set('code.removalPreview', async () => {
      throw new Error('The host did not answer in time');
    });
    await removeProject(one);
    await expect(state.asked[0]?.check).rejects.toThrow();
    expect(state.toasts).toEqual([]);
  });

  it('a removal the host refuses brings back what stayed and says why', async () => {
    state.answers.set('code.removalPreview', async () => []);
    state.answers.set('code.removeProject', async () => {
      throw new Error('The database is locked');
    });
    await removeProject(one);
    await vi.waitFor(() => expect(shown().projects).toEqual(['p1', 'p2']));
    expect(shown().threads).toEqual(['t1', 't2', 't3']);
    expect(state.toasts).toMatchObject([{ tone: 'error' }]);
    expect(state.toasts[0]?.text).toContain('The database is locked');
  });

  it('asks nothing of the disk when no worktree goes, and nothing happens without a yes', async () => {
    state.confirm = false;
    state.answers.set('code.removalPreview', async () => []);
    await deleteThreads(['t2']);
    expect(state.asked[0]).toMatchObject({ worktrees: 0, check: null });
    expect(called('code.removalPreview')).toEqual([]);
    expect(called('code.remove')).toEqual([]);
    expect(shown().threads).toEqual(['t1', 't2', 't3']);

    // A worktree another thread still works in stays: it is not counted, and nothing is read.
    codeData.set({
      ...codeData.get(),
      workspaces: new Map(
        [...workspaces, workspace('t2', 'p1', 'worktree', 'C:/DATA/worktrees/p1/one')].map(
          (entry) => [entry.threadId, entry],
        ),
      ),
    });
    await deleteThreads(['t1']);
    expect(state.asked[1]).toMatchObject({ worktrees: 0, check: null });
    await deleteThreads(['t1', 't2']);
    expect(state.asked[2]?.worktrees).toBe(1);
    expect(called('code.remove')).toEqual([]);
  });

  it('deleted threads leave the list at once', async () => {
    let answer: () => void = () => undefined;
    state.answers.set('code.removalPreview', async () => []);
    state.answers.set(
      'code.remove',
      () =>
        new Promise<void>((resolve) => {
          answer = resolve;
        }),
    );
    const done = deleteThreads(['t1', 't3']);
    await vi.waitFor(() => expect(called('code.remove')).toHaveLength(1));
    expect(shown()).toEqual({ projects: ['p1', 'p2'], threads: ['t2'], workspaces: ['t2'] });
    expect(called('code.remove')[0]?.params).toEqual({ threadIds: ['t1', 't3'] });
    answer();
    await done;
  });

  it('a rename and an archive show at once and are taken back when the host refuses', async () => {
    let refuse: (error: Error) => void = () => undefined;
    state.answers.set(
      'sessions.updateThread',
      () =>
        new Promise<void>((_, reject) => {
          refuse = reject;
        }),
    );
    const renamed = renameThread('t1', '  A better name ');
    expect(codeData.get().threads.get('t1')?.title).toBe('A better name');
    refuse(new Error('No'));
    await renamed;
    expect(codeData.get().threads.get('t1')?.title).toBe('Thread t1');
    expect(state.toasts).toMatchObject([{ tone: 'error' }]);

    state.answers.set('code.archive', async () => undefined);
    const archived = archiveThreads(['t1', 't2'], true);
    expect(codeData.get().threads.get('t1')?.archivedAt).not.toBeNull();
    expect(codeData.get().threads.get('t2')?.archivedAt).not.toBeNull();
    state.toasts.length = 0;
    await archived;
    expect(called('code.archive')[0]?.params).toEqual({ threadIds: ['t1', 't2'], archived: true });
    expect(state.toasts).toMatchObject([{ text: '2 threads archived', action: { label: 'Undo' } }]);
  });

  it('an archived thread says its name, and Undo brings back what left and nothing else', async () => {
    state.answers.set('code.archive', async () => undefined);
    // One was archived before: it did not leave now, and Undo does not touch it.
    const before = new Map(codeData.get().threads);
    before.set('t2', thread('t2', 'p1', { archivedAt: 5 }));
    codeData.set({ ...codeData.get(), threads: before });
    await archiveThreads(['t1', 't2'], true);
    expect(state.toasts).toMatchObject([
      { about: 'Thread t1', text: 'Archived', action: { label: 'Undo' } },
    ]);
    state.toasts[0]?.action?.run();
    expect(codeData.get().threads.get('t1')?.archivedAt).toBeNull();
    expect(codeData.get().threads.get('t2')?.archivedAt).toBe(5);
    await vi.waitFor(() =>
      expect(called('code.archive')[1]?.params).toEqual({ threadIds: ['t1'], archived: false }),
    );
    // Bringing back says nothing: the row is there.
    expect(state.toasts).toHaveLength(1);

    // Refused: nothing left, so nothing is offered to undo.
    state.toasts.length = 0;
    state.answers.set('code.archive', async () => {
      throw new Error('No');
    });
    await archiveThreads(['t1'], true);
    expect(state.toasts).toMatchObject([{ tone: 'error' }]);
    expect(state.toasts[0]?.action).toBeUndefined();
  });

  it('a folder a deletion left behind is said once, with the folder', async () => {
    const left = [{ folder: 'C:\\data\\worktrees\\p1\\one' }];
    state.answers.set('code.removalFailures', async () => left.splice(0));
    followRemovals();
    tell('code.removalFailed', { folder: 'C:\\data\\worktrees\\p1\\one' });
    await vi.waitFor(() => expect(state.toasts).toHaveLength(1));
    expect(state.toasts[0]).toMatchObject({
      text: 'This folder could not be deleted',
      about: 'p1\\one',
      tone: 'error',
      sticky: true,
    });
    // Asked again (the window came back): the host has nothing more to say.
    tell('code.removalFailed', { folder: 'C:\\data\\worktrees\\p1\\one' });
    await vi.waitFor(() => expect(called('code.removalFailures')).toHaveLength(2));
    expect(state.toasts).toHaveLength(1);
  });
});
