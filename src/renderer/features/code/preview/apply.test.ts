import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DockLayout } from '../../../../shared/dock';
import type { PreviewChange, PreviewState } from '../../../../shared/preview';
import { registerDockKind } from '../../dock/kinds';
import { getLayout, resetLayouts, setDockPersistence } from '../../dock/store';
import { activeThread } from '../workbench';
import { applyChange } from './show';
import { previewOf, resetPreviews } from './store';

/*
 * A change from the host, applied to a thread's panel: the preview takes one
 * page tab and keeps it, follows a new address, and leaves the panel alone when
 * the person closed it there.
 */

const stored: { state: PreviewState } = {
  state: { threadId: 't1', target: null, closed: false, turnId: null },
};
const settings = new Map<string, unknown>();

vi.mock('../../../lib/host', () => ({
  host: {
    call: async (method: string) => (method === 'preview.state' ? stored.state : undefined),
  },
}));
vi.mock('../../../lib/errors', () => ({ reportError: () => undefined }));
vi.mock('../../../lib/settings', () => ({
  getSetting: (key: string) => settings.get(key),
  setSetting: async (key: string, value: unknown) => {
    settings.set(key, value);
  },
}));

const Nothing = () => null;
let undo: (() => void)[] = [];

beforeEach(() => {
  resetLayouts();
  resetPreviews();
  settings.clear();
  settings.set('dock.autoPreview', true);
  settings.set('workspace.panelOpen', false);
  settings.set('workspace.section', 'code');
  stored.state = { threadId: 't1', target: null, closed: false, turnId: null };
  const layouts = new Map<string, DockLayout>();
  undo = [
    setDockPersistence({
      load: async (threadId) => layouts.get(threadId) ?? null,
      save: async (threadId, layout) => {
        layouts.set(threadId, layout);
      },
    }),
    registerDockKind(
      { id: 'files', title: () => 'Files', icon: 'folder-tree', order: 20 },
      { Component: Nothing },
      Nothing,
    ),
    registerDockKind(
      { id: 'browser', title: () => 'Browser', icon: 'globe', order: 40 },
      { Component: Nothing, multiple: true },
      Nothing,
    ),
  ];
  activeThread.set({ threadId: 't1', cwd: 'D:/site', projectId: null, repository: false });
});

afterEach(() => {
  for (const off of undo.reverse()) off();
  activeThread.set(null);
});

const change = (url: string, more: Partial<PreviewChange> = {}): PreviewChange => ({
  threadId: 't1',
  turnId: 'turn1',
  target: { kind: 'server', url, root: 'D:/site', refreshes: true },
  phase: 'end',
  reload: false,
  news: true,
  ...more,
});

const previewTabs = (): DockLayout['tabs'] =>
  getLayout('t1')?.tabs.filter((tab) => tab.state.preview === true) ?? [];

describe('applyChange', () => {
  it('opens the panel on one preview tab, and later turns use the same tab', async () => {
    await applyChange(change('http://localhost:5173/'));
    expect(settings.get('workspace.panelOpen')).toBe(true);
    expect(previewTabs()).toHaveLength(1);
    const first = previewTabs()[0];
    expect(getLayout('t1')?.activeId).toBe(first?.id);

    await applyChange(change('http://localhost:5174/', { turnId: 'turn2' }));
    expect(previewTabs()).toHaveLength(1);
    // Another port: the tab follows it.
    expect(previewTabs()[0]?.state.url).toBe('http://localhost:5174/');
    expect(previewOf('t1')?.turns).toEqual(['turn1', 'turn2']);
  });

  it('while the turn works, is there without coming to the front or opening the panel', async () => {
    await applyChange(change('http://localhost:5173/', { phase: 'progress' }));
    expect(previewTabs()).toHaveLength(1);
    expect(getLayout('t1')?.activeId).not.toBe(previewTabs()[0]?.id);
    expect(settings.get('workspace.panelOpen')).toBe(false);
  });

  it('closed by the person, it does not come back by itself', async () => {
    stored.state = { ...stored.state, closed: true };
    await applyChange(change('http://localhost:5173/'));
    expect(previewTabs()).toHaveLength(0);
    expect(settings.get('workspace.panelOpen')).toBe(false);
  });

  it('switched off, nothing opens by itself', async () => {
    settings.set('dock.autoPreview', false);
    await applyChange(change('http://localhost:5173/'));
    expect(previewTabs()).toHaveLength(0);
  });
});
