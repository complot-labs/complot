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

const { drawMessage, liveTextsOf, prefetchThreadItems, threadItemsLoaded, useThreadItems } =
  await import('./items');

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
});
