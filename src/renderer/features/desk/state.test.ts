import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeskLayout, DeskTerminal } from '../../../shared/desk';

type Call = { readonly method: string; readonly params: unknown };
const calls: Call[] = [];
const kept = new Map<string, DeskLayout>();
const heard = new Map<string, (payload: never) => void>();
let answer: (method: string, params: unknown) => unknown = () => undefined;

vi.mock('../../lib/errors', () => ({ reportError: () => undefined }));
vi.mock('../../lib/host', () => ({
  host: {
    status: 'connected',
    onStatus: () => () => undefined,
    on: (name: string, listener: (payload: never) => void) => {
      heard.set(name, listener);
      return () => undefined;
    },
    call: async (method: string, params: unknown) => {
      calls.push({ method, params });
      const given = answer(method, params);
      if (given instanceof Error) throw given;
      if (given !== undefined) return given;
      if (method === 'desk.tools') return [];
      if (method === 'desk.list') return [];
      if (method === 'desk.layout') return kept.get((params as { place: string }).place) ?? null;
      if (method === 'desk.saveLayout') {
        const { place, layout } = params as { place: string; layout: DeskLayout };
        kept.set(place, layout);
      }
      return undefined;
    },
  },
}));

const desk = await import('./state');
const { allLeaves, focusOf, putLeaf } = await import('./grid/model');

const terminal = (id: string, more: Partial<DeskTerminal> = {}): DeskTerminal => ({
  id,
  projectId: 'a',
  tool: 'claude',
  title: id,
  state: 'idle',
  terminalId: `s-${id}`,
  cwd: 'D:/a',
  branch: null,
  serves: null,
  resumes: true,
  chats: false,
  unread: false,
  createdAt: 1,
  activeAt: 1,
  ...more,
});
const say = (name: string, payload: unknown): void => heard.get(name)?.(payload as never);
const layout = (place = 'a'): DeskLayout => desk.deskData.get().layouts.get(place) as DeskLayout;
const settle = (): Promise<void> => new Promise((done) => setTimeout(done));
const explain = (error: unknown): string => (error as Error).message;

desk.followDesk();
await settle();

beforeEach(async () => {
  desk.resetDesk();
  calls.length = 0;
  kept.clear();
  answer = () => undefined;
  await desk.loadLayout('a');
});

describe('where terminals stand', () => {
  it('gives a place to one opened elsewhere, and leaves the keys where they are', () => {
    say('desk.changed', terminal('t1'));
    say('desk.changed', terminal('t2'));
    expect(allLeaves(layout())).toEqual(['t1', 't2']);
    expect(focusOf(layout())).toBe('t1');
  });

  it('takes away one that is gone, and keeps to its own project', () => {
    say('desk.changed', terminal('t1'));
    say('desk.changed', terminal('t2', { projectId: 'b' }));
    expect(allLeaves(layout())).toEqual(['t1']);
    say('desk.removed', { id: 't1' });
    expect(layout().pages).toEqual([]);
  });

  it('puts every terminal on the screen of all of them', async () => {
    say('desk.changed', terminal('t1'));
    say('desk.changed', terminal('t2', { projectId: 'b' }));
    await desk.loadLayout('*');
    expect(allLeaves(layout('*'))).toEqual(['t1', 't2']);
  });

  it('reads a kept layout as it is, less what is gone', async () => {
    kept.set('b', {
      pages: [
        { tree: { dir: 'row', kids: ['t3', 'gone'], sizes: [2, 1] }, auto: false, focus: 't3' },
      ],
      at: 0,
    });
    say('desk.changed', terminal('t3', { projectId: 'b' }));
    await desk.loadLayout('b');
    expect(allLeaves(layout('b'))).toEqual(['t3']);
  });
});

describe('an empty place', () => {
  it('becomes the terminal chosen in it, under the name it had', async () => {
    answer = (method) => (method === 'desk.open' ? terminal('t1') : undefined);
    const leaf = desk.makeBlank('a', { kind: 'open', tool: 'claude', worktree: false });
    desk.stand('a', leaf);
    const opened = desk.launch(leaf, { cols: 80, rows: 24 }, explain);
    // The host tells of it before it answers: it is not put on the screen a second time.
    say('desk.changed', terminal('t1', { title: 'news' }));
    await opened;
    expect(allLeaves(layout())).toEqual([leaf]);
    expect(desk.idOf(leaf)).toBe('t1');
    expect(desk.deskData.get().terminals.get('t1')?.title).toBe('news');
    expect(calls.find((call) => call.method === 'desk.open')?.params).toEqual({
      projectId: 'a',
      tool: 'claude',
      cols: 80,
      rows: 24,
    });
  });

  it('is kept by the terminal’s own id: after a restart it stands where it stood', async () => {
    answer = (method) => (method === 'desk.open' ? terminal('t1') : undefined);
    say('desk.changed', terminal('t0'));
    const leaf = desk.makeBlank('a', { kind: 'open', tool: 'claude', worktree: false });
    desk.stand('a', leaf, { beside: { leaf: 't0', zone: 'left' } });
    // One more place, still empty: nothing of it is kept.
    desk.stand('a', desk.makeBlank('a'), { beside: { leaf, zone: 'bottom' } });
    await desk.launch(leaf, null, explain);
    desk.flushLayouts();
    const stored = kept.get('a') as DeskLayout;
    expect(stored.pages[0]?.tree).toEqual({ dir: 'row', kids: ['t1', 't0'], sizes: [1, 1] });

    desk.resetDesk();
    say('desk.changed', terminal('t0', { terminalId: null, state: 'asleep' }));
    say('desk.changed', terminal('t1', { terminalId: null, state: 'asleep' }));
    await desk.loadLayout('a');
    expect(layout()).toEqual(stored);
  });

  it('says why nothing started, and can be chosen in again', async () => {
    answer = (method) => (method === 'desk.open' ? new Error('No room') : undefined);
    const leaf = desk.makeBlank('a', { kind: 'open', tool: null, worktree: false });
    desk.stand('a', leaf);
    expect(await desk.launch(leaf, null, explain)).toBeNull();
    expect(desk.deskData.get().blanks.get(leaf)).toEqual({
      projectId: 'a',
      ask: null,
      failed: 'No room',
    });
    expect(allLeaves(layout())).toEqual([leaf]);
  });

  it('closed while its terminal was on its way closes the terminal too', async () => {
    answer = (method) => (method === 'desk.open' ? terminal('t1') : undefined);
    const leaf = desk.makeBlank('a', { kind: 'open', tool: 'claude', worktree: false });
    desk.stand('a', leaf);
    const opened = desk.launch(leaf, null, explain);
    desk.dropLeaf(leaf);
    expect(await opened).toBeNull();
    expect(calls.at(-1)).toEqual({ method: 'desk.close', params: { id: 't1' } });
    say('desk.changed', terminal('t1'));
    expect(layout().pages).toEqual([]);
  });

  it('holds back what comes from elsewhere until it has its terminal', async () => {
    answer = (method) => (method === 'desk.open' ? terminal('t1') : undefined);
    const leaf = desk.makeBlank('a', { kind: 'open', tool: 'claude', worktree: false });
    desk.stand('a', leaf);
    const opened = desk.launch(leaf, null, explain);
    say('desk.changed', terminal('t9'));
    expect(allLeaves(layout())).toEqual([leaf]);
    await opened;
    expect(allLeaves(layout())).toEqual([leaf, 't9']);
    expect(focusOf(layout())).toBe(leaf);
  });
});

describe('closing', () => {
  it('leaves at once, and nothing the host still says of it brings it back', () => {
    say('desk.changed', terminal('t1'));
    say('desk.changed', terminal('t2'));
    desk.dismiss('t1');
    expect(allLeaves(layout())).toEqual(['t2']);
    say('desk.changed', terminal('t1', { state: 'asleep' }));
    expect(desk.deskData.get().terminals.has('t1')).toBe(false);
  });

  it('put back, it stands where it stood while nothing was moved since', () => {
    say('desk.changed', terminal('t1'));
    say('desk.changed', terminal('t2'));
    const before = layout();
    const putBack = desk.dismiss('t1');
    say('desk.removed', { id: 't1' });
    desk.makeBlank('a', { kind: 'reopen', terminal: terminal('t1') });
    putBack();
    expect(layout()).toEqual(before);
  });

  it('put back after a move, the person’s layout stays and it only gets a place', async () => {
    say('desk.changed', terminal('t1'));
    say('desk.changed', terminal('t2'));
    say('desk.changed', terminal('t3'));
    const putBack = desk.dismiss('t1');
    desk.changeLayout('a', (now) => putLeaf(now, 't3', { beside: { leaf: 't2', zone: 'top' } }));
    const moved = layout();
    putBack();
    expect(layout()).toBe(moved);
  });
});

describe('what it knows of a terminal', () => {
  it('keeps the last screen of a program that ended here, until another one runs', () => {
    say('desk.changed', terminal('t1'));
    say('desk.changed', terminal('t1', { state: 'asleep', terminalId: null }));
    expect(desk.deskData.get().ended.get('t1')).toBe('s-t1');
    say('desk.changed', terminal('t1', { terminalId: 's-again' }));
    expect(desk.deskData.get().ended.has('t1')).toBe(false);
  });

  it('an asleep one from before has no screen to show', () => {
    say('desk.changed', terminal('t1', { state: 'asleep', terminalId: null }));
    expect(desk.deskData.get().ended.size).toBe(0);
  });
});

describe('whose terminals are on screen', () => {
  const project = (id: string, exists = true) => ({ id, exists }) as never;
  it('what was chosen while it exists, else the first project', () => {
    const data = desk.deskData.get();
    expect(desk.resolvePlace('b', [project('a'), project('b')], data)).toBe('b');
    expect(desk.resolvePlace('gone', [project('a', false), project('b')], data)).toBe('b');
    expect(desk.resolvePlace('', [], data)).toBeNull();
  });
  it('all of them only while there are some', () => {
    say('desk.changed', terminal('t1'));
    expect(desk.resolvePlace('*', [project('a')], desk.deskData.get())).toBe('*');
    say('desk.removed', { id: 't1' });
    const data = { ...desk.deskData.get(), ready: true };
    expect(desk.resolvePlace('*', [project('a')], data)).toBe('a');
  });
});

describe('one that is hidden', () => {
  const spots = (place = 'a') => desk.deskData.get().spots.get(place) ?? [];
  const hidden = (id: string) => desk.deskData.get().terminals.get(id)?.hidden === true;
  const told = (method: string, params: unknown): unknown => {
    if (method !== 'desk.hide') return undefined;
    const { id, hidden: off } = params as { id: string; hidden: boolean };
    return terminal(id, off ? { hidden: true } : {});
  };
  beforeEach(async () => {
    answer = told;
    for (const id of ['t1', 't2', 't3']) say('desk.changed', terminal(id));
    await desk.loadLayout('*');
  });

  it('leaves every screen at once, goes on, and is back where it stood on each', async () => {
    const was = [layout(), layout('*')].map(allLeaves);
    const doing = desk.setHidden('t2', true);
    expect([allLeaves(layout()), allLeaves(layout('*'))]).toEqual([
      ['t1', 't3'],
      ['t1', 't3'],
    ]);
    // What the host says of it meanwhile is not about its place.
    say('desk.changed', terminal('t2', { state: 'needs' }));
    expect(hidden('t2')).toBe(true);
    await doing;
    say('desk.changed', terminal('t2', { state: 'needs', hidden: true }));
    say('desk.changed', terminal('t4'));
    expect(allLeaves(layout())).toEqual(['t1', 't3', 't4']);
    expect(calls.map((call) => call.method)).not.toContain('desk.close');
    const keys = focusOf(layout());
    await desk.setHidden('t2', false);
    expect(allLeaves(layout())).toEqual(['t1', 't2', 't3', 't4']);
    expect(focusOf(layout())).toBe(keys);
    expect(was[1]).toEqual(['t1', 't2', 't3']);
    expect([spots(), spots('*')]).toEqual([[], []]);
  });

  it('is kept with where it stood, and is not on the screen after a restart', async () => {
    await desk.setHidden('t1', true);
    desk.flushLayouts();
    expect(kept.get('a')).toMatchObject({ hidden: [{ leaf: 't1', at: 0 }] });
    desk.resetDesk();
    answer = (method, params) =>
      method === 'desk.list'
        ? [terminal('t1', { hidden: true }), terminal('t2'), terminal('t3')]
        : told(method, params);
    for (const one of [terminal('t1', { hidden: true }), terminal('t2'), terminal('t3')]) {
      desk.putTerminal(one);
    }
    calls.length = 0;
    await desk.loadLayout('a');
    expect(allLeaves(layout())).toEqual(['t2', 't3']);
    desk.flushLayouts();
    expect(calls.some((call) => call.method === 'desk.saveLayout')).toBe(false);
    await desk.setHidden('t1', false);
    expect(allLeaves(layout())).toEqual(['t1', 't2', 't3']);
  });

  it('is where it was when the host refuses, and the last press holds', async () => {
    answer = (method) => (method === 'desk.hide' ? new Error('no') : undefined);
    await expect(desk.setHidden('t2', true)).rejects.toThrow('no');
    expect(allLeaves(layout())).toEqual(['t1', 't2', 't3']);
    answer = told;
    const first = desk.setHidden('t2', true);
    const second = desk.setHidden('t2', false);
    await Promise.all([first, second]);
    expect(hidden('t2')).toBe(false);
    expect(allLeaves(layout())).toEqual(['t1', 't2', 't3']);
  });

  it('leaves nothing behind when it is closed, and all of them can be hidden', async () => {
    for (const id of ['t1', 't2', 't3']) await desk.setHidden(id, true);
    expect(layout().pages).toEqual([]);
    say('desk.removed', { id: 't2' });
    expect(spots().map((spot) => spot.leaf)).toEqual(['t1', 't3']);
    await desk.setHidden('t3', false);
    await desk.setHidden('t1', false);
    expect(allLeaves(layout())).toEqual(['t1', 't3']);
    expect(layout().pages).toHaveLength(1);
  });

  it('goes also while another one is on its way to its place', async () => {
    const leaf = desk.makeBlank('a', { kind: 'open', tool: null, worktree: false });
    desk.stand('a', leaf);
    const opened = Promise.withResolvers<unknown>();
    answer = (method, params) => (method === 'desk.open' ? opened.promise : told(method, params));
    const opening = desk.launch(leaf, null, explain);
    await desk.setHidden('t1', true);
    expect(allLeaves(layout())).toEqual(['t2', 't3', leaf]);
    opened.resolve(terminal('t9'));
    await opening;
    expect(allLeaves(layout()).map(desk.idOf)).toEqual(['t2', 't3', 't9']);
    await desk.setHidden('t9', true);
    desk.flushLayouts();
    expect(kept.get('a')?.hidden?.map((spot) => spot.leaf)).toEqual(['t1', 't9']);
  });
});

describe('a change made in the grid', () => {
  it('keeps one that came in the same moment', () => {
    say('desk.changed', terminal('t1'));
    const seen = layout();
    say('desk.changed', terminal('t2'));
    // The grid answers from what it had drawn: it knew nothing of the second.
    desk.takeLayout('a', { ...seen, pages: seen.pages.map((page) => ({ ...page, auto: false })) });
    expect(allLeaves(layout())).toEqual(['t1', 't2']);
  });

  it('a project that is removed takes its screen with it, and nothing is saved again', () => {
    say('desk.changed', terminal('t1'));
    say('projects.removed', { id: 'a' });
    say('desk.removed', { id: 't1' });
    desk.flushLayouts();
    expect(desk.deskData.get().layouts.has('a')).toBe(false);
    expect(calls.some((call) => call.method === 'desk.saveLayout')).toBe(false);
  });
});
