import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DockLayout } from '../../../shared/dock';
import { parseLayout } from '../../../shared/dock';
import { addTab, closeTab, EMPTY_LAYOUT, type KindInfo, moveTab, reconcile } from './model';
import {
  changeLayout,
  type DockPersistence,
  flushLayouts,
  getLayout,
  giveIntent,
  loadLayout,
  resetLayouts,
  setDockPersistence,
  takeIntent,
} from './store';

// The window's own plumbing does not exist in a test: storage is injected below.
vi.mock('../../lib/host', () => ({ host: {} }));
vi.mock('../../lib/errors', () => ({ reportError: () => undefined }));

const kinds: readonly KindInfo[] = [
  { id: 'files', order: 20, home: true, multiple: false, applies: true },
  { id: 'file', order: 25, home: false, multiple: true, applies: true },
  { id: 'terminal', order: 30, home: true, multiple: true, applies: true },
  { id: 'browser', order: 40, home: true, multiple: true, applies: true },
];
const kind = (id: string): KindInfo => kinds.find((item) => item.id === id) as KindInfo;

/** What the host keeps, as it keeps it: text that goes through the same parser. */
function memory() {
  const stored = new Map<string, string>();
  const saves: string[] = [];
  const persistence: DockPersistence = {
    load: async (threadId) => {
      const text = stored.get(threadId);
      return text === undefined ? null : parseLayout(JSON.parse(text));
    },
    save: async (threadId, layout) => {
      saves.push(threadId);
      stored.set(threadId, JSON.stringify(layout));
    },
  };
  return { stored, saves, persistence };
}

describe('tab state persistence', () => {
  let undo: () => void = () => undefined;
  let disk: ReturnType<typeof memory>;

  beforeEach(() => {
    resetLayouts();
    disk = memory();
    undo = setDockPersistence(disk.persistence, 0);
  });
  afterEach(() => undo());

  /** What the person does in one sitting: open a file, a second terminal, reorder, close the browser. */
  function sitting(layout: DockLayout): DockLayout {
    let next = reconcile(layout, kinds);
    next = addTab(next, kind('file'), { path: 'C:/repo/src/app.ts', line: 12 }, 'files').layout;
    next = addTab(next, kind('terminal'), { sessions: ['s2'] }).layout;
    next = moveTab(next, 'terminal:2', 0, kinds);
    next = closeTab(next, 'browser', kinds);
    return { ...next, width: 520, open: true };
  }

  it('brings a thread back as it was left: tabs, order, the one in front, width and open', async () => {
    expect(await loadLayout('t1')).toEqual(EMPTY_LAYOUT);
    changeLayout('t1', sitting);
    const left = getLayout('t1') as DockLayout;
    expect(left.tabs.map((tab) => tab.id)).toEqual(['terminal:2', 'files', 'file:1', 'terminal']);
    expect(left.activeId).toBe('terminal:2');
    expect(left.closed).toEqual(['browser']);
    await flushLayouts();

    // A new window: nothing in memory, everything from storage.
    resetLayouts();
    expect(getLayout('t1')).toBeUndefined();
    const back = await loadLayout('t1');
    expect(back).toEqual(left);
    expect(back.tabs[2]?.state).toEqual({ path: 'C:/repo/src/app.ts', line: 12 });
    // The browser the person closed does not come back by itself.
    expect(reconcile(back, kinds).tabs.some((tab) => tab.kind === 'browser')).toBe(false);
  });

  it('keeps each thread apart', async () => {
    await loadLayout('t1');
    await loadLayout('t2');
    changeLayout('t1', sitting);
    changeLayout('t2', (layout) => ({ ...reconcile(layout, kinds), activeId: 'browser' }));
    await flushLayouts();
    resetLayouts();
    expect((await loadLayout('t1')).activeId).toBe('terminal:2');
    const second = await loadLayout('t2');
    expect(second.activeId).toBe('browser');
    expect(second.tabs.map((tab) => tab.id)).toEqual(['files', 'terminal', 'browser']);
    expect(await loadLayout('never')).toEqual(EMPTY_LAYOUT);
  });

  it('saves once for a burst of changes, and nothing when nothing changed', async () => {
    undo();
    undo = setDockPersistence(disk.persistence, 10_000);
    await loadLayout('t1');
    changeLayout('t1', (layout) => reconcile(layout, kinds));
    changeLayout('t1', (layout) => ({ ...layout, activeId: 'terminal' }));
    changeLayout('t1', (layout) => ({ ...layout, activeId: 'browser' }));
    changeLayout('t1', (layout) => layout);
    expect(disk.saves).toEqual([]);
    await flushLayouts();
    expect(disk.saves).toEqual(['t1']);
    await flushLayouts();
    expect(disk.saves).toEqual(['t1']);
    expect(JSON.parse(disk.stored.get('t1') as string).activeId).toBe('browser');
  });

  it('applies a change made before the layout arrived on top of what was stored', async () => {
    disk.stored.set('t1', JSON.stringify(sitting(EMPTY_LAYOUT)));
    // Not loaded yet: the change waits for the stored layout instead of replacing it.
    changeLayout('t1', (layout) => ({ ...layout, activeId: 'files' }));
    const loaded = await loadLayout('t1');
    await flushLayouts();
    expect(loaded.tabs).toHaveLength(4);
    expect(getLayout('t1')?.activeId).toBe('files');
  });

  it('survives a storage that fails: the panel works from memory', async () => {
    undo();
    undo = setDockPersistence(
      {
        load: () => Promise.reject(new Error('no host')),
        save: () => Promise.reject(new Error('no host')),
      },
      0,
    );
    expect(await loadLayout('t1')).toEqual(EMPTY_LAYOUT);
    changeLayout('t1', sitting);
    await flushLayouts();
    expect(getLayout('t1')?.tabs).toHaveLength(4);
  });

  it('hands an intent to a tab once', () => {
    expect(takeIntent('t1', 'terminal')).toBeNull();
    giveIntent('t1', 'terminal', 'ask');
    expect(takeIntent('t1', 'terminal:2')).toBeNull();
    expect(takeIntent('t1', 'terminal')).toBe('ask');
    expect(takeIntent('t1', 'terminal')).toBeNull();
    giveIntent('t1', 'terminal', 'focus');
    expect(takeIntent('t1', 'terminal')).toBe('focus');
  });
});
