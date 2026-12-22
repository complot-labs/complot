import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type DockLayout, parseLayout } from '../../../shared/dock';
import { applyChange, revealPreview } from '../code/preview/show';
import { resetPreviews } from '../code/preview/store';
import { activeThread } from '../code/workbench';
import { followThreads, openedByItself, openPanel } from './actions';
import { changeLayout, getLayout, resetLayouts, setDockPersistence } from './store';

/*
 * The side panel is one setting that each thread sees as its own. What a new thread starts with
 * is what the person left, never what opened by itself in the thread before it.
 */

const settings = new Map<string, unknown>();
const listeners = new Set<(change: { key: string; value: unknown }) => void>();
const set = (key: string, value: unknown): void => {
  settings.set(key, value);
  for (const listener of listeners) listener({ key, value });
};

vi.mock('../../lib/host', () => ({
  host: {
    on: (_: string, listener: (change: { key: string; value: unknown }) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    call: async (_: string, params: { threadId: string }) => ({
      threadId: params.threadId,
      target: null,
      closed: false,
      turnId: null,
    }),
  },
}));
vi.mock('../../lib/errors', () => ({ reportError: () => undefined }));
vi.mock('../../lib/settings', () => ({
  getSetting: (key: string) => settings.get(key),
  setSetting: async (key: string, value: unknown) => set(key, value),
}));

let undo: (() => void)[] = [];
const go = async (threadId: string | null): Promise<void> => {
  activeThread.set(
    threadId === null ? null : { threadId, cwd: 'C:/work', projectId: null, repository: false },
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
};
const open = (): unknown => settings.get('workspace.panelOpen');

beforeEach(() => {
  resetLayouts();
  resetPreviews();
  settings.clear();
  settings.set('dock.autoPreview', true);
  settings.set('workspace.section', 'code');
  settings.set('workspace.panelOpen', false);
  settings.set('workspace.panelWidth', 0);
  const stored = new Map<string, DockLayout>();
  undo = [
    setDockPersistence({
      load: async (threadId) => stored.get(threadId) ?? null,
      save: async (threadId, layout) => {
        stored.set(threadId, layout);
      },
    }),
    followThreads(),
  ];
});
afterEach(() => {
  for (const off of undo.reverse()) off();
  activeThread.set(null);
  resetLayouts();
});

describe('the panel of a thread seen for the first time', () => {
  it('is as the person left it in the one before', async () => {
    await go('a');
    openPanel();
    await go(null);
    await go('b');
    expect(open()).toBe(true);
    expect(getLayout('b')?.open).toBe(true);
  });

  it('is closed when the one before had opened by itself, which stays open there', async () => {
    await go('a');
    changeLayout('a', openedByItself);
    openPanel();
    expect(open()).toBe(true);
    await go(null);
    await go('b');
    expect(open()).toBe(false);
    expect(getLayout('b')?.open).toBe(false);
    await go('a');
    expect(open()).toBe(true);
    expect(getLayout('a')?.byItself).toBe(true);
  });

  it('is closed after a turn whose preview opened by itself, open after one the person asked for', async () => {
    const page = (threadId: string) =>
      applyChange({
        threadId,
        turnId: 'turn',
        target: { kind: 'server', url: 'http://localhost:5173/' },
        phase: 'end',
        reload: false,
        news: true,
      } as Parameters<typeof applyChange>[0]);
    await go('a');
    await page('a');
    expect(open()).toBe(true);
    expect(getLayout('a')).toMatchObject({ open: true, byItself: true });
    await go('b');
    expect(open()).toBe(false);

    // The footer's "Preview" is a press: the panel is the person's.
    settings.set('dock.autoPreview', false);
    await page('b');
    expect(open()).toBe(false);
    await revealPreview('b');
    expect(open()).toBe(true);
    expect(getLayout('b')?.byItself).toBeUndefined();
    await go('c');
    expect(open()).toBe(true);
  });

  it('is the person’s own again once they close or open it there', async () => {
    await go('a');
    changeLayout('a', openedByItself);
    openPanel();
    set('workspace.panelOpen', false);
    expect(getLayout('a')).toMatchObject({ open: false });
    expect(getLayout('a')?.byItself).toBeUndefined();
    set('workspace.panelOpen', true);
    await go('b');
    expect(open()).toBe(true);
    // Open already, by the person: a preview that arrives does not make it its own.
    const mine = getLayout('b') as DockLayout;
    expect(openedByItself(mine)).toBe(mine);
  });

  it('is told apart after a restart too', () => {
    const layout = { tabs: [], activeId: null, closed: [], width: null, open: true };
    expect(parseLayout({ ...layout, byItself: true })).toEqual({ ...layout, byItself: true });
    expect(parseLayout(layout)).toEqual(layout);
  });
});
