import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Item, ItemOp } from '../../../shared/sessions';

/*
 * The store a Code thread and an agent's room draw from: what it holds is drawn in the first
 * frame, and an answer that grows leaves the list as it is.
 */

type Changed = (change: { threadId: string; ops: readonly ItemOp[] }) => void;
const heard: { changed: Changed | null } = { changed: null };
const pages = new Map<string, readonly Item[]>();
const asked: string[] = [];

// Drawing to text has no store to subscribe to: a store is read as it is, as a first frame does.
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>();
  return {
    ...react,
    useSyncExternalStore: <T>(_subscribe: unknown, read: () => T): T => read(),
    // Nothing stays mounted either: a part that is to count as on screen says so (`keep`).
    useEffect: (run: () => unknown) => {
      if (page.keep) run();
    },
  };
});
/** The section on screen, whether parts drawn now stay, and who hears a change of section. */
const page = vi.hoisted(() => ({ section: 'code', keep: false, changed: () => undefined as void }));
vi.mock('../shell/visible', () => ({ sectionVisible: (of: string) => of === page.section }));
vi.mock('../../lib/settings', async (original) => ({
  ...(await original<typeof import('../../lib/settings')>()),
  onSetting: (_key: string, listener: () => void) => {
    page.changed = listener;
    return () => undefined;
  },
}));
vi.mock('../../lib/bridge', () => ({ bridge: {} }));
vi.mock('../../lib/errors', () => ({ reportError: () => undefined }));
vi.mock('../../lib/host', () => ({
  host: {
    call: async (method: string, params: { threadId: string }) => {
      if (method !== 'sessions.items') return undefined;
      asked.push(params.threadId);
      return { items: pages.get(params.threadId) ?? [], hasMore: false };
    },
    on: (event: string, listener: Changed) => {
      if (event === 'sessions.itemsChanged') heard.changed = listener;
      return () => undefined;
    },
    onStatus: () => () => undefined,
    status: 'connected',
  },
}));

const {
  drawMessage,
  sendDrawn,
  liveTextsOf,
  prefetchThreadItems,
  threadItemsLoaded,
  useThreadItems,
} = await import('./items');

const user = (id: string, seq: number, text: string): Item => ({
  id,
  seq,
  turnId: 'turn-1',
  at: seq,
  kind: 'user',
  text,
  attachments: [],
});

const answer = (id: string, seq: number, text: string): Item => ({
  id,
  seq,
  turnId: 'turn-1',
  at: seq,
  kind: 'text',
  text,
  streaming: true,
});

/** What a part drawing the conversation shows in its first frame. */
function FirstFrame({ threadId }: { readonly threadId: string }) {
  const { items, loaded } = useThreadItems(threadId);
  return createElement('p', null, `${loaded ? 'loaded' : 'reading'}:${items.length}`);
}

const firstFrame = (threadId: string): string =>
  renderToStaticMarkup(createElement(FirstFrame, { threadId }));

/** What a part drawing the conversation is given, as it draws. */
const seen: { state: ReturnType<typeof useThreadItems> | null } = { state: null };
function Reader({ threadId }: { readonly threadId: string }) {
  seen.state = useThreadItems(threadId);
  return null;
}
const stateOf = (threadId: string): ReturnType<typeof useThreadItems> => {
  renderToStaticMarkup(createElement(Reader, { threadId }));
  return seen.state as ReturnType<typeof useThreadItems>;
};

/** Lets the host's answers arrive. */
const settle = async (): Promise<void> => {
  for (let turn = 0; turn < 4; turn++) await Promise.resolve();
};

/** The frames the store waits for, run by hand. */
const frames: (() => void)[] = [];
const nextFrame = (): void => {
  for (const run of frames.splice(0)) run();
};

beforeAll(() => {
  vi.stubGlobal('document', { visibilityState: 'visible' });
  vi.stubGlobal('requestAnimationFrame', (run: () => void) => {
    frames.push(run);
    return frames.length;
  });
});

describe('the first frame of a conversation', () => {
  it('holds the kept list, whole, without asking the host again', async () => {
    pages.set('kept', [user('u1', 1, 'Hello'), answer('t1', 2, 'Hi there')]);
    prefetchThreadItems('kept');
    await settle();
    expect(threadItemsLoaded('kept')).toBe(true);
    const before = asked.length;
    expect(firstFrame('kept')).toBe('<p>loaded:2</p>');
    expect(asked.length).toBe(before);
  });

  it('starts reading one never read, and draws nothing of it yet', async () => {
    pages.set('fresh', [user('u1', 1, 'Hello')]);
    expect(firstFrame('fresh')).toBe('<p>reading:0</p>');
    await settle();
    expect(asked).toContain('fresh');
    expect(firstFrame('fresh')).toBe('<p>loaded:1</p>');
  });
});

describe('an answer that grows', () => {
  it('leaves the list as it is: its words wait beside it for its own row', async () => {
    pages.set('growing', [user('u1', 1, 'Hello'), answer('t1', 2, 'Hi')]);
    prefetchThreadItems('growing');
    await settle();
    const state = () => stateOf('growing');
    const list = state().items;
    heard.changed?.({ threadId: 'growing', ops: [{ op: 'append', id: 't1', text: ' there' }] });
    heard.changed?.({ threadId: 'growing', ops: [{ op: 'append', id: 't1', text: ', friend' }] });
    nextFrame();
    expect(state().items).toBe(list);
    expect(liveTextsOf('growing')?.read('t1')).toBe('Hi there, friend');
    // An item that comes changes the list, which then holds every text in full.
    heard.changed?.({ threadId: 'growing', ops: [{ op: 'add', item: user('u2', 3, 'Thanks') }] });
    nextFrame();
    const after = state().items;
    expect(after).not.toBe(list);
    expect(after.map((item) => item.id)).toEqual(['u1', 't1', 'u2']);
  });
});

describe('an answer that grows in a section put away', () => {
  it('is not drawn frame by frame, and is whole in the first frame of the section', async () => {
    const { SectionContext } = await import('../shell/section-context');
    pages.set('away', [user('u1', 1, 'Hello'), answer('t1', 2, 'Hi')]);
    prefetchThreadItems('away');
    await settle();
    page.keep = true;
    renderToStaticMarkup(
      createElement(
        SectionContext,
        { value: 'code' },
        createElement(FirstFrame, { threadId: 'away' }),
      ),
    );
    page.keep = false;
    const grow = (text: string): void =>
      heard.changed?.({ threadId: 'away', ops: [{ op: 'append', id: 't1', text }] });
    grow(' there');
    expect(frames).toHaveLength(1);
    nextFrame();
    expect(liveTextsOf('away')?.read('t1')).toBe('Hi there');

    page.section = 'agents';
    page.changed();
    grow(', and');
    expect(frames).toHaveLength(0);
    expect(liveTextsOf('away')?.read('t1')).toBe('Hi there');

    page.section = 'code';
    page.changed();
    expect(liveTextsOf('away')?.read('t1')).toBe('Hi there, and');
  });
});

describe('a message drawn as it is sent', () => {
  const open = async (threadId: string): Promise<void> => {
    pages.set(threadId, [user('u1', 1, 'Hello'), answer('t1', 2, 'Hi')]);
    prefetchThreadItems(threadId);
    await settle();
  };

  it('is in the list at once, and the host puts its own in the same place', async () => {
    await open('sent');
    const drawn = drawMessage('sent', 'And now?', []);
    const ids = drawn?.ids ?? { itemId: '', turnId: '' };
    expect(stateOf('sent').sending).toBe(true);
    expect(stateOf('sent').items.at(-1)).toMatchObject({
      id: ids.itemId,
      turnId: ids.turnId,
      kind: 'user',
      text: 'And now?',
    });
    // The host's item comes before its answer to the call.
    const real = { ...user(ids.itemId, 3, 'And now?'), turnId: ids.turnId };
    heard.changed?.({ threadId: 'sent', ops: [{ op: 'add', item: real }] });
    nextFrame();
    drawn?.settle(true);
    expect(stateOf('sent').items.map((item) => item.id)).toEqual(['u1', 't1', ids.itemId]);
    expect(stateOf('sent').items.at(-1)).toBe(real);
    expect(stateOf('sent').sending).toBe(false);
  });

  it('leaves when it did not go, or waits in the queue instead', async () => {
    await open('refused');
    const drawn = drawMessage('refused', 'And now?', []);
    drawn?.settle(false);
    expect(stateOf('refused').items.map((item) => item.id)).toEqual(['u1', 't1']);
    expect(stateOf('refused').sending).toBe(false);
  });

  it('is not drawn in a conversation that is not here', () => {
    expect(drawMessage('elsewhere', 'Hello', [])).toBeNull();
  });

  /** What the host does with a message, as the window hears it: its changes, then its answer. */
  const says = (threadId: string, ...items: readonly Item[]): void => {
    heard.changed?.({ threadId, ops: items.map((item) => ({ op: 'add' as const, item })) });
  };
  const own = (threadId: string, text: string): readonly Item[] =>
    stateOf(threadId).items.filter((item) => item.kind === 'user' && item.text === text);
  const words = { text: 'And now?', attachments: [] };

  it.each([
    ['its tool is not there', 'sessions.no_provider'],
    ['its folder is lost', 'code.folder_missing'],
    ['its thread was removed', 'sessions.not_found'],
  ])('is taken back when it is refused: %s', async (_why, code) => {
    const id = `refused-${code}`;
    await open(id);
    const refusal = Object.assign(new Error('Not sent'), { code });
    const sent = sendDrawn(id, words, true, async () => {
      expect(own(id, 'And now?')).toHaveLength(1);
      throw refusal;
    });
    // The very refusal goes on: the box puts the words back and says why.
    await expect(sent).rejects.toBe(refusal);
    expect(stateOf(id).items.map((item) => item.id)).toEqual(['u1', 't1']);
    expect(stateOf(id).sending).toBe(false);
  });

  it('stays, once, when it was sent and its turn failed at once: the plan is at its limit', async () => {
    await open('limit');
    await sendDrawn('limit', words, true, async ({ drawn }) => {
      const turn = drawn?.turnId ?? '';
      says(
        'limit',
        { ...user(drawn?.itemId ?? '', 3, 'And now?'), turnId: turn },
        {
          id: 'n1',
          seq: 4,
          turnId: turn,
          at: 4,
          kind: 'notice',
          notice: { level: 'error', code: 'limit', text: 'Limit reached', resetsAt: 9 },
        },
      );
      return { queuedId: null };
    });
    nextFrame();
    expect(stateOf('limit').items.map((item) => item.seq)).toEqual([1, 2, 3, 4]);
    expect(own('limit', 'And now?')).toHaveLength(1);
  });

  it('shows once whichever comes first, the host’s item or its answer', async () => {
    for (const first of ['item', 'answer'] as const) {
      const id = `order-${first}`;
      await open(id);
      let real: Item = user('', 3, 'And now?');
      await sendDrawn(id, words, true, async ({ drawn }) => {
        real = { ...user(drawn?.itemId ?? '', 3, 'And now?'), turnId: drawn?.turnId ?? '' };
        if (first === 'item') says(id, real);
        return { queuedId: null };
      });
      expect(own(id, 'And now?')).toHaveLength(1);
      if (first === 'answer') says(id, real);
      nextFrame();
      expect(own(id, 'And now?')).toEqual([real]);
    }
  });

  it('leaves the conversation when it waits in the queue instead', async () => {
    await open('queued');
    await sendDrawn('queued', words, true, async () => ({ queuedId: 'q1' }));
    expect(own('queued', 'And now?')).toHaveLength(0);
  });

  it('is counted for every view of the conversation, drawn at once or not', async () => {
    await open('counted');
    expect(stateOf('counted').sends).toBe(0);
    await sendDrawn('counted', words, true, async () => {
      // The view goes to an end that has the message in it.
      expect(stateOf('counted').sends).toBe(1);
      expect(own('counted', 'And now?')).toHaveLength(1);
      return { queuedId: null };
    });
    // While a turn runs it is handed to it, or waits in the queue: the view goes to the end too.
    await sendDrawn('counted', words, false, async () => ({ queuedId: 'q1' }));
    expect(stateOf('counted').sends).toBe(2);
    // What anybody else says moves nobody.
    says('counted', user('u9', 9, 'From elsewhere'));
    nextFrame();
    expect(stateOf('counted').sends).toBe(2);
  });

  it('is drawn once at a time: the next one waits its turn', async () => {
    await open('two');
    const one = drawMessage('two', 'One', []);
    expect(drawMessage('two', 'Two', [])).toBeNull();
    one?.settle(true);
    expect(stateOf('two').sending).toBe(false);
  });
});
