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
  };
});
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

const { liveTextsOf, prefetchThreadItems, threadItemsLoaded, useThreadItems } = await import(
  './items'
);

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
