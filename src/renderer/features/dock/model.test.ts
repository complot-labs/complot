import { describe, expect, it } from 'vitest';
import type { DockLayout } from '../../../shared/dock';
import {
  activate,
  activeTab,
  addTab,
  closeTab,
  dropIndex,
  EMPTY_LAYOUT,
  type KindInfo,
  moveIn,
  moveOut,
  moveTab,
  nextId,
  reconcile,
  rememberInTab,
  step,
  visibleTabs,
} from './model';

const kind = (id: string, order: number, more: Partial<KindInfo> = {}): KindInfo => ({
  id,
  order,
  home: true,
  multiple: false,
  applies: true,
  ...more,
});

const changes = kind('changes', 10);
const files = kind('files', 20);
const file = kind('file', 25, { home: false, multiple: true });
const terminal = kind('terminal', 30, { multiple: true });
const browser = kind('browser', 40, { multiple: true });
const kinds = [changes, files, file, terminal, browser];
const ids = (layout: DockLayout): string[] => layout.tabs.map((tab) => tab.id);

describe('the tabs of a thread', () => {
  it('start as one home tab per kind, in order, with the first in front', () => {
    const layout = reconcile(EMPTY_LAYOUT, kinds);
    expect(ids(layout)).toEqual(['changes', 'files', 'terminal', 'browser']);
    expect(activeTab(layout, kinds)?.id).toBe('changes');
    // Nothing to add: the same object comes back, so nothing re-renders or saves.
    expect(reconcile(layout, kinds)).toBe(layout);
  });

  it('take in a kind registered later at its place, and leave a closed one closed', () => {
    const before = reconcile(EMPTY_LAYOUT, [files, file, browser]);
    const withFile = addTab(before, file, { path: 'a.ts' }).layout;
    expect(ids(withFile)).toEqual(['files', 'browser', 'file:1']);
    expect(ids(reconcile(withFile, kinds))).toEqual([
      'changes',
      'files',
      'terminal',
      'browser',
      'file:1',
    ]);
    const closed = closeTab(reconcile(withFile, kinds), 'terminal', kinds);
    expect(closed.closed).toEqual(['terminal']);
    expect(ids(reconcile(closed, kinds))).toEqual(['changes', 'files', 'browser', 'file:1']);
  });

  it('hide a tab whose kind does not apply to the thread, and keep it', () => {
    const noRepo = kinds.map((item) =>
      item.id === 'changes' ? { ...item, applies: false } : item,
    );
    const layout = { ...reconcile(EMPTY_LAYOUT, kinds), activeId: 'changes' };
    expect(visibleTabs(layout, noRepo).map((tab) => tab.id)).toEqual([
      'files',
      'terminal',
      'browser',
    ]);
    expect(activeTab(layout, noRepo)?.id).toBe('files');
    // Not a repository yet: no Changes tab is created for it either.
    expect(ids(reconcile(EMPTY_LAYOUT, noRepo))).toEqual(['files', 'terminal', 'browser']);
    expect(ids(layout)).toContain('changes');
  });

  it('open more of a kind that holds several, and reuse the one of a kind that holds one', () => {
    let layout = reconcile(EMPTY_LAYOUT, kinds);
    const second = addTab(layout, terminal, { sessions: [] });
    expect(second.tab.id).toBe('terminal:2');
    expect(second.layout.activeId).toBe('terminal:2');
    layout = addTab(second.layout, files).layout;
    expect(ids(layout).filter((id) => id.startsWith('files'))).toEqual(['files']);
    expect(layout.activeId).toBe('files');
    const opened = addTab(layout, file, { path: 'b.ts' }, 'files');
    expect(ids(opened.layout).slice(0, 3)).toEqual(['changes', 'files', 'file:1']);
    expect(nextId(opened.layout, file)).toBe('file:2');
  });

  it('bring a closed home kind back under its own id when the person adds it again', () => {
    let layout = closeTab(reconcile(EMPTY_LAYOUT, kinds), 'browser', kinds);
    expect(layout.closed).toEqual(['browser']);
    const added = addTab(layout, browser);
    layout = added.layout;
    expect(added.tab.id).toBe('browser');
    expect(layout.closed).toEqual([]);
  });

  it('put the neighbor in front when the tab in front closes', () => {
    let layout = activate(reconcile(EMPTY_LAYOUT, kinds), 'files');
    layout = closeTab(layout, 'files', kinds);
    expect(layout.activeId).toBe('terminal');
    layout = closeTab(activate(layout, 'browser'), 'browser', kinds);
    expect(layout.activeId).toBe('terminal');
    // Closing a tab behind the front one leaves the front alone.
    layout = closeTab(layout, 'changes', kinds);
    expect(layout.activeId).toBe('terminal');
    layout = closeTab(layout, 'terminal', kinds);
    expect(layout.activeId).toBeNull();
    expect(layout.tabs).toEqual([]);
    expect(closeTab(layout, 'missing', kinds)).toBe(layout);
  });

  it('reorder among the tabs that are shown', () => {
    const noRepo = kinds.map((item) =>
      item.id === 'changes' ? { ...item, applies: false } : item,
    );
    const layout = reconcile(EMPTY_LAYOUT, kinds);
    expect(ids(moveTab(layout, 'browser', 0, kinds))).toEqual([
      'browser',
      'changes',
      'files',
      'terminal',
    ]);
    // The hidden Changes tab keeps its slot.
    expect(ids(moveTab(layout, 'browser', 0, noRepo))).toEqual([
      'changes',
      'browser',
      'files',
      'terminal',
    ]);
    expect(moveTab(layout, 'files', 1, kinds)).toBe(layout);
    expect(ids(moveTab(layout, 'files', 99, kinds)).at(-1)).toBe('files');
  });

  it('step to the next and the previous tab around the ends', () => {
    let layout = reconcile(EMPTY_LAYOUT, kinds);
    layout = step(layout, kinds, -1);
    expect(layout.activeId).toBe('browser');
    layout = step(layout, kinds, 1);
    expect(layout.activeId).toBe('changes');
  });

  it('remember what a tab holds, and say nothing when it did not change', () => {
    const layout = addTab(reconcile(EMPTY_LAYOUT, kinds), file, { path: 'a.ts' }).layout;
    const next = rememberInTab(layout, 'file:1', { line: 40 });
    expect(next.tabs.at(-1)?.state).toEqual({ path: 'a.ts', line: 40 });
    expect(rememberInTab(next, 'file:1', { line: 40 })).toBe(next);
    expect(rememberInTab(next, 'file:1', { line: undefined }).tabs.at(-1)?.state).toEqual({
      path: 'a.ts',
    });
  });

  it('drop a dragged tab where the pointer passed the others, without flicker', () => {
    // A wide tab and a narrow one.
    const boxes = [
      { left: 0, width: 100 },
      { left: 100, width: 40 },
    ];
    expect(dropIndex(boxes, 0, 119)).toBe(0);
    expect(dropIndex(boxes, 0, 121)).toBe(1);
    // After the swap the same pointer still says the same place.
    const swapped = [
      { left: 0, width: 40 },
      { left: 40, width: 100 },
    ];
    expect(dropIndex(swapped, 1, 121)).toBe(1);
  });
});

describe('a tab among the terminals', () => {
  const start = () => activate(reconcile(EMPTY_LAYOUT, kinds), 'terminal');

  it('leaves the strip with all it holds, and its neighbour comes to the front', () => {
    const before = rememberInTab(start(), 'terminal', { page: 'p1' });
    const away = moveOut(before, 'terminal', kinds);
    expect(visibleTabs(away, kinds).map((tab) => tab.id)).not.toContain('terminal');
    expect(away.tabs.find((tab) => tab.id === 'terminal')?.state).toEqual({ page: 'p1' });
    expect(activeTab(away, kinds)?.id).toBe(away.activeId);
    expect(away.activeId).not.toBe('terminal');
    // Its home is not made again, another cannot come to the front in its place, and it stays away.
    expect(reconcile(away, kinds)).toBe(away);
    expect(activate(away, 'terminal')).toBe(away);
    expect(moveOut(away, 'terminal', kinds)).toBe(away);
  });

  it('comes back last of the strip and in front, as it was', () => {
    const away = moveOut(rememberInTab(start(), 'files', { a: 1 }), 'files', kinds);
    const back = moveIn(away, 'files');
    expect(back.tabs.at(-1)).toEqual({ id: 'files', kind: 'files', state: { a: 1 } });
    expect(back.activeId).toBe('files');
    expect(moveIn(back, 'files')).toBe(back);
  });

  it('leaves an empty panel when it was the only one, and closes from where it stands', () => {
    const files = kinds.filter((kind) => kind.id === 'files');
    const away = moveOut(reconcile(EMPTY_LAYOUT, files), 'files', files);
    expect(away.activeId).toBeNull();
    expect(activeTab(away, files)).toBeNull();
    const closed = closeTab(away, 'files', files);
    expect(closed.tabs).toEqual([]);
    expect(closed.closed).toEqual(['files']);
  });
});
