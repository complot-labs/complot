import { describe, expect, it } from 'vitest';
import type { ThreadWorkspace } from '../../../shared/code';
import type { Project } from '../../../shared/projects';
import type { Thread } from '../../../shared/sessions';
import {
  attentionOf,
  groupThreads,
  listedThreads,
  neighbor,
  orderedProjects,
  rangeBetween,
  search,
  titleOf,
  toolOnScreen,
} from './derive';
import type { CodeData } from './state';

const project = (id: string, change: Partial<Project> = {}): Project =>
  ({
    id,
    name: id,
    path: `C:/work/${id}`,
    pinned: false,
    order: 0,
    createdAt: 0,
    lastOpenedAt: null,
    exists: true,
    detectedScripts: [],
    ...change,
  }) as Project;

const thread = (id: string, change: Partial<Thread> = {}): Thread => ({
  id,
  scope: { kind: 'project', projectId: 'web' },
  title: id,
  titleSource: 'person',
  providerId: 'demo',
  controls: {},
  cwd: 'C:/work/web',
  state: 'idle',
  pendingRequestId: null,
  unread: false,
  preview: null,
  queued: [],
  context: null,
  createdAt: 0,
  updatedAt: 0,
  archivedAt: null,
  ...change,
});

const workspace = (threadId: string, change: Partial<ThreadWorkspace> = {}): ThreadWorkspace => ({
  threadId,
  projectId: 'web',
  kind: 'root',
  folder: 'C:/work/web',
  repository: true,
  branch: null,
  baseRef: null,
  state: 'ready',
  step: null,
  failure: null,
  pending: null,
  pinned: false,
  changes: null,
  activeAt: 0,
  ...change,
});

function data(
  projects: readonly Project[],
  threads: readonly Thread[],
  workspaces: readonly ThreadWorkspace[] = [],
): CodeData {
  return {
    ready: true,
    projects,
    threads: new Map(threads.map((entry) => [entry.id, entry])),
    workspaces: new Map(workspaces.map((entry) => [entry.threadId, entry])),
    providers: [],
    pullRequests: new Map(),
  };
}

describe('what the sidebar reads out of the data', () => {
  it('puts pinned projects first, then the order the person gave them', () => {
    const order = orderedProjects([
      project('c', { order: 2 }),
      project('a', { order: 1 }),
      project('p', { order: 5, pinned: true }),
    ]).map((entry) => entry.id);
    expect(order).toEqual(['p', 'a', 'c']);
  });

  it('says who needs the person and who is working', () => {
    expect(attentionOf(thread('a', { state: 'waiting' }), undefined)).toBe('needs');
    expect(attentionOf(thread('a', { state: 'failed' }), undefined)).toBe('needs');
    expect(attentionOf(thread('a'), workspace('a', { state: 'failed' }))).toBe('needs');
    expect(attentionOf(thread('a', { state: 'running' }), undefined)).toBe('working');
    const making = { state: 'preparing', folder: null, step: 'worktree' } as const;
    expect(attentionOf(thread('a'), workspace('a', making))).toBe('working');
    // Its tool has the message, git is still at its branch: a turn that ended reads as ended.
    expect(attentionOf(thread('a'), workspace('a', { state: 'preparing' }))).toBeNull();
    expect(attentionOf(thread('a'), workspace('a'))).toBeNull();
    // An archived thread asks for nothing.
    expect(attentionOf(thread('a', { state: 'waiting', archivedAt: 1 }), undefined)).toBeNull();
  });

  it('titles a thread that has no title yet with the message that waits', () => {
    const pending = { text: '\n  Fix the login page\nand more', attachments: [] };
    expect(titleOf(thread('a', { title: '' }), workspace('a', { pending }), 'New thread')).toBe(
      'Fix the login page',
    );
    // Pictures alone: the thread is not called after a file.
    const pictures = {
      text: 'shot-1170x2532.png',
      attachments: [
        { kind: 'image' as const, path: 'C:/shot-1170x2532.png', name: 'shot-1170x2532.png' },
      ],
    };
    expect(
      titleOf(thread('a', { title: '' }), workspace('a', { pending: pictures }), 'New thread'),
    ).toBe('New thread');
    expect(titleOf(thread('a', { title: '' }), undefined, 'New thread')).toBe('New thread');
    expect(titleOf(thread('a', { title: ' Named ' }), undefined, 'New thread')).toBe('Named');
  });

  it('lists threads under their project by when they were last worked in, not by when they changed', () => {
    const grouped = groupThreads(
      data(
        [project('web'), project('api', { order: 1 })],
        [
          // Renamed a moment ago: `updatedAt` moved, the work did not.
          thread('old', { updatedAt: 900 }),
          thread('new', { updatedAt: 100 }),
          thread('pinned'),
          thread('archived', { archivedAt: 5 }),
          thread('other', { scope: { kind: 'project', projectId: 'api' } }),
          thread('loose', { scope: { kind: 'scratch' } }),
          thread('orphan', { scope: { kind: 'project', projectId: 'gone' } }),
        ],
        [
          workspace('old', { activeAt: 10 }),
          workspace('new', { activeAt: 20 }),
          workspace('pinned', { activeAt: 1, pinned: true }),
          workspace('archived', { activeAt: 99 }),
          workspace('other', { projectId: 'api' }),
          workspace('loose', { projectId: null }),
        ],
      ),
      false,
    );
    expect(grouped.groups.map((group) => group.project.id)).toEqual(['web', 'api']);
    expect(grouped.groups[0]?.threads.map((entry) => entry.id)).toEqual(['pinned', 'new', 'old']);
    expect(grouped.groups[1]?.threads.map((entry) => entry.id)).toEqual(['other']);
    // No project, or a project that is gone.
    expect(grouped.loose.map((entry) => entry.id).sort()).toEqual(['loose', 'orphan']);
    expect(listedThreads(grouped, ['api'])).toEqual(['pinned', 'new', 'old', 'loose', 'orphan']);
  });

  it('shows archived threads only behind the filter, after the rest', () => {
    const all = data(
      [project('web')],
      [thread('live'), thread('archived', { archivedAt: 5 })],
      [workspace('live', { activeAt: 1 }), workspace('archived', { activeAt: 9 })],
    );
    expect(groupThreads(all, false).groups[0]?.threads.map((entry) => entry.id)).toEqual(['live']);
    expect(groupThreads(all, true).groups[0]?.threads.map((entry) => entry.id)).toEqual([
      'live',
      'archived',
    ]);
    // What the list leaves out is counted, so an empty project is not called new.
    expect(groupThreads(all, false).groups[0]?.hidden).toBe(1);
    expect(groupThreads(all, true).groups[0]?.hidden).toBe(0);
  });

  it('collects the threads that need the person and the ones working, newest first', () => {
    const grouped = groupThreads(
      data(
        [project('web')],
        [
          thread('asks', { state: 'waiting' }),
          thread('failed', { state: 'failed' }),
          thread('runs', { state: 'running' }),
          thread('rests'),
        ],
        [
          workspace('asks', { activeAt: 1 }),
          workspace('failed', { activeAt: 2 }),
          workspace('runs', { activeAt: 3 }),
          workspace('rests', { activeAt: 4 }),
        ],
      ),
      false,
    );
    expect(grouped.needs.map((entry) => entry.id)).toEqual(['failed', 'asks']);
    expect(grouped.working.map((entry) => entry.id)).toEqual(['runs']);
  });

  it('keeps every row where it was when a turn ends elsewhere', () => {
    const threads = [thread('first'), thread('second')];
    const spaces = [workspace('first', { activeAt: 10 }), workspace('second', { activeAt: 99 })];
    const order = (all: CodeData): string[] =>
      (groupThreads(all, false).groups[0]?.threads ?? []).map((entry) => entry.id);
    // By when they were last worked in, the second one, whose turn just ended, would jump up.
    expect(order(data([project('web')], threads, spaces))).toEqual(['second', 'first']);
    const places = new Map([
      ['first', 10],
      ['second', 5],
    ]);
    expect(order({ ...data([project('web')], threads, spaces), places })).toEqual([
      'first',
      'second',
    ]);
  });

  it('walks the list in both directions and wraps around', () => {
    const ids = ['a', 'b', 'c'];
    expect(neighbor(ids, 'a', 1)).toBe('b');
    expect(neighbor(ids, 'c', 1)).toBe('a');
    expect(neighbor(ids, 'a', -1)).toBe('c');
    // Nothing open yet: the first going down, the last going up.
    expect(neighbor(ids, null, 1)).toBe('a');
    expect(neighbor(ids, null, -1)).toBe('c');
    expect(neighbor([], 'a', 1)).toBeNull();
  });

  it('picks every row between two rows, whichever comes first', () => {
    const ids = ['a', 'b', 'c', 'd'];
    expect(rangeBetween(ids, 'b', 'd')).toEqual(['b', 'c', 'd']);
    expect(rangeBetween(ids, 'd', 'b')).toEqual(['b', 'c', 'd']);
    expect(rangeBetween(ids, 'gone', 'c')).toEqual(['c']);
  });

  it('finds projects by name and threads by title, what they said, branch and project', () => {
    const all = data(
      [project('web', { name: 'Storefront' }), project('api', { name: 'Billing' })],
      [
        thread('t1', { title: 'Fix the login page' }),
        thread('t2', { title: 'Tidy up', preview: 'The login form now validates' }),
        thread('t3', { title: 'Retry policy', scope: { kind: 'project', projectId: 'api' } }),
        thread('t4', { title: 'Login, long ago', archivedAt: 3 }),
      ],
      [
        workspace('t1', { activeAt: 1 }),
        workspace('t2', { activeAt: 5 }),
        workspace('t3', { projectId: 'api', branch: 'retry-with-backoff' }),
        workspace('t4', { activeAt: 9 }),
      ],
    );
    const ids = (query: string): string[] =>
      search(all, query, 'New thread').map((hit) =>
        hit.kind === 'project' ? `project:${hit.project.id}` : hit.thread.id,
      );
    // A match in the title comes before a match in what was said; archived threads come last.
    expect(ids('login')).toEqual(['t1', 't2', 't4']);
    expect(ids('backoff')).toEqual(['t3']);
    expect(ids('billing')).toEqual(['project:api', 't3']);
    // Every word has to be there.
    expect(ids('login validates')).toEqual(['t2']);
    expect(ids('login nothing')).toEqual([]);
    expect(ids('   ')).toEqual([]);
  });
});

describe('the tool of what the section shows', () => {
  const shown = data([project('web')], [thread('t1', { providerId: 'codex' })]);

  it('is the tool of the open thread, whatever is chosen for a new one', () => {
    expect(toolOnScreen(shown, { kind: 'thread', threadId: 't1' }, 'claude')).toBe('codex');
  });

  it('is the tool chosen in the composer of a thread not yet started', () => {
    expect(toolOnScreen(shown, { kind: 'new' }, 'claude')).toBe('claude');
    expect(toolOnScreen(shown, { kind: 'new' }, null)).toBeNull();
  });

  it('falls back to that choice while a thread it names is not known yet', () => {
    expect(toolOnScreen(shown, { kind: 'thread', threadId: 'gone' }, 'claude')).toBe('claude');
  });
});
