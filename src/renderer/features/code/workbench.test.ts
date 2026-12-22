import { describe, expect, it, vi } from 'vitest';
import {
  activeThread,
  getPanelHost,
  isDesk,
  listHeaderItems,
  listPanelTabs,
  type MessageTarget,
  messageTarget,
  panel,
  registerHeaderItem,
  registerMessageTarget,
  registerPanelHost,
  registerPanelTab,
  registerTurnSnapshots,
  type ThreadContext,
  turnSnapshots,
} from './workbench';

const context: ThreadContext = {
  threadId: 't1',
  cwd: 'C:/repo',
  projectId: 'p1',
  repository: true,
};
const target = (): MessageTarget => ({
  add: vi.fn(),
  insertText: vi.fn(),
  send: vi.fn(),
  focus: vi.fn(),
});

function Component(): null {
  return null;
}

function OtherComponent(): null {
  return null;
}

describe('workbench seam', () => {
  it('hands the composer of a thread to whoever adds to its message, until it leaves', () => {
    const first = target();
    const undo = registerMessageTarget('t1', first);
    expect(messageTarget('t1')).toBe(first);
    const second = target();
    const undoSecond = registerMessageTarget('t1', second);
    undo();
    // The older registration leaving does not remove the newer one.
    expect(messageTarget('t1')).toBe(second);
    undoSecond();
    expect(messageTarget('t1')).toBeNull();
  });

  it('delivers a panel request only when a thread is on screen and a panel listens', () => {
    activeThread.set(null);
    const heard = vi.fn();
    expect(panel.open({ kind: 'changes' })).toBe(false);
    const off = panel.onOpen(heard);
    expect(panel.open({ kind: 'changes' })).toBe(false);
    activeThread.set(context);
    expect(panel.open({ kind: 'file', path: 'src/a.ts', line: 3 })).toBe(true);
    expect(heard).toHaveBeenCalledWith({ kind: 'file', path: 'src/a.ts', line: 3 }, context);
    off();
    expect(panel.open({ kind: 'changes' })).toBe(false);
    // A panel that has nothing for the request says so, and the one who asked falls back.
    const offDeclining = panel.onOpen((request) => request.kind !== 'changes');
    expect(panel.open({ kind: 'changes' })).toBe(false);
    expect(panel.open({ kind: 'file', path: 'src/a.ts' })).toBe(true);
    offDeclining();
    expect(panel.open({ kind: 'changes' })).toBe(false);
    activeThread.set(null);
  });

  it('keeps header items and tab kinds in order, one per id', () => {
    const offB = registerHeaderItem({ id: 'b', order: 20, Component });
    const offA = registerHeaderItem({ id: 'a', order: 10, Component });
    expect(listHeaderItems().map((item) => item.id)).toEqual(['a', 'b']);
    offA();
    offB();
    expect(listHeaderItems()).toEqual([]);

    const tab = { id: 'changes', title: () => 'Changes', icon: 'folder' as const, Component };
    const offFirst = registerPanelTab({ ...tab, order: 30 });
    const offOther = registerPanelTab({ ...tab, id: 'files', order: 20 });
    const offAgain = registerPanelTab({ ...tab, order: 10 });
    // Registering an id again replaces it; the stale undo then removes nothing.
    expect(listPanelTabs().map((kind) => kind.id)).toEqual(['changes', 'files']);
    offFirst();
    expect(listPanelTabs().map((kind) => kind.id)).toEqual(['changes', 'files']);
    offAgain();
    offOther();
    expect(listPanelTabs()).toEqual([]);
  });

  it('answers for the changes of a turn only while someone records them', async () => {
    expect(turnSnapshots()).toBeNull();
    const source = {
      list: async () => [{ turnId: 'turn-1', before: 'refs/a', after: null }],
      subscribe: () => () => undefined,
    };
    const off = registerTurnSnapshots(source);
    expect(await turnSnapshots()?.list('t1')).toEqual([
      { turnId: 'turn-1', before: 'refs/a', after: null },
    ]);
    off();
    expect(turnSnapshots()).toBeNull();
  });

  it('holds one panel body, and a stale undo leaves the newer one in place', () => {
    expect(getPanelHost()).toBeNull();
    const offFirst = registerPanelHost(Component);
    expect(getPanelHost()).toBe(Component);
    const offSecond = registerPanelHost(OtherComponent);
    offFirst();
    expect(getPanelHost()).toBe(OtherComponent);
    offSecond();
    expect(getPanelHost()).toBeNull();
  });
});

describe('the two views of Code', () => {
  const thread = { threadId: 't1', cwd: 'D:/a', projectId: 'a', repository: true };
  const project = { threadId: 'desk:a', cwd: 'D:/a', projectId: 'a', repository: true };

  it('says what the view on screen is about, and tells every change once', () => {
    let told = 0;
    const stop = activeThread.subscribe(() => {
      told++;
    });
    activeThread.set(thread);
    activeThread.setDesk(project);
    expect(activeThread.get()).toBe(thread);
    activeThread.onDesk(true);
    expect(activeThread.get()).toBe(project);
    // A thread that changes behind the terminals is nobody's news.
    activeThread.set(null);
    expect(told).toBe(2);
    activeThread.onDesk(false);
    expect(activeThread.get()).toBeNull();
    activeThread.setDesk(null);
    stop();
  });

  it('knows a project from a thread', () => {
    expect(isDesk(project)).toBe(true);
    expect(isDesk(thread)).toBe(false);
  });
});
