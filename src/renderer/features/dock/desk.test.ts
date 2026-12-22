import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deskPanelId } from '../../../shared/desk';
import type { DockLayout } from '../../../shared/dock';
import { activeThread, type ThreadContext } from '../code/workbench';
import type { DeskLanding } from '../desk/grid/props';
import {
  answerRequest,
  closeTab,
  currentLayout,
  frontTab,
  moveTabToGrid,
  moveTabToPanel,
  openTab,
  settleTabs,
  showTab,
} from './actions';
import { startCarry } from './carry';
import { readTabLeaf, registerDeskDoor, tabLeaf } from './door';
import { registerDockKind } from './kinds';
import { getLayout, resetLayouts, setDockPersistence } from './store';

/*
 * A tab of a project's panel goes to stand among the terminals and comes back. It is always in
 * one of the two places and never in both, whatever the screen of terminals answers.
 */

const settings = vi.hoisted(() => new Map<string, unknown>());
vi.mock('../../lib/host', () => ({ host: {} }));
vi.mock('../../lib/errors', () => ({ reportError: () => undefined }));
vi.mock('../browser/views', () => ({ coverBrowserViews: () => () => undefined }));
vi.mock('../../lib/settings', () => ({
  getSetting: (key: string) => settings.get(key),
  setSetting: async (key: string, value: unknown) => settings.set(key, value),
  onSetting: () => () => undefined,
}));

const PROJECT = '7f0f1f9e-0000-4000-8000-000000000001';
const context: ThreadContext = {
  threadId: deskPanelId(PROJECT),
  cwd: 'C:/work/project',
  projectId: PROJECT,
  repository: true,
};
const Nothing = () => null;

/** The screen of terminals, as far as the panel asks of it. */
class Screen {
  leaves: string[] = ['terminal-1'];
  focus = 'terminal-1';
  full = false;
  landing: DeskLanding | null = null;
  drawn = 0;
  readonly door = {
    over: () => {
      this.drawn += 1;
      return this.landing;
    },
    out: () => {
      this.drawn = 0;
    },
    put: (leaf: string) => {
      if (this.full) return false;
      this.leaves.push(leaf);
      return true;
    },
    show: (leaf: string) => {
      if (!this.leaves.includes(leaf)) return false;
      this.focus = leaf;
      return true;
    },
    take: (leaf: string) => {
      this.leaves = this.leaves.filter((item) => item !== leaf);
    },
    terminal: () => false,
  };
}

let undo: (() => void)[] = [];
let screen: Screen;
const closed: string[] = [];
let mayClose = true;
const places = (tabId: string) => ({
  panel: currentLayout(context)?.tabs.some((tab) => tab.id === tabId && tab.out !== true) === true,
  grid: screen.leaves.includes(tabLeaf(PROJECT, tabId)),
});

beforeEach(async () => {
  resetLayouts();
  settings.set('workspace.section', 'code');
  settings.set('workspace.deskPanelOpen', true);
  settings.set('workspace.panelOpen', false);
  closed.length = 0;
  mayClose = true;
  screen = new Screen();
  const stored = new Map<string, DockLayout>();
  const kind = (id: string, order: number) =>
    registerDockKind(
      { id, title: () => id, icon: 'file', order },
      {
        Component: Nothing,
        beforeClose: () => mayClose,
        afterClose: (tab) => {
          closed.push(tab.id);
        },
      },
      Nothing,
    );
  undo = [
    setDockPersistence({
      load: async (threadId) => stored.get(threadId) ?? null,
      save: async (threadId, layout) => {
        stored.set(threadId, layout);
      },
    }),
    kind('files', 20),
    kind('browser', 40),
    kind('device', 50),
    registerDeskDoor(screen.door),
  ];
  activeThread.onDesk(true);
  activeThread.setDesk(context);
  await answerRequest({ kind: 'device' }, context);
});

afterEach(() => {
  for (const off of undo.reverse()) off();
  activeThread.setDesk(null);
  activeThread.onDesk(false);
  resetLayouts();
});

describe('a tab of a project’s panel', () => {
  it('stands among the terminals with what it holds, and comes back to the front of the panel', () => {
    expect(frontTab(context)?.id).toBe('device');
    expect(moveTabToGrid(context, 'device')).toBe(true);
    expect(places('device')).toEqual({ panel: false, grid: true });
    expect(frontTab(context)?.id).toBe('browser');
    // Asked twice, it is there once.
    expect(moveTabToGrid(context, 'device')).toBe(false);
    expect(screen.leaves.filter((leaf) => leaf.startsWith('tab:'))).toHaveLength(1);

    settings.set('workspace.deskPanelOpen', false);
    moveTabToPanel(context, 'device');
    expect(places('device')).toEqual({ panel: true, grid: false });
    expect(frontTab(context)?.id).toBe('device');
    // It opens on it, and the panel of the threads is not touched.
    expect(settings.get('workspace.deskPanelOpen')).toBe(true);
    expect(settings.get('workspace.panelOpen')).toBe(false);
  });

  it('stays in the panel, where it was, when the screen has no place for it', () => {
    const before = getLayout(context.threadId);
    screen.full = true;
    expect(moveTabToGrid(context, 'files')).toBe(false);
    expect(getLayout(context.threadId)).toEqual(before);
    expect(places('files')).toEqual({ panel: true, grid: false });
  });

  it('is brought forward where it stands, and the panel is not opened for it', async () => {
    moveTabToGrid(context, 'device');
    settings.set('workspace.deskPanelOpen', false);
    await answerRequest({ kind: 'device' }, context);
    expect(screen.focus).toBe(tabLeaf(PROJECT, 'device'));
    expect(settings.get('workspace.deskPanelOpen')).toBe(false);
    screen.focus = 'terminal-1';
    expect(openTab(context, 'device')?.id).toBe('device');
    expect(screen.focus).toBe(tabLeaf(PROJECT, 'device'));
    expect(currentLayout(context)?.tabs.filter((tab) => tab.kind === 'device')).toHaveLength(1);
  });

  it('comes back to the panel when no screen has it any more', async () => {
    moveTabToGrid(context, 'device');
    moveTabToGrid(context, 'files');
    screen.leaves = [tabLeaf(PROJECT, 'files')];
    showTab(context, 'device');
    expect(places('device')).toEqual({ panel: true, grid: false });

    screen.leaves = [];
    const front = frontTab(context)?.id;
    await settleTabs(PROJECT, new Set(screen.leaves));
    expect(places('files')).toEqual({ panel: true, grid: false });
    // Quietly: what is in front stays.
    expect(frontTab(context)?.id).toBe(front);
    // One that does stand there is left where it is.
    moveTabToGrid(context, 'files');
    await settleTabs(PROJECT, new Set(screen.leaves));
    expect(places('files')).toEqual({ panel: false, grid: true });
  });

  it('closes from where it stands: asked first, then its place goes with it', async () => {
    moveTabToGrid(context, 'device');
    mayClose = false;
    await closeTab(context, 'device');
    expect(places('device')).toEqual({ panel: false, grid: true });
    expect(closed).toEqual([]);
    mayClose = true;
    await closeTab(context, 'device');
    expect(places('device')).toEqual({ panel: false, grid: false });
    expect(closed).toEqual(['device']);
  });

  it('does not leave the panel of a thread', async () => {
    const thread: ThreadContext = { ...context, threadId: 'thread-1' };
    await answerRequest({ kind: 'files' }, thread);
    expect(moveTabToGrid(thread, 'files')).toBe(false);
    expect(screen.leaves).toEqual(['terminal-1']);
  });
});

describe('a tab carried out of the strip', () => {
  const strip = {
    getBoundingClientRect: () => ({ left: 1000, right: 1600, top: 40, bottom: 84 }),
  } as unknown as HTMLElement;

  it('is carried from where the pointer leaves the strip, and stands where it is let go', () => {
    const at: unknown[] = [];
    const carry = startCarry(context, 'device', strip, (point) => at.push(point));
    // In the strip, and a hand that is not level: it is being put in order.
    expect(carry.move(1100, 60)).toBe(false);
    expect(carry.move(1100, 90)).toBe(false);
    expect(screen.drawn).toBe(0);
    screen.landing = { leaf: 'terminal-1', zone: 'right' };
    expect(carry.move(700, 300)).toBe(true);
    expect(at.at(-1)).toEqual({ x: 700, y: 300 });
    expect(carry.drop()).toBe(true);
    expect(places('device')).toEqual({ panel: false, grid: true });
    // Nothing is left drawn.
    expect(screen.drawn).toBe(0);
    expect(at.at(-1)).toBeNull();
  });

  it('stays in the panel when it is let go nowhere, brought back, or taken back', () => {
    const carry = startCarry(context, 'device', strip, () => undefined);
    screen.landing = null;
    carry.move(700, 300);
    expect(carry.drop()).toBe(true);
    expect(places('device')).toEqual({ panel: true, grid: false });

    screen.landing = { page: 1 };
    carry.move(700, 300);
    // Back in the strip.
    expect(carry.move(1100, 60)).toBe(false);
    expect(screen.drawn).toBe(0);
    expect(carry.drop()).toBe(false);

    carry.move(700, 300);
    carry.cancel();
    expect(screen.drawn).toBe(0);
    expect(carry.drop()).toBe(false);
    expect(places('device')).toEqual({ panel: true, grid: false });
  });
});

describe('the leaf of a tab', () => {
  it('tells the project and the tab, and nothing else is one', () => {
    expect(readTabLeaf(tabLeaf(PROJECT, 'browser:2'))).toEqual({
      projectId: PROJECT,
      tabId: 'browser:2',
    });
    for (const leaf of ['files', PROJECT, 'tab:', 'tab:files', 'tab:/files', 'tab:p/']) {
      expect(readTabLeaf(leaf)).toBeNull();
    }
  });
});
