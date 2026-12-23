import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type DeskTerminal, deskPanelId } from '../../../shared/desk';
import type { ThreadContext } from '../code/workbench';
import { runInSight } from './run';

/*
 * What a tab of a project's panel starts runs in one more terminal of the screen. The host answers
 * before its shell is there: the tab waits for the session, however the news and the answer cross.
 */

type Listener = (payload: unknown) => void;
const wire = vi.hoisted(() => ({
  listeners: new Map<string, Set<(payload: unknown) => void>>(),
  list: [] as unknown[],
  open: null as ((params: unknown) => Promise<unknown>) | null,
}));
vi.mock('../../lib/host', () => ({
  host: {
    on: (event: string, listener: Listener) => {
      const set = wire.listeners.get(event) ?? new Set();
      wire.listeners.set(event, set.add(listener));
      return () => set.delete(listener);
    },
    call: async (method: string, params: unknown) => {
      if (method === 'terminal.scripts') return [{ name: 'start', command: 'npm run start' }];
      if (method === 'desk.open') return wire.open?.(params);
      if (method === 'desk.list') return wire.list;
      throw new Error(method);
    },
  },
}));
vi.mock('../../lib/errors', () => ({ reportError: () => undefined }));
vi.mock('../../lib/settings', () => ({
  getSetting: () => undefined,
  setSetting: async () => undefined,
}));

const context: ThreadContext = {
  threadId: deskPanelId('p1'),
  cwd: 'C:/work/app',
  projectId: 'p1',
  repository: false,
};
const terminal = (more: Partial<DeskTerminal> = {}): DeskTerminal => ({
  id: 'd1',
  projectId: 'p1',
  tool: null,
  title: 'Shell',
  state: 'starting',
  terminalId: null,
  cwd: 'C:/work/app',
  branch: null,
  serves: null,
  resumes: false,
  chats: false,
  unread: false,
  createdAt: 1,
  activeAt: 1,
  ...more,
});
const say = (event: string, payload: unknown): void => {
  for (const listener of [...(wire.listeners.get(event) ?? [])]) listener(payload);
};
const listening = (): number =>
  [...wire.listeners.values()].reduce((sum, set) => sum + set.size, 0);
const start = () => runInSight(context, { root: 'C:/work/app', what: { script: 'start' } }, null);

beforeEach(() => {
  vi.useFakeTimers();
  wire.listeners.clear();
});
afterEach(() => vi.useRealTimers());

describe('what a tab of a project’s panel starts', () => {
  it('runs through the project’s package manager, and waits for its shell', async () => {
    const asked: unknown[] = [];
    wire.open = async (params) => {
      asked.push(params);
      return terminal();
    };
    const session = start();
    await vi.advanceTimersByTimeAsync(10);
    // Another terminal's news is not its own.
    say('desk.changed', terminal({ id: 'd2', terminalId: 's2' }));
    say('desk.changed', terminal());
    say('desk.changed', terminal({ terminalId: 's1', state: 'idle' }));
    expect(await session).toBe('s1');
    expect(asked).toEqual([{ projectId: 'p1', tool: null, command: 'npm run start' }]);
    expect(listening()).toBe(0);
  });

  it('runs in the terminal’s own copy when the tab is about that folder', async () => {
    const asked: unknown[] = [];
    wire.list = [
      terminal({ id: 'other', projectId: 'p2', cwd: 'C:/copies/one', branch: 'b' }),
      terminal({ id: 'mine', cwd: 'C:\\copies\\One', branch: 'b' }),
    ];
    wire.open = async (params) => {
      asked.push(params);
      return terminal({ terminalId: 's1' });
    };
    const what = { command: 'npm install', title: 'npm install' };
    expect(await runInSight(context, { root: 'C:/copies/one', what }, null)).toBe('s1');
    expect(asked).toEqual([
      { projectId: 'p1', tool: null, command: 'npm install', beside: 'mine' },
    ]);
    wire.list = [];
  });

  it('hears a shell that was there before the answer', async () => {
    wire.open = async () => {
      say('desk.changed', terminal({ terminalId: 's1', state: 'idle' }));
      return terminal();
    };
    expect(await start()).toBe('s1');
  });

  it('says so when it did not start, was closed, or never came', async () => {
    wire.open = async () => terminal();
    for (const end of [
      () => say('desk.changed', terminal({ state: 'asleep' })),
      () => say('desk.removed', { id: 'd1' }),
      () => vi.advanceTimersByTime(60_000),
    ]) {
      const session = start().then(
        () => 'started',
        () => 'failed',
      );
      await vi.advanceTimersByTimeAsync(10);
      end();
      expect(await session).toBe('failed');
      expect(listening()).toBe(0);
    }
  });
});
