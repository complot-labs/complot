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
  it('offers what was asked when the app closed as what waits, never as changes to look at', () => {
    const lapsed = { requestId: 'r', itemId: 'i', turnId: 't', title: 'Run it?', at: 1 };
    const asked = thread('asked', { lapsed: { ...lapsed, type: 'approval' } });
    const steps = nextSteps(data([asked], [workspace('asked', 5, 2)]), 'web', []);
    expect(steps[0]).toEqual({ kind: 'asks', threadId: 'asked' });
    expect(steps.filter((step) => step.kind === 'changed')).toEqual([]);
  });

  it('puts what waits for the person first, then what can be moved on', () => {
    const steps = nextSteps(
      data(
        [thread('sent'), thread('changed'), thread('broken', { state: 'failed' }), thread('last')],
        [
          workspace('last', 9),
          workspace('changed', 7, 3),
          workspace('sent', 5, 1),
          workspace('broken', 1),
        ],
        new Map([['sent', 'failed']]),
      ),
      'web',
      [],
    );
    expect(steps).toEqual([
      { kind: 'failed', threadId: 'broken' },
      { kind: 'pull', threadId: 'sent', pull: 'failed' },
      { kind: 'changed', threadId: 'changed' },
    ]);
  });

  it('never calls a pull request ready while its thread holds changes it lacks', () => {
    const steps = nextSteps(
      data(
        [thread('newest'), thread('whole'), thread('holds')],
        [workspace('newest', 9), workspace('whole', 5), workspace('holds', 6, 2)],
        new Map([
          ['whole', 'ready'],
          ['holds', 'ready'],
        ]),
      ),
      'web',
      [],
    );
    expect(steps.filter((step) => step.kind === 'pull')).toEqual([
      { kind: 'pull', threadId: 'whole', pull: 'ready' },
    ]);
  });

  it('names all who wait and all that is broken before anything that is only newer', () => {
    const all = data(
      [
        thread('newest'),
        thread('green'),
        thread('red'),
        thread('fell', { state: 'failed' }),
        thread('asks', { state: 'waiting' }),
        thread('asks too', { state: 'waiting' }),
      ],
      [
        workspace('newest', 9, 4),
        workspace('green', 8),
        workspace('red', 7),
        workspace('fell', 6),
        workspace('asks', 5),
        workspace('asks too', 4),
      ],
      new Map([
        ['green', 'ready'],
        ['red', 'failed'],
      ]),
    );
    expect(nextSteps(all, 'web', [{ kind: 'review', files: 1 }])).toEqual([
      { kind: 'asks', threadId: 'asks' },
      { kind: 'asks', threadId: 'asks too' },
      { kind: 'failed', threadId: 'fell' },
    ]);
    // Answered: what is broken takes the places, then what is ready; the newest still waits.
    const answered = new Map(all.threads);
    answered.set('asks', thread('asks', { state: 'running' }));
    answered.set('asks too', thread('asks too', { state: 'running' }));
    expect(nextSteps({ ...all, threads: answered }, 'web', [])).toEqual([
      { kind: 'failed', threadId: 'fell' },
      { kind: 'pull', threadId: 'red', pull: 'failed' },
      { kind: 'pull', threadId: 'green', pull: 'ready' },
    ]);
  });

  it('calls a thread the last one only when it is', () => {
    const steps = nextSteps(
      data(
        [thread('newest'), thread('second'), thread('third')],
        [workspace('newest', 9, 2), workspace('second', 7), workspace('third', 5, 1)],
      ),
      'web',
      [],
    );
    expect(steps).toEqual([
      { kind: 'changed', threadId: 'newest' },
      { kind: 'changed', threadId: 'third' },
    ]);
    const plain = nextSteps(data([thread('only')], [workspace('only', 3)]), 'web', []);
    expect(plain).toEqual([{ kind: 'last', threadId: 'only' }]);
  });

  it('gives what the host reads the last place, so nothing moves when it arrives', () => {
    const all = data([thread('only')], [workspace('only', 3, 2)]);
    const before = nextSteps(all, 'web', []);
    const after = nextSteps(all, 'web', [{ kind: 'review', files: 2 }]);
    expect(after.slice(0, before.length)).toEqual(before);
    expect(after.at(-1)).toEqual({ kind: 'review' });
  });

  it('leaves out archived threads, other projects, threads at work and work already sent', () => {
    const steps = nextSteps(
      data(
        [
          thread('gone', { archivedAt: 1, state: 'failed' }),
          thread('elsewhere'),
          thread('busy', { state: 'running' }),
          thread('sent'),
        ],
        [
          workspace('gone', 9),
          { ...workspace('elsewhere', 8, 4), projectId: 'api' },
          workspace('busy', 7, 4),
          workspace('sent', 2, 5),
        ],
        new Map([['sent', 'open']]),
      ),
      'web',
      [{ kind: 'review', files: 1 }],
    );
    expect(steps).toEqual([{ kind: 'review' }]);
  });

  it('is empty where there is nothing real to offer', () => {
    expect(nextSteps(data([], []), 'web', [])).toEqual([]);
  });
});
