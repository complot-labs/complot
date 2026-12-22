import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProviderStatus, Thread } from '../../../shared/sessions';
import { startThread } from './actions';
import { loadControls } from './controls';
import { choices, codeData, NEW_DRAFT, setView, starting, view } from './state';

/*
 * A new thread's first message: the thread it starts opens in the draft's place, and says so,
 * so the message box keeps the keys typed since Send instead of loading the thread's (empty)
 * draft over them.
 */

const settings = new Map<string, unknown>();
/** What the host does with the next start, besides answering. */
const calls = vi.hoisted(() => ({ onStart: (_params: unknown): void => undefined }));
const thread = {
  id: 't1',
  scope: { kind: 'scratch' },
  title: 'New thread',
  titleSource: 'placeholder',
  providerId: 'demo',
  controls: {},
  cwd: 'C:/scratch',
  state: 'running',
  pendingRequestId: null,
  unread: false,
  preview: null,
  queued: [],
  context: null,
  createdAt: 1,
  updatedAt: 1,
  archivedAt: null,
} as unknown as Thread;

vi.mock('../../lib/bridge', () => ({ bridge: {} }));
vi.mock('../../lib/errors', () => ({ reportError: () => undefined }));
vi.mock('../../lib/host', () => ({
  host: {
    call: async (method: string, params: unknown) => {
      if (method === 'code.startThread') calls.onStart(params);
      return answerOf(method);
    },
    on: () => () => undefined,
    onStatus: () => () => undefined,
    status: 'connected',
  },
}));
const answerOf = (method: string): unknown =>
  method === 'code.startThread'
    ? { thread, workspace: undefined }
    : method === 'sessions.controls'
      ? [
          {
            id: 'effort',
            role: 'effort',
            label: 'Effort',
            // Two levels and a mode of the control ("Steady").
            options: ['low', 'high', 'steady'].map((id) => ({
              id,
              label: id,
              hint: null,
              risk: 'none',
              group: null,
              unavailable: null,
              ...(id === 'steady' ? { mode: true } : {}),
            })),
            value: 'low',
            defaultValue: 'low',
            applies: 'nextTurn',
          },
        ]
      : undefined;
vi.mock('../../lib/settings', () => ({
  getSetting: (key: string) => settings.get(key) ?? (key === 'code.lastControls' ? {} : ''),
  setSetting: async (key: string, value: unknown) => {
    settings.set(key, value);
  },
}));

beforeEach(() => {
  calls.onStart = () => undefined;
  starting.set(null);
  settings.clear();
  setView(null);
  codeData.set({
    ...codeData.get(),
    ready: true,
    providers: [{ id: 'demo', name: 'Demo', state: 'ready' } as unknown as ProviderStatus],
  });
});

describe('a new thread’s first message', () => {
  it('opens the thread in the place of the draft it was written in', async () => {
    await startThread({ text: 'Describe the project', attachments: [] }, {}, false);
    expect(view.get()).toEqual({ kind: 'thread', threadId: 't1', from: NEW_DRAFT });
  });

  it('leaves a mode of a control with the thread: the next draft and the next thread start without it', async () => {
    // The tool's list has been read, as it is before anything in it can be picked.
    await loadControls('demo');
    choices.set((now) => ({ ...now, controls: { model: 'demo-deep', effort: 'steady' } }));
    settings.set('code.lastControls', { demo: { model: 'demo-swift', effort: 'high' } });
    await startThread(
      { text: 'Describe the project', attachments: [] },
      { model: 'demo-deep', effort: 'steady' },
      false,
    );
    // The level used before the mode stays the one remembered.
    expect(settings.get('code.lastControls')).toEqual({
      demo: { model: 'demo-deep', effort: 'high' },
    });
    expect(choices.get().controls).toEqual({ model: 'demo-deep' });
    choices.set((now) => ({ ...now, controls: undefined }));
  });

  it('is drawn before the host answers, under the ids it goes to the host with', async () => {
    let drawn: unknown = null;
    let sent: unknown = null;
    calls.onStart = (params) => {
      drawn = starting.get();
      sent = params;
    };
    await startThread({ text: 'Describe the project', attachments: [] }, {}, false);
    expect(drawn).toMatchObject({ text: 'Describe the project', threadId: null });
    expect(sent).toMatchObject({ drawn: (drawn as { ids: unknown }).ids });
    // The thread knows it for its own until its conversation is read.
    expect(starting.get()?.threadId).toBe('t1');
  });

  it('is not left on screen when the host refuses, nor drawn for one started in the background', async () => {
    calls.onStart = () => {
      throw new Error('no folder');
    };
    const refused = startThread({ text: 'Describe the project', attachments: [] }, {}, false);
    expect(starting.get()?.threadId).toBeNull();
    await expect(refused).rejects.toThrow('no folder');
    expect(starting.get()).toBeNull();
    calls.onStart = () => undefined;
    await startThread({ text: 'Describe the project', attachments: [] }, {}, true);
    expect(starting.get()).toBeNull();
  });

  it('a thread the person opens is not taken for one', () => {
    setView('t1');
    expect(view.get()).toEqual({ kind: 'thread', threadId: 't1' });
  });
});
