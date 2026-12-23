import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DESK_ALL,
  type DeskLayout,
  type DeskTerminal,
  deskPanelId,
  phoneLeaf,
} from '../../../shared/desk';
import type { DockLayout } from '../../../shared/dock';
import type { Project } from '../../../shared/projects';

/*
 * The phones among a project's terminals: opened as they were last, three at most, on the
 * project's screen and on that of all of them, and nothing left behind by one that is closed.
 */

const world = vi.hoisted(() => ({
  settings: new Map<string, unknown>(),
  calls: [] as { method: string; params: Record<string, unknown> }[],
  picked: null as string[] | null,
  seen: null as string | null,
  place: 'p' as string,
  went: [] as string[],
}));
vi.mock('../../lib/errors', () => ({ reportError: () => undefined }));
vi.mock('../../lib/settings', () => ({
  getSetting: (key: string) => world.settings.get(key),
  setSetting: async (key: string, value: unknown) => world.settings.set(key, value),
  onSetting: () => () => undefined,
}));
vi.mock('../../lib/host', () => ({
  host: {
    status: 'connected',
    onStatus: () => () => undefined,
    on: () => () => undefined,
    call: async (method: string, params: Record<string, unknown>) => {
      world.calls.push({ method, params });
      if (method === 'desk.tools' || method === 'desk.list') return [];
      if (method === 'device.phones') return world.picked;
      if (method === 'device.detect') return { root: 'C:/p', name: 'App', web: true };
      if (method === 'device.seen') return world.seen;
      if (method === 'device.markSeen') world.seen = params.state as string;
      return null;
    },
  },
}));
vi.mock('../browser/views', () => ({ coverBrowserViews: () => () => undefined }));
vi.mock('../dock/device/server', () => ({ awaitServer: () => undefined }));
vi.mock('../code/views', () => ({ openView: () => undefined }));
const project = {
  id: 'p',
  name: 'App',
  path: 'C:/p',
  exists: true,
  git: { isRepository: false },
} as unknown as Project;
vi.mock('../code/state', () => ({ codeData: { get: () => ({ projects: [project] }) } }));
vi.mock('../dock/desk', () => ({
  projectContext: (one: Project) => ({
    threadId: deskPanelId(one.id),
    cwd: one.path,
    projectId: one.id,
    repository: false,
  }),
  showServed: async (_: unknown, serves: { url: string }) => {
    world.went.push(serves.url);
  },
}));
vi.mock('./actions', () => ({
  goTo: (place: string) => world.went.push(place),
  openHere: async () => undefined,
  placeNow: () => world.place,
  panelContext: () => ({
    threadId: deskPanelId('p'),
    cwd: 'C:/p',
    projectId: 'p',
    repository: false,
  }),
}));

const phones = await import('./phones');
const desk = await import('./state');
const dock = await import('../dock/store');
const { allLeaves, focusOf, NO_LAYOUT, pageOf, putLeaf } = await import('./grid/model');
const { gridRoom } = await import('./grid/room');

const PANEL = deskPanelId('p');
const panel = (): DockLayout => dock.getLayout(PANEL) as DockLayout;
const models = (): string[] => phones.standingPhones(panel()).map((tab) => String(tab.state.model));
const layout = (place = 'p'): DeskLayout => desk.deskData.get().layouts.get(place) as DeskLayout;
const leaves = (place = 'p'): string[] =>
  allLeaves(layout(place)).filter((leaf) => leaf.startsWith('phone:'));
const terminal = (id: string): DeskTerminal =>
  ({ id, projectId: 'p', terminalId: `s-${id}`, title: id, createdAt: 1 }) as DeskTerminal;
const closed = (): unknown[] =>
  world.calls.filter((call) => call.method === 'browser.close').map((call) => call.params.tabId);

desk.followDesk();
beforeEach(async () => {
  await new Promise((done) => setTimeout(done));
  desk.resetDesk();
  dock.resetLayouts();
  phones.drawnPhones.set(new Map());
  gridRoom.set({ w: 1648, h: 984 });
  world.calls.length = 0;
  world.went.length = 0;
  world.picked = null;
  world.seen = null;
  world.place = 'p';
  world.settings.set('dock.autoPreview', true);
  await desk.loadLayout('p');
  await desk.loadLayout(DESK_ALL);
  desk.putTerminal(terminal('t1'));
});

describe('opening them', () => {
  it('starts with an iPhone and an Android phone, beside the terminal, on both screens', async () => {
    await phones.openPhones(project, 'C:/p', true, 't1');
    expect(models()).toEqual(['iphone-18-pro', 'pixel-10']);
    expect(leaves()).toEqual([phoneLeaf('p', 'phone-1'), phoneLeaf('p', 'phone-2')]);
    expect(leaves(DESK_ALL)).toEqual(leaves());
    expect(layout().pages).toHaveLength(1);
    expect(focusOf(layout())).toBe(phoneLeaf('p', 'phone-1'));
    // Another screen keeps the keys where they were.
    expect(focusOf(layout(DESK_ALL))).toBe('t1');
  });

  it('starts with the pair the Device tab of a chat draws', async () => {
    world.picked = ['pixel-10-pro-xl', 'iphone-air'];
    await phones.openPhones(project, 'C:/p', true);
    expect(models()).toEqual(['pixel-10-pro-xl', 'iphone-air']);
  });

  it('by itself takes neither the keys nor the page, and pressed again goes to them', async () => {
    await phones.openPhones(project, 'C:/p', false, 't1');
    expect(focusOf(layout())).toBe('t1');
    await Promise.all([
      phones.openPhones(project, 'C:/p', true, 't1'),
      phones.openPhones(project, 'C:/p', true, 't1'),
    ]);
    expect(leaves()).toHaveLength(2);
    expect(focusOf(layout())).toBe(phoneLeaf('p', 'phone-1'));
  });

  it('shows the app of the folder it was asked from', async () => {
    await phones.openPhones(project, 'C:/copy', true);
    const [tab] = phones.standingPhones(panel());
    if (tab === undefined) throw new Error('no phone');
    expect(phones.phoneContext(project, tab).cwd).toBe('C:/copy');
    await phones.openPhones(project, 'C:/p', true);
    const [again] = phones.standingPhones(panel());
    expect(again === undefined ? null : phones.phoneContext(project, again).cwd).toBe('C:/p');
  });

  it('takes a page of its own when the terminals there could not be read any more', () => {
    const room = { w: 1000, h: 700 };
    let full = NO_LAYOUT;
    for (const id of ['a', 'b', 'c', 'd']) full = putLeaf(full, id, { page: 0 }, room);
    const next = phones.putPhones(full, ['phone:p/1', 'phone:p/2'], 'a', null, room);
    expect(next.pages.map((page) => allLeaves({ pages: [page], at: 0 }).length)).toEqual([4, 2]);
    expect(next.at).toBe(0);
    expect(focusOf(next)).toBe(focusOf(full));
  });
});

describe('three at most', () => {
  it('adds one that is not there, beside the others', async () => {
    await phones.openPhones(project, 'C:/p', true, 't1');
    await phones.addPhone('p');
    expect(models()).toEqual(['iphone-18-pro', 'pixel-10', 'iphone-18-pro-max']);
    expect(new Set(leaves().map((leaf) => pageOf(layout(), leaf)))).toEqual(new Set([0]));
    expect(focusOf(layout())).toBe(phoneLeaf('p', 'phone-3'));
    await phones.addPhone('p');
    expect(leaves()).toHaveLength(3);
  });

  it('takes the place of one that was closed', async () => {
    await phones.openPhones(project, 'C:/p', true);
    await phones.addPhone('p');
    phones.closePhone('p', 'phone-1');
    await phones.addPhone('p');
    expect(leaves()).toHaveLength(3);
    expect(panel().tabs).toHaveLength(3);
  });
});

describe('closing them', () => {
  it('takes its place and its page, and remembers which phone it was', async () => {
    await phones.openPhones(project, 'C:/p', true);
    phones.changePhone('p', 'phone-1', { model: 'iphone-air', tabId: 'page-1' });
    phones.closePhone('p', 'phone-1');
    expect(closed()).toEqual(['page-1']);
    expect(leaves()).toEqual([phoneLeaf('p', 'phone-2')]);
    expect(leaves(DESK_ALL)).toEqual([phoneLeaf('p', 'phone-2')]);
    phones.closePhone('p', 'phone-2');
    expect(leaves()).toEqual([]);
    // The last of them closed: they come back as they were, when they are asked for.
    await phones.openPhones(project, 'C:/p', true);
    expect(models()).toEqual(['iphone-air', 'pixel-10']);
    expect(phones.standingPhones(panel())[0]?.state.tabId).toBeUndefined();
  });

  it('is said for good: what is served later does not bring them back by itself', async () => {
    const serves = { kind: 'expo', url: 'http://localhost:8081' } as const;
    await phones.showWhatItServes(project, terminal('t1'), serves, false);
    expect(leaves()).toHaveLength(2);
    for (const id of ['phone-1', 'phone-2']) phones.closePhone('p', id);
    await phones.showWhatItServes(project, terminal('t1'), serves, false);
    expect(leaves()).toEqual([]);
    await phones.showWhatItServes(project, terminal('t1'), serves, true);
    expect(leaves()).toHaveLength(2);
  });

  it('forgets one closed long before the others', () => {
    const tab = (id: string, closedAt: number) => ({ id, kind: 'phone', state: { closedAt } });
    const before = phones.phonesBefore({
      tabs: [tab('a', 1_000), tab('b', 900_000), tab('c', 900_500)],
    } as unknown as DockLayout);
    expect(before.map((one) => one.id)).toEqual(['b', 'c']);
  });
});

describe('what a phone keeps', () => {
  it('is its own, but the terminal its server was started in is of all of them', async () => {
    await phones.openPhones(project, 'C:/p', true);
    phones.changePhone('p', 'phone-2', { orientation: 'landscape' });
    phones.changePhone('p', 'phone-2', { sessionId: 's-9' });
    const [one, two] = phones.standingPhones(panel()).map((tab) => tab.state);
    expect(one).toEqual({ model: 'iphone-18-pro', sessionId: 's-9' });
    expect(two).toMatchObject({ orientation: 'landscape', sessionId: 's-9' });
    expect(phones.shapeOf('iphone-18-pro', 'landscape')).toMatchObject({ w: 894, h: 422 });
  });

  it('is put away when no screen has its place', async () => {
    await phones.openPhones(project, 'C:/p', true);
    for (const place of ['p', DESK_ALL]) desk.changeLayout(place, () => NO_LAYOUT);
    await phones.settlePhones('p');
    expect(phones.standingPhones(panel())).toEqual([]);
    expect(phones.phonesBefore(panel())).toHaveLength(2);
  });
});

describe('a Device tab kept from before', () => {
  const device = (more: object) => ({
    id: 'device',
    kind: 'device',
    state: { model: 'iphone-air', secondModel: 'pixel-10', tabId: 'x', orientation: 'landscape' },
    ...more,
  });
  const old = (more: object, rest: object = {}) =>
    dock.changeLayout(PANEL, (now) => ({ ...now, ...rest, tabs: [device(more)] }) as DockLayout);

  it('becomes phones where it stood', async () => {
    await dock.loadLayout(PANEL);
    old({ out: true });
    desk.changeLayout('p', (now) => putLeaf(now, 'tab:p/device'));
    await phones.settlePhones('p');
    expect(models()).toEqual(['iphone-air', 'pixel-10']);
    expect(allLeaves(layout())).toEqual(['t1', ...leaves()]);
    expect(leaves()).toHaveLength(2);
    expect(panel().tabs.map((tab) => tab.kind)).toEqual(['phone', 'phone']);
    expect(closed()).toEqual([]);
  });

  it('from the panel, open in front, they stand; else they wait to be asked for', async () => {
    await dock.loadLayout(PANEL);
    old({}, { open: true, activeId: 'device' });
    await phones.settlePhones('p');
    expect(leaves()).toHaveLength(2);

    dock.resetLayouts();
    for (const place of ['p', DESK_ALL]) desk.changeLayout(place, () => NO_LAYOUT);
    await dock.loadLayout(PANEL);
    old({}, { open: false });
    await phones.settlePhones('p');
    expect(leaves()).toEqual([]);
    await phones.openPhones(project, 'C:/p', true);
    expect(models()).toEqual(['iphone-air', 'pixel-10']);
  });
});
