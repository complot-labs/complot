import { describe, expect, it } from 'vitest';
import type { ThreadWorkspace } from '../../../shared/code';
import type { Thread } from '../../../shared/sessions';
import { nextSteps } from './next-steps';
import type { CodeData } from './state';

const thread = (id: string, change: Partial<Thread> = {}): Thread =>
  ({
    id,
    scope: { kind: 'project', projectId: 'web' },
    title: id,
    state: 'idle',
    archivedAt: null,
    updatedAt: 0,
    ...change,
  }) as Thread;

const workspace = (threadId: string, activeAt: number, files = 0): ThreadWorkspace =>
  ({
    threadId,
    projectId: 'web',
    state: 'ready',
    activeAt,
    changes: files === 0 ? null : { files, added: files, removed: 0 },
  }) as ThreadWorkspace;

const data = (
  threads: readonly Thread[],
  workspaces: readonly ThreadWorkspace[],
  pullRequests: CodeData['pullRequests'] = new Map(),
): CodeData => ({
  ready: true,
  projects: [],
  threads: new Map(threads.map((entry) => [entry.id, entry])),
  workspaces: new Map(workspaces.map((entry) => [entry.threadId, entry])),
  providers: [],
  pullRequests,
});

describe('the next steps of the new-thread screen', () => {
  it('offers one of each kind, what waits for the person first', () => {
    const steps = nextSteps(
      data(
        [
          thread('last'),
          thread('changed'),
          thread('older-change'),
          thread('broken', { state: 'failed' }),
        ],
        [
          workspace('last', 9),
          workspace('changed', 7, 3),
          workspace('older-change', 5, 1),
          workspace('broken', 1),
        ],
      ),
      'web',
      [{ kind: 'review', files: 2 }],
    );
    expect(steps).toEqual([
      { kind: 'failed', threadId: 'broken' },
      { kind: 'changed', threadId: 'changed' },
      { kind: 'last', threadId: 'last' },
    ]);
  });

  it('never offers a thread twice', () => {
    const steps = nextSteps(data([thread('only')], [workspace('only', 3, 2)]), 'web', []);
    expect(steps).toEqual([{ kind: 'changed', threadId: 'only' }]);
    const failing = nextSteps(
      data([thread('only')], [workspace('only', 3, 2)], new Map([['only', 'failed']])),
      'web',
      [{ kind: 'checks', threadId: 'only', number: 12, title: 'Only' }],
    );
    expect(failing).toEqual([{ kind: 'checks', threadId: 'only', number: 12 }]);
  });

  it('leaves out archived threads, other projects and changes already in a pull request', () => {
    const steps = nextSteps(
      data(
        [thread('gone', { archivedAt: 1, state: 'failed' }), thread('elsewhere'), thread('sent')],
        [
          workspace('gone', 9),
          { ...workspace('elsewhere', 8, 4), projectId: 'api' },
          workspace('sent', 2, 5),
        ],
        new Map([['sent', 'open']]),
      ),
      'web',
      [{ kind: 'review', files: 1 }],
    );
    expect(steps).toEqual([{ kind: 'last', threadId: 'sent' }, { kind: 'review' }]);
  });

  it('is empty where there is nothing real to offer', () => {
    expect(nextSteps(data([], []), 'web', [])).toEqual([]);
  });
});
