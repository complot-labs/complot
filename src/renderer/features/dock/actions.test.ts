import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DockLayout } from '../../../shared/dock';
import type { ThreadContext } from '../code/workbench';
import { answerRequest, canAnswer } from './actions';
import { registerDockKind } from './kinds';
import { getLayout, resetLayouts, setDockPersistence } from './store';

// The window's own plumbing does not exist in a test: storage is injected below.
vi.mock('../../lib/host', () => ({ host: {} }));
vi.mock('../../lib/errors', () => ({ reportError: () => undefined }));
vi.mock('../../lib/settings', () => {
  const values = new Map<string, unknown>([
    ['workspace.panelOpen', false],
    ['workspace.panelWidth', 0],
  ]);
  return {
    getSetting: (key: string) => values.get(key),
    setSetting: async (key: string, value: unknown) => {
      values.set(key, value);
    },
  };
});

const context: ThreadContext = {
  threadId: 'thread-1',
  cwd: 'C:/work/project',
  projectId: 'project-1',
  repository: true,
};
const Nothing = () => null;

let undo: (() => void)[] = [];

beforeEach(() => {
  resetLayouts();
  const stored = new Map<string, DockLayout>();
  undo = [
    setDockPersistence({
      load: async (threadId) => stored.get(threadId) ?? null,
      save: async (threadId, layout) => {
        stored.set(threadId, layout);
      },
    }),
    registerDockKind(
      { id: 'files', title: () => 'Files', icon: 'folder-tree', order: 20 },
      { Component: Nothing },
      Nothing,
    ),
    registerDockKind(
      { id: 'file', title: () => 'File', icon: 'file', order: 25 },
      {
        Component: Nothing,
        multiple: true,
        home: false,
        addable: false,
        route: (request) => ({ state: { path: request.path } }),
      },
      Nothing,
    ),
    registerDockKind(
      {
        id: 'review',
        title: () => 'Review',
        icon: 'file',
        order: 50,
        when: (thread) => !thread.repository,
      },
      { Component: Nothing },
      Nothing,
    ),
  ];
});

afterEach(() => {
  for (const off of undo.reverse()) off();
  resetLayouts();
});

describe('a request through the seam', () => {
  it('is declined when no kind here shows it, so the one who asked falls back', () => {
    expect(canAnswer({ kind: 'files' }, context)).toBe(true);
    expect(canAnswer({ kind: 'file', path: 'src/a.ts' }, context)).toBe(true);
    // A kind another lane brings, not registered here.
    expect(canAnswer({ kind: 'changes', scope: 'turn', turnId: 't1' }, context)).toBe(false);
    expect(canAnswer({ kind: 'pull-request', number: 4 }, context)).toBe(false);
    // A kind that does not apply to this thread does not exist for it.
    expect(canAnswer({ kind: 'review' }, context)).toBe(false);
    expect(canAnswer({ kind: 'review' }, { ...context, repository: false })).toBe(true);
  });

  it('shows the file a request names when its own kind is not here', async () => {
    const request = { kind: 'changes', scope: 'turn', turnId: 't1', path: 'src/a.ts' };
    expect(canAnswer(request, context)).toBe(true);
    await answerRequest(request, context);
    const layout = getLayout(context.threadId);
    const tab = layout?.tabs.find((item) => item.kind === 'file');
    expect(tab?.state).toEqual({ path: 'src/a.ts' });
    expect(layout?.activeId).toBe(tab?.id);
    // No tab of a kind nobody can draw was made.
    expect(layout?.tabs.some((item) => item.kind === 'changes')).toBe(false);
  });

  it('gives a home tab nobody opened yet what the request brings, before it is asked to start', async () => {
    const off = registerDockKind(
      { id: 'terminal', title: () => 'Terminal', icon: 'terminal', order: 30 },
      {
        Component: Nothing,
        multiple: true,
        route: (request, tabs) => ({
          tabId: tabs[0]?.id ?? '',
          remember: { sessions: [request.sessionId] },
        }),
      },
      Nothing,
    );
    await answerRequest({ kind: 'terminal', sessionId: 'install' }, context);
    const layout = getLayout(context.threadId);
    expect(layout?.activeId).toBe('terminal');
    expect(layout?.tabs.find((tab) => tab.id === 'terminal')?.state).toEqual({
      sessions: ['install'],
    });
    off();
  });

  it('does nothing for a request nobody here can show', async () => {
    await answerRequest({ kind: 'pull-request', number: 4 }, context);
    expect(getLayout(context.threadId)).toBeUndefined();
  });
});
