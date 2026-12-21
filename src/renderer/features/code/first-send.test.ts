import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProviderStatus, Thread } from '../../../shared/sessions';
import { startThread } from './actions';
import { loadControls } from './controls';
import { choices, codeData, NEW_DRAFT, setView, view } from './state';

/*
 * A new thread's first message: the thread it starts opens in the draft's place, and says so,
 * so the message box keeps the keys typed since Send instead of loading the thread's (empty)
 * draft over them.
 */

const settings = new Map<string, unknown>();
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
    call: async (method: string) =>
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
          : undefined,
    on: () => () => undefined,
    onStatus: () => () => undefined,
    status: 'connected',
  },
}));
vi.mock('../../lib/settings', () => ({
  getSetting: (key: string) => settings.get(key) ?? (key === 'code.lastControls' ? {} : ''),
  setSetting: async (key: string, value: unknown) => {
    settings.set(key, value);
  },
}));

beforeEach(() => {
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

  it('a thread the person opens is not taken for one', () => {
    setView('t1');
    expect(view.get()).toEqual({ kind: 'thread', threadId: 't1' });
  });
});
