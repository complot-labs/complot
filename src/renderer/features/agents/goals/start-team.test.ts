import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Agent } from '../../../../shared/agents';
import type { ReadyTeam } from '../../../../shared/goals';
import type { ProviderStatus } from '../../../../shared/sessions';
import type { ComposerDraft, ComposerHandle } from '../../composer';

/*
 * The order as it is in the window: the chief's room is on screen, its field has read its draft,
 * and only then is the team made and its goal begun.
 */

// Drawing to text runs no effects and subscribes to nothing: here each drawing is one after a
// change, and what the room does once drawn is done at once.
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useSyncExternalStore: <T>(_subscribe: unknown, read: () => T): T => read(),
  useEffect: (run: () => unknown) => {
    run();
  },
}));
const fake = vi.hoisted(() => ({
  /** What happens in the window while the host makes the team. */
  meanwhile: () => undefined as void,
  asked: [] as unknown[],
}));
vi.mock('../../../lib/bridge', () => ({ bridge: {} }));
vi.mock('../../../lib/host', () => ({
  host: {
    status: 'connected',
    on: () => () => undefined,
    onStatus: () => () => undefined,
    call: async (method: string, params: unknown) => {
      if (method !== 'goals.startTeam') return undefined;
      fake.asked.push(params);
      fake.meanwhile();
      return { chiefId: 'vera', agentIds: [] };
    },
  },
}));

const { conversationDrafts, useBegunDraft } = await import('../drafts');
const { agentsStore } = await import('../store');
const { startTeam } = await import('./start-team');

/** A message field: what it holds, where its caret is, whether it has the keyboard. */
class Field {
  held: ComposerDraft;
  caret: number;
  focused = false;
  constructor(readonly key: string) {
    // It reads its draft as it opens, and never again.
    this.held = conversationDrafts.get(key) ?? { text: '', chips: [] };
    this.caret = this.held.text.length;
  }
  /** As a person: in the field at once, among the drafts when it rests. */
  type(text: string): void {
    this.held = { text, chips: [] };
    this.caret = text.length;
  }
  readonly handle = {
    getDraft: () => this.held,
    setDraft: (draft: ComposerDraft | null) => {
      this.held = draft ?? { text: '', chips: [] };
      this.caret = this.held.text.length;
    },
    focus: () => {
      this.focused = true;
    },
  } as unknown as ComposerHandle;
}

function Room({ field, paused }: { readonly field: Field; readonly paused: boolean }) {
  useBegunDraft(field.key, { current: paused ? null : field.handle });
  return null;
}
/** The window draws again, the fields in front first. */
const draw = (...fields: readonly Field[]): void => {
  for (const field of fields) {
    renderToStaticMarkup(createElement(Room, { field, paused: false }));
  }
};

const team = {
  id: 'ship',
  title: 'Ship',
  members: [],
  projects: [{ id: 'p1', name: 'storefront' }],
} as unknown as ReadyTeam;
const tool = {
  id: 'claude',
  state: 'ready',
  capabilities: ['tools', 'instructions'],
} as unknown as ProviderStatus;
const MAIN = 'vera:main';

beforeEach(() => {
  conversationDrafts.clear();
  fake.meanwhile = () => undefined;
  fake.asked.length = 0;
  agentsStore.set((state) => ({
    ...state,
    agents: [{ id: 'vera', name: 'Vera', primary: true } as Agent],
    providers: [tool],
    selectedId: 'vera',
    chosenThread: {},
  }));
});

describe('starting a ready team', () => {
  it("begins the goal in the chief's field that is on screen already", async () => {
    const field = new Field(MAIN);
    draw(field);
    expect(field.held.text).toBe('');

    expect(await startTeam(team, 'p1')).toBe(true);
    draw(field);
    expect(field.held.text).toContain('storefront');
    expect(field.caret).toBe(field.held.text.length);
    expect(field.focused).toBe(true);

    // Once: what the person erases does not come back with the next drawing.
    field.type('');
    draw(field);
    expect(field.held.text).toBe('');
  });

  it('begins it on a first run, where the room comes on screen before the host answers', async () => {
    agentsStore.set((state) => ({ ...state, agents: [], selectedId: null }));
    let field: Field | null = null;
    fake.meanwhile = () => {
      // The chief is made: its room is drawn, and its field reads a draft that is not there yet.
      field = new Field(MAIN);
      draw(field);
    };
    await startTeam(team, 'p1');
    const shown = field as unknown as Field;
    expect(shown.held.text).toBe('');
    draw(shown);
    expect(shown.held.text).toContain('storefront');
    expect(shown.focused).toBe(true);
  });

  it('never takes the place of words of the person, also ones typed this very moment', async () => {
    const field = new Field(MAIN);
    fake.meanwhile = () => field.type('Ask Nina about');
    await startTeam(team, 'p1');
    draw(field);
    expect(field.held.text).toBe('Ask Nina about');
    expect(field.focused).toBe(true);
  });

  it('leaves the words kept for a room that is not on screen', async () => {
    const kept: ComposerDraft = { text: 'Ask Nina about', chips: [] };
    conversationDrafts.set(MAIN, kept);
    await startTeam(team, 'p1');
    const field = new Field(MAIN);
    draw(field);
    expect(field.held).toBe(kept);
  });

  it('opens with it in a room that comes on screen after, once', async () => {
    await startTeam(team, 'p1');
    const field = new Field(MAIN);
    draw(field);
    expect(field.held.text).toContain('storefront');
    expect(field.focused).toBe(true);
  });

  it('goes to the field in front, and to the main conversation', async () => {
    agentsStore.set((state) => ({ ...state, chosenThread: { vera: 'other' } }));
    const front = new Field(MAIN);
    const behind = new Field(MAIN);
    const other = new Field('vera:other');
    await startTeam(team, 'p1');
    expect(agentsStore.get().chosenThread).toEqual({});
    draw(other, front, behind);
    expect(front.held.text).toContain('storefront');
    expect([other.held.text, behind.held.text]).toEqual(['', '']);
    expect([other.focused, behind.focused]).toEqual([false, false]);
  });

  it('waits for a field that is not there while the chief is paused', async () => {
    const field = new Field(MAIN);
    await startTeam(team, 'p1');
    renderToStaticMarkup(createElement(Room, { field, paused: true }));
    expect(new Field(MAIN).held.text).toContain('storefront');
  });
});
