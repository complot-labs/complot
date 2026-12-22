import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ThreadWorkspace } from '../../../shared/code';
import type { Item, ProviderStatus, Thread } from '../../../shared/sessions';
import { startThread } from './actions';
import { boardOf } from './board/model';
import { attentionOf, titleOf } from './derive';
import {
  firstMessage,
  itemsShown,
  type KeptFirst,
  keepFirst,
  startedItem,
  waitingMessages,
} from './prep';
import { codeData, followHost, setView, starting } from './state';

/*
 * A thread that starts, as the window hears it: the host's events in the order it says them
 * (`code.test.ts` holds that order on the real host), through the handlers the lists have. After
 * every one of them a picture may be drawn, so after every one of them the header, the row and
 * the board have the person's words and the sign that it works, and the message is there once.
 */

const WORDS = 'Add a health check';
const listeners = vi.hoisted(() => new Map<string, (payload: unknown) => void>());
/** What the host does with the start: it says events, then answers. */
const calls = vi.hoisted(() => ({ onStart: (_params: unknown): unknown => undefined }));

vi.mock('../../lib/bridge', () => ({ bridge: {} }));
vi.mock('../../lib/errors', () => ({ reportError: () => undefined }));
vi.mock('../../lib/host', () => ({
  host: {
    call: async (method: string, params: unknown) =>
      method === 'code.startThread' ? calls.onStart(params) : [],
    on: (event: string, listener: (payload: unknown) => void) => {
      listeners.set(event, listener);
      return () => undefined;
    },
    onStatus: () => () => undefined,
    status: 'connecting',
  },
}));
vi.mock('../../lib/settings', () => ({
  getSetting: (key: string) => (key === 'code.lastControls' ? {} : ''),
  setSetting: async () => undefined,
  onSetting: () => () => undefined,
}));

const thread = (patch: Partial<Thread> = {}): Thread =>
  ({
    id: 't1',
    scope: { kind: 'project', projectId: 'p1' },
    title: WORDS,
    titleSource: 'placeholder',
    providerId: 'demo',
    state: 'idle',
    pendingRequestId: null,
    unread: false,
    preview: null,
    queued: [],
    createdAt: 900,
    updatedAt: 900,
    archivedAt: null,
    ...patch,
  }) as Thread;

const workspace = (patch: Partial<ThreadWorkspace> = {}): ThreadWorkspace => ({
  threadId: 't1',
  projectId: 'p1',
  kind: 'worktree',
  folder: null,
  repository: true,
  branch: null,
  baseRef: null,
  state: 'preparing',
  step: 'worktree',
  failure: null,
  pending: null,
  pinned: false,
  changes: null,
  activeAt: 950,
  ...patch,
});

const user = (id: string, turnId: string): Item => ({
  id,
  seq: 2,
  turnId,
  at: 1000,
  kind: 'user',
  text: WORDS,
  attachments: [],
});
const notice: Item = {
  id: 'n1',
  seq: 1,
  turnId: null,
  at: 990,
  kind: 'notice',
  notice: { level: 'info', code: 'changesLeft', text: 'One file stayed', resetsAt: null },
};

interface Ids {
  readonly itemId: string;
  readonly turnId: string;
}

/** One picture of the thread, wherever it is drawn. */
function picture(items: readonly Item[], kept: { first: KeptFirst | null }) {
  const data = codeData.get();
  const now = data.threads.get('t1');
  if (now === undefined) return null;
  const place = data.workspaces.get('t1');
  // Until the host answers, the screen is the new thread's with its message in place already.
  const begun = starting.get();
  const early = begun !== null && begun.threadId === null ? startedItem(begun) : null;
  kept.first = keepFirst(kept.first, 't1', items, firstMessage(now, place, begun));
  const board = boardOf({
    threads: data.threads,
    workspaces: data.workspaces,
    works: new Map(),
    groups: new Map(),
    pullRequests: new Map(),
    continuing: new Set(),
    now: 1000,
  });
  return {
    title: titleOf(now, place, 'New thread'),
    sign: attentionOf(now, place),
    board: board.working.map((line) => line.thread.id),
    message: (early !== null ? [early] : itemsShown(items, kept.first?.item ?? null))
      .filter((item) => item.kind === 'user')
      .map((item) => item.id),
    waiting: waitingMessages(place, items).length,
  };
}

beforeEach(() => {
  followHost();
  starting.set(null);
  setView(null);
  codeData.set({
    ...codeData.get(),
    ready: true,
    projects: [],
    threads: new Map(),
    workspaces: new Map(),
    providers: [{ id: 'demo', name: 'Demo', state: 'ready' } as unknown as ProviderStatus],
  });
});

const say = (event: string, payload: unknown): void => listeners.get(event)?.(payload);

describe('a thread that starts', () => {
  // The conversation reaches the drawing a frame after its event, the lists at once: either first.
  it.each([
    ['in a new worktree', 'worktree', false],
    ['in a new worktree, its conversation a frame late', 'worktree', true],
    ['in the project folder', 'root', false],
    ['in the project folder, its conversation a frame late', 'root', true],
  ] as const)(
    'has its words, its sign and its message in every picture: %s',
    async (_, kind, late) => {
      const kept = { first: null as KeptFirst | null };
      let items: readonly Item[] = [];
      let itemId = '';
      const pictures: ReturnType<typeof picture>[] = [];
      const draw = (): void => {
        pictures.push(picture(items, kept));
      };
      let hand = (): void => undefined;
      calls.onStart = (params) => {
        const ids = (params as { drawn: Ids }).drawn;
        itemId = ids.itemId;
        const pending = { text: WORDS, attachments: [], drawn: ids };
        const place = workspace({
          kind,
          ...(kind === 'worktree' ? { pending } : { state: 'ready', step: null, folder: 'C:/p' }),
        });
        const running = thread({ state: 'running', updatedAt: 1000 });
        const said = (): void => {
          items =
            kind === 'worktree'
              ? [notice, user(ids.itemId, ids.turnId)]
              : [user(ids.itemId, ids.turnId)];
          draw();
        };
        hand = () => {
          if (kind === 'worktree') {
            // Files stayed behind: the app's line comes before the message.
            items = [notice];
            draw();
          }
          if (!late) said();
          say('sessions.threadChanged', running);
          draw();
          say('code.workspaceChanged', { ...place, folder: 'C:/w', step: null, pending: null });
          draw();
          if (late) said();
          say('code.workspaceChanged', {
            ...place,
            folder: 'C:/w',
            step: null,
            pending: null,
            state: 'ready',
          });
          draw();
        };
        if (kind === 'worktree') {
          say('code.workspaceChanged', place);
          draw();
          say('sessions.threadChanged', thread());
          draw();
          return { thread: thread(), workspace: place };
        }
        hand();
        return { thread: running, workspace: place };
      };
      await startThread({ text: WORDS, attachments: [] }, {}, false);
      draw();
      if (kind === 'worktree') hand();
      draw();
      // Before the thread is in the lists, what is drawn is `starting`: the same words, once.
      const listed = pictures.filter((one) => one !== null);
      expect(listed.length).toBeGreaterThan(4);
      for (const one of listed) {
        expect(one).toEqual({
          title: WORDS,
          sign: 'working',
          board: ['t1'],
          message: [itemId],
          waiting: 0,
        });
      }
    },
  );

  it('comes back to its folder with what was written meanwhile said in one place', () => {
    const waits = { id: 'w1', text: 'And then this', attachments: [] };
    const place = workspace({
      folder: 'C:/w',
      step: null,
      pending: { text: '', attachments: [], next: [waits] },
    });
    // Nothing of its own waits: no empty message is drawn for it.
    expect(firstMessage(thread(), place, null)).toBeNull();
    expect(waitingMessages(place, [user('u1', 'turn-1')])).toEqual([waits]);
    // The conversation has it a moment before the window hears that it waits no more.
    expect(waitingMessages(place, [user('u1', 'turn-1'), user('w1', 'turn-2')])).toEqual([]);
  });
});
